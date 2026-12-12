import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { AppError, MutatingHeadersSchema } from '@aarogyatwin/contracts';
import type { PoolClient } from 'pg';

export interface ParsedMutatingHeaders {
  idempotencyKey: string;
  correlationId: string;
  tenantId: string;
}

export function parseMutatingHeaders(req: FastifyRequest): ParsedMutatingHeaders {
  const parsed = MutatingHeadersSchema.safeParse(req.headers);
  if (!parsed.success) {
    throw new AppError({
      code: 'VALIDATION_ERROR',
      message: 'Missing or invalid required mutating headers (Idempotency-Key, X-Correlation-Id, X-Tenant-Id)',
      fieldErrors: parsed.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'headers',
        rule_id: 'REQUIRED_HEADER',
        message: issue.message,
      })),
    });
  }
  return {
    idempotencyKey: parsed.data['idempotency-key'],
    correlationId: parsed.data['x-correlation-id'],
    tenantId: parsed.data['x-tenant-id'],
  };
}

export function parseCorrelationAndTenant(req: FastifyRequest, fallbackTenantId?: string): {
  correlationId: string;
  tenantId: string;
} {
  const corrRaw = req.headers['x-correlation-id'];
  const tenantRaw = req.headers['x-tenant-id'];
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const correlationId = typeof corrRaw === 'string' && uuidRegex.test(corrRaw) ? corrRaw : crypto.randomUUID();
  const tenantId =
    typeof tenantRaw === 'string' && uuidRegex.test(tenantRaw)
      ? tenantRaw
      : fallbackTenantId ?? '11111111-1111-4111-8111-111111111111';
  return { correlationId, tenantId };
}

export function hashRequestBody(body: unknown): string {
  const canonical = JSON.stringify(body ?? {});
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * Strip any secret/media token keys before storing an idempotent receipt.
 */
function stripEphemeralTokens(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(stripEphemeralTokens);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const lk = k.toLowerCase();
    if (lk === 'token' || lk === 'media_token' || lk === 'livekit_token' || lk === 'presigned_url') {
      continue;
    }
    out[k] = stripEphemeralTokens(v);
  }
  return out;
}

export async function runWithIdempotency<T extends Record<string, unknown>>(
  client: PoolClient,
  params: {
    tenantId: string;
    actorScope: string;
    operation: string;
    idempotencyKey: string;
    requestBody: unknown;
  },
  execute: () => Promise<{ status: number; body: T }>,
): Promise<{ status: number; body: T; replayed: boolean }> {
  const reqHash = hashRequestBody(params.requestBody);

  const existing = await client.query<{
    request_sha256: string;
    http_status: number;
    response_jsonb: T;
  }>(
    `SELECT request_sha256, http_status, response_jsonb
       FROM idempotency_records
      WHERE tenant_id = $1
        AND actor_scope = $2
        AND operation = $3
        AND idempotency_key = $4
        AND expires_at > now()`,
    [params.tenantId, params.actorScope, params.operation, params.idempotencyKey],
  );

  const hit = existing.rows[0];
  if (hit) {
    if (hit.request_sha256 !== reqHash) {
      throw new AppError({
        code: 'KEY_REUSE',
        message: 'Idempotency-Key reused with different request payload',
      });
    }
    return { status: hit.http_status, body: hit.response_jsonb, replayed: true };
  }

  const result = await execute();
  const safeBody = stripEphemeralTokens(result.body) as T;

  await client.query(
    `INSERT INTO idempotency_records
      (tenant_id, actor_scope, operation, idempotency_key, request_sha256, http_status, response_jsonb, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now() + INTERVAL '48 hours')
     ON CONFLICT (tenant_id, actor_scope, operation, idempotency_key) DO NOTHING`,
    [
      params.tenantId,
      params.actorScope,
      params.operation,
      params.idempotencyKey,
      reqHash,
      result.status,
      JSON.stringify(safeBody),
    ],
  );

  return { status: result.status, body: result.body, replayed: false };
}
