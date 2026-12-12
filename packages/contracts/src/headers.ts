import { z } from 'zod';

export const UuidSchema = z.string().uuid();

export const MutatingHeadersSchema = z
  .object({
    'idempotency-key': z.string().uuid(),
    'x-correlation-id': z.string().uuid(),
    'x-tenant-id': z.string().uuid(),
  })
  .passthrough();

export const CorrelationHeadersSchema = z
  .object({
    'x-correlation-id': z.string().uuid().optional(),
    'x-tenant-id': z.string().uuid().optional(),
  })
  .passthrough();

export const HEADER_NAMES = {
  IDEMPOTENCY_KEY: 'idempotency-key',
  CORRELATION_ID: 'x-correlation-id',
  TENANT_ID: 'x-tenant-id',
  AUTHORIZATION: 'authorization',
  CASE_RECEIPT: 'x-case-receipt',
  IF_MATCH: 'if-match',
} as const;
