import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  AppError,
  CreateCaregiverFlagSchema,
  DoctorBriefQuerySchema,
  PatchTwinFactSchema,
  PatientBriefQuerySchema,
  UpdateDocumentSharingSchema,
  UploadTwinDocumentSchema,
} from '@aarogyatwin/contracts';
import { decryptWithRecordDEK, encryptWithRecordDEK } from '@aarogyatwin/adapters';
import { withTenantTx } from '@aarogyatwin/db';
import type { CoreApiServices } from '../../context.js';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseCorrelationAndTenant, parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';
import { appendOutboxEvent } from '../../middleware/audit.js';
import {
  buildDoctorSynthesisInput,
  buildMemberClinicalSnapshot,
  buildPatientSynthesisInput,
  evaluateSafetyGate,
  materializePillboxAndLedgerForOrder,
} from './brief-service.js';

export function registerTwinRoutes(app: FastifyInstance, services: CoreApiServices): void {
  app.post('/v2/twin/documents', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = UploadTwinDocumentSchema.parse(req.body);

    if (claims.tenantId !== headers.tenantId) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Tenant mismatch' });
    }

    const payloadDigest = createHash('sha256')
      .update(body.content_base64 ?? body.raw_text ?? '')
      .digest('hex');

    const result = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency<Record<string, unknown>>(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'UPLOAD_TWIN_DOCUMENT',
          idempotencyKey: headers.idempotencyKey,
          requestBody: { member_id: body.member_id, sha: payloadDigest, share_with_brief: body.share_with_brief },
        },
        async () => {
          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: body.member_id,
            requiredScope: 'VIEW',
            resourceType: 'CLINICAL_DOCUMENT',
            resourceId: body.member_id,
            action: 'UPLOAD',
            correlationId: headers.correlationId,
          });

          const rawBytes = body.content_base64
            ? Buffer.from(body.content_base64, 'base64')
            : Buffer.from(body.raw_text ?? '', 'utf8');
          const contentSha = createHash('sha256').update(rawBytes).digest('hex');

          const existing = await client.query<{ id: string; receipt_events: unknown[] }>(
            `SELECT id, receipt_events
               FROM clinical_documents
              WHERE member_id = $1 AND content_sha256 = $2 AND tenant_id = $3
              FOR UPDATE`,
            [body.member_id, contentSha, claims.tenantId],
          );

          const dup = existing.rows[0];
          if (dup) {
            const receiptEvent = {
              received_at: new Date().toISOString(),
              correlation_id: headers.correlationId,
              actor_id: claims.sub,
            };
            const upd = await client.query<{ receipt_events: unknown[] }>(
              `UPDATE clinical_documents
                  SET receipt_events = receipt_events || $1::jsonb,
                      version = version + 1
                WHERE id = $2
                RETURNING receipt_events`,
              [JSON.stringify([receiptEvent]), dup.id],
            );
            return {
              status: 200,
              body: {
                document_id: dup.id,
                deduplicated: true,
                receipt_count: upd.rows[0]?.receipt_events.length ?? 1,
                facts: [],
              },
            };
          }

          const documentId = randomUUID();
          const aad = `doc:${claims.tenantId}:${body.member_id}:${documentId}`;
          const dek = new Uint8Array(randomBytes(32));
          const wrappedDek = await services.pqc.wrapRecordDEK(dek, aad);
          const ciphertext = encryptWithRecordDEK(rawBytes, dek, aad);
          const objectKey = `in/${claims.tenantId}/twin/${body.member_id}/${documentId}.enc`;

          await services.storage.putEncryptedClinicalObject(objectKey, ciphertext);

          const initialReceipt = [{
            received_at: new Date().toISOString(),
            correlation_id: headers.correlationId,
            actor_id: claims.sub,
          }];

          const inferred = await services.edgeAi.extractDocument({
            documentId,
            mimeType: body.mime_type,
            bytes: new Uint8Array(rawBytes),
            ...(body.raw_text !== undefined ? { rawText: body.raw_text } : {}),
            ...(body.title !== undefined ? { sourceTitle: body.title } : {}),
          });

          await client.query(
            `INSERT INTO clinical_documents
              (id, tenant_id, member_id, content_sha256, mime_type, object_key_enc, dek_wrapped_kms, page_count, source_kind,
               title, document_date, share_with_brief, model_version, inference_backend, receipt_events)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12, $13, $14, $15::jsonb)`,
            [
              documentId,
              claims.tenantId,
              body.member_id,
              contentSha,
              body.mime_type,
              objectKey,
              wrappedDek,
              body.page_count,
              body.source_kind,
              body.title ?? null,
              body.document_date ?? null,
              body.share_with_brief,
              inferred.modelVersion,
              inferred.backend ?? 'deterministic',
              JSON.stringify(initialReceipt),
            ],
          );

          const createdFacts: Array<{
            fact_id: string;
            fact_type: string;
            review_status: string;
            null_reason: string | null;
            evidence_kind: string;
            verbatim_text: string;
            normalized_code: string | null;
            normalized_value: string | null;
            confidence: number;
            bbox_normalized: unknown;
            metadata: Record<string, unknown>;
          }> = [];

          for (const item of inferred.extractions) {
            const gate = await evaluateSafetyGate(client, item);
            const factId = randomUUID();
            const factType = item.factType ?? 'MEDICATION';
            const normalizedVal =
              item.normalizedValue ??
              (item.doseValue && item.doseUnit ? `${item.doseValue} ${item.doseUnit}` : item.strength ?? null);
            const metadata: Record<string, unknown> = {
              brandName: item.brandName ?? null,
              strength: item.strength ?? null,
              form: item.form ?? null,
              doseValue: item.doseValue ?? null,
              doseUnit: item.doseUnit ?? null,
              route: item.route ?? null,
              frequency: item.frequency ?? null,
              mealTiming: item.mealTiming ?? null,
              scheduleTimes: item.scheduleTimes ?? null,
              durationDays: item.durationDays ?? null,
              totalUnits: item.totalUnits ?? null,
              prescriberName: item.prescriberName ?? null,
              facilityName: item.facilityName ?? null,
              recordedDate: body.document_date ?? null,
            };

            await client.query(
              `INSERT INTO clinical_facts
                (id, tenant_id, member_id, fact_type, evidence_kind, document_id, page_num, bbox_normalized,
                 verbatim_text, normalized_code, normalized_value, ucum_unit, confidence, null_reason, review_status, metadata_jsonb)
               VALUES ($1, $2, $3, $4, 'DOCUMENT_BOX', $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)`,
              [
                factId,
                claims.tenantId,
                body.member_id,
                factType,
                documentId,
                item.pageNum,
                JSON.stringify(item.bbox),
                item.verbatimText,
                item.candidateSalt ?? null,
                normalizedVal,
                item.doseUnit ?? item.ucumUnit ?? null,
                item.confidence,
                gate.nullReason,
                gate.reviewStatus,
                JSON.stringify(metadata),
              ],
            );

            createdFacts.push({
              fact_id: factId,
              fact_type: factType,
              review_status: gate.reviewStatus,
              null_reason: gate.nullReason,
              evidence_kind: 'DOCUMENT_BOX',
              verbatim_text: item.verbatimText,
              normalized_code: item.candidateSalt ?? null,
              normalized_value: normalizedVal,
              confidence: item.confidence,
              bbox_normalized: item.bbox,
              metadata,
            });
          }

          return {
            status: 201,
            body: {
              document_id: documentId,
              title: body.title ?? null,
              deduplicated: false,
              receipt_count: 1,
              model_version: inferred.modelVersion,
              inference_backend: inferred.backend ?? 'deterministic',
              raw_extracted_text: inferred.rawExtractedText ?? null,
              facts: createdFacts,
            },
          };
        },
      );
    });

    return reply.status(result.status).send(result.body);
  });

  app.get('/v2/twin/facts', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const query = req.query as { member_id?: string };
    if (!query.member_id) {
      throw new AppError({ code: 'VALIDATION_ERROR', message: 'member_id query param is required' });
    }

    const facts = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: query.member_id!,
        requiredScope: 'VIEW',
        resourceType: 'CLINICAL_FACTS_LIST',
        resourceId: query.member_id!,
        action: 'READ',
        correlationId,
      });

      const res = await client.query<{
        id: string;
        fact_type: string;
        evidence_kind: string;
        document_id: string | null;
        page_num: number | null;
        bbox_normalized: unknown;
        signed_resource_id: string | null;
        signed_resource_version: number | null;
        accession_field_path: string | null;
        verbatim_text: string;
        normalized_code: string | null;
        normalized_value: string | null;
        ucum_unit: string | null;
        confidence: string | null;
        null_reason: string | null;
        review_status: string;
        supersedes_fact_id: string | null;
        metadata_jsonb: Record<string, unknown> | null;
        created_at: string;
      }>(
        `SELECT id, fact_type, evidence_kind, document_id, page_num, bbox_normalized,
                signed_resource_id, signed_resource_version, accession_field_path,
                verbatim_text, normalized_code, normalized_value, ucum_unit,
                confidence::text, null_reason, review_status, supersedes_fact_id, metadata_jsonb, created_at
           FROM clinical_facts
          WHERE tenant_id = $1 AND member_id = $2
          ORDER BY created_at ASC`,
        [claims.tenantId, query.member_id!],
      );
      return res.rows;
    });

    return reply.status(200).send({ facts });
  });

  app.patch('/v2/twin/facts/:id', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };
    const body = PatchTwinFactSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency<Record<string, unknown>>(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `PATCH_TWIN_FACT:${id}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const origRes = await client.query<{
            id: string;
            member_id: string;
            fact_type: string;
            evidence_kind: string;
            document_id: string | null;
            page_num: number | null;
            bbox_normalized: unknown;
            signed_resource_id: string | null;
            signed_resource_version: number | null;
            accession_field_path: string | null;
            verbatim_text: string;
            normalized_code: string | null;
            normalized_value: string | null;
            ucum_unit: string | null;
            confidence: string | null;
            null_reason: string | null;
            review_status: string;
            metadata_jsonb: Record<string, unknown> | null;
          }>(
            `SELECT * FROM clinical_facts WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
            [id, claims.tenantId],
          );

          const orig = origRes.rows[0];
          if (!orig) {
            throw new AppError({ code: 'NOT_FOUND', message: 'Clinical fact not found' });
          }

          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: orig.member_id,
            requiredScope: 'VIEW',
            resourceType: 'CLINICAL_FACT',
            resourceId: id,
            action: body.action,
            correlationId: headers.correlationId,
          });

          if (body.action === 'REJECT') {
            await client.query(
              `UPDATE clinical_facts SET review_status = 'REJECTED', reviewer_id = $1, version = version + 1 WHERE id = $2`,
              [claims.sub, id],
            );
            return { status: 200, body: { fact_id: id, review_status: 'REJECTED' } };
          }

          let activeFactId = orig.id;
          let targetSalt = body.normalized_code ?? orig.normalized_code;
          let targetStatus = orig.review_status;
          const origMeta = orig.metadata_jsonb ?? {};
          const mergedMeta: Record<string, unknown> = {
            ...origMeta,
            ...(body.brand_name !== undefined ? { brandName: body.brand_name } : {}),
            ...(body.strength !== undefined ? { strength: body.strength } : {}),
            ...(body.form !== undefined ? { form: body.form } : {}),
            ...(body.dose_value !== undefined ? { doseValue: String(body.dose_value) } : {}),
            ...(body.dose_unit !== undefined ? { doseUnit: body.dose_unit } : {}),
            ...(body.route !== undefined ? { route: body.route } : {}),
            ...(body.frequency_code !== undefined ? { frequency: body.frequency_code } : {}),
            ...(body.meal_timing !== undefined ? { mealTiming: body.meal_timing } : {}),
            ...(body.schedule_times !== undefined ? { scheduleTimes: body.schedule_times } : {}),
            ...(body.duration_days !== undefined ? { durationDays: body.duration_days } : {}),
            ...(body.correction_reason !== undefined ? { correctionReason: body.correction_reason } : {}),
          };

          if (body.action === 'CORRECT') {
            if (orig.fact_type === 'MEDICATION') {
              if (!targetSalt) {
                throw new AppError({
                  code: 'AMBER_REVIEW_REQUIRED',
                  message: 'Valid NFI-2026 salt code required when correcting medication fact',
                });
              }
              const saltCheck = await client.query(
                `SELECT salt_code FROM nfi_salts_catalog WHERE salt_code = $1 AND is_active = true`,
                [targetSalt],
              );
              if ((saltCheck.rowCount ?? 0) === 0) {
                throw new AppError({
                  code: 'AMBER_REVIEW_REQUIRED',
                  message: 'Unmapped NFI-2026 salt cannot be verified',
                });
              }
            }

            const newFactId = randomUUID();
            const newValue =
              body.normalized_value ??
              (body.dose_value && body.dose_unit ? `${body.dose_value} ${body.dose_unit}` : orig.normalized_value);

            await client.query(
              `INSERT INTO clinical_facts
                (id, tenant_id, member_id, fact_type, evidence_kind, document_id, page_num, bbox_normalized,
                 signed_resource_id, signed_resource_version, accession_field_path,
                 verbatim_text, normalized_code, normalized_value, ucum_unit, confidence, null_reason, review_status, reviewer_id, supersedes_fact_id, metadata_jsonb)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14, $15, $16, NULL, 'VERIFIED', $17, $18, $19::jsonb)`,
              [
                newFactId,
                claims.tenantId,
                orig.member_id,
                orig.fact_type,
                orig.evidence_kind,
                orig.document_id,
                orig.page_num,
                orig.bbox_normalized ? JSON.stringify(orig.bbox_normalized) : null,
                orig.signed_resource_id,
                orig.signed_resource_version,
                orig.accession_field_path,
                orig.verbatim_text,
                targetSalt,
                newValue,
                body.ucum_unit ?? orig.ucum_unit,
                orig.confidence,
                claims.sub,
                orig.id,
                JSON.stringify(mergedMeta),
              ],
            );
            activeFactId = newFactId;
            targetStatus = 'VERIFIED';
          } else {
            // CONFIRM: strictly block AMBER_REVIEW items if they still fail NFI mapping or missing fields
            if (orig.review_status === 'AMBER_REVIEW') {
              if (!targetSalt) {
                throw new AppError({
                  code: 'AMBER_REVIEW_REQUIRED',
                  message: 'AMBER_REVIEW fact requires mapped salt and dose correction before confirmation',
                });
              }
              if (orig.fact_type === 'MEDICATION') {
                const saltCheck = await client.query(
                  `SELECT salt_code FROM nfi_salts_catalog WHERE salt_code = $1 AND is_active = true`,
                  [targetSalt],
                );
                if ((saltCheck.rowCount ?? 0) === 0 || orig.null_reason === 'AMBIGUOUS_DECIMAL' || orig.null_reason === 'MISSING_DOSE_STRENGTH') {
                  throw new AppError({
                    code: 'AMBER_REVIEW_REQUIRED',
                    message: `Fact requires explicit CORRECT for ${orig.null_reason ?? 'safety gate'} before activation`,
                  });
                }
              }
            }
            await client.query(
              `UPDATE clinical_facts
                  SET review_status = 'VERIFIED',
                      reviewer_id = $1,
                      metadata_jsonb = $2::jsonb,
                      version = version + 1
                WHERE id = $3`,
              [claims.sub, JSON.stringify(mergedMeta), id],
            );
            targetStatus = 'VERIFIED';
          }

          let activatedOrderId: string | null = null;
          let occurrencesCreated = 0;
          let openingUnitsRecorded: number | null = null;
          if (body.activate_pillbox) {
            if (targetStatus !== 'VERIFIED' && targetStatus !== 'AUTO_VERIFIED') {
              throw new AppError({
                code: 'AMBER_REVIEW_REQUIRED',
                message: 'Unverified AMBER_REVIEW facts cannot activate pillbox schedules or orders',
              });
            }

            if (!targetSalt || !body.strength || !body.dose_value || !body.dose_unit) {
              throw new AppError({
                code: 'AMBER_REVIEW_REQUIRED',
                message: 'Mapped NFI-2026 salt, strength, dose_value, and dose_unit are required to activate pillbox',
              });
            }

            activatedOrderId = randomUUID();
            const digest = createHash('sha256').update(`${activatedOrderId}:${targetSalt}:${body.strength}`).digest();
            const sig = await services.pqc.signTx(new Uint8Array(digest));
            const sigId = randomUUID();
            await client.query(
              `INSERT INTO pqc_signatures (id, tenant_id, payload_kind, resource_id, algorithm_id, key_version, digest_sha256, signature_b64)
               VALUES ($1, $2, 'MEDICATION_ORDER', $3, $4, $5, $6, $7)`,
              [sigId, claims.tenantId, activatedOrderId, sig.algorithm, sig.keyVersion, digest.toString('hex'), sig.signatureB64],
            );

            const scheduleTimes = body.schedule_times ?? ['08:00'];
            const scheduleTimezone = body.schedule_timezone ?? 'Asia/Kolkata';

            await client.query(
              `INSERT INTO medication_orders
                (id, tenant_id, member_id, nfi_salt_code, brand_name, strength, form, dose_value, dose_unit, route,
                 frequency_code, meal_timing, schedule_times, schedule_timezone, active_start, active_end, is_prn, status, sig_algorithm, signature_ref)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, CURRENT_DATE,
                       CASE WHEN $15::int IS NOT NULL THEN CURRENT_DATE + ($15::int - 1) ELSE NULL END,
                       false, 'ACTIVE', $16, $17)`,
              [
                activatedOrderId,
                claims.tenantId,
                orig.member_id,
                targetSalt,
                body.brand_name ?? orig.verbatim_text.slice(0, 60),
                body.strength,
                body.form ?? 'TABLET',
                body.dose_value,
                body.dose_unit,
                body.route ?? 'ORAL',
                body.frequency_code ?? 'OD',
                body.meal_timing ?? 'AFTER_MEAL',
                scheduleTimes,
                scheduleTimezone,
                body.duration_days ?? null,
                sig.algorithm,
                sigId,
              ],
            );

            const materialized = await materializePillboxAndLedgerForOrder(client, {
              tenantId: claims.tenantId,
              memberId: orig.member_id,
              medicationOrderId: activatedOrderId,
              scheduleTimes,
              scheduleTimezone,
              doseValue: body.dose_value,
              ...(body.duration_days !== undefined ? { durationDays: body.duration_days } : {}),
              ...(body.opening_units !== undefined ? { openingUnits: body.opening_units } : {}),
            });
            occurrencesCreated = materialized.occurrencesCreated;
            openingUnitsRecorded = materialized.openingUnitsRecorded;
          }

          await appendOutboxEvent(client, {
            tenantId: claims.tenantId,
            aggregateId: activeFactId,
            topic: 'twin.fact.verified.v1',
            payloadRef: activeFactId,
            correlationId: headers.correlationId,
          });

          return {
            status: 200,
            body: {
              fact_id: activeFactId,
              supersedes_fact_id: body.action === 'CORRECT' ? orig.id : null,
              review_status: targetStatus,
              medication_order_id: activatedOrderId,
              occurrences_created: occurrencesCreated,
              opening_units_recorded: openingUnitsRecorded,
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.get('/v2/twin/evidence/:factId', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const { factId } = req.params as { factId: string };

    const evidence = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        member_id: string;
        evidence_kind: 'DOCUMENT_BOX' | 'SIGNED_RESOURCE' | 'STRUCTURED_FIELD';
        document_id: string | null;
        page_num: number | null;
        bbox_normalized: unknown;
        signed_resource_id: string | null;
        signed_resource_version: number | null;
        accession_field_path: string | null;
        verbatim_text: string;
        normalized_code: string | null;
        normalized_value: string | null;
        ucum_unit: string | null;
        supersedes_fact_id: string | null;
        review_status: string;
      }>(
        `SELECT id, member_id, evidence_kind, document_id, page_num, bbox_normalized,
                signed_resource_id, signed_resource_version, accession_field_path,
                verbatim_text, normalized_code, normalized_value, ucum_unit, supersedes_fact_id, review_status
           FROM clinical_facts
          WHERE id = $1 AND tenant_id = $2`,
        [factId, claims.tenantId],
      );

      const fact = res.rows[0];
      if (!fact) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Clinical fact not found' });
      }

      // INV-08: Live grant check before resolving any evidence payload
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: fact.member_id,
        requiredScope: 'VIEW',
        resourceType: 'PROVENANCE_EVIDENCE',
        resourceId: factId,
        action: 'RESOLVE',
        correlationId,
      });

      // Collect amended prior version chain (AC-06)
      const priorVersions: Array<{ id: string; verbatim_text: string; normalized_value: string | null; ucum_unit: string | null }> = [];
      let cursorId = fact.supersedes_fact_id;
      while (cursorId) {
        const prev = await client.query<{
          id: string;
          verbatim_text: string;
          normalized_value: string | null;
          ucum_unit: string | null;
          supersedes_fact_id: string | null;
        }>(
          `SELECT id, verbatim_text, normalized_value, ucum_unit, supersedes_fact_id
             FROM clinical_facts WHERE id = $1 AND tenant_id = $2`,
          [cursorId, claims.tenantId],
        );
        const p = prev.rows[0];
        if (!p) break;
        priorVersions.push({
          id: p.id,
          verbatim_text: p.verbatim_text,
          normalized_value: p.normalized_value,
          ucum_unit: p.ucum_unit,
        });
        cursorId = p.supersedes_fact_id;
      }

      let sourceDetail: Record<string, unknown> = {};
      if (fact.evidence_kind === 'DOCUMENT_BOX' && fact.document_id) {
        const docRes = await client.query<{
          id: string;
          title: string | null;
          document_date: string | null;
          mime_type: string;
          object_key_enc: string;
          dek_wrapped_kms: string;
          model_version: string | null;
          inference_backend: string | null;
          content_sha256: string;
        }>(
          `SELECT id, title, document_date::text, mime_type, object_key_enc, dek_wrapped_kms,
                  model_version, inference_backend, content_sha256
             FROM clinical_documents WHERE id = $1 AND tenant_id = $2`,
          [fact.document_id, claims.tenantId],
        );
        const doc = docRes.rows[0];
        if (doc) {
          let decryptedSha = doc.content_sha256;
          let textPreview: string | null = null;
          if (!doc.object_key_enc.startsWith('seed://')) {
            const aad = `doc:${claims.tenantId}:${fact.member_id}:${doc.id}`;
            const dek = await services.pqc.unwrapRecordDEK(doc.dek_wrapped_kms, aad);
            const encrypted = await services.storage.getEncryptedClinicalObject(doc.object_key_enc);
            const decrypted = decryptWithRecordDEK(encrypted, dek, aad);
            decryptedSha = createHash('sha256').update(decrypted).digest('hex');
            if (doc.mime_type === 'text/plain') {
              textPreview = decrypted.toString('utf8').slice(0, 1200);
            }
          } else {
            textPreview = `${doc.title ?? 'Verified Record'} · Verbatim source: ${fact.verbatim_text}`;
          }
          sourceDetail = {
            document_id: doc.id,
            title: doc.title,
            document_date: doc.document_date,
            mime_type: doc.mime_type,
            page_num: fact.page_num,
            bbox_normalized: fact.bbox_normalized,
            model_version: doc.model_version,
            inference_backend: doc.inference_backend,
            stored_sha256: doc.content_sha256,
            decrypted_sha256: decryptedSha,
            text_preview: textPreview,
          };
        }
      } else if (fact.evidence_kind === 'SIGNED_RESOURCE' && fact.signed_resource_id) {
        const ordRes = await client.query<{
          id: string;
          rx_version: number;
          sig_algorithm: string;
          signature_ref: string;
        }>(
          `SELECT id, rx_version, sig_algorithm, signature_ref
             FROM medication_orders WHERE id = $1 AND tenant_id = $2`,
          [fact.signed_resource_id, claims.tenantId],
        );
        const ord = ordRes.rows[0];
        const sigRes = ord
          ? await client.query<{ algorithm_id: string; key_version: string; signature_b64: string }>(
              `SELECT algorithm_id, key_version, signature_b64 FROM pqc_signatures WHERE id = $1`,
              [ord.signature_ref],
            )
          : null;
        sourceDetail = {
          signed_resource_id: fact.signed_resource_id,
          signed_resource_version: fact.signed_resource_version,
          signature: sigRes?.rows[0] ?? null,
        };
      } else if (fact.evidence_kind === 'STRUCTURED_FIELD') {
        sourceDetail = {
          accession_field_path: fact.accession_field_path,
        };
      }

      return {
        fact_id: fact.id,
        evidence_kind: fact.evidence_kind,
        verbatim_text: fact.verbatim_text,
        normalized_code: fact.normalized_code,
        normalized_value: fact.normalized_value,
        ucum_unit: fact.ucum_unit,
        review_status: fact.review_status,
        source_detail: sourceDetail,
        prior_versions: priorVersions,
      };
    });

    return reply.status(200).send(evidence);
  });

  app.get('/v2/twin/salts', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const salts = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{ salt_code: string; generic_name: string; therapeutic_class: string }>(
        `SELECT salt_code, generic_name, therapeutic_class
           FROM nfi_salts_catalog
          WHERE is_active = true
          ORDER BY generic_name ASC`,
      );
      return res.rows;
    });
    return reply.status(200).send({ salts });
  });

  app.get('/v2/twin/documents', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const query = req.query as { member_id?: string };
    if (!query.member_id) {
      throw new AppError({ code: 'VALIDATION_ERROR', message: 'member_id is required' });
    }

    const documents = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: query.member_id!,
        requiredScope: 'VIEW',
        resourceType: 'CLINICAL_DOCUMENT',
        resourceId: query.member_id!,
        action: 'LIST_DOCUMENTS',
        correlationId,
      });

      const res = await client.query<{
        id: string;
        title: string | null;
        document_date: string | null;
        source_kind: string;
        mime_type: string;
        page_count: number;
        share_with_brief: boolean;
        model_version: string | null;
        inference_backend: string | null;
        content_sha256: string;
        created_at: string;
      }>(
        `SELECT id, title, document_date::text, source_kind, mime_type, page_count,
                share_with_brief, model_version, inference_backend, content_sha256, created_at
           FROM clinical_documents
          WHERE tenant_id = $1 AND member_id = $2
          ORDER BY COALESCE(document_date, created_at::date) DESC, created_at DESC`,
        [claims.tenantId, query.member_id!],
      );
      return res.rows;
    });

    return reply.status(200).send({ documents });
  });

  app.patch('/v2/twin/documents/:id', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };
    const body = UpdateDocumentSharingSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency<Record<string, unknown>>(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `PATCH_TWIN_DOC:${id}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const docRes = await client.query<{ id: string; member_id: string }>(
            `SELECT id, member_id FROM clinical_documents WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
            [id, claims.tenantId],
          );
          const doc = docRes.rows[0];
          if (!doc) {
            throw new AppError({ code: 'NOT_FOUND', message: 'Clinical document not found' });
          }

          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: doc.member_id,
            requiredScope: 'VIEW',
            resourceType: 'CLINICAL_DOCUMENT',
            resourceId: doc.id,
            action: 'UPDATE_BRIEF_SHARING',
            correlationId: headers.correlationId,
          });

          const upd = await client.query<{ id: string; share_with_brief: boolean; title: string | null }>(
            `UPDATE clinical_documents
                SET share_with_brief = $1, version = version + 1, updated_at = now()
              WHERE id = $2
              RETURNING id, share_with_brief, title`,
            [body.share_with_brief, doc.id],
          );

          return {
            status: 200,
            body: {
              document_id: upd.rows[0]!.id,
              title: upd.rows[0]!.title,
              share_with_brief: upd.rows[0]!.share_with_brief,
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.get('/v2/twin/documents/:id/download', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const { id } = req.params as { id: string };

    const downloaded = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const docRes = await client.query<{
        id: string;
        member_id: string;
        title: string | null;
        document_date: string | null;
        mime_type: string;
        object_key_enc: string;
        dek_wrapped_kms: string;
        content_sha256: string;
      }>(
        `SELECT id, member_id, title, document_date::text, mime_type, object_key_enc, dek_wrapped_kms, content_sha256
           FROM clinical_documents
          WHERE id = $1 AND tenant_id = $2`,
        [id, claims.tenantId],
      );
      const doc = docRes.rows[0];
      if (!doc) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Clinical document not found' });
      }

      // INV-08: Live grant check on every attachment download
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: doc.member_id,
        requiredScope: 'VIEW',
        resourceType: 'CLINICAL_DOCUMENT',
        resourceId: doc.id,
        action: 'DOWNLOAD',
        correlationId,
      });

      if (doc.object_key_enc.startsWith('seed://')) {
        const factRes = await client.query<{ verbatim_text: string }>(
          `SELECT verbatim_text FROM clinical_facts WHERE document_id = $1 AND tenant_id = $2 ORDER BY created_at ASC`,
          [doc.id, claims.tenantId],
        );
        const textBody = `${doc.title ?? 'Verified Record'} (${doc.document_date ?? ''})\n${factRes.rows.map((r) => `• ${r.verbatim_text}`).join('\n')}`;
        return {
          document_id: doc.id,
          title: doc.title,
          document_date: doc.document_date,
          mime_type: 'text/plain',
          content_sha256: doc.content_sha256,
          verified_sha256: doc.content_sha256,
          content_base64: Buffer.from(textBody, 'utf8').toString('base64'),
          text_preview: textBody,
        };
      }

      const aad = `doc:${claims.tenantId}:${doc.member_id}:${doc.id}`;
      const dek = await services.pqc.unwrapRecordDEK(doc.dek_wrapped_kms, aad);
      const encrypted = await services.storage.getEncryptedClinicalObject(doc.object_key_enc);
      const decrypted = decryptWithRecordDEK(encrypted, dek, aad);

      return {
        document_id: doc.id,
        title: doc.title,
        document_date: doc.document_date,
        mime_type: doc.mime_type,
        content_sha256: doc.content_sha256,
        verified_sha256: createHash('sha256').update(decrypted).digest('hex'),
        content_base64: decrypted.toString('base64'),
        text_preview: doc.mime_type === 'text/plain' ? decrypted.toString('utf8') : null,
      };
    });

    return reply.status(200).send(downloaded);
  });

  app.get('/v2/twin/flags', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const query = req.query as { member_id?: string };
    if (!query.member_id) {
      throw new AppError({ code: 'VALIDATION_ERROR', message: 'member_id is required' });
    }

    const flags = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: query.member_id!,
        requiredScope: 'VIEW',
        resourceType: 'CLINICAL_FACT',
        resourceId: query.member_id!,
        action: 'LIST_CAREGIVER_FLAGS',
        correlationId,
      });

      const res = await client.query<{
        id: string;
        flag_kind: string;
        nfi_salt_code: string | null;
        summary: string;
        status: string;
        created_by_user_id: string;
        created_at: string;
      }>(
        `SELECT id, flag_kind, nfi_salt_code, summary, status, created_by_user_id, created_at
           FROM caregiver_review_flags
          WHERE tenant_id = $1 AND member_id = $2
          ORDER BY created_at DESC`,
        [claims.tenantId, query.member_id!],
      );
      return res.rows;
    });

    return reply.status(200).send({ flags });
  });

  app.post('/v2/twin/flags', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateCaregiverFlagSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency<Record<string, unknown>>(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_CAREGIVER_FLAG',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: body.member_id,
            requiredScope: 'VIEW',
            resourceType: 'CLINICAL_FACT',
            resourceId: body.member_id,
            action: 'CREATE_CAREGIVER_FLAG',
            correlationId: headers.correlationId,
          });

          const flagId = randomUUID();
          await client.query(
            `INSERT INTO caregiver_review_flags
              (id, tenant_id, member_id, created_by_user_id, flag_kind, nfi_salt_code, summary, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'OPEN')`,
            [flagId, claims.tenantId, body.member_id, claims.sub, body.flag_kind, body.nfi_salt_code ?? null, body.summary],
          );

          return {
            status: 201,
            body: {
              flag_id: flagId,
              member_id: body.member_id,
              flag_kind: body.flag_kind,
              nfi_salt_code: body.nfi_salt_code ?? null,
              summary: body.summary,
              status: 'OPEN',
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.get('/v2/twin/doctor-brief', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const query = DoctorBriefQuerySchema.parse(req.query);

    const snapshot = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return buildMemberClinicalSnapshot(client, {
        claims,
        memberId: query.member_id,
        correlationId,
        resourceType: 'CLINICAL_DOCUMENT',
      });
    });

    const synthesisInput = buildDoctorSynthesisInput(snapshot, query.specialty);
    const brief = services.edgeAi.synthesizeDoctorBrief
      ? await services.edgeAi.synthesizeDoctorBrief(synthesisInput)
      : {
          modelVersion: 'deterministic-brief-v1',
          inferenceBackend: 'deterministic',
          specialty: query.specialty,
          synthesisSummary: `${snapshot.member.fullName}: ${snapshot.activeOrders.length} active prescriptions, ${snapshot.duplicateSaltAlerts.length} duplicate-salt collisions, ${snapshot.biomarkerDeltas.filter((b) => b.isDrifting).length} drifting biomarkers.`,
          criticalWarnings: snapshot.member.allergies.map((a) => `ALLERGY ALERT: ${a}`),
          prioritizedMedications: snapshot.activeOrders.map((o) => ({
            salt: `${o.brandName} (${o.nfiSaltCode}) · ${o.strength}`,
            detail: `${o.frequencyCode} · ${o.mealTiming}`,
            riskTag: null,
            docRef: `ORD-${o.orderId.slice(0, 8)}`,
          })),
          clinicalQuestions: [],
          disclaimer: 'Grounded in verified records.',
        };

    return reply.status(200).send({
      member: snapshot.member,
      grant_id: snapshot.grantId,
      specialty: query.specialty,
      brief,
      biomarker_deltas: snapshot.biomarkerDeltas,
      duplicate_salt_alerts: snapshot.duplicateSaltAlerts,
      caregiver_flags: snapshot.caregiverFlags,
      shared_documents: snapshot.sharedDocuments,
      amber_count: snapshot.amberCount,
      verified_facts: snapshot.facts.slice(0, 30),
    });
  });

  app.get('/v2/twin/patient-brief', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const query = PatientBriefQuerySchema.parse(req.query);

    const snapshot = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return buildMemberClinicalSnapshot(client, {
        claims,
        memberId: query.member_id,
        correlationId,
        resourceType: 'CLINICAL_DOCUMENT',
      });
    });

    const synthesisInput = buildPatientSynthesisInput(snapshot, query.locale);
    const brief = services.edgeAi.synthesizePatientBrief
      ? await services.edgeAi.synthesizePatientBrief(synthesisInput)
      : {
          modelVersion: 'deterministic-brief-v1',
          inferenceBackend: 'deterministic',
          locale: query.locale,
          plainSummary: `${snapshot.member.fullName}: ${snapshot.pillboxToday.taken}/${snapshot.pillboxToday.total} doses taken today.`,
          medicationInstructions: snapshot.activeOrders.map((o) => ({
            title: `${o.brandName} (${o.strength})`,
            instruction: `Take at ${o.scheduleTimes.join(' & ')} (${o.mealTiming})`,
            docRef: o.orderId.slice(0, 8),
          })),
          driftPrompts: [],
          caregiverNotice: null,
          disclaimer: 'Grounded in verified prescriptions and labs.',
        };

    return reply.status(200).send({
      member: snapshot.member,
      locale: query.locale,
      brief,
      pillbox_today: snapshot.pillboxToday,
      biomarker_deltas: snapshot.biomarkerDeltas,
      duplicate_salt_alerts: snapshot.duplicateSaltAlerts,
      caregiver_flags: snapshot.caregiverFlags,
      refill_summaries: snapshot.refillSummaries,
      amber_count: snapshot.amberCount,
    });
  });
}
