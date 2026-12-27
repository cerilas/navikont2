/** Starts a persistent local PostgreSQL, migrates it and seeds synthetic data on first run. Ctrl+C stops it. */
import { join } from 'node:path'
import { createPool, migrate, pg } from '../packages/db/src/index.ts'
import { FIXTURE, seed } from '../packages/test-fixtures/src/index.ts'
import { startPg } from './pg.ts'

const port = Number(process.env.DEV_DB_PORT ?? 55432)
const { server, admin, url } = await startPg(join(import.meta.dirname, '../.pgdata/dev'), port, true)
const c = new pg.Client(`${admin}/postgres`)
await c.connect()
if (!(await c.query(`SELECT 1 FROM pg_database WHERE datname='navikont_v2_local'`)).rows[0]) await c.query('CREATE DATABASE navikont_v2_local')
await c.end()
const pool = createPool(url('navikont_v2_local'), 2)
await migrate(pool, { appEnv: 'local', datasetId: 'navikont-v2-local' })
if (!(await pool.query('SELECT 1 FROM organizations LIMIT 1')).rows[0]) await seed(pool, new Date())
await pool.end()
console.log(`DATABASE_URL=${url('navikont_v2_local')}`)
console.log(`Synthetic accounts: ${Object.values(FIXTURE).join(', ')}`)
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, async () => { await server.stop(); process.exit(0) })
setInterval(() => {}, 1 << 30)
