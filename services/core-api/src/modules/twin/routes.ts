import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  AppError,
  PatchTwinFactSchema,
  UploadTwinDocumentSchema,
  type EdgeExtractionItem,
} from '@aarogyatwin/contracts';
import { decryptWithRecordDEK, encryptWithRecordDEK } from '@aarogyatwin/adapters';
import { withTenantTx } from '@aarogyatwin/db';
import type { PoolClient } from 'pg';
import type { CoreApiServices } from '../../context.js';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseCorrelationAndTenant, parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';
import { appendOutboxEvent } from '../../middleware/audit.js';

function hasAmbiguousDecimal(item: EdgeExtractionItem): boolean {
  const candidates = [item.doseValue, item.strength, item.verbatimText].filter(Boolean) as string[];
  for (const text of candidates) {
    // Detect trailing/leading bare dots like ".5", "5.", spaced decimals "5 . 0", or comma decimals "2,5"
    if (/(^|\s)\.\d|\d\.(\s|$)|\d\s+\.\s*\d|\d,\d/.test(text)) {
      return true;
    }
  }
  return false;
}

async function evaluateSafetyGate(
  client: PoolClient,
  item: EdgeExtractionItem,
): Promise<{ reviewStatus: 'AUTO_VERIFIED' | 'AMBER_REVIEW'; nullReason: string | null }> {
  if (item.nullReason) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: item.nullReason };
  }
  if (item.confidence < 0.85) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'LOW_CONFIDENCE' };
  }
  if (hasAmbiguousDecimal(item)) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'AMBIGUOUS_DECIMAL' };
  }
  if (!item.strength || !item.doseValue || !item.doseUnit) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'MISSING_DOSE_STRENGTH' };
  }
  if (!item.candidateSalt) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'UNMAPPED_NFI_SALT' };
  }

  const saltRes = await client.query<{ salt_code: string }>(
    `SELECT salt_code FROM nfi_salts_catalog WHERE salt_code = $1 AND is_active = true`,
    [item.candidateSalt],
  );
  if ((saltRes.rowCount ?? 0) === 0) {
    // INV-07 / AC-04: Unmapped NFI-2026 salt MUST enter AMBER_REVIEW even at 0.99 confidence
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'UNMAPPED_NFI_SALT' };
  }

  return { reviewStatus: 'AUTO_VERIFIED', nullReason: null };
}

