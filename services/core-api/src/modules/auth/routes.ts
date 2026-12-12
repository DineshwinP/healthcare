import type { FastifyInstance } from 'fastify';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import {
  AppError,
  MfaVerifySchema,
  OtpRequestSchema,
  OtpVerifySchema,
  requiresMfa,
  type SubRole,
  type UserRole,
} from '@aarogyatwin/contracts';
import { withSystemTx } from '@aarogyatwin/db';
import type { CoreApiServices } from '../../context.js';
import { parseMutatingHeaders } from '../../middleware/idempotency.js';
import { signAccessToken, verifyAccessToken, verifyTotpCode } from '../../middleware/auth.js';
import { recordWormIctAudit } from '../../middleware/audit.js';
import { emitSafeStructuredLog } from '../../middleware/logger.js';

function hashOtp(otp: string): string {
  return createHash('sha256').update(otp).digest('hex');
}

export function registerAuthRoutes(app: FastifyInstance, services: CoreApiServices): void {
  app.post('/v2/auth/otp/request', async (req, reply) => {
    const headers = parseMutatingHeaders(req);
    const body = OtpRequestSchema.parse(req.body);

    const isDevOrTest = process.env.NODE_ENV !== 'production';
    const otp = isDevOrTest ? '123456' : String(randomInt(100_000, 999_999));
    const challengeId = randomUUID();

    await withSystemTx(async (client) => {
      await client.query(
        `INSERT INTO otp_challenges (id, tenant_id, phone_e164, purpose, otp_hash, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + INTERVAL '5 minutes')`,
        [challengeId, headers.tenantId, body.phone_e164, body.purpose, hashOtp(otp)],
      );
      await recordWormIctAudit(client, services.storage, {
        tenantId: headers.tenantId,
        correlationId: headers.correlationId,
        actorId: null,
        action: 'AUTH_OTP_REQUEST',
        outcome: 'ALLOW',
        metadata: { challenge_id: challengeId, purpose: body.purpose },
      });
    });

    emitSafeStructuredLog('auth.otp.requested', {
      correlationId: headers.correlationId,
      tenantId: headers.tenantId,
      challengeId,
    });

    return reply.status(201).send({
      challenge_id: challengeId,
      expires_in_s: 300,
      ...(isDevOrTest ? { dev_otp: otp } : {}),
    });
  });

  app.post('/v2/auth/otp/verify', async (req, reply) => {
    const headers = parseMutatingHeaders(req);
    const body = OtpVerifySchema.parse(req.body);

    const authResult = await withSystemTx(async (client) => {
      const challengeRes = await client.query<{ id: string; otp_hash: string }>(
        `SELECT id, otp_hash
           FROM otp_challenges
          WHERE tenant_id = $1
            AND phone_e164 = $2
            AND purpose = $3
            AND consumed_at IS NULL
            AND expires_at > now()
          ORDER BY created_at DESC
          LIMIT 1`,
        [headers.tenantId, body.phone_e164, body.purpose],
      );

      const challenge = challengeRes.rows[0];
      if (!challenge || challenge.otp_hash !== hashOtp(body.otp_code)) {
        throw new AppError({ code: 'UNAUTHORIZED', message: 'Invalid or expired OTP' });
      }

      await client.query(`UPDATE otp_challenges SET consumed_at = now() WHERE id = $1`, [challenge.id]);

      const userRes = await client.query<{
        id: string;
        tenant_id: string;
        role: UserRole;
        sub_role: SubRole;
        org_id: string | null;
        mfa_enabled: boolean;
        status: string;
      }>(
        `SELECT id, tenant_id, role, sub_role, org_id, mfa_enabled, status
           FROM users
          WHERE phone_e164 = $1 AND tenant_id = $2`,
        [body.phone_e164, headers.tenantId],
      );

      const user = userRes.rows[0];
      if (!user || user.status !== 'ACTIVE') {
        throw new AppError({ code: 'UNAUTHORIZED', message: 'Account not found or suspended' });
      }

      const stepUpScopes = body.purpose === 'LOGIN' ? [] : [body.purpose];
      const needMfa = requiresMfa(user.role) || user.mfa_enabled;

      if (needMfa) {
        const challengeToken = signAccessToken(
          {
            sub: user.id,
            tenantId: user.tenant_id,
            role: user.role,
            subRole: user.sub_role,
            orgId: user.org_id,
            mfaVerified: false,
            stepUpScopes,
          },
          300,
        );
        return {
          access_token: '',
          expires_in_s: 300,
          mfa_required: true,
          challenge_token: challengeToken,
          user: {
            id: user.id,
            role: user.role,
            sub_role: user.sub_role,
            org_id: user.org_id,
          },
        };
      }

      const accessToken = signAccessToken({
        sub: user.id,
        tenantId: user.tenant_id,
        role: user.role,
        subRole: user.sub_role,
        orgId: user.org_id,
        mfaVerified: false,
        stepUpScopes,
      });

      return {
        access_token: accessToken,
        refresh_token: randomUUID(),
        expires_in_s: 900,
        mfa_required: false,
        user: {
          id: user.id,
          role: user.role,
          sub_role: user.sub_role,
          org_id: user.org_id,
        },
      };
    });

    return reply.status(200).send(authResult);
  });

  app.post('/v2/auth/mfa/verify', async (req, reply) => {
    const headers = parseMutatingHeaders(req);
    const body = MfaVerifySchema.parse(req.body);
    const challengeClaims = verifyAccessToken(body.challenge_token);

    if (challengeClaims.tenantId !== headers.tenantId) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Tenant mismatch on MFA challenge' });
    }

    const tokenPayload = await withSystemTx(async (client) => {
      const userRes = await client.query<{
        id: string;
        tenant_id: string;
        role: UserRole;
        sub_role: SubRole;
        org_id: string | null;
        mfa_secret_enc: Buffer | null;
        status: string;
      }>(
        `SELECT id, tenant_id, role, sub_role, org_id, mfa_secret_enc, status
           FROM users
          WHERE id = $1 AND tenant_id = $2`,
        [challengeClaims.sub, headers.tenantId],
      );

      const user = userRes.rows[0];
      if (!user || user.status !== 'ACTIVE' || !user.mfa_secret_enc) {
        throw new AppError({ code: 'UNAUTHORIZED', message: 'MFA enrollment missing' });
      }

      const secretBase32 = user.mfa_secret_enc.toString('utf8');
      if (!verifyTotpCode(secretBase32, body.totp_code)) {
        throw new AppError({ code: 'UNAUTHORIZED', message: 'Invalid TOTP MFA code' });
      }

      const accessToken = signAccessToken({
        sub: user.id,
        tenantId: user.tenant_id,
        role: user.role,
        subRole: user.sub_role,
        orgId: user.org_id,
        mfaVerified: true,
        stepUpScopes: challengeClaims.stepUpScopes,
      });

      await recordWormIctAudit(client, services.storage, {
        tenantId: headers.tenantId,
        correlationId: headers.correlationId,
        actorId: user.id,
        action: 'AUTH_MFA_VERIFY',
        outcome: 'ALLOW',
      });

      return {
        access_token: accessToken,
        refresh_token: randomUUID(),
        expires_in_s: 900,
        mfa_required: false,
        user: {
          id: user.id,
          role: user.role,
          sub_role: user.sub_role,
          org_id: user.org_id,
        },
      };
    });

    return reply.status(200).send(tokenPayload);
  });
}
