import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {
  AppError,
  CreateOrderSchema,
  CreateQuoteSchema,
  PaymentWebhookSchema,
  calculatePricingMinor,
} from '@aarogyatwin/contracts';
import { withSystemTx, withTenantTx } from '@aarogyatwin/db';
import type { CoreApiServices } from '../../context.js';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';

export function registerCommerceRoutes(app: FastifyInstance, services: CoreApiServices): void {
  app.post('/v2/quotes', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateQuoteSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_QUOTE',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: body.patient_member_id,
            requiredScope: 'BOOK',
            resourceType: 'CHECKOUT_QUOTE',
            resourceId: body.seller_facility_id,
            action: 'QUOTE',
            correlationId: headers.correlationId,
          });

          const facRes = await client.query<{ kyc_status: string; license_expires_at: string }>(
            `SELECT kyc_status, license_expires_at FROM provider_facilities WHERE id = $1`,
            [body.seller_facility_id],
          );
          const fac = facRes.rows[0];
          if (!fac || fac.kyc_status !== 'VERIFIED' || new Date(fac.license_expires_at).getTime() <= Date.now()) {
            throw new AppError({
              code: 'FORBIDDEN',
              message: 'Seller facility is not verified or license expired',
            });
          }

          let totalBase = 0n;
          let totalDiscount = 0n;
          let totalTax = 0n;
          let totalMinor = 0n;
          const snapshots: Array<Record<string, unknown>> = [];

          for (const line of body.lines) {
            if (!line.inventory_item_id) {
              throw new AppError({ code: 'VALIDATION_ERROR', message: 'inventory_item_id required for PHARMACY quote' });
            }

            const itemRes = await client.query<{
              id: string;
              brand_name: string;
              nfi_salt_code: string;
              units_per_pack: number;
              loose_sale_allowed: boolean;
              expiry_date: string;
              on_hand: number;
              reserved: number;
              is_quarantined: boolean;
              mrp_minor: string;
              sale_price_minor: string;
              discount_minor: string;
              gst_rule_version: string;
            }>(
              `SELECT id, brand_name, nfi_salt_code, units_per_pack, loose_sale_allowed, expiry_date::text,
                      on_hand, reserved, is_quarantined, mrp_minor::text, sale_price_minor::text,
                      discount_minor::text, gst_rule_version
                 FROM pharmacy_inventory_items
                WHERE id = $1 AND facility_id = $2`,
              [line.inventory_item_id, body.seller_facility_id],
            );

            const item = itemRes.rows[0];
            if (!item) {
              throw new AppError({ code: 'NOT_FOUND', message: 'Inventory item not found' });
            }
            if (item.is_quarantined || new Date(`${item.expiry_date}T23:59:59Z`).getTime() <= Date.now()) {
              throw new AppError({
                code: 'DOMAIN_RULE_VIOLATION',
                message: 'Lot is quarantined or expired and cannot be quoted',
              });
            }
            if (item.on_hand - item.reserved < line.qty_units) {
              throw new AppError({
                code: 'RESOURCE_LOCKED',
                message: 'Insufficient available inventory units',
              });
            }
            if (line.loose_requested && !item.loose_sale_allowed && line.qty_units % item.units_per_pack !== 0) {
              throw new AppError({
                code: 'DOMAIN_RULE_VIOLATION',
                message: 'Loose unit sale not permitted for this SKU',
              });
            }

            const pricing = calculatePricingMinor({
              grossUnitPriceMinor: BigInt(item.sale_price_minor),
              quantity: line.qty_units,
              discountMinor: BigInt(item.discount_minor),
              gstRatePercent: 12,
              taxInclusive: true,
              packEquivalentMrpMinor: BigInt(item.mrp_minor) * BigInt(line.qty_units),
            });

            totalBase += pricing.baseMinor;
            totalDiscount += pricing.discountMinor;
            totalTax += pricing.taxMinor;
            totalMinor += pricing.totalMinor;

            snapshots.push({
              inventory_item_id: item.id,
              medication_order_id: line.medication_order_id ?? null,
              brand_name: item.brand_name,
              nfi_salt_code: item.nfi_salt_code,
              qty_units: line.qty_units,
              unit_sale_price_minor: item.sale_price_minor,
              unit_mrp_minor: item.mrp_minor,
              line_total_minor: pricing.totalMinor.toString(),
              tax_rule_version: item.gst_rule_version,
            });
          }

          const quoteId = randomUUID();
          const ins = await client.query<{ expires_at: string }>(
            `INSERT INTO checkout_quote_locks
              (id, tenant_id, patient_member_id, seller_facility_id, quote_type, line_snapshots,
               tax_rule_version, base_minor, discount_minor, tax_minor, total_minor, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'GST_2026_V1', $7, $8, $9, $10, now() + INTERVAL '10 minutes')
             RETURNING expires_at`,
            [
              quoteId,
              claims.tenantId,
              body.patient_member_id,
              body.seller_facility_id,
              body.quote_type,
              JSON.stringify(snapshots),
              totalBase.toString(),
              totalDiscount.toString(),
              totalTax.toString(),
              totalMinor.toString(),
            ],
          );

          return {
            status: 201,
            body: {
              quote_id: quoteId,
              expires_at: ins.rows[0]?.expires_at,
              base_minor: totalBase.toString(),
              discount_minor: totalDiscount.toString(),
              tax_minor: totalTax.toString(),
              total_minor: totalMinor.toString(),
              line_snapshots: snapshots,
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.post('/v2/orders', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateOrderSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_ORDER',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: body.patient_member_id,
            requiredScope: 'PAY',
            resourceType: 'PHARMACY_ORDER',
            resourceId: body.quote_id,
            action: 'COMMIT',
            correlationId: headers.correlationId,
          });

          const qRes = await client.query<{
            id: string;
            seller_facility_id: string;
            patient_member_id: string;
            line_snapshots: Array<{
              inventory_item_id: string;
              medication_order_id: string | null;
              qty_units: number;
              line_total_minor: string;
            }>;
            total_minor: string;
            expires_at: string;
            consumed_order_id: string | null;
          }>(
            `SELECT id, seller_facility_id, patient_member_id, line_snapshots, total_minor::text, expires_at, consumed_order_id
               FROM checkout_quote_locks
              WHERE id = $1 AND tenant_id = $2
              FOR UPDATE`,
            [body.quote_id, claims.tenantId],
          );

          const quote = qRes.rows[0];
          if (!quote) {
            throw new AppError({ code: 'NOT_FOUND', message: 'Quote not found' });
          }
          if (quote.consumed_order_id) {
            throw new AppError({ code: 'VERSION_CONFLICT', message: 'Quote already consumed' });
          }
          if (new Date(quote.expires_at).getTime() <= Date.now()) {
            throw new AppError({ code: 'TOKEN_EXPIRED', message: '10-minute quote lock expired' });
          }

          const orderId = randomUUID();
          const paymentIntent = await services.payments.createHostedIntent({
            quoteId: quote.id,
            amountMinor: BigInt(quote.total_minor),
            currency: 'INR',
            idempotencyKey: headers.idempotencyKey,
          });

          await client.query(
            `INSERT INTO pharmacy_orders
              (id, tenant_id, quote_id, patient_member_id, facility_id, status, payment_intent_id)
             VALUES ($1, $2, $3, $4, $5, 'PAYMENT_PENDING', $6)`,
            [orderId, claims.tenantId, quote.id, quote.patient_member_id, quote.seller_facility_id, paymentIntent.intentId],
          );

          for (const snap of quote.line_snapshots) {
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
              [snap.inventory_item_id],
            );
            const inv = invRes.rows[0];
            if (
              !inv ||
              inv.is_quarantined ||
              new Date(`${inv.expiry_date}T23:59:59Z`).getTime() <= Date.now() ||
              inv.on_hand - inv.reserved < snap.qty_units
            ) {
              throw new AppError({
                code: 'RESOURCE_LOCKED',
                message: 'Stock unavailable or quarantined during reservation commit',
              });
            }

            await client.query(
              `UPDATE pharmacy_inventory_items
                  SET reserved = reserved + $1,
                      version = version + 1
                WHERE id = $2`,
              [snap.qty_units, inv.id],
            );

            let boundRxVersion: number | null = null;
            if (snap.medication_order_id) {
              const rxRes = await client.query<{ rx_version: number; status: string }>(
                `SELECT rx_version, status FROM medication_orders WHERE id = $1`,
                [snap.medication_order_id],
              );
              const rx = rxRes.rows[0];
              if (!rx || rx.status !== 'ACTIVE') {
                throw new AppError({
                  code: 'VERSION_CONFLICT',
                  message: 'Prescription is superseded or inactive; cannot commit order line',
                });
              }
              boundRxVersion = rx.rx_version;
            }

            await client.query(
              `INSERT INTO pharmacy_order_lines
                (id, tenant_id, order_id, inventory_item_id, medication_order_id, bound_rx_version, qty_units, line_total_minor)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                randomUUID(),
                claims.tenantId,
                orderId,
                inv.id,
                snap.medication_order_id,
                boundRxVersion,
                snap.qty_units,
                snap.line_total_minor,
              ],
            );
          }

          await client.query(
            `UPDATE checkout_quote_locks SET consumed_order_id = $1, version = version + 1 WHERE id = $2`,
            [orderId, quote.id],
          );

          return {
            status: 201,
            body: {
              order_id: orderId,
              quote_id: quote.id,
              status: 'PAYMENT_PENDING',
              total_minor: quote.total_minor,
              payment_intent: paymentIntent,
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.post('/v2/payments/webhook', async (req, reply) => {
    const signature = req.headers['x-gateway-signature'];
    const rawBody = JSON.stringify(req.body ?? {});
    if (typeof signature !== 'string' || !services.payments.verifyWebhookSignature(rawBody, signature)) {
      throw new AppError({ code: 'UNAUTHORIZED', message: 'Invalid payment gateway webhook signature' });
    }

    const body = PaymentWebhookSchema.parse(req.body);

    const out = await withSystemTx(async (client) => {
      const existingEvent = await client.query(
        `SELECT id FROM finance_ledger_entries WHERE gateway_event_id = $1`,
        [body.gateway_event_id],
      );
      if ((existingEvent.rowCount ?? 0) > 0) {
        return {
          status: 200,
          body: { deduplicated: true, gateway_event_id: body.gateway_event_id, order_id: body.order_id },
        };
      }

      const ordRes = await client.query<{
        id: string;
        tenant_id: string;
        quote_id: string;
        status: string;
        expires_at: string;
        total_minor: string;
      }>(
        `SELECT po.id, po.tenant_id, po.quote_id, po.status, cql.expires_at, cql.total_minor::text
           FROM pharmacy_orders po
           JOIN checkout_quote_locks cql ON cql.id = po.quote_id
          WHERE po.id = $1
          FOR UPDATE OF po`,
        [body.order_id],
      );

      const order = ordRes.rows[0];
      if (!order) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Order not found for webhook' });
      }

      const linesRes = await client.query<{
        id: string;
        inventory_item_id: string;
        qty_units: number;
        is_quarantined: boolean;
        expiry_date: string;
      }>(
        `SELECT pol.id, pol.inventory_item_id, pol.qty_units, pii.is_quarantined, pii.expiry_date::text
           FROM pharmacy_order_lines pol
           JOIN pharmacy_inventory_items pii ON pii.id = pol.inventory_item_id
          WHERE pol.order_id = $1
          FOR UPDATE OF pii`,
        [order.id],
      );

      const hasExpiredQuote = new Date(order.expires_at).getTime() <= Date.now();
      const hasExpiredOrQuarantinedLot = linesRes.rows.some(
        (l) => l.is_quarantined || new Date(`${l.expiry_date}T23:59:59Z`).getTime() <= Date.now(),
      );

      // Capture accounting entry (DR gateway_receivable / CR customer_order_liability)
      await client.query(
        `INSERT INTO finance_ledger_entries
          (id, tenant_id, gateway_event_id, order_id, debit_account, credit_account, amount_minor)
         VALUES ($1, $2, $3, $4, 'gateway_receivable', 'customer_order_liability', $5)`,
        [randomUUID(), order.tenant_id, body.gateway_event_id, order.id, body.amount_minor],
      );

      // AC-02: Late capture after quote expiry or lot expiration/quarantine -> close unfulfilled & auto-refund 100% once
      if (hasExpiredQuote || hasExpiredOrQuarantinedLot || order.status === 'CANCELLED') {
        for (const line of linesRes.rows) {
          await client.query(
            `UPDATE pharmacy_inventory_items
                SET reserved = GREATEST(0, reserved - $1),
                    version = version + 1
              WHERE id = $2`,
            [line.qty_units, line.inventory_item_id],
          );
        }

        const refundKey = `late_capture_${order.id}`;
        const existingRefund = await client.query(
          `SELECT id FROM finance_ledger_entries WHERE gateway_event_id = $1`,
          [refundKey],
        );

        let refundId: string | null = null;
        if ((existingRefund.rowCount ?? 0) === 0) {
          const refundRes = await services.payments.initiateRefund({
            gatewayPaymentId: body.payment_intent_id,
            amountMinor: BigInt(body.amount_minor),
            idempotencyKey: refundKey,
            reason: hasExpiredQuote ? 'LATE_CAPTURE_QUOTE_EXPIRED' : 'LOT_EXPIRED_OR_QUARANTINED',
          });
          refundId = refundRes.refundId;

          await client.query(
            `INSERT INTO finance_ledger_entries
              (id, tenant_id, gateway_event_id, order_id, debit_account, credit_account, amount_minor)
             VALUES ($1, $2, $3, $4, 'customer_order_liability', 'refund_payable', $5)`,
            [randomUUID(), order.tenant_id, refundKey, order.id, body.amount_minor],
          );
        }

        await client.query(
          `UPDATE pharmacy_orders SET status = 'REFUNDED', version = version + 1 WHERE id = $1`,
          [order.id],
        );

        return {
          status: 200,
          body: {
            deduplicated: false,
            order_id: order.id,
            status: 'REFUNDED',
            late_capture_reversed: true,
            refund_id: refundId,
          },
        };
      }

      await client.query(
        `UPDATE pharmacy_orders SET status = 'PHARMACIST_REVIEW', version = version + 1 WHERE id = $1`,
        [order.id],
      );

      return {
        status: 200,
        body: {
          deduplicated: false,
          order_id: order.id,
          status: 'PHARMACIST_REVIEW',
          late_capture_reversed: false,
        },
      };
    });

    return reply.status(out.status).send(out.body);
  });

  /**
   * AC-13: Post-payout proportional partial refund double-entry accounting
   */
  app.post('/v2/finance/post-payout-refund', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = req.body as {
      order_id: string;
      total_paid_minor: number;
      seller_gross_minor: number;
      platform_fee_tax_minor: number;
      refund_minor: number;
    };

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `POST_PAYOUT_REFUND:${body.order_id}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const sellerRecoverable = Math.round((body.refund_minor * body.seller_gross_minor) / body.total_paid_minor);
          const platformRecoverable = body.refund_minor - sellerRecoverable;

          await client.query(
            `INSERT INTO finance_ledger_entries
              (id, tenant_id, order_id, debit_account, credit_account, amount_minor)
             VALUES
              ($1, $3, $4, 'seller_recoverable', 'refund_payable', $5),
              ($2, $3, $4, 'platform_revenue_and_tax', 'refund_payable', $6)`,
            [randomUUID(), randomUUID(), claims.tenantId, body.order_id, sellerRecoverable, platformRecoverable],
          );

          return {
            status: 200,
            body: {
              order_id: body.order_id,
              seller_recoverable_minor: sellerRecoverable,
              platform_revenue_and_tax_minor: platformRecoverable,
              refund_payable_minor: body.refund_minor,
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });
}
