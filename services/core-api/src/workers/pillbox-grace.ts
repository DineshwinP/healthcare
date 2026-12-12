import type { PoolClient } from 'pg';

export interface GraceEscalationResult {
  escalatedCount: number;
  occurrenceIds: string[];
}

/**
 * Transitions overdue pillbox occurrences past `effective_grace_at` to UNCONFIRMED
 * and records durable `escalated_at` timestamps so restarts never double-escalate.
 */
export async function runPillboxGraceSweep(client: PoolClient): Promise<GraceEscalationResult> {
  const res = await client.query<{ id: string }>(
    `UPDATE dose_occurrences
        SET status = 'UNCONFIRMED',
            escalated_at = now(),
            version = version + 1
      WHERE status IN ('SCHEDULED','DUE','SNOOZED')
        AND effective_grace_at <= now()
        AND escalated_at IS NULL
      RETURNING id`,
  );

  return {
    escalatedCount: res.rowCount ?? 0,
    occurrenceIds: res.rows.map((r) => r.id),
  };
}
