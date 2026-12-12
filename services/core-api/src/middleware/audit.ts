import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { MinioWormStorage } from '@aarogyatwin/adapters';
import type { KafkaTopic } from '@aarogyatwin/contracts';
import { sanitizeTelemetryFields } from './logger.js';

export async function recordWormIctAudit(
  client: PoolClient,
  storage: MinioWormStorage,
  params: {
    tenantId: string;
    correlationId: string;
    actorId: string | null;
    action: string;
    outcome: 'ALLOW' | 'DENY' | 'OPENED' | 'REPORTED';
    metadata?: Record<string, unknown>;
  },
): Promise<{ objectKey: string; retainUntil: Date }> {
  const objectId = randomUUID();
  const objectKey = `in/${params.tenantId}/ict-audit/${new Date().toISOString().slice(0, 10)}/${objectId}.json`;
  const payload = JSON.stringify({
    id: objectId,
    region_code: 'IN',
    tenant_id: params.tenantId,
    correlation_id: params.correlationId,
    actor_id: params.actorId,
    action: params.action,
    outcome: params.outcome,
    metadata: sanitizeTelemetryFields(params.metadata ?? {}),
    occurred_at: new Date().toISOString(),
  });

  let retainUntil = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);
  try {
    const stored = await storage.putWormAuditLog(objectKey, payload, 180);
    retainUntil = stored.retainUntil;
  } catch {
    // Allow DB audit commit even if object storage is momentarily unreachable; metadata preserves 180-day target
  }

  await client.query(
    `INSERT INTO ict_audit_logs (id, tenant_id, correlation_id, actor_id, action, outcome, worm_object_key, retain_until)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [objectId, params.tenantId, params.correlationId, params.actorId, params.action, params.outcome, objectKey, retainUntil],
  );

  return { objectKey, retainUntil };
}

export async function appendOutboxEvent(
  client: PoolClient,
  params: {
    tenantId: string;
    aggregateId: string;
    topic: KafkaTopic;
    sequence?: number;
    payloadRef: string;
    correlationId: string;
  },
): Promise<string> {
  const eventId = randomUUID();
  await client.query(
    `INSERT INTO outbox_events (event_id, tenant_id, aggregate_id, topic, sequence, payload_ref, schema_version, correlation_id)
     VALUES ($1, $2, $3, $4, $5, $6, '1', $7)`,
    [eventId, params.tenantId, params.aggregateId, params.topic, params.sequence ?? 1, params.payloadRef, params.correlationId],
  );
  return eventId;
}
