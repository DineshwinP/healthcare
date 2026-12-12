import type { FastifyInstance } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import {
  AppError,
  CreateProviderListingSchema,
  CreateSignedErxSchema,
  PatchProviderListingSchema,
  PharmacyBulkImportSchema,
  calculatePricingMinor,
} from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import type { CoreApiServices } from '../../context.js';
import { extractAuthClaims } from '../../middleware/auth.js';
import { parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';
import { appendOutboxEvent, recordWormIctAudit } from '../../middleware/audit.js';

export function registerProviderRoutes(app: FastifyInstance, services: CoreApiServices): void {
  app.post('/v2/provider/listings', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateProviderListingSchema.parse(req.body);

    if (!claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Verified TOTP MFA required for provider operations' });
    }

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_LISTING',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const listingId = randomUUID();
          await client.query(
            `INSERT INTO provider_listings (id, tenant_id, facility_id, listing_type, status, published_version, payload_jsonb)
             VALUES ($1, $2, $3, $4, 'DRAFT', 0, $5::jsonb)`,
            [listingId, claims.tenantId, body.facility_id, body.listing_type, JSON.stringify(body.payload)],
          );
          return {
            status: 201,
            body: { listing_id: listingId, status: 'DRAFT', version: 1, published_version: 0 },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.patch('/v2/provider/listings/:id', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };
    const body = PatchProviderListingSchema.parse(req.body);
    const ifMatchRaw = req.headers['if-match'];
    const expectedVersion = typeof ifMatchRaw === 'string' ? Number.parseInt(ifMatchRaw.replace(/"/g, ''), 10) : NaN;

    if (!Number.isInteger(expectedVersion) || expectedVersion <= 0) {
      throw new AppError({ code: 'VALIDATION_ERROR', message: 'Valid numeric If-Match header is required' });
    }

    const updated = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const curRes = await client.query<{
        id: string;
        version: number;
        status: string;
        facility_id: string;
        listing_type: string;
        published_version: number;
      }>(
        `SELECT id, version, status, facility_id, listing_type, published_version
           FROM provider_listings WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [id, claims.tenantId],
      );
      const cur = curRes.rows[0];
      if (!cur) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Listing not found' });
      }
      if (cur.version !== expectedVersion) {
        throw new AppError({
          code: 'VERSION_CONFLICT',
          message: 'Stale listing version',
          currentVersion: cur.version,
        });
      }

      // Editing a PUBLISHED listing resets working state to DRAFT while preserving published_version
      const nextStatus = cur.status === 'PUBLISHED' ? 'DRAFT' : cur.status;
      const upd = await client.query<{ version: number; status: string }>(
        `UPDATE provider_listings
            SET payload_jsonb = $1::jsonb,
                status = $2,
                version = version + 1
          WHERE id = $3
          RETURNING version, status`,
        [JSON.stringify(body.payload), nextStatus, id],
      );

      return {
        listing_id: id,
        version: upd.rows[0]?.version,
        status: upd.rows[0]?.status,
        published_version: cur.published_version,
      };
    });

    return reply.status(200).send(updated);
  });

  app.post('/v2/provider/listings/:id/validate', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { id } = req.params as { id: string };

    const validated = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        payload_jsonb: Record<string, unknown>;
        status: string;
        version: number;
      }>(`SELECT id, payload_jsonb, status, version FROM provider_listings WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [
        id,
        claims.tenantId,
      ]);
      const row = res.rows[0];
      if (!row) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Listing not found' });
      }

      const p = row.payload_jsonb;
      const feeMinor = typeof p.fee_minor === 'number' ? p.fee_minor : typeof p.sale_price_minor === 'number' ? p.sale_price_minor : null;
      const mrpMinor = typeof p.mrp_minor === 'number' ? p.mrp_minor : null;

      if (feeMinor === null || feeMinor < 0) {
        await client.query(`UPDATE provider_listings SET status = 'DRAFT', version = version + 1 WHERE id = $1`, [id]);
        throw new AppError({
          code: 'DOMAIN_RULE_VIOLATION',
          message: 'Listing price/fee must be non-negative',
          fieldErrors: [{ field: 'fee_minor', rule_id: 'PRICE_NON_NEGATIVE', message: 'Price required and >= 0' }],
        });
      }
      if (mrpMinor !== null && feeMinor > mrpMinor) {
        await client.query(`UPDATE provider_listings SET status = 'DRAFT', version = version + 1 WHERE id = $1`, [id]);
        throw new AppError({
          code: 'PHARM_CAP_EXCEEDED',
          message: 'Sale price exceeds MRP ceiling',
          fieldErrors: [{ field: 'sale_price_minor', rule_id: 'PHARM_CAP_EXCEEDED', message: 'Exceeds MRP' }],
        });
      }

      const upd = await client.query<{ version: number }>(
        `UPDATE provider_listings SET status = 'VALIDATED', version = version + 1 WHERE id = $1 RETURNING version`,
        [id],
      );
      return { listing_id: id, status: 'VALIDATED', version: upd.rows[0]?.version };
    });

    return reply.status(200).send(validated);
  });

  app.post('/v2/provider/listings/:id/publish', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };

    if (!claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'MFA verification required' });
    }

    const published = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `PUBLISH_LISTING:${id}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: { listing_id: id },
        },
        async () => {
          const res = await client.query<{
            id: string;
            facility_id: string;
            status: string;
            published_version: number;
            payload_jsonb: Record<string, unknown>;
            kyc_status: string;
            license_expires_at: string;
          }>(
            `SELECT pl.id, pl.facility_id, pl.status, pl.published_version, pl.payload_jsonb,
                    pf.kyc_status, pf.license_expires_at
               FROM provider_listings pl
               JOIN provider_facilities pf ON pf.id = pl.facility_id
              WHERE pl.id = $1 AND pl.tenant_id = $2
              FOR UPDATE OF pl`,
            [id, claims.tenantId],
          );

          const row = res.rows[0];
          if (!row) {
            throw new AppError({ code: 'NOT_FOUND', message: 'Listing not found' });
          }
          if (row.kyc_status !== 'VERIFIED' || new Date(row.license_expires_at).getTime() <= Date.now()) {
            throw new AppError({
              code: 'FORBIDDEN',
              message: 'Facility KYC must be VERIFIED with an unexpired license before publishing',
            });
          }
          if (row.status !== 'VALIDATED') {
            throw new AppError({
              code: 'DOMAIN_RULE_VIOLATION',
              message: 'Listing must be VALIDATED before publishing',
            });
          }

          const nextPublishedVersion = row.published_version + 1;
          const upd = await client.query<{ version: number }>(
            `UPDATE provider_listings
                SET status = 'PUBLISHED',
                    published_version = $1,
                    version = version + 1
              WHERE id = $2
              RETURNING version`,
            [nextPublishedVersion, id],
          );

          const digest = createHash('sha256').update(JSON.stringify(row.payload_jsonb)).digest('hex');
          await client.query(
            `INSERT INTO provider_publish_audit_logs
              (tenant_id, listing_id, listing_version, previous_version, operator_id, changed_fields_jsonb, rule_set_version, digest_sha256, reason)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'GST_2026_V1', $7, 'PUBLISH')`,
            [
              claims.tenantId,
              id,
              nextPublishedVersion,
              row.published_version,
              claims.sub,
              JSON.stringify(row.payload_jsonb),
              digest,
            ],
          );

          await appendOutboxEvent(client, {
            tenantId: claims.tenantId,
            aggregateId: id,
            topic: 'provider.listing.published.v1',
            sequence: nextPublishedVersion,
            payloadRef: id,
            correlationId: headers.correlationId,
          });
          await appendOutboxEvent(client, {
            tenantId: claims.tenantId,
            aggregateId: id,
            topic: 'provider.tariff.changed.v1',
            sequence: nextPublishedVersion,
            payloadRef: id,
            correlationId: headers.correlationId,
          });

          return {
            status: 200,
            body: {
              listing_id: id,
              status: 'PUBLISHED',
              published_version: nextPublishedVersion,
              version: upd.rows[0]?.version,
            },
          };
        },
      );
    });

    return reply.status(published.status).send(published.body);
  });

  app.post('/v2/provider/listings/:id/suspend', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };

    if (!claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'MFA verification required' });
    }

    const suspended = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const upd = await client.query<{ id: string; published_version: number }>(
        `UPDATE provider_listings
            SET status = 'SUSPENDED',
                version = version + 1
          WHERE id = $1 AND tenant_id = $2
          RETURNING id, published_version`,
        [id, claims.tenantId],
      );
      if ((upd.rowCount ?? 0) === 0) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Listing not found' });
      }
      await appendOutboxEvent(client, {
        tenantId: claims.tenantId,
        aggregateId: id,
        topic: 'provider.listing.suspended.v1',
        sequence: upd.rows[0]?.published_version ?? 1,
        payloadRef: id,
        correlationId: headers.correlationId,
      });
      return { listing_id: id, status: 'SUSPENDED' };
    });

    return reply.status(200).send(suspended);
  });

  app.delete('/v2/provider/listings/:id', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };

    const archived = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const upd = await client.query<{ id: string }>(
        `UPDATE provider_listings SET status = 'ARCHIVED', version = version + 1 WHERE id = $1 AND tenant_id = $2 RETURNING id`,
        [id, claims.tenantId],
      );
      if ((upd.rowCount ?? 0) === 0) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Listing not found' });
      }
      await appendOutboxEvent(client, {
        tenantId: claims.tenantId,
        aggregateId: id,
        topic: 'provider.listing.suspended.v1',
        payloadRef: id,
        correlationId: headers.correlationId,
      });
      return { listing_id: id, status: 'ARCHIVED' };
    });

    return reply.status(200).send(archived);
  });

  /**
   * Non-emergency ML-DSA-65 signed e-Rx creation & atomic rx.superseded.v1 correction/escalation (INV-06, AC-01)
   */
  app.post('/v2/encounters/:id/erx', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id: encounterId } = req.params as { id: string };
    const body = CreateSignedErxSchema.parse(req.body);

    if (claims.role !== 'CLINICIAN' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Verified clinician with TOTP MFA required' });
    }
    if (body.is_emergency_loop_4b) {
      throw new AppError({
        code: 'FORBIDDEN',
        message: 'Prescribing is hard-disabled during Loop 4B emergency triage',
      });
    }

    const res = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `SIGN_ERX:${encounterId}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const saltCheck = await client.query(
            `SELECT salt_code FROM nfi_salts_catalog WHERE salt_code = $1 AND is_active = true`,
            [body.nfi_salt_code],
          );
          if ((saltCheck.rowCount ?? 0) === 0) {
            throw new AppError({
              code: 'DOMAIN_RULE_VIOLATION',
              message: `Unknown NFI-2026 salt code: ${body.nfi_salt_code}`,
            });
          }

          let nextRxVersion = 1;
          const frozenLines: Array<{
            order_line_id: string;
            order_id: string;
            unfulfilled_units: number;
            refund_minor: string;
            refund_id: string | null;
          }> = [];

          if (body.supersedes_order_id) {
            const prevRes = await client.query<{
              id: string;
              rx_version: number;
              status: string;
            }>(
              `SELECT id, rx_version, status
                 FROM medication_orders
                WHERE id = $1 AND tenant_id = $2 AND member_id = $3
                FOR UPDATE`,
              [body.supersedes_order_id, claims.tenantId, body.member_id],
            );
            const prev = prevRes.rows[0];
            if (!prev) {
              throw new AppError({ code: 'NOT_FOUND', message: 'Superseded medication order not found' });
            }
            nextRxVersion = prev.rx_version + 1;

            await client.query(
              `UPDATE medication_orders SET status = 'SUPERSEDED', version = version + 1 WHERE id = $1`,
              [prev.id],
            );

            // Cancel future unresolved pillbox occurrences on superseded Rx
            await client.query(
              `DELETE FROM dose_occurrences
                WHERE medication_order_id = $1
                  AND tenant_id = $2
                  AND status = 'SCHEDULED'
                  AND scheduled_at > now()`,
              [prev.id, claims.tenantId],
            );

            // Freeze unfulfilled pharmacy order lines bound to the superseded (order_id, rx_version)
            const boundLines = await client.query<{
              line_id: string;
              order_id: string;
              inventory_item_id: string;
              qty_units: number;
              dispensed_units: number;
              line_total_minor: string;
              order_status: string;
              payment_intent_id: string | null;
              superseded_frozen: boolean;
            }>(
              `SELECT pol.id AS line_id, pol.order_id, pol.inventory_item_id, pol.qty_units, pol.dispensed_units,
                      pol.line_total_minor::text, po.status AS order_status, po.payment_intent_id, pol.superseded_frozen
                 FROM pharmacy_order_lines pol
                 JOIN pharmacy_orders po ON po.id = pol.order_id
                WHERE pol.medication_order_id = $1
                  AND pol.bound_rx_version = $2
                  AND pol.tenant_id = $3
                FOR UPDATE OF pol, po`,
              [prev.id, prev.rx_version, claims.tenantId],
            );

            for (const line of boundLines.rows) {
              const unfulfilled = line.qty_units - line.dispensed_units;
              if (unfulfilled <= 0 || line.superseded_frozen) {
                continue;
              }

              await client.query(
                `UPDATE pharmacy_order_lines
                    SET superseded_frozen = true,
                        escalation_due_at = now() + INTERVAL '5 minutes',
                        version = version + 1
                  WHERE id = $1`,
                [line.line_id],
              );

              // Release unfulfilled reserved inventory
              await client.query(
                `UPDATE pharmacy_inventory_items
                    SET reserved = GREATEST(0, reserved - $1),
                        version = version + 1
                  WHERE id = $2`,
                [unfulfilled, line.inventory_item_id],
              );

              const lineTotalMinor = BigInt(line.line_total_minor);
              const refundMinor = (lineTotalMinor * BigInt(unfulfilled)) / BigInt(line.qty_units);
              let refundId: string | null = null;

              const paidStatuses = new Set(['PAID', 'PHARMACIST_REVIEW', 'ACCEPTED', 'DISPATCHED']);
              if (paidStatuses.has(line.order_status) && refundMinor > 0n) {
                const gatewayRefundIdem = `rx_superseded_${line.line_id}`;
                const gatewayEventKey = `refund_rx_${line.line_id}`;

                const existingRefund = await client.query(
                  `SELECT id FROM finance_ledger_entries WHERE gateway_event_id = $1`,
                  [gatewayEventKey],
                );

                if ((existingRefund.rowCount ?? 0) === 0) {
                  const gwResp = await services.payments.initiateRefund({
                    gatewayPaymentId: line.payment_intent_id ?? `pi_fallback_${line.order_id}`,
                    amountMinor: refundMinor,
                    idempotencyKey: gatewayRefundIdem,
                    reason: 'RX_SUPERSEDED_UNFULFILLED_UNITS',
                  });
                  refundId = gwResp.refundId;

                  await client.query(
                    `INSERT INTO finance_ledger_entries
                      (id, tenant_id, gateway_event_id, order_id, debit_account, credit_account, amount_minor)
                     VALUES ($1, $2, $3, $4, 'customer_order_liability', 'refund_payable', $5)`,
                    [randomUUID(), claims.tenantId, gatewayEventKey, line.order_id, refundMinor.toString()],
                  );

                  if (line.dispensed_units === 0) {
                    await client.query(
                      `UPDATE pharmacy_orders SET status = 'REFUNDED', version = version + 1 WHERE id = $1`,
                      [line.order_id],
                    );
                  }
                }
              }

              frozenLines.push({
                order_line_id: line.line_id,
                order_id: line.order_id,
                unfulfilled_units: unfulfilled,
                refund_minor: refundMinor.toString(),
                refund_id: refundId,
              });
            }

            await appendOutboxEvent(client, {
              tenantId: claims.tenantId,
              aggregateId: prev.id,
              topic: 'rx.superseded.v1',
              sequence: nextRxVersion,
              payloadRef: prev.id,
              correlationId: headers.correlationId,
            });
          }

          const orderId = randomUUID();
          const canonicalDigest = createHash('sha256')
            .update(
              JSON.stringify({
                order_id: orderId,
                encounter_id: encounterId,
                member_id: body.member_id,
                rx_version: nextRxVersion,
                nfi_salt_code: body.nfi_salt_code,
                strength: body.strength,
                dose_value: body.dose_value,
              }),
            )
            .digest();

          const sig = await services.pqc.signTx(new Uint8Array(canonicalDigest));
          const sigId = randomUUID();
          await client.query(
            `INSERT INTO pqc_signatures (id, tenant_id, payload_kind, resource_id, algorithm_id, key_version, digest_sha256, signature_b64)
             VALUES ($1, $2, 'SIGNED_ERX', $3, $4, $5, $6, $7)`,
            [sigId, claims.tenantId, orderId, sig.algorithm, sig.keyVersion, canonicalDigest.toString('hex'), sig.signatureB64],
          );

          await client.query(
            `INSERT INTO medication_orders
              (id, tenant_id, member_id, rx_version, practitioner_role_id, encounter_id, nfi_salt_code, brand_name, strength, form,
               dose_value, dose_unit, route, frequency_code, meal_timing, schedule_times, schedule_timezone, active_start, active_end,
               is_prn, status, supersedes_order_id, sig_algorithm, signature_ref)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18::date, $19::date, $20, 'ACTIVE', $21, $22, $23)`,
            [
              orderId,
              claims.tenantId,
              body.member_id,
              nextRxVersion,
              body.practitioner_role_id,
              encounterId,
              body.nfi_salt_code,
              body.brand_name,
              body.strength,
              body.form,
              body.dose_value,
              body.dose_unit,
              body.route,
              body.frequency_code,
              body.meal_timing,
              body.schedule_times,
              body.schedule_timezone,
              body.active_start,
              body.active_end ?? null,
              body.is_prn,
              body.supersedes_order_id ?? null,
              sig.algorithm,
              sigId,
            ],
          );

          // Record SIGNED_RESOURCE provenance clinical fact
          await client.query(
            `INSERT INTO clinical_facts
              (id, tenant_id, member_id, fact_type, evidence_kind, signed_resource_id, signed_resource_version,
               verbatim_text, normalized_code, normalized_value, ucum_unit, review_status, reviewer_id)
             VALUES ($1, $2, $3, 'MEDICATION', 'SIGNED_RESOURCE', $4, $5, $6, $7, $8, $9, 'VERIFIED', $10)`,
            [
              randomUUID(),
              claims.tenantId,
              body.member_id,
              orderId,
              nextRxVersion,
              `${body.brand_name} ${body.strength} ${body.frequency_code}`,
              body.nfi_salt_code,
              `${body.dose_value} ${body.dose_unit}`,
              body.dose_unit,
              claims.sub,
            ],
          );

          // Generate initial scheduled pillbox occurrence (+2 hours) for active non-PRN orders
          if (!body.is_prn) {
            await client.query(
              `INSERT INTO dose_occurrences (id, tenant_id, medication_order_id, member_id, scheduled_at, effective_grace_at, status)
               VALUES ($1, $2, $3, $4, now() + INTERVAL '2 hours', now() + INTERVAL '3 hours', 'SCHEDULED')`,
              [randomUUID(), claims.tenantId, orderId, body.member_id],
            );
          }

          await recordWormIctAudit(client, services.storage, {
            tenantId: claims.tenantId,
            correlationId: headers.correlationId,
            actorId: claims.sub,
            action: 'ERX_SIGNED',
            outcome: 'ALLOW',
            metadata: { medication_order_id: orderId, rx_version: nextRxVersion },
          });

          return {
            status: 201,
            body: {
              medication_order_id: orderId,
              rx_version: nextRxVersion,
              algorithm_id: sig.algorithm,
              key_version: sig.keyVersion,
              signature_ref: sigId,
              frozen_superseded_lines: frozenLines,
            },
          };
        },
      );
    });

    return reply.status(res.status).send(res.body);
  });

  app.post('/v2/pharmacy/import', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = PharmacyBulkImportSchema.parse(req.body);

    if (claims.role !== 'PHARMACIST' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Verified pharmacist with TOTP MFA required' });
    }

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const errors: Array<{ field: string; rule_id: string; message: string }> = [];

      for (let idx = 0; idx < body.rows.length; idx += 1) {
        const row = body.rows[idx]!;
        try {
          calculatePricingMinor({
            grossUnitPriceMinor: BigInt(row.sale_price_minor),
            quantity: 1,
            discountMinor: BigInt(row.discount_minor),
            gstRatePercent: 0,
            taxInclusive: true,
            packEquivalentMrpMinor: BigInt(row.mrp_minor),
          });
        } catch {
          errors.push({
            field: `rows[${idx}].sale_price_minor`,
            rule_id: 'PHARM_CAP_EXCEEDED',
            message: 'Sale price exceeds MRP',
          });
        }

        if (new Date(`${row.expiry_date}T00:00:00Z`).getTime() <= Date.now()) {
          errors.push({
            field: `rows[${idx}].expiry_date`,
            rule_id: 'EXPIRED_LOT',
            message: 'Cannot import expired batch',
          });
        }

        const saltOk = await client.query(`SELECT salt_code FROM nfi_salts_catalog WHERE salt_code = $1`, [
          row.nfi_salt_code,
        ]);
        if ((saltOk.rowCount ?? 0) === 0) {
          errors.push({
            field: `rows[${idx}].nfi_salt_code`,
            rule_id: 'UNMAPPED_NFI_SALT',
            message: `Unknown NFI-2026 salt ${row.nfi_salt_code}`,
          });
        }
      }

      if (errors.length > 0) {
        throw new AppError({
          code: 'DOMAIN_RULE_VIOLATION',
          message: 'Atomic pharmacy import rejected due to row validation errors',
          fieldErrors: errors,
        });
      }

      if (!body.commit) {
        return { staged_count: body.rows.length, committed: false };
      }

      for (const row of body.rows) {
        await client.query(
          `INSERT INTO pharmacy_inventory_items
            (tenant_id, facility_id, sku, batch_no, manufacturer, brand_name, nfi_salt_code, strength, form,
             units_per_pack, loose_sale_allowed, expiry_date, schedule_class, on_hand, mrp_minor, sale_price_minor,
             discount_minor, hsn_code, gst_rule_version, delivery_radius_m, is_24x7_icu, last_stock_sync_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::date, $13, $14, $15, $16, $17, $18, $19, $20, $21, now())
           ON CONFLICT (facility_id, sku, batch_no) DO UPDATE SET
             on_hand = EXCLUDED.on_hand,
             mrp_minor = EXCLUDED.mrp_minor,
             sale_price_minor = EXCLUDED.sale_price_minor,
             last_stock_sync_at = now(),
             version = pharmacy_inventory_items.version + 1`,
          [
            claims.tenantId,
            body.facility_id,
            row.sku,
            row.batch_no,
            row.manufacturer,
            row.brand_name,
            row.nfi_salt_code,
            row.strength,
            row.form,
            row.units_per_pack,
            row.loose_sale_allowed,
            row.expiry_date,
            row.schedule_class,
            row.on_hand,
            row.mrp_minor,
            row.sale_price_minor,
            row.discount_minor,
            row.hsn_code,
            row.gst_rule_version,
            row.delivery_radius_m,
            row.is_24x7_icu,
          ],
        );
      }

      await appendOutboxEvent(client, {
        tenantId: claims.tenantId,
        aggregateId: body.facility_id,
        topic: 'inventory.changed.v1',
        payloadRef: body.facility_id,
        correlationId: headers.correlationId,
      });

      return { staged_count: body.rows.length, committed: true };
    });

    return reply.status(200).send(out);
  });

  app.get('/v2/provider/listings', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const listings = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        facility_id: string;
        listing_type: string;
        status: string;
        version: number;
        published_version: number;
        payload_jsonb: unknown;
      }>(
        `SELECT id, facility_id, listing_type, status, version, published_version, payload_jsonb
           FROM provider_listings WHERE tenant_id = $1 ORDER BY updated_at DESC LIMIT 50`,
        [claims.tenantId],
      );
      return res.rows;
    });
    return reply.status(200).send({ listings });
  });
}
