import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'

pg.types.setTypeParser(20, Number) // bigint columns here are durations and sequences, well inside 2^53
export { pg }
export type Pool = pg.Pool
export type Tx = pg.PoolClient
/** An idle connection dropped by the server must not kill the process; the pool replaces it on next use. */
export const createPool = (connectionString: string, max = 10) => {
  const pool = new pg.Pool({ connectionString, max })
  pool.on('error', (e: Error & { code?: string }) => console.error(JSON.stringify({ level: 'error', event: 'db_idle_connection_lost', code: e.code ?? null })))
  return pool
}

const dir = join(import.meta.dirname, '../migrations')
export const migrationFiles = () => readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
export const schemaVersion = () => migrationFiles().at(-1)!.replace('.sql', '')

/** Runs as the owner role, once, under an advisory lock. Never called from build or from the API process. */
export async function migrate(pool: Pool, marker: { appEnv: string; datasetId: string }) {
  const c = await pool.connect()
  try {
    await c.query('SELECT pg_advisory_lock(726001)')
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())')
    for (const f of migrationFiles()) {
      const sql = readFileSync(join(dir, f), 'utf8')
      const sha = createHash('sha256').update(sql).digest('hex')
      const { rows } = await c.query('SELECT sha256 FROM schema_migrations WHERE name = $1', [f])
      if (rows[0]) {
        if (rows[0].sha256 !== sha) throw new Error(`Applied migration ${f} was modified`)
        continue
      }
      await c.query('BEGIN')
      try {
        await c.query(sql)
        await c.query('INSERT INTO schema_migrations (name, sha256) VALUES ($1, $2)', [f, sha])
        await c.query('COMMIT')
      } catch (e) {
        await c.query('ROLLBACK')
        throw e
      }
    }
    await c.query('GRANT SELECT ON schema_migrations TO navikont_app')
    const m = await c.query('SELECT app_env, dataset_id FROM deployment_marker')
    if (!m.rows[0]) await c.query('INSERT INTO deployment_marker (app_env, dataset_id) VALUES ($1, $2)', [marker.appEnv, marker.datasetId])
    else if (m.rows[0].app_env !== marker.appEnv || m.rows[0].dataset_id !== marker.datasetId) throw new Error('Database identity does not match the expected environment')
  } finally {
    await c.query('SELECT pg_advisory_unlock(726001)').catch(() => {})
    c.release()
  }
}

/** Every request runs as the restricted role with a transaction-local tenant; pooled connections cannot leak scope. */
export async function withTenant<T>(pool: Pool, tenantId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    await c.query('SET LOCAL ROLE navikont_app')
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId ?? ''])
    const r = await fn(c)
    await c.query('COMMIT')
    return r
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    c.release()
  }
}

export async function one<T = any>(tx: Tx, sql: string, args: unknown[] = []): Promise<T | null> {
  return ((await tx.query(sql, args)).rows[0] as T) ?? null
}
export async function many<T = any>(tx: Tx, sql: string, args: unknown[] = []): Promise<T[]> {
  return (await tx.query(sql, args)).rows as T[]
}
/** Column names always come from code, never from request input. */
export async function insert<T = any>(tx: Tx, table: string, row: Record<string, unknown>): Promise<T> {
  const keys = Object.keys(row).filter((k) => row[k] !== undefined)
  const vals = keys.map((k) => { const v = row[k]; return v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v })
  const { rows } = await tx.query(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`, vals)
  return rows[0] as T
}