export function registerTwinRoutes(app: FastifyInstance, services: CoreApiServices): void {
  app.post('/v2/twin/documents', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = UploadTwinDocumentSchema.parse(req.body);

    if (claims.tenantId !== headers.tenantId) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Tenant mismatch' });
    }

    const result = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency<Record<string, unknown>>(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'UPLOAD_TWIN_DOCUMENT',
          idempotencyKey: headers.idempotencyKey,
          requestBody: { member_id: body.member_id, sha: createHash('sha256').update(body.content_base64).digest('hex') },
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

          const rawBytes = Buffer.from(body.content_base64, 'base64');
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

          await client.query(
            `INSERT INTO clinical_documents
              (id, tenant_id, member_id, content_sha256, mime_type, object_key_enc, dek_wrapped_kms, page_count, source_kind, receipt_events)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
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
              JSON.stringify(initialReceipt),
            ],
          );

          const inferred = await services.edgeAi.extractDocument({
            documentId,
            mimeType: body.mime_type,
            bytes: new Uint8Array(rawBytes),
          });

          const createdFacts: Array<{
            fact_id: string;
            review_status: string;
            null_reason: string | null;
            evidence_kind: string;
          }> = [];

          for (const item of inferred.extractions) {
            const gate = await evaluateSafetyGate(client, item);
            const factId = randomUUID();
            const normalizedVal = item.doseValue && item.doseUnit ? `${item.doseValue} ${item.doseUnit}` : null;

            await client.query(
              `INSERT INTO clinical_facts
                (id, tenant_id, member_id, fact_type, evidence_kind, document_id, page_num, bbox_normalized,
                 verbatim_text, normalized_code, normalized_value, ucum_unit, confidence, null_reason, review_status)
               VALUES ($1, $2, $3, 'MEDICATION', 'DOCUMENT_BOX', $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13)`,
              [
                factId,
                claims.tenantId,
                body.member_id,
                documentId,
                item.pageNum,
                JSON.stringify(item.bbox),
                item.verbatimText,
                item.candidateSalt ?? null,
                normalizedVal,
                item.doseUnit ?? null,
                item.confidence,
                gate.nullReason,
                gate.reviewStatus,
              ],
            );

            createdFacts.push({
              fact_id: factId,
              review_status: gate.reviewStatus,
              null_reason: gate.nullReason,
              evidence_kind: 'DOCUMENT_BOX',
            });
          }

          return {
            status: 201,
            body: {
              document_id: documentId,
              deduplicated: false,
              receipt_count: 1,
              model_version: inferred.modelVersion,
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
        created_at: string;
      }>(
        `SELECT id, fact_type, evidence_kind, document_id, page_num, bbox_normalized,
                signed_resource_id, signed_resource_version, accession_field_path,
                verbatim_text, normalized_code, normalized_value, ucum_unit,
                confidence::text, null_reason, review_status, supersedes_fact_id, created_at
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

          if (body.action === 'CORRECT') {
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

            const newFactId = randomUUID();
            const newValue =
              body.normalized_value ??
              (body.dose_value && body.dose_unit ? `${body.dose_value} ${body.dose_unit}` : orig.normalized_value);

            await client.query(
              `INSERT INTO clinical_facts
                (id, tenant_id, member_id, fact_type, evidence_kind, document_id, page_num, bbox_normalized,
                 signed_resource_id, signed_resource_version, accession_field_path,
                 verbatim_text, normalized_code, normalized_value, ucum_unit, confidence, null_reason, review_status, reviewer_id, supersedes_fact_id)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14, $15, $16, NULL, 'VERIFIED', $17, $18)`,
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
            await client.query(
              `UPDATE clinical_facts SET review_status = 'VERIFIED', reviewer_id = $1, version = version + 1 WHERE id = $2`,
              [claims.sub, id],
            );
            targetStatus = 'VERIFIED';
          }

          let activatedOrderId: string | null = null;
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

            await client.query(
              `INSERT INTO medication_orders
                (id, tenant_id, member_id, nfi_salt_code, brand_name, strength, form, dose_value, dose_unit, route,
                 frequency_code, meal_timing, schedule_times, schedule_timezone, active_start, is_prn, status, sig_algorithm, signature_ref)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, CURRENT_DATE, false, 'ACTIVE', $15, $16)`,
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
                body.schedule_times ?? ['08:00'],
                body.schedule_timezone ?? 'Asia/Kolkata',
                sig.algorithm,
                sigId,
              ],
            );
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
          mime_type: string;
          object_key_enc: string;
          dek_wrapped_kms: string;
        }>(
          `SELECT id, mime_type, object_key_enc, dek_wrapped_kms
             FROM clinical_documents WHERE id = $1 AND tenant_id = $2`,
          [fact.document_id, claims.tenantId],
        );
        const doc = docRes.rows[0];
        if (doc) {
          const aad = `doc:${claims.tenantId}:${fact.member_id}:${doc.id}`;
          const dek = await services.pqc.unwrapRecordDEK(doc.dek_wrapped_kms, aad);
          const encrypted = await services.storage.getEncryptedClinicalObject(doc.object_key_enc);
          const decrypted = decryptWithRecordDEK(encrypted, dek, aad);
          sourceDetail = {
            document_id: doc.id,
            mime_type: doc.mime_type,
            page_num: fact.page_num,
            bbox_normalized: fact.bbox_normalized,
            decrypted_sha256: createHash('sha256').update(decrypted).digest('hex'),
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
}
