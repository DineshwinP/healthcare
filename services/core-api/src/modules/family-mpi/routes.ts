import type { FastifyInstance } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import {
  AppError,
  CreateFamilyMemberSchema,
  GuardianVerifySchema,
} from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import type { CoreApiServices } from '../../context.js';
import { extractAuthClaims } from '../../middleware/auth.js';
import { parseCorrelationAndTenant, parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';
import { recordWormIctAudit } from '../../middleware/audit.js';

function isMinorDob(dobIso: string): boolean {
  const dob = new Date(`${dobIso}T00:00:00Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age < 18;
}

export function registerFamilyMpiRoutes(app: FastifyInstance, services: CoreApiServices): void {
  app.post('/v1/consent/guardian-verify', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = GuardianVerifySchema.parse(req.body);

    if (claims.tenantId !== headers.tenantId) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Tenant scope mismatch' });
    }

    const result = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'GUARDIAN_VERIFY',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          // Verify family belongs to user
          const fam = await client.query<{ id: string }>(
            `SELECT id FROM families WHERE id = $1 AND tenant_id = $2 AND primary_user_id = $3`,
            [body.family_id, claims.tenantId, claims.sub],
          );
          if ((fam.rowCount ?? 0) === 0) {
            throw new AppError({ code: 'FORBIDDEN', message: 'Only primary family user can verify guardian proof' });
          }

          if (!body.verification_token.startsWith('DIGI_') && !body.verification_token.startsWith('ABHA_')) {
            throw new AppError({
              code: 'GUARDIAN_PROOF_REQUIRED',
              message: 'Invalid DigiLocker/ABHA verification token',
            });
          }

          const proofRef = `PROOF-${body.provider}-${createHash('sha256')
            .update(`${body.family_id}:${body.verification_token}`)
            .digest('hex')
            .slice(0, 20)}`;
          const res = await client.query<{ id: string; verified_at: string }>(
            `INSERT INTO guardian_verifications (tenant_id, family_id, provider, proof_ref)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (proof_ref) DO UPDATE SET verified_at = guardian_verifications.verified_at
             RETURNING id, verified_at`,
            [claims.tenantId, body.family_id, body.provider, proofRef],
          );

          await recordWormIctAudit(client, services.storage, {
            tenantId: claims.tenantId,
            correlationId: headers.correlationId,
            actorId: claims.sub,
            action: 'GUARDIAN_VERIFY',
            outcome: 'ALLOW',
            metadata: { family_id: body.family_id, provider: body.provider },
          });

          return {
            status: 201,
            body: {
              verification_id: res.rows[0]?.id,
              proof_ref: proofRef,
              provider: body.provider,
              verified_at: res.rows[0]?.verified_at,
            },
          };
        },
      );
    });

    return reply.status(result.status).send(result.body);
  });

  app.post('/v2/family/members', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateFamilyMemberSchema.parse(req.body);

    if (claims.tenantId !== headers.tenantId) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Tenant scope mismatch' });
    }

    const result = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_FAMILY_MEMBER',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const fam = await client.query<{ id: string }>(
            `SELECT id FROM families WHERE id = $1 AND tenant_id = $2 AND primary_user_id = $3`,
            [body.family_id, claims.tenantId, claims.sub],
          );
          if ((fam.rowCount ?? 0) === 0) {
            throw new AppError({ code: 'FORBIDDEN', message: 'Not authorized for this family' });
          }

          const isMinor = isMinorDob(body.dob);
          let guardianVerifiedAt: string | null = null;

          if (isMinor) {
            if (!body.guardian_proof_ref) {
              throw new AppError({
                code: 'GUARDIAN_PROOF_REQUIRED',
                message: 'Minor onboarding requires verified DigiLocker/ABHA guardian proof',
              });
            }
            const gv = await client.query<{ verified_at: string }>(
              `SELECT verified_at FROM guardian_verifications
                WHERE tenant_id = $1 AND family_id = $2 AND proof_ref = $3`,
              [claims.tenantId, body.family_id, body.guardian_proof_ref],
            );
            const row = gv.rows[0];
            if (!row) {
              throw new AppError({
                code: 'GUARDIAN_PROOF_REQUIRED',
                message: 'Unverified or mismatched guardian proof reference',
              });
            }
            guardianVerifiedAt = row.verified_at;
          }

          const memberId = randomUUID();
          const abhaEnc = body.abha_token ? Buffer.from(body.abha_token, 'utf8') : null;

          try {
            const ins = await client.query<{
              id: string;
              is_minor: boolean;
              tracking_disabled: boolean;
              care_timezone: string;
            }>(
              `INSERT INTO family_members
                (id, tenant_id, family_id, full_name, aliases, dob, dob_precision, relationship, abha_token_enc, care_timezone, is_minor, guardian_proof_ref, guardian_verified_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
               RETURNING id, is_minor, tracking_disabled, care_timezone`,
              [
                memberId,
                claims.tenantId,
                body.family_id,
                body.full_name,
                body.aliases,
                body.dob,
                body.dob_precision,
                body.relationship,
                abhaEnc,
                body.care_timezone,
                isMinor,
                body.guardian_proof_ref ?? null,
                guardianVerifiedAt,
              ],
            );

            const inserted = ins.rows[0]!;
            return {
              status: 201,
              body: {
                member_id: inserted.id,
                family_id: body.family_id,
                is_minor: inserted.is_minor,
                tracking_disabled: inserted.tracking_disabled,
                care_timezone: inserted.care_timezone,
              },
            };
          } catch (err) {
            const pgErr = err as { code?: string; message?: string };
            if (pgErr.code === 'P0001') {
              throw new AppError({
                code: 'MAX_DEPENDENTS_EXCEEDED',
                message: pgErr.message ?? 'Maximum 6 dependents allowed per family',
              });
            }
            if (pgErr.code === 'P0002') {
              throw new AppError({
                code: 'GUARDIAN_PROOF_REQUIRED',
                message: pgErr.message ?? 'Guardian verification required for minor',
              });
            }
            throw err;
          }
        },
      );
    });

    return reply.status(result.status).send(result.body);
  });

  app.get('/v2/family/members', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { tenantId } = parseCorrelationAndTenant(req, claims.tenantId);

    if (tenantId !== claims.tenantId) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Tenant scope mismatch' });
    }

    const members = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        family_id: string;
        full_name: string;
        dob: string;
        relationship: string;
        care_timezone: string;
        is_minor: boolean;
        tracking_disabled: boolean;
      }>(
        `SELECT DISTINCT fm.id, fm.family_id, fm.full_name, fm.dob::text, fm.relationship, fm.care_timezone, fm.is_minor, fm.tracking_disabled
           FROM family_members fm
           JOIN families f ON f.id = fm.family_id
           LEFT JOIN consent_grants cg
             ON cg.subject_member_id = fm.id
            AND cg.grantee_actor_id = $1
            AND cg.revoked_at IS NULL
            AND cg.expires_at > now()
            AND (cg.nominee_status = 'NONE' OR cg.nominee_status = 'ACTIVE')
          WHERE fm.tenant_id = $2
            AND (f.primary_user_id = $1 OR fm.user_id = $1 OR cg.id IS NOT NULL)
          ORDER BY fm.dob ASC`,
        [claims.sub, claims.tenantId],
      );
      return res.rows;
    });

    return reply.status(200).send({ members });
  });
}
