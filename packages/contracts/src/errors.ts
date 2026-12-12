import { z } from 'zod';

export const FieldErrorSchema = z
  .object({
    field: z.string().min(1),
    rule_id: z.string().min(1),
    message: z.string().min(1),
  })
  .strict();

export type FieldError = z.infer<typeof FieldErrorSchema>;

export const ErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'UNKNOWN_FIELDS',
  'COMMERCIAL_RANKING_FORBIDDEN',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'GUARDIAN_PROOF_REQUIRED',
  'LICENSE_EXPIRED',
  'TWO_PERSON_APPROVAL_REQUIRED',
  'NOT_FOUND',
  'VERSION_CONFLICT',
  'KEY_REUSE',
  'RESOURCE_LOCKED',
  'CASE_CLOSED',
  'TOKEN_EXPIRED',
  'DOMAIN_RULE_VIOLATION',
  'PHARM_CAP_EXCEEDED',
  'MAX_DEPENDENTS_EXCEEDED',
  'AMBER_REVIEW_REQUIRED',
  'RATE_LIMITED',
  'SERVICE_UNAVAILABLE',
]);

export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const ErrorPayloadSchema = z
  .object({
    code: ErrorCodeSchema,
    retryable: z.boolean(),
    correlation_id: z.string().uuid(),
    current_version: z.number().int().nonnegative().optional(),
    field_errors: z.array(FieldErrorSchema).optional(),
    message: z.string().optional(),
  })
  .strict();

export type ErrorPayload = z.infer<typeof ErrorPayloadSchema>;

export const ERROR_HTTP_STATUS = {
  VALIDATION_ERROR: 400,
  UNKNOWN_FIELDS: 400,
  COMMERCIAL_RANKING_FORBIDDEN: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  GUARDIAN_PROOF_REQUIRED: 403,
  LICENSE_EXPIRED: 403,
  TWO_PERSON_APPROVAL_REQUIRED: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  KEY_REUSE: 409,
  RESOURCE_LOCKED: 409,
  CASE_CLOSED: 410,
  TOKEN_EXPIRED: 410,
  DOMAIN_RULE_VIOLATION: 422,
  PHARM_CAP_EXCEEDED: 422,
  MAX_DEPENDENTS_EXCEEDED: 422,
  AMBER_REVIEW_REQUIRED: 422,
  RATE_LIMITED: 429,
  SERVICE_UNAVAILABLE: 503,
} as const satisfies Record<ErrorCode, number>;

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly retryable: boolean;
  public readonly currentVersion?: number;
  public readonly fieldErrors?: FieldError[];

  constructor(params: {
    code: ErrorCode;
    message?: string;
    retryable?: boolean;
    currentVersion?: number;
    fieldErrors?: FieldError[];
  }) {
    super(params.message ?? params.code);
    this.name = 'AppError';
    this.code = params.code;
    this.statusCode = ERROR_HTTP_STATUS[params.code];
    this.retryable = params.retryable ?? (this.statusCode === 409 || this.statusCode === 429 || this.statusCode === 503);
    if (params.currentVersion !== undefined) {
      this.currentVersion = params.currentVersion;
    }
    if (params.fieldErrors !== undefined) {
      this.fieldErrors = params.fieldErrors;
    }
  }

  toPayload(correlationId: string): ErrorPayload {
    const payload: ErrorPayload = {
      code: this.code,
      retryable: this.retryable,
      correlation_id: correlationId,
    };
    if (this.currentVersion !== undefined) {
      payload.current_version = this.currentVersion;
    }
    if (this.fieldErrors !== undefined && this.fieldErrors.length > 0) {
      payload.field_errors = this.fieldErrors;
    }
    if (this.message) {
      payload.message = this.message;
    }
    return payload;
  }
}
