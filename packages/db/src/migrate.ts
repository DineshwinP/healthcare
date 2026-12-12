import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../migrations');

async function runMigrations(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL ?? 'postgresql://aarogya:aarogya_dev@localhost:5432/aarogyatwin';
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query('SELECT pg_advisory_lock(88420261)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const entries = await fs.readdir(MIGRATIONS_DIR);
    const upFiles = entries.filter((f) => f.endsWith('.up.sql')).sort();

    for (const file of upFiles) {
      const existing = await client.query<{ version: string }>(
        'SELECT version FROM schema_migrations WHERE version = $1',
        [file],
      );
      if (existing.rowCount && existing.rowCount > 0) {
        continue;
      }

      const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations(version) VALUES ($1)', [file]);
        await client.query('COMMIT');
        process.stdout.write(`Applied migration: ${file}\n`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }
    process.stdout.write('All PostgreSQL migrations verified and up to date.\n');
  } finally {
    await client.query('SELECT pg_advisory_unlock(88420261)').catch(() => undefined);
    client.release();
    await pool.end();
  }
}

runMigrations().catch((err) => {
  process.stderr.write(`Migration failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
