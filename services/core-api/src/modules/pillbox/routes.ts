import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { AppError, ConfirmDoseSchema, SnoozeDoseSchema } from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseCorrelationAndTenant, parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';

export function registerPillboxRoutes(app: FastifyInstance): void {
  app.get('/v2/pillbox/occurrences', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { correlationId } = parseCorrelationAndTenant(req, claims.tenantId);
    const query = req.query as { member_id?: string };
    if (!query.member_id) {
      throw new AppError({ code: 'VALIDATION_ERROR', message: 'member_id query param is required' });
    }

    const occurrences = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: query.member_id!,
        requiredScope: 'VIEW',
        resourceType: 'PILLBOX_OCCURRENCES',
        resourceId: query.member_id!,
        action: 'READ',
        correlationId,
      });

      const res = await client.query<{
        id: string;
        medication_order_id: string;
        scheduled_at: string;
        effective_grace_at: string;
        status: string;
        snooze_count: number;
        snooze_total_min: number;
        taken_at: string | null;
        escalated_at: string | null;
        brand_name: string;
        nfi_salt_code: string;
        strength: string;
        meal_timing: string;
        dose_value: string;
        dose_unit: string;
      }>(
        `SELECT d.id, d.medication_order_id, d.scheduled_at, d.effective_grace_at, d.status,
                d.snooze_count, d.snooze_total_min, d.taken_at, d.escalated_at,
                m.brand_name, m.nfi_salt_code, m.strength, m.meal_timing, m.dose_value::text, m.dose_unit
           FROM dose_occurrences d
           JOIN medication_orders m ON m.id = d.medication_order_id
          WHERE d.tenant_id = $1 AND d.member_id = $2
          ORDER BY d.scheduled_at ASC`,
        [claims.tenantId, query.member_id!],
      );
      return res.rows;
    });

    return reply.status(200).send({ occurrences });
  });

  app.post('/v2/pillbox/occurrences/:id/confirm', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };
    const body = ConfirmDoseSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `PILLBOX_CONFIRM:${id}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const occRes = await client.query<{
            id: string;
            member_id: string;
            medication_order_id: string;
            status: string;
            escalated_at: string | null;
            dose_value: string;
          }>(
            `SELECT d.id, d.member_id, d.medication_order_id, d.status, d.escalated_at, m.dose_value::text
               FROM dose_occurrences d
               JOIN medication_orders m ON m.id = d.medication_order_id
              WHERE d.id = $1 AND d.tenant_id = $2
              FOR UPDATE OF d`,
            [id, claims.tenantId],
          );

          const occ = occRes.rows[0];
          if (!occ) {
            throw new AppError({ code: 'NOT_FOUND', message: 'Dose occurrence not found' });
          }

          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: occ.member_id,
            requiredScope: 'REMINDERS',
            resourceType: 'DOSE_OCCURRENCE',
            resourceId: id,
            action: 'CONFIRM',
            correlationId: headers.correlationId,
          });

          const wasEscalated = occ.status === 'UNCONFIRMED' || occ.escalated_at !== null;

          if (occ.status !== 'TAKEN') {
            await client.query(
              `UPDATE dose_occurrences
                  SET status = 'TAKEN',
                      taken_at = COALESCE($1::timestamptz, now()),
                      version = version + 1
                WHERE id = $2`,
              [body.taken_at ?? null, id],
            );

            // AC-15: Exactly one DOSE_CONFIRMED debit per occurrence enforced by UNIQUE(entry_type, source_ref_id)
            const doseUnits = Number.parseFloat(occ.dose_value) || 1;
            await client.query(
              `INSERT INTO refill_stock_ledger
                (id, tenant_id, member_id, medication_order_id, entry_type, delta_units, source_ref_id)
               VALUES ($1, $2, $3, $4, 'DOSE_CONFIRMED', $5, $6)
               ON CONFLICT (entry_type, source_ref_id) DO NOTHING`,
              [randomUUID(), claims.tenantId, occ.member_id, occ.medication_order_id, -Math.abs(doseUnits), id],
            );
          }

          return {
            status: 200,
            body: {
              occurrence_id: id,
              status: 'TAKEN',
              reconciled_from_escalation: wasEscalated,
              already_confirmed: occ.status === 'TAKEN',
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.post('/v2/pillbox/occurrences/:id/snooze', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };
    const body = SnoozeDoseSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `PILLBOX_SNOOZE:${id}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const occRes = await client.query<{
            id: string;
            member_id: string;
            status: string;
            snooze_count: number;
            snooze_total_min: number;
            effective_grace_at: string;
          }>(
            `SELECT id, member_id, status, snooze_count, snooze_total_min, effective_grace_at
               FROM dose_occurrences
              WHERE id = $1 AND tenant_id = $2
              FOR UPDATE`,
            [id, claims.tenantId],
          );

          const occ = occRes.rows[0];
          if (!occ) {
            throw new AppError({ code: 'NOT_FOUND', message: 'Dose occurrence not found' });
          }

          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: occ.member_id,
            requiredScope: 'REMINDERS',
            resourceType: 'DOSE_OCCURRENCE',
            resourceId: id,
            action: 'SNOOZE',
            correlationId: headers.correlationId,
          });

          if (occ.status === 'TAKEN') {
            throw new AppError({ code: 'DOMAIN_RULE_VIOLATION', message: 'Already taken dose cannot be snoozed' });
          }
          if (occ.snooze_count >= 2 || occ.snooze_total_min + body.snooze_minutes > 45) {
            throw new AppError({
              code: 'DOMAIN_RULE_VIOLATION',
              message: 'Snooze limit reached (max 2 snoozes and max 45 total minutes)',
            });
          }

          const upd = await client.query<{ snooze_count: number; snooze_total_min: number; effective_grace_at: string }>(
            `UPDATE dose_occurrences
                SET status = 'SNOOZED',
                    snooze_count = snooze_count + 1,
                    snooze_total_min = snooze_total_min + $1,
                    effective_grace_at = GREATEST(effective_grace_at, now()) + make_interval(mins => $1),
                    version = version + 1
              WHERE id = $2
              RETURNING snooze_count, snooze_total_min, effective_grace_at`,
            [body.snooze_minutes, id],
          );

          return {
            status: 200,
            body: {
              occurrence_id: id,
              status: 'SNOOZED',
              ...upd.rows[0],
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });
}
