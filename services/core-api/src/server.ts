import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import { ZodError } from 'zod';
import { AppError } from '@aarogyatwin/contracts';
import { createDefaultServices, type CoreApiServices } from './context.js';
import { WsHub } from './ws/hub.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerFamilyMpiRoutes } from './modules/family-mpi/routes.js';
import { registerConsentRoutes } from './modules/consent/routes.js';
import { registerTwinRoutes } from './modules/twin/routes.js';
import { registerPillboxRoutes } from './modules/pillbox/routes.js';
import { registerRefillRoutes } from './modules/refills/routes.js';
import { registerProviderRoutes } from './modules/provider/routes.js';
import { registerPharmacyRoutes } from './modules/pharmacy/routes.js';
import { registerCommerceRoutes } from './modules/commerce/routes.js';
import { registerDiagnosticsRoutes } from './modules/diagnostics/routes.js';
import { registerCareRoutes } from './modules/care/routes.js';
import { registerAuditAndPayerRoutes } from './modules/audit/routes.js';
import { registerTelemedRoutes } from './modules/telemed/routes.js';
import { registerVoiceRoutes } from './modules/voice/routes.js';
import { registerGovernanceRoutes } from './modules/governance/routes.js';
import { emitSafeStructuredLog } from './middleware/logger.js';

export interface BuildServerOptions {
  services?: Partial<CoreApiServices>;
}

export async function buildCoreApiServer(options?: BuildServerOptions): Promise<{
  app: FastifyInstance;
  services: CoreApiServices;
}> {
  const app = Fastify({ logger: false });
  const wsHub = new WsHub();
  const services = createDefaultServices(wsHub, options?.services);

  await app.register(cors, { origin: true, credentials: true });
  await app.register(cookie);
  await app.register(websocket);

  app.addHook('onResponse', async (req, reply) => {
    const corrRaw = req.headers['x-correlation-id'];
    const correlationId = typeof corrRaw === 'string' ? corrRaw : 'none';
    emitSafeStructuredLog('http.response', {
      method: req.method,
      path: req.routeOptions.url ?? req.url.split('?')[0],
      statusCode: reply.statusCode,
      correlationId,
    });
  });

  app.setErrorHandler((err, req, reply) => {
    const corrRaw = req.headers['x-correlation-id'];
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const correlationId = typeof corrRaw === 'string' && uuidRe.test(corrRaw) ? corrRaw : crypto.randomUUID();

    if (err instanceof AppError) {
      return reply.status(err.statusCode).send(err.toPayload(correlationId));
    }

    if (err instanceof ZodError) {
      const hasUnknownKey = err.issues.some((i) => i.code === 'unrecognized_keys');
      const code = hasUnknownKey ? 'UNKNOWN_FIELDS' : 'VALIDATION_ERROR';
      const appErr = new AppError({
        code,
        message: 'Request validation failed',
        fieldErrors: err.issues.map((issue) => ({
          field: issue.path.join('.') || 'body',
          rule_id: issue.code.toUpperCase(),
          message: issue.message,
        })),
      });
      return reply.status(appErr.statusCode).send(appErr.toPayload(correlationId));
    }

    const fastifyErr = err as { statusCode?: number; message?: string };
    if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      const clientErr = new AppError({
        code: 'VALIDATION_ERROR',
        message: fastifyErr.message ?? 'Invalid request',
        retryable: false,
      });
      return reply.status(400).send(clientErr.toPayload(correlationId));
    }

    const errMeta = err instanceof Error ? { errorName: err.name } : {};
    emitSafeStructuredLog('http.internal_error', {
      correlationId,
      ...errMeta,
    });
    const fallback = new AppError({
      code: 'SERVICE_UNAVAILABLE',
      message: 'Internal error',
      retryable: true,
    });
    return reply.status(500).send(fallback.toPayload(correlationId));
  });

  app.get('/health', async () => ({ status: 'ok', service: 'core-api' }));

  wsHub.registerRoutes(app);
  registerAuthRoutes(app, services);
  registerFamilyMpiRoutes(app, services);
  registerConsentRoutes(app, services);
  registerTwinRoutes(app, services);
  registerPillboxRoutes(app);
  registerRefillRoutes(app);
  registerProviderRoutes(app, services);
  registerPharmacyRoutes(app);
  registerCommerceRoutes(app, services);
  registerDiagnosticsRoutes(app);
  registerCareRoutes(app);
  registerAuditAndPayerRoutes(app, services);
  registerTelemedRoutes(app);
  registerVoiceRoutes(app);
  registerGovernanceRoutes(app, services);

  return { app, services };
}
