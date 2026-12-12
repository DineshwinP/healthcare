import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { AppError, VoiceActionConfirmSchema, VoiceActionPlanSchema } from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';

function classifyVoiceIntent(text: string): {
  action: 'MARK_DOSE_TAKEN' | 'BOOK_LAB' | 'REORDER_REFILL' | 'OPEN_SOS';
  amountMinor: number;
  recipient: string;
} {
  const lower = text.toLowerCase();
  if (lower.includes('sos') || lower.includes('emergency') || lower.includes('ambulance') || lower.includes('chest')) {
    return { action: 'OPEN_SOS', amountMinor: 0, recipient: 'Emergency Response Desk' };
  }
  if (lower.includes('lab') || lower.includes('test') || lower.includes('hba1c')) {
    return { action: 'BOOK_LAB', amountMinor: 45000, recipient: 'Nizamabad-Hyd NABL Reference Diagnostics' };
  }
  if (lower.includes('refill') || lower.includes('order') || lower.includes('medicine') || lower.includes('tablet')) {
    return { action: 'REORDER_REFILL', amountMinor: 3800, recipient: 'Banjara 24x7 MedPlus Pilot Pharmacy' };
  }
  return { action: 'MARK_DOSE_TAKEN', amountMinor: 0, recipient: 'Personal Daily Pillbox' };
}

export function registerVoiceRoutes(app: FastifyInstance): void {
  app.post('/v2/voice/actions/plan', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = VoiceActionPlanSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: body.member_id,
        requiredScope: 'VIEW',
        resourceType: 'VOICE_ACTION_PLAN',
        resourceId: body.member_id,
        action: 'PLAN',
        correlationId: headers.correlationId,
      });

      const classified = classifyVoiceIntent(body.transcript_text);
      const planId = randomUUID();
      const ins = await client.query<{ expires_at: string }>(
        `INSERT INTO voice_action_plans
          (id, tenant_id, member_id, actor_id, locale, transcript_text, proposed_action, proposed_amount_minor, proposed_recipient, expires_at, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + INTERVAL '5 minutes', 'PENDING_CONFIRM')
         RETURNING expires_at`,
        [
          planId,
          claims.tenantId,
          body.member_id,
          claims.sub,
          body.locale,
          body.transcript_text,
          classified.action,
          classified.amountMinor,
          classified.recipient,
        ],
      );

      return {
        plan_id: planId,
        locale: body.locale,
        editable_transcript: body.transcript_text,
        proposed_action: classified.action,
        proposed_amount_minor: classified.amountMinor,
        proposed_recipient: classified.recipient,
        expires_at: ins.rows[0]?.expires_at,
        status: 'PENDING_CONFIRM',
      };
    });

    return reply.status(201).send(out);
  });

  app.post('/v2/voice/actions/confirm', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = VoiceActionConfirmSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: `VOICE_CONFIRM:${body.plan_id}`,
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const planRes = await client.query<{
            id: string;
            member_id: string;
            actor_id: string;
            expires_at: string;
            status: string;
          }>(
            `SELECT id, member_id, actor_id, expires_at, status
               FROM voice_action_plans
              WHERE id = $1 AND tenant_id = $2
              FOR UPDATE`,
            [body.plan_id, claims.tenantId],
          );

          const plan = planRes.rows[0];
          if (!plan) {
            throw new AppError({ code: 'NOT_FOUND', message: 'Voice action plan not found' });
          }
          if (plan.actor_id !== claims.sub) {
            throw new AppError({ code: 'FORBIDDEN', message: 'Only the originating actor can confirm voice action' });
          }
          if (new Date(plan.expires_at).getTime() <= Date.now()) {
            await client.query(`UPDATE voice_action_plans SET status = 'EXPIRED' WHERE id = $1`, [plan.id]);
            throw new AppError({ code: 'TOKEN_EXPIRED', message: 'Voice confirmation window expired' });
          }

          await client.query(
            `UPDATE voice_action_plans
                SET transcript_text = $1,
                    proposed_action = $2,
                    proposed_amount_minor = $3,
                    proposed_recipient = $4,
                    confirmed_at = now(),
                    status = 'CONFIRMED',
                    version = version + 1
              WHERE id = $5`,
            [
              body.edited_transcript,
              body.confirmed_action,
              body.confirmed_amount_minor,
              body.confirmed_recipient,
              plan.id,
            ],
          );

          return {
            status: 200,
            body: {
              plan_id: plan.id,
              status: 'CONFIRMED',
              confirmed_action: body.confirmed_action,
              confirmed_amount_minor: body.confirmed_amount_minor,
              confirmed_recipient: body.confirmed_recipient,
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });
}
