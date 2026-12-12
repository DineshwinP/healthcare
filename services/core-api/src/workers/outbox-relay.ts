import { Kafka } from 'kafkajs';
import type { PoolClient } from 'pg';
import { KafkaEnvelopeSchema } from '@aarogyatwin/contracts';
import type { WsHub } from '../ws/hub.js';

export interface OutboxRelayResult {
  relayedCount: number;
  kafkaPublished: boolean;
  opensearchSynced: number;
}

export async function runOutboxRelayBatch(
  client: PoolClient,
  options: {
    wsHub: WsHub;
    kafkaBrokers?: string;
    opensearchUrl?: string;
    skipExternalNetwork?: boolean;
  },
): Promise<OutboxRelayResult> {
  const res = await client.query<{
    event_id: string;
    tenant_id: string;
    aggregate_id: string;
    topic: string;
    sequence: string;
    payload_ref: string;
    schema_version: string;
    correlation_id: string;
    occurred_at: string;
  }>(
    `SELECT event_id, tenant_id, aggregate_id, topic, sequence::text, payload_ref, schema_version, correlation_id, occurred_at
       FROM outbox_events
      WHERE published_at IS NULL
      ORDER BY occurred_at ASC
      LIMIT 50
      FOR UPDATE SKIP LOCKED`,
  );

  if (res.rows.length === 0) {
    return { relayedCount: 0, kafkaPublished: false, opensearchSynced: 0 };
  }

  let kafkaPublished = false;
  let opensearchSynced = 0;

  const brokers = options.kafkaBrokers ?? process.env.KAFKA_BROKERS;
  let producer: ReturnType<Kafka['producer']> | null = null;
  if (brokers && !options.skipExternalNetwork) {
    try {
      const kafka = new Kafka({ clientId: 'aarogyatwin-core-outbox', brokers: brokers.split(','), retry: { retries: 1 } });
      producer = kafka.producer();
      await producer.connect();
    } catch {
      producer = null;
    }
  }

  try {
    for (const row of res.rows) {
      const envelope = KafkaEnvelopeSchema.parse({
        event_id: row.event_id,
        tenant_id: row.tenant_id,
        aggregate_id: row.aggregate_id,
        sequence: Number.parseInt(row.sequence, 10),
        occurred_at: new Date(row.occurred_at).toISOString(),
        correlation_id: row.correlation_id,
        schema_version: '1',
        payload_ref: row.payload_ref,
      });

      if (producer) {
        await producer.send({
          topic: row.topic,
          messages: [{ key: envelope.aggregate_id, value: JSON.stringify(envelope) }],
        });
        kafkaPublished = true;
      }

      // Sync public non-PHI provider listings to OpenSearch & WebSocket subscribers
      if (
        row.topic === 'provider.listing.published.v1' ||
        row.topic === 'provider.listing.suspended.v1' ||
        row.topic === 'provider.tariff.changed.v1'
      ) {
        const listingRes = await client.query<{
          id: string;
          facility_id: string;
          listing_type: string;
          status: string;
          published_version: number;
          facility_name: string;
          facility_type: string;
          kyc_status: string;
        }>(
          `SELECT pl.id, pl.facility_id, pl.listing_type, pl.status, pl.published_version,
                  pf.name AS facility_name, pf.facility_type, pf.kyc_status
             FROM provider_listings pl
             JOIN provider_facilities pf ON pf.id = pl.facility_id
            WHERE pl.id = $1`,
          [row.aggregate_id],
        );
        const listing = listingRes.rows[0];
        const osUrl = options.opensearchUrl ?? process.env.OPENSEARCH_URL;
        if (listing && osUrl && !options.skipExternalNetwork) {
          try {
            await fetch(`${osUrl}/provider_listings_public/_doc/${listing.id}?refresh=true`, {
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                listing_id: listing.id,
                facility_id: listing.facility_id,
                facility_name: listing.facility_name,
                facility_type: listing.facility_type,
                listing_type: listing.listing_type,
                status: listing.status,
                published_version: listing.published_version,
              }),
            });
            opensearchSynced += 1;
          } catch {
            // OpenSearch best-effort projection; DB remains authoritative
          }
        }

        await options.wsHub.publishChannelFrame({
          channel: 'provider_listings',
          tenantId: row.tenant_id,
          payloadRef: row.payload_ref,
          eventType: row.topic,
        });
      }

      await client.query(`UPDATE outbox_events SET published_at = now() WHERE event_id = $1`, [row.event_id]);
    }
  } finally {
    if (producer) {
      await producer.disconnect().catch(() => undefined);
    }
  }

  return {
    relayedCount: res.rows.length,
    kafkaPublished,
    opensearchSynced,
  };
}
