import type { PoolClient } from 'pg';

export interface RxEscalationResult {
  escalatedCount: number;
  orderLineIds: string[];
}

/**
 * INV-06 / AC-01: Pages duty pharmacist if a superseded Rx freeze remains unacknowledged at +5 min.
 */
export async function runRxSupersedeEscalationSweep(client: PoolClient): Promise<RxEscalationResult> {
  const res = await client.query<{ id: string }>(
    `UPDATE pharmacy_order_lines
        SET escalated_at = now(),
            version = version + 1
      WHERE superseded_frozen = true
        AND pharmacist_ack_at IS NULL
        AND escalation_due_at IS NOT NULL
        AND escalation_due_at <= now()
        AND escalated_at IS NULL
      RETURNING id`,
  );

  return {
    escalatedCount: res.rowCount ?? 0,
    orderLineIds: res.rows.map((r) => r.id),
  };
}
