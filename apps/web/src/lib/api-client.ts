import { QueryClient } from '@tanstack/react-query';
import { PILOT_IDS, type ErrorPayload } from './types';

export const CORE_API_URL =
  process.env.NEXT_PUBLIC_CORE_API_URL ?? 'http://localhost:4000';
export const EMERGENCY_API_URL =
  process.env.NEXT_PUBLIC_EMERGENCY_API_URL ?? 'http://localhost:4100';

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly correlationId: string;
  public readonly currentVersion?: number;
  public readonly fieldErrors?: ErrorPayload['field_errors'];

  constructor(params: {
    status: number;
    code: string;
    message: string;
    retryable: boolean;
    correlationId: string;
    currentVersion?: number;
    fieldErrors?: ErrorPayload['field_errors'];
  }) {
    super(params.message);
    this.name = 'ApiRequestError';
    this.status = params.status;
    this.code = params.code;
    this.retryable = params.retryable;
    this.correlationId = params.correlationId;
    if (params.currentVersion !== undefined) {
      this.currentVersion = params.currentVersion;
    }
    if (params.fieldErrors !== undefined) {
      this.fieldErrors = params.fieldErrors;
    }
  }
}

export function generateUuid(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const inFlightConfirmations = new Set<AbortController>();

export function registerInFlightConfirmation(controller: AbortController): () => void {
  inFlightConfirmations.add(controller);
  return () => {
    inFlightConfirmations.delete(controller);
  };
}

export function abortInFlightConfirmations(): void {
  for (const controller of [...inFlightConfirmations]) {
    controller.abort('MEMBER_SWITCHED');
    inFlightConfirmations.delete(controller);
  }
}

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        staleTime: 15_000,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: 0,
      },
    },
  });
}

export async function switchActiveMember(params: {
  queryClient: QueryClient;
  nextMemberId: string;
  onMemberChange: (memberId: string) => void;
}): Promise<void> {
  abortInFlightConfirmations();
  await params.queryClient.cancelQueries();
  params.queryClient.clear();
  params.onMemberChange(params.nextMemberId);
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  token?: string | null;
  tenantId?: string;
  idempotencyKey?: string;
  correlationId?: string;
  caseReceipt?: string | null;
  ifMatch?: string;
  isConfirmation?: boolean;
  signal?: AbortSignal;
}

export async function apiFetch<TResponse>(
  target: 'core' | 'emergency',
  path: string,
  options: ApiRequestOptions = {},
): Promise<TResponse> {
  const baseUrl = target === 'core' ? CORE_API_URL : EMERGENCY_API_URL;
  const method = options.method ?? 'GET';
  const correlationId = options.correlationId ?? generateUuid();
  const idempotencyKey = options.idempotencyKey ?? generateUuid();
  const tenantId = options.tenantId ?? PILOT_IDS.TENANT_ID;

  const headers: Record<string, string> = {
    'X-Correlation-Id': correlationId,
    'X-Tenant-Id': tenantId,
  };

  if (method !== 'GET') {
    headers['Idempotency-Key'] = idempotencyKey;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }
  if (options.caseReceipt) {
    headers['X-Case-Receipt'] = options.caseReceipt;
  }
  if (options.ifMatch) {
    headers['If-Match'] = options.ifMatch;
  }

  const controller = new AbortController();
  const unregister = options.isConfirmation ? registerInFlightConfirmation(controller) : null;

  const forwardAbort = (): void => {
    controller.abort(options.signal?.reason);
  };
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort(options.signal.reason);
    } else {
      options.signal.addEventListener('abort', forwardAbort, { once: true });
    }
  }

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    if (!response.ok) {
      let parsed: ErrorPayload | null = null;
      try {
        parsed = (await response.json()) as ErrorPayload;
      } catch {
        parsed = null;
      }
      throw new ApiRequestError({
        status: response.status,
        code: parsed?.code ?? `HTTP_${response.status}`,
        message: parsed?.message ?? `Request failed with status ${response.status}`,
        retryable: parsed?.retryable ?? response.status >= 500,
        correlationId: parsed?.correlation_id ?? correlationId,
        currentVersion: parsed?.current_version,
        fieldErrors: parsed?.field_errors,
      });
    }

    return (await response.json()) as TResponse;
  } catch (err) {
    if (err instanceof ApiRequestError) {
      throw err;
    }
    throw new ApiRequestError({
      status: 0,
      code: controller.signal.aborted ? 'REQUEST_ABORTED' : 'NETWORK_UNAVAILABLE',
      message:
        err instanceof Error && err.message
          ? err.message
          : 'Network unavailable or request aborted',
      retryable: !controller.signal.aborted,
      correlationId,
    });
  } finally {
    if (unregister) {
      unregister();
    }
    if (options.signal) {
      options.signal.removeEventListener('abort', forwardAbort);
    }
  }
}
