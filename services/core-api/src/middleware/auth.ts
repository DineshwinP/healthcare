import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { AppError, type ConsentScope, type SubRole, type UserRole } from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import type { PoolClient } from 'pg';

export interface AuthClaims {
  sub: string; // user id
  tenantId: string;
  role: UserRole;
  subRole: SubRole;
  orgId: string | null;
  mfaVerified: boolean;
  stepUpScopes: string[];
  exp: number;
  jti: string;
}

const JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ?? 'aarogya_dev_jwt_secret_change_in_prod_32bytes_min';

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

function base64UrlDecode(str: string): Buffer {
  return Buffer.from(str, 'base64url');
}

export function signAccessToken(
  claims: Omit<AuthClaims, 'exp' | 'jti'>,
  ttlSeconds = 900,
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadObj: AuthClaims = {
    ...claims,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    jti: randomUUID(),
  };
  const payload = base64UrlEncode(JSON.stringify(payloadObj));
  const data = `${header}.${payload}`;
  const sig = createHmac('sha256', JWT_ACCESS_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyAccessToken(token: string): AuthClaims {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new AppError({ code: 'UNAUTHORIZED', message: 'Invalid token format' });
  }
  const [header, payload, sig] = parts;
  if (!header || !payload || !sig) {
    throw new AppError({ code: 'UNAUTHORIZED', message: 'Invalid token parts' });
  }
  const data = `${header}.${payload}`;
  const expectedSig = createHmac('sha256', JWT_ACCESS_SECRET).update(data).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new AppError({ code: 'UNAUTHORIZED', message: 'Invalid token signature' });
  }
  const decoded = JSON.parse(base64UrlDecode(payload).toString('utf8')) as AuthClaims;
  if (decoded.exp <= Math.floor(Date.now() / 1000)) {
    throw new AppError({ code: 'UNAUTHORIZED', message: 'Access token expired' });
  }
  return decoded;
}

export function extractAuthClaims(req: FastifyRequest): AuthClaims {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError({ code: 'UNAUTHORIZED', message: 'Missing bearer authorization' });
  }
  return verifyAccessToken(authHeader.slice('Bearer '.length).trim());
}

/**
 * RFC 6238 TOTP generator & verifier (Base32 secret).
 */
function decodeBase32(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = input.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpCode(secretBase32: string, timestampMs = Date.now()): string {
  const step = Math.floor(timestampMs / 30_000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const key = decodeBase32(secretBase32);
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const code =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, code: string, timestampMs = Date.now()): boolean {
  for (const offsetSteps of [-1, 0, 1]) {
    const candidate = generateTotpCode(secretBase32, timestampMs + offsetSteps * 30_000);
    if (candidate === code) {
      return true;
    }
  }
  return false;
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * INV-08: Server-side live consent grant evaluation + mandatory access_events audit row.
 */
export async function assertMemberAccessAndAudit(
  client: PoolClient,
  params: {
    claims: AuthClaims;
    subjectMemberId: string;
    requiredScope: ConsentScope;
    resourceType: string;
    resourceId: string;
    action: string;
    correlationId: string;
  },
): Promise<{ grantId: string | null }> {
  const { claims, subjectMemberId, requiredScope } = params;

  const insertAudit = async (outcome: 'ALLOW' | 'DENY', grantId: string | null) => {
    await client.query(
      `INSERT INTO access_events
        (tenant_id, actor_id, role, subject_member_id, grant_id, resource_type, resource_id, action, outcome, correlation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        claims.tenantId,
        claims.sub,
        claims.role,
        subjectMemberId,
        grantId,
        params.resourceType,
        params.resourceId,
        params.action,
        outcome,
        params.correlationId,
      ],
    );
  };

  // Self or primary family owner check for PATIENT
  const memberRes = await client.query<{ user_id: string | null; primary_user_id: string }>(
    `SELECT fm.user_id, f.primary_user_id
       FROM family_members fm
       JOIN families f ON f.id = fm.family_id
      WHERE fm.id = $1 AND fm.tenant_id = $2`,
    [subjectMemberId, claims.tenantId],
  );

  const member = memberRes.rows[0];
  if (!member) {
    await insertAudit('DENY', null);
    throw new AppError({ code: 'NOT_FOUND', message: 'Family member not found' });
  }

  if (claims.role === 'PATIENT' && (member.user_id === claims.sub || member.primary_user_id === claims.sub)) {
    await insertAudit('ALLOW', null);
    return { grantId: null };
  }

  // Otherwise require an active, non-revoked, non-expired grant (and ACTIVE if nominee)
  const grantRes = await client.query<{ id: string }>(
    `SELECT id
       FROM consent_grants
      WHERE tenant_id = $1
        AND subject_member_id = $2
        AND grantee_actor_id = $3
        AND revoked_at IS NULL
        AND starts_at <= now()
        AND expires_at > now()
        AND ($4 = ANY(scopes))
        AND (nominee_status = 'NONE' OR nominee_status = 'ACTIVE')
      ORDER BY grant_version DESC, created_at DESC
      LIMIT 1`,
    [claims.tenantId, subjectMemberId, claims.sub, requiredScope],
  );

  const grant = grantRes.rows[0];
  if (!grant) {
    await insertAudit('DENY', null);
    throw new AppError({
      code: 'FORBIDDEN',
      message: `Missing active consent grant with scope ${requiredScope}`,
    });
  }

  await insertAudit('ALLOW', grant.id);
  return { grantId: grant.id };
}

/**
 * Helper for standalone live grant check inside its own RLS transaction (e.g. WebSocket checks).
 */
export async function checkLiveConsentGrant(params: {
  tenantId: string;
  actorId: string;
  role: UserRole;
  subjectMemberId: string;
  requiredScope: ConsentScope;
}): Promise<boolean> {
  return withTenantTx({ tenantId: params.tenantId, actorId: params.actorId }, async (client) => {
    const memberRes = await client.query<{ user_id: string | null; primary_user_id: string }>(
      `SELECT fm.user_id, f.primary_user_id
         FROM family_members fm
         JOIN families f ON f.id = fm.family_id
        WHERE fm.id = $1 AND fm.tenant_id = $2`,
      [params.subjectMemberId, params.tenantId],
    );
    const member = memberRes.rows[0];
    if (!member) return false;
    if (params.role === 'PATIENT' && (member.user_id === params.actorId || member.primary_user_id === params.actorId)) {
      return true;
    }
    const res = await client.query<{ id: string }>(
      `SELECT id FROM consent_grants
        WHERE tenant_id = $1
          AND subject_member_id = $2
          AND grantee_actor_id = $3
          AND revoked_at IS NULL
          AND starts_at <= now()
          AND expires_at > now()
          AND ($4 = ANY(scopes))
          AND (nominee_status = 'NONE' OR nominee_status = 'ACTIVE')
        LIMIT 1`,
      [params.tenantId, params.subjectMemberId, params.actorId, params.requiredScope],
    );
    return (res.rowCount ?? 0) > 0;
  });
}
