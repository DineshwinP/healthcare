import { Pool, type PoolClient } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

export * from './schema.js';
export * from './fixtures.js';

let sharedPool: Pool | null = null;

export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL ?? 'postgresql://aarogya:aarogya_dev@localhost:5432/aarogyatwin';
}

export function getPool(): Pool {
  if (!sharedPool) {
    sharedPool = new Pool({
      connectionString: getDatabaseUrl(),
      max: 20,
      idleTimeoutMillis: 30_000,
    });
  }
  return sharedPool;
}

export async function closePool(): Promise<void> {
  if (sharedPool) {
    const poolToClose = sharedPool;
    sharedPool = null;
    await poolToClose.end();
  }
}

export function getDb() {
  return drizzle(getPool(), { schema });
}

/**
 * Executes a callback inside a PostgreSQL transaction with strict non-superuser RLS enforcement.
 */
export async function withTenantTx<T>(
  params: { tenantId: string; actorId?: string | null; bypassRls?: boolean },
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE aarogya_app');
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [params.tenantId]);
    await client.query("SELECT set_config('app.current_actor_id', $1, true)", [params.actorId ?? '']);
    await client.query("SELECT set_config('app.bypass_rls', $1, true)", [params.bypassRls ? 'true' : 'false']);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Executes a system-level transaction bypassing RLS ONLY for cross-tenant public lookups (e.g. rotating QR hash).
 */
export async function withSystemTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.bypass_rls', 'true', true)");
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
