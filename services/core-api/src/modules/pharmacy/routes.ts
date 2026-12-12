import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {
  AppError,
  PharmacyDispenseSchema,
  PharmacyPosReconcileSchema,
} from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import type { PoolClient } from 'pg';
import { extractAuthClaims } from '../../middleware/auth.js';
import { parseCorrelationAndTenant, parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';
import { appendOutboxEvent } from '../../middleware/audit.js';

async function assertValidPharmacistLicense(client: PoolClient, facilityId: string): Promise<void> {
  const res = await client.query<{ kyc_status: string; license_expires_at: string }>(
    `SELECT kyc_status, license_expires_at FROM provider_facilities WHERE id = $1`,
    [facilityId],
  );
  const fac = res.rows[0];
  if (!fac || fac.kyc_status !== 'VERIFIED' || new Date(fac.license_expires_at).getTime() <= Date.now()) {
    throw new AppError({
      code: 'LICENSE_EXPIRED',
      message: 'Pharmacy drug license is expired or facility is suspended; dispensing blocked',
    });
  }
}

export function registerPharmacyRoutes(app: FastifyInstance): void {
  // INV-04: Read strictly from read-only pharmacy_stock projection
  app.get('/v2/pharmacy/search', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const query = req.query as { nfi_salt_code?: string; q?: string };

    const items = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        inventory_item_id: string;
        facility_id: string;
        sku: string;
        batch_no: string;
        brand_name: string;
        nfi_salt_code: string;
        strength: string;
        form: string;
        units_per_pack: number;
        loose_sale_allowed: boolean;
        available_units: number;
        is_sellable: boolean;
        is_stale_feed: boolean;
        mrp_minor: string;
        sale_price_minor: string;
        jan_aushadhi_price_minor: string | null;
      }>(
        `SELECT ps.inventory_item_id, ps.facility_id, ps.sku, ps.batch_no, ps.brand_name, ps.nfi_salt_code,
                ps.strength, ps.form, ps.units_per_pack, ps.loose_sale_allowed, ps.available_units,
                ps.is_sellable, ps.is_stale_feed, ps.mrp_minor::text, ps.sale_price_minor::text,
                ns.jan_aushadhi_price_minor::text
           FROM pharmacy_stock ps
           LEFT JOIN nfi_salts_catalog ns ON ns.salt_code = ps.nfi_salt_code
          WHERE ps.tenant_id = $1
            AND ($2::text IS NULL OR ps.nfi_salt_code = $2)
            AND ($3::text IS NULL OR ps.brand_name ILIKE '%' || $3 || '%')
          ORDER BY ps.sale_price_minor ASC`,
        [claims.tenantId, query.nfi_salt_code ?? null, query.q ?? null],
      );
      return res.rows;
    });

    return reply.status(200).send({ items });
  });

  app.post('/v2/pharmacy/orders/:id/accept', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };

    if (claims.role !== 'PHARMACIST' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Verified pharmacist required' });
    }

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const ordRes = await client.query<{ id: string; facility_id: string; status: string }>(
        `SELECT id, facility_id, status FROM pharmacy_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [id, claims.tenantId],
      );
      const order = ordRes.rows[0];
      if (!order) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Pharmacy order not found' });
      }

      await assertValidPharmacistLicense(client, order.facility_id);

      const frozen = await client.query(
        `SELECT id FROM pharmacy_order_lines WHERE order_id = $1 AND superseded_frozen = true`,
        [id],
      );
      if ((frozen.rowCount ?? 0) > 0) {
        throw new AppError({
          code: 'VERSION_CONFLICT',
          message: 'Order contains superseded Rx lines frozen for pharmacist acknowledgment',
        });
      }

      await client.query(`UPDATE pharmacy_orders SET status = 'ACCEPTED', version = version + 1 WHERE id = $1`, [id]);
      await appendOutboxEvent(client, {
        tenantId: claims.tenantId,
        aggregateId: id,
        topic: 'rx.order.status.v1',
        payloadRef: id,
        correlationId: headers.correlationId,
      });

      return { order_id: id, status: 'ACCEPTED' };
    });

    return reply.status(200).send(out);
  });

  app.post('/v2/pharmacy/orders/:id/dispense', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };
    const body = PharmacyDispenseSchema.parse(req.body);

    if (claims.role !== 'PHARMACIST' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Verified pharmacist required' });
    }

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `PHARMACY_DISPENSE:${id}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const ordRes = await client.query<{ id: string; facility_id: string; status: string }>(
            `SELECT id, facility_id, status FROM pharmacy_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
            [id, claims.tenantId],
          );
          const order = ordRes.rows[0];
          if (!order) {
            throw new AppError({ code: 'NOT_FOUND', message: 'Pharmacy order not found' });
          }

          await assertValidPharmacistLicense(client, order.facility_id);

          if (!['PAID', 'PHARMACIST_REVIEW', 'ACCEPTED', 'DISPATCHED'].includes(order.status)) {
            throw new AppError({
              code: 'DOMAIN_RULE_VIOLATION',
              message: `Cannot dispense order in ${order.status} status`,
            });
          }

          let totalFulfilledMinor = 0n;

          for (const reqLine of body.lines) {
            const lineRes = await client.query<{
              id: string;
              inventory_item_id: string;
              medication_order_id: string | null;
              bound_rx_version: number | null;
              qty_units: number;
              dispensed_units: number;
              line_total_minor: string;
              superseded_frozen: boolean;
            }>(
              `SELECT id, inventory_item_id, medication_order_id, bound_rx_version, qty_units, dispensed_units,
                      line_total_minor::text, superseded_frozen
                 FROM pharmacy_order_lines
                WHERE id = $1 AND order_id = $2 AND tenant_id = $3
                FOR UPDATE`,
              [reqLine.order_line_id, id, claims.tenantId],
            );
            const line = lineRes.rows[0];
            if (!line) {
              throw new AppError({ code: 'NOT_FOUND', message: 'Order line not found' });
            }
            if (line.superseded_frozen) {
              throw new AppError({
                code: 'VERSION_CONFLICT',
                message: 'Bound Rx was superseded; remaining unfulfilled units are frozen (INV-06)',
              });
            }

            if (line.medication_order_id && line.bound_rx_version !== null) {
              const rxRes = await client.query<{ rx_version: number; status: string }>(
                `SELECT rx_version, status FROM medication_orders WHERE id = $1`,
                [line.medication_order_id],
              );
              const rx = rxRes.rows[0];
              if (!rx || rx.status !== 'ACTIVE' || rx.rx_version !== line.bound_rx_version) {
                throw new AppError({
                  code: 'VERSION_CONFLICT',
                  message: 'Rx version mismatch or superseded before dispense (INV-06)',
                });
              }
            }

            if (line.dispensed_units + reqLine.dispense_units > line.qty_units) {
              throw new AppError({
                code: 'DOMAIN_RULE_VIOLATION',
                message: 'Dispense quantity exceeds ordered units',
              });
            }

            // Lock inventory lot and verify not quarantined / not expired
            const invRes = await client.query<{
              id: string;
              on_hand: number;
              reserved: number;
              is_quarantined: boolean;
              expiry_date: string;
            }>(
              `SELECT id, on_hand, reserved, is_quarantined, expiry_date::text
                 FROM pharmacy_inventory_items
                WHERE id = $1
                FOR UPDATE`,
              [line.inventory_item_id],
            );
            const inv = invRes.rows[0];
            if (!inv || inv.is_quarantined || new Date(`${inv.expiry_date}T23:59:59Z`).getTime() <= Date.now()) {
              throw new AppError({
                code: 'DOMAIN_RULE_VIOLATION',
                message: 'Inventory lot is quarantined or expired; dispense blocked',
              });
            }

            await client.query(
              `UPDATE pharmacy_inventory_items
                  SET on_hand = on_hand - $1,
                      reserved = GREATEST(0, reserved - $1),
                      version = version + 1
                WHERE id = $2`,
              [reqLine.dispense_units, inv.id],
            );

            await client.query(
              `UPDATE pharmacy_order_lines
                  SET dispensed_units = dispensed_units + $1,
                      version = version + 1
                WHERE id = $2`,
              [reqLine.dispense_units, line.id],
            );

            const lineMinor = (BigInt(line.line_total_minor) * BigInt(reqLine.dispense_units)) / BigInt(line.qty_units);
            totalFulfilledMinor += lineMinor;
          }

          // Check if all non-frozen lines are fully dispensed
          const remRes = await client.query<{ rem: string }>(
            `SELECT COUNT(*)::text AS rem
               FROM pharmacy_order_lines
              WHERE order_id = $1 AND superseded_frozen = false AND dispensed_units < qty_units`,
            [id],
          );
          const allDone = Number.parseInt(remRes.rows[0]?.rem ?? '0', 10) === 0;
          const nextStatus = allDone ? 'DELIVERED' : 'DISPATCHED';

          await client.query(`UPDATE pharmacy_orders SET status = $1, version = version + 1 WHERE id = $2`, [
            nextStatus,
            id,
          ]);

          if (totalFulfilledMinor > 0n) {
            const sellerShare = (totalFulfilledMinor * 90n) / 100n;
            const platformShare = totalFulfilledMinor - sellerShare;
            await client.query(
              `INSERT INTO finance_ledger_entries (id, tenant_id, order_id, debit_account, credit_account, amount_minor)
               VALUES
                 ($1, $3, $4, 'customer_order_liability', 'seller_payable', $5),
                 ($2, $3, $4, 'customer_order_liability', 'platform_revenue_and_tax', $6)`,
              [randomUUID(), randomUUID(), claims.tenantId, id, sellerShare.toString(), platformShare.toString()],
            );
          }

          return {
            status: 200,
            body: { order_id: id, status: nextStatus, fulfilled_minor: totalFulfilledMinor.toString() },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.post('/v2/pharmacy/orders/:id/ack-supersede', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { id } = req.params as { id: string };

    if (claims.role !== 'PHARMACIST' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Verified pharmacist required' });
    }

    const acked = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{ id: string }>(
        `UPDATE pharmacy_order_lines
            SET pharmacist_ack_at = now(),
                version = version + 1
          WHERE order_id = $1 AND tenant_id = $2 AND superseded_frozen = true
          RETURNING id`,
        [id, claims.tenantId],
      );
      return { order_id: id, acknowledged_lines: res.rowCount ?? 0 };
    });

    return reply.status(200).send(acked);
  });

  app.post('/v2/pharmacy/orders/:id/invoice', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { id } = req.params as { id: string };

    const inv = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const ordRes = await client.query<{ id: string; facility_id: string }>(
        `SELECT id, facility_id FROM pharmacy_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [id, claims.tenantId],
      );
      const order = ordRes.rows[0];
      if (!order) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Pharmacy order not found' });
      }
      const fiscalPeriod = 'FY2026-27';
      const seqRes = await client.query<{ cnt: string }>(
        `SELECT (COUNT(*) + 1)::text AS cnt FROM pharmacy_orders WHERE facility_id = $1 AND fiscal_period = $2`,
        [order.facility_id, fiscalPeriod],
      );
      const invoiceNo = `INV-${fiscalPeriod}-${String(seqRes.rows[0]?.cnt ?? '1').padStart(5, '0')}`;
      await client.query(
        `UPDATE pharmacy_orders SET status = 'INVOICED', invoice_number = $1, fiscal_period = $2, gst_invoice_doc_id = $3, version = version + 1 WHERE id = $4`,
        [invoiceNo, fiscalPeriod, randomUUID(), id],
      );
      return { order_id: id, invoice_number: invoiceNo, fiscal_period: fiscalPeriod, status: 'INVOICED' };
    });

    return reply.status(200).send(inv);
  });

  /**
   * INV-04 / AC-07: POS reconciliation shortfall (observed < reserved) immediately quarantines lot & blocks availability.
   */
  app.post('/v2/pharmacy/pos-reconcile', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = PharmacyPosReconcileSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{ id: string; on_hand: number; reserved: number }>(
        `SELECT id, on_hand, reserved
           FROM pharmacy_inventory_items
          WHERE id = $1 AND facility_id = $2 AND tenant_id = $3
          FOR UPDATE`,
        [body.inventory_item_id, body.facility_id, claims.tenantId],
      );
      const item = res.rows[0];
      if (!item) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Inventory lot not found' });
      }

      const isShortfall = body.observed_pos_qty < item.reserved;
      await client.query(
        `UPDATE pharmacy_inventory_items
            SET observed_pos_qty = $1,
                is_quarantined = CASE WHEN $2 THEN true ELSE is_quarantined END,
                on_hand = CASE WHEN $2 THEN GREATEST(reserved, $1) ELSE $1 END,
                last_stock_sync_at = now(),
                version = version + 1
          WHERE id = $3`,
        [body.observed_pos_qty, isShortfall, item.id],
      );

      await appendOutboxEvent(client, {
        tenantId: claims.tenantId,
        aggregateId: item.id,
        topic: 'inventory.changed.v1',
        payloadRef: item.id,
        correlationId: headers.correlationId,
      });

      return {
        inventory_item_id: item.id,
        observed_pos_qty: body.observed_pos_qty,
        reserved: item.reserved,
        quarantined: isShortfall,
      };
    });

    return reply.status(200).send(out);
  });

  app.get('/v2/finance/ledger', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { tenantId } = parseCorrelationAndTenant(req, claims.tenantId);
    const query = req.query as { order_id?: string };

    const entries = await withTenantTx({ tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        order_id: string;
        debit_account: string;
        credit_account: string;
        amount_minor: string;
        gateway_event_id: string | null;
      }>(
        `SELECT id, order_id, debit_account, credit_account, amount_minor::text, gateway_event_id
           FROM finance_ledger_entries
          WHERE tenant_id = $1 AND ($2::uuid IS NULL OR order_id = $2)
          ORDER BY created_at ASC`,
        [tenantId, query.order_id ?? null],
      );
      return res.rows;
    });

    return reply.status(200).send({ entries });
  });

  app.get('/v2/pharmacy/orders', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const orders = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        facility_id: string;
        patient_member_id: string;
        status: string;
        invoice_number: string | null;
        created_at: string;
      }>(
        `SELECT id, facility_id, patient_member_id, status, invoice_number, created_at
           FROM pharmacy_orders WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [claims.tenantId],
      );
      return res.rows;
    });
    return reply.status(200).send({ orders });
  });
}
