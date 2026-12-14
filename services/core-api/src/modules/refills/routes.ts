import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { AppError, ReconcileRefillSchema, calculateRefillRunway } from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseCorrelationAndTenant, parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';

export function registerRefillRoutes(app: FastifyInstance): void {
  app.post('/v2/refills/reconcile', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = ReconcileRefillSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'REFILL_RECONCILE',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: body.member_id,
            requiredScope: 'REMINDERS',
            resourceType: 'REFILL_LEDGER',
            resourceId: body.medication_order_id,
            action: 'RECONCILE',
            correlationId: headers.correlationId,
          });

          await client.query(
            `INSERT INTO refill_stock_ledger
              (id, tenant_id, member_id, medication_order_id, entry_type, delta_units, source_ref_id)
             VALUES ($1, $2, $3, $4, 'MANUAL_RECONCILE', $5, $6)
             ON CONFLICT (entry_type, source_ref_id) DO NOTHING`,
            [randomUUID(), claims.tenantId, body.member_id, body.medication_order_id, body.counted_units, body.reconcile_ref_id],
          );

          return {
            status: 201,
            body: {
              medication_order_id: body.medication_order_id,
              reconciled_units: body.counted_units,
              reconcile_ref_id: body.reconcile_ref_id,
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.get('/v2/refills/ledger', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const query = req.query as { member_id?: string; medication_order_id?: string };

    if (!query.member_id || !query.medication_order_id) {
      throw new AppError({
        code: 'VALIDATION_ERROR',
        message: 'member_id and medication_order_id query params are required',
      });
    }

    const runway = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: query.member_id!,
        requiredScope: 'VIEW',
        resourceType: 'REFILL_LEDGER',
        resourceId: query.medication_order_id!,
        action: 'READ',
        correlationId,
      });

      const ordRes = await client.query<{
        id: string;
        dose_value: string;
        schedule_times: string[];
        is_prn: boolean;
        status: string;
      }>(
        `SELECT id, dose_value::text, schedule_times, is_prn, status
           FROM medication_orders
          WHERE id = $1 AND member_id = $2 AND tenant_id = $3`,
        [query.medication_order_id!, query.member_id!, claims.tenantId],
      );

      const order = ordRes.rows[0];
      if (!order) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Medication order not found' });
      }

      const ledgerRes = await client.query<{
        id: string;
        entry_type: 'OPENING_COUNT' | 'PURCHASE_DELIVERED' | 'DOSE_CONFIRMED' | 'MANUAL_RECONCILE' | 'RETURN';
        delta_units: string;
        source_ref_id: string;
        created_at: string;
      }>(
        `SELECT id, entry_type, delta_units::text, source_ref_id, created_at
           FROM refill_stock_ledger
          WHERE tenant_id = $1 AND member_id = $2 AND medication_order_id = $3
          ORDER BY created_at ASC`,
        [claims.tenantId, query.member_id!, query.medication_order_id!],
      );

      const entries = ledgerRes.rows.map((r) => ({
        entryType: r.entry_type,
        deltaUnits: Number.parseFloat(r.delta_units),
        occurredAt: r.created_at,
      }));

      // Anchor unresolved scheduled occurrences to the latest MANUAL_RECONCILE timestamp (AC-15)
      let latestReconcileAt = '1970-01-01T00:00:00Z';
      for (const e of entries) {
        if (e.entryType === 'MANUAL_RECONCILE') {
          latestReconcileAt = e.occurredAt;
        }
      }

      const pendingRes = await client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt
           FROM dose_occurrences
          WHERE tenant_id = $1
            AND medication_order_id = $2
            AND status IN ('SCHEDULED','DUE','SNOOZED')
            AND scheduled_at >= $3::timestamptz`,
        [claims.tenantId, query.medication_order_id!, latestReconcileAt],
      );

      const doseUnits = Number.parseFloat(order.dose_value) || 1;
      const dailyScheduledUnits = doseUnits * order.schedule_times.length;

      const forecast = calculateRefillRunway({
        entries,
        unresolvedScheduledSinceAnchorCount: Number.parseInt(pendingRes.rows[0]?.cnt ?? '0', 10),
        doseUnitsPerOccurrence: doseUnits,
        dailyScheduledUnits,
        isPrn: order.is_prn,
        knownCadence: order.schedule_times.length > 0 && order.status === 'ACTIVE',
      });

      return {
        medication_order_id: order.id,
        forecast,
        entries: ledgerRes.rows,
      };
    });

    return reply.status(200).send(runway);
  });

  app.get('/v2/refills/member-summary', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const query = req.query as { member_id?: string };
    if (!query.member_id) {
      throw new AppError({ code: 'VALIDATION_ERROR', message: 'member_id is required' });
    }

    const summary = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: query.member_id!,
        requiredScope: 'REMINDERS',
        resourceType: 'REFILL_LEDGER',
        resourceId: query.member_id!,
        action: 'MEMBER_SUMMARY',
        correlationId,
      });

      const ordRes = await client.query<{
        id: string;
        nfi_salt_code: string;
        brand_name: string;
        strength: string;
        dose_value: string;
        schedule_times: string[];
        is_prn: boolean;
        status: string;
      }>(
        `SELECT id, nfi_salt_code, brand_name, strength, dose_value::text, schedule_times, is_prn, status
           FROM medication_orders
          WHERE tenant_id = $1 AND member_id = $2 AND status = 'ACTIVE'
          ORDER BY created_at DESC`,
        [claims.tenantId, query.member_id!],
      );

      const items = [];
      for (const ord of ordRes.rows) {
        const ledgerRes = await client.query<{
          entry_type: 'OPENING_COUNT' | 'PURCHASE_DELIVERED' | 'DOSE_CONFIRMED' | 'MANUAL_RECONCILE' | 'RETURN';
          delta_units: string;
          created_at: string;
        }>(
          `SELECT entry_type, delta_units::text, created_at
             FROM refill_stock_ledger
            WHERE tenant_id = $1 AND member_id = $2 AND medication_order_id = $3
            ORDER BY created_at ASC`,
          [claims.tenantId, query.member_id!, ord.id],
        );
        const entries = ledgerRes.rows.map((r) => ({
          entryType: r.entry_type,
          deltaUnits: Number.parseFloat(r.delta_units),
          occurredAt: r.created_at,
        }));
        let latestReconcileAt = '1970-01-01T00:00:00Z';
        for (const e of entries) {
          if (e.entryType === 'MANUAL_RECONCILE') latestReconcileAt = e.occurredAt;
        }
        const pendingRes = await client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt
             FROM dose_occurrences
            WHERE tenant_id = $1 AND medication_order_id = $2
              AND status IN ('SCHEDULED','DUE','SNOOZED')
              AND scheduled_at >= $3::timestamptz`,
          [claims.tenantId, ord.id, latestReconcileAt],
        );
        const doseUnits = Number.parseFloat(ord.dose_value) || 1;
        const forecast = calculateRefillRunway({
          entries,
          unresolvedScheduledSinceAnchorCount: Number.parseInt(pendingRes.rows[0]?.cnt ?? '0', 10),
          doseUnitsPerOccurrence: doseUnits,
          dailyScheduledUnits: doseUnits * ord.schedule_times.length,
          isPrn: ord.is_prn,
          knownCadence: ord.schedule_times.length > 0 && ord.status === 'ACTIVE',
        });
        items.push({
          medication_order_id: ord.id,
          brand_name: ord.brand_name,
          nfi_salt_code: ord.nfi_salt_code,
          strength: ord.strength,
          schedule_times: ord.schedule_times,
          forecast,
        });
      }

      return { member_id: query.member_id!, medications: items };
    });

    return reply.status(200).send(summary);
  });
}
