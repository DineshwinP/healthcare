import type { FastifyInstance } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import {
  AppError,
  CareShiftCheckInSchema,
  CareShiftCheckOutSchema,
  CareShiftExtendSchema,
  CreateCareQuoteSchema,
  CreateCareShiftSchema,
  splitCareShiftMinutes,
} from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';

export function registerCareRoutes(app: FastifyInstance): void {
  app.post('/v2/care/quotes', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateCareQuoteSchema.parse(req.body);

    if ((body.care_tier === 'HOME_IV_RN' || body.required_worker_role === 'RN') && !body.rn_order_id) {
      throw new AppError({
        code: 'DOMAIN_RULE_VIOLATION',
        message: 'HOME_IV_RN shift requires an active signed medication_order_id',
      });
    }

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_CARE_QUOTE',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: body.member_id,
            requiredScope: 'BOOK',
            resourceType: 'CARE_QUOTE',
            resourceId: body.facility_id,
            action: 'QUOTE',
            correlationId: headers.correlationId,
          });

          const split = splitCareShiftMinutes({
            startUtc: body.start_at,
            endUtc: body.end_at,
            localTimezone: body.local_timezone,
            dayHourlyRateMinor: body.required_worker_role === 'RN' ? 60000n : 30000n,
            nightHourlyRateMinor: body.required_worker_role === 'RN' ? 90000n : 45000n,
          });

          const quoteId = randomUUID();
          const snapshot = {
            care_tier: body.care_tier,
            required_worker_role: body.required_worker_role,
            rn_order_id: body.rn_order_id ?? null,
            local_timezone: body.local_timezone,
            start_at: body.start_at,
            end_at: body.end_at,
            day_minutes: split.dayMinutes,
            night_minutes: split.nightMinutes,
            rate_segments: split.segments.map((s) => ({
              ...s,
              hourlyRateMinor: s.hourlyRateMinor.toString(),
              amountMinor: s.amountMinor.toString(),
            })),
          };

          const ins = await client.query<{ expires_at: string }>(
            `INSERT INTO checkout_quote_locks
              (id, tenant_id, patient_member_id, seller_facility_id, quote_type, line_snapshots,
               tax_rule_version, base_minor, discount_minor, tax_minor, total_minor, expires_at)
             VALUES ($1, $2, $3, $4, 'CARE_SHIFT', $5::jsonb, 'GST_CARE_EXEMPT_V1', $6, 0, 0, $6, now() + INTERVAL '10 minutes')
             RETURNING expires_at`,
            [quoteId, claims.tenantId, body.member_id, body.facility_id, JSON.stringify(snapshot), split.totalMinor.toString()],
          );

          return {
            status: 201,
            body: {
              quote_id: quoteId,
              expires_at: ins.rows[0]?.expires_at,
              day_minutes: split.dayMinutes,
              night_minutes: split.nightMinutes,
              total_minor: split.totalMinor.toString(),
              rate_segments: snapshot.rate_segments,
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.post('/v2/care/shifts', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateCareShiftSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_CARE_SHIFT',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: body.member_id,
            requiredScope: 'BOOK',
            resourceType: 'CARE_SHIFT',
            resourceId: body.quote_id,
            action: 'CREATE',
            correlationId: headers.correlationId,
          });

          const qRes = await client.query<{
            id: string;
            seller_facility_id: string;
            line_snapshots: {
              care_tier: string;
              required_worker_role: string;
              rn_order_id: string | null;
              local_timezone: string;
              start_at: string;
              end_at: string;
              rate_segments: unknown[];
            };
            expires_at: string;
            consumed_order_id: string | null;
          }>(
            `SELECT id, seller_facility_id, line_snapshots, expires_at, consumed_order_id
               FROM checkout_quote_locks
              WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
            [body.quote_id, claims.tenantId],
          );
          const q = qRes.rows[0];
          if (!q || q.consumed_order_id || new Date(q.expires_at).getTime() <= Date.now()) {
            throw new AppError({ code: 'VERSION_CONFLICT', message: 'Quote invalid, consumed, or expired' });
          }

          const snap = q.line_snapshots;
          const rnOrderId = body.rn_order_id ?? snap.rn_order_id;
          if (snap.required_worker_role === 'RN' && !rnOrderId) {
            throw new AppError({ code: 'DOMAIN_RULE_VIOLATION', message: 'RN shift requires active signed order' });
          }

          const shiftId = randomUUID();
          const startOtp = '112233';
          const endOtp = '445566';
          const startOtpHash = createHash('sha256').update(startOtp).digest('hex');
          const endOtpHash = createHash('sha256').update(endOtp).digest('hex');

          try {
            await client.query(
              `INSERT INTO care_shifts
                (id, tenant_id, member_id, facility_id, care_tier, worker_id, required_worker_role, rn_order_id, quote_id,
                 local_timezone, shift_range, rate_segments, cancellation_terms, start_otp_hash, end_otp_hash, observation_duration_min, status)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, tstzrange($11::timestamptz, $12::timestamptz, '[)'), $13::jsonb,
                       '{"free_cancel_hours": 4}'::jsonb, $14, $15, 30, 'BOOKED')`,
              [
                shiftId,
                claims.tenantId,
                body.member_id,
                q.seller_facility_id,
                snap.care_tier,
                body.worker_id ?? null,
                snap.required_worker_role,
                rnOrderId,
                q.id,
                snap.local_timezone,
                snap.start_at,
                snap.end_at,
                JSON.stringify(snap.rate_segments),
                startOtpHash,
                endOtpHash,
              ],
            );
          } catch (err) {
            const pgErr = err as { code?: string };
            if (pgErr.code === '23P01') {
              throw new AppError({
                code: 'RESOURCE_LOCKED',
                message: 'Worker already has an overlapping active care shift',
              });
            }
            throw err;
          }

          await client.query(
            `UPDATE checkout_quote_locks SET consumed_order_id = $1, version = version + 1 WHERE id = $2`,
            [shiftId, q.id],
          );

          return {
            status: 201,
            body: {
              shift_id: shiftId,
              required_worker_role: snap.required_worker_role,
              start_otp_dev: startOtp,
              end_otp_dev: endOtp,
              status: 'BOOKED',
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.post('/v2/care/shifts/:id/checkin', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { id } = req.params as { id: string };
    const body = CareShiftCheckInSchema.parse(req.body);

    const res = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const shiftRes = await client.query<{
        id: string;
        required_worker_role: string;
        start_otp_hash: string;
      }>(`SELECT id, required_worker_role, start_otp_hash FROM care_shifts WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [
        id,
        claims.tenantId,
      ]);
      const shift = shiftRes.rows[0];
      if (!shift) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Care shift not found' });
      }

      // AC-08: Strict RN vs Attendant isolation
      if (shift.required_worker_role === 'RN' && claims.subRole !== 'RN') {
        throw new AppError({ code: 'FORBIDDEN', message: 'Attendant or non-RN cannot perform RN shift check-in' });
      }
      if (body.aseptic_checklist && claims.subRole !== 'RN') {
        throw new AppError({ code: 'FORBIDDEN', message: 'Attendant cannot submit RN aseptic clinical checklist' });
      }

      const providedHash = createHash('sha256').update(body.otp_code).digest('hex');
      if (providedHash !== shift.start_otp_hash) {
        throw new AppError({ code: 'UNAUTHORIZED', message: 'Invalid shift start OTP' });
      }

      await client.query(
        `UPDATE care_shifts
            SET status = 'CHECKED_IN',
                aseptic_checklist = COALESCE($1::jsonb, aseptic_checklist),
                observation_started_at = now(),
                version = version + 1
          WHERE id = $2`,
        [body.aseptic_checklist ? JSON.stringify(body.aseptic_checklist) : null, id],
      );

      return { shift_id: id, status: 'CHECKED_IN' };
    });

    return reply.status(200).send(res);
  });

  app.post('/v2/care/shifts/:id/checkout', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { id } = req.params as { id: string };
    const body = CareShiftCheckOutSchema.parse(req.body);

    const res = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const shiftRes = await client.query<{
        id: string;
        required_worker_role: string;
        end_otp_hash: string;
        observation_duration_min: number | null;
      }>(
        `SELECT id, required_worker_role, end_otp_hash, observation_duration_min
           FROM care_shifts WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [id, claims.tenantId],
      );
      const shift = shiftRes.rows[0];
      if (!shift) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Care shift not found' });
      }

      if (shift.required_worker_role === 'RN' && claims.subRole !== 'RN') {
        throw new AppError({ code: 'FORBIDDEN', message: 'Only RN can complete HOME_IV_RN shift' });
      }
      if (body.override_reason && claims.subRole !== 'RN' && claims.role !== 'CLINICIAN') {
        throw new AppError({ code: 'FORBIDDEN', message: 'Attendant cannot override locked observation timer' });
      }

      const minObs = shift.observation_duration_min ?? 30;
      if (
        shift.required_worker_role === 'RN' &&
        body.observation_duration_min !== undefined &&
        body.observation_duration_min < minObs &&
        !body.override_reason
      ) {
        throw new AppError({
          code: 'FORBIDDEN',
          message: 'Locked post-infusion observation timer cannot be shortened without signed override reason',
        });
      }

      const providedHash = createHash('sha256').update(body.otp_code).digest('hex');
      if (providedHash !== shift.end_otp_hash) {
        throw new AppError({ code: 'UNAUTHORIZED', message: 'Invalid shift end OTP' });
      }

      await client.query(
        `UPDATE care_shifts SET status = 'COMPLETED', version = version + 1 WHERE id = $1`,
        [id],
      );
      return { shift_id: id, status: 'COMPLETED' };
    });

    return reply.status(200).send(res);
  });

  app.post('/v2/care/shifts/:id/extend', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { id } = req.params as { id: string };
    const body = CareShiftExtendSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await client.query(
        `UPDATE care_shifts
            SET shift_range = tstzrange(lower(shift_range), $1::timestamptz, '[)'),
                extension_consent_id = $2,
                version = version + 1
          WHERE id = $3 AND tenant_id = $4`,
        [body.new_end_at, body.extension_quote_id, id, claims.tenantId],
      );
      return { shift_id: id, extended_until: body.new_end_at };
    });

    return reply.status(200).send(out);
  });

  app.get('/v2/care/shifts', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const shifts = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        member_id: string;
        care_tier: string;
        required_worker_role: string;
        local_timezone: string;
        status: string;
      }>(
        `SELECT id, member_id, care_tier, required_worker_role, local_timezone, status
           FROM care_shifts WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [claims.tenantId],
      );
      return res.rows;
    });
    return reply.status(200).send({ shifts });
  });
}
