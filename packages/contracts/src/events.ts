import { z } from 'zod';

export const KAFKA_TOPICS = [
  'consent.granted.v1',
  'consent.revoked.v1',
  'provider.listing.published.v1',
  'provider.tariff.changed.v1',
  'provider.listing.suspended.v1',
  'twin.fact.verified.v1',
  'rx.superseded.v1',
  'rx.order.status.v1',
  'inventory.changed.v1',
  'bed.capacity.changed.v1',
  'fleet.eta.v1',
  'sos.doctor.alerted.v1',
  'sos.doctor.cascaded.v1',
  'sos.triage.started.v1',
  'sos.ambulance.annotated.v1',
  'hospital.dispatch.planned.v1',
  'sos.closed.v1',
  'blood.verified.v1',
  'claim.status.v1',
  'security.incident.opened.v1',
] as const;

export const KafkaTopicSchema = z.enum(KAFKA_TOPICS);
export type KafkaTopic = z.infer<typeof KafkaTopicSchema>;

// INV-09: Canonical Kafka Envelope — strictly zero raw PII, PHI, GPS, phone numbers, or media tokens.
export const KafkaEnvelopeSchema = z
  .object({
    event_id: z.string().uuid(),
    tenant_id: z.string().uuid(),
    aggregate_id: z.string().uuid(),
    sequence: z.number().int().nonnegative(),
    occurred_at: z.string().datetime({ offset: true }),
    correlation_id: z.string().uuid(),
    schema_version: z.literal('1'),
    payload_ref: z.string().uuid(),
  })
  .strict();

export type KafkaEnvelope = z.infer<typeof KafkaEnvelopeSchema>;
