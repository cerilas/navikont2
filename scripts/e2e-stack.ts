/**
 * Full stack for E2E and demos: PostgreSQL, API, worker ticks and a movable clock. Synthetic data only; never deployed.
 * Throwaway by default. DEMO_DATA_DIR keeps the data between runs. One-time codes are captured here and read from /otp;
 * they reach a real phone only when the CERILAS_* variables are set, which `pnpm demo` does and the tests never do.
 */
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createPool, migrate, pg } from '../packages/db/src/index.ts'
import { seed } from '../packages/test-fixtures/src/index.ts'
import { createApp } from '../apps/api/src/app.ts'
import { otpFromEnv } from '../apps/api/src/otp.ts'
import { tick } from '../apps/worker/src/index.ts'
import { startPg } from './pg.ts'

/** E2E_PORT_OFFSET lets a second stack run beside one that is in use. */
const off = Number(process.env.E2E_PORT_OFFSET ?? 0)
const kept = process.env.DEMO_DATA_DIR ? resolve(process.env.DEMO_DATA_DIR) : null
if (kept) mkdirSync(kept, { recursive: true, mode: 0o700 })
const dir = kept ?? mkdtempSync(join(tmpdir(), 'navikont-e2e-'))
const clockFile = join(dir, 'clock-offset')
const { server, admin, url } = await startPg(join(dir, 'data'), 55434 + off, !!kept)
const c = new pg.Client(`${admin}/postgres`); await c.connect(); if (!(await c.query(`SELECT 1 FROM pg_database WHERE datname='e2e'`)).rows[0]) await c.query('CREATE DATABASE e2e'); await c.end()
const pool = createPool(url('e2e'), 8)
await migrate(pool, { appEnv: 'test', datasetId: 'navikont-v2-e2e' })
let offset = kept && existsSync(clockFile) ? Number(readFileSync(clockFile, 'utf8')) : 0, failPublish = false
const now = () => new Date(Date.now() + offset)
if (!(await pool.query('SELECT 1 FROM organizations LIMIT 1')).rows[0]) await seed(pool, now())
const real = otpFromEnv(process.env)
let captured: { phone: string; code: string; channel: string } | null = null
const otp = real ?? { send: async (phone: string, code: string, channel: string) => { captured = { phone, code, channel } } }
const app = await createApp({ pool, clock: { now }, probe: { beforePublish: async () => { if (failPublish) throw new Error('synthetic delivery failure') } }, config: { appEnv: 'test', datasetId: 'navikont-v2-e2e', buildId: 'e2e', syntheticLoginCode: 'test-code', allowedOrigins: ['localhost', '127.0.0.1'].flatMap((h) => [5173, 5174].map((p) => `http://${h}:${p + off}`)) }, otp })
await app.listen(3000 + off, '127.0.0.1')
createServer(async (q, r) => {
  const u = new URL(q.url!, 'http://x')
  if (u.pathname === '/advance') { offset += Number(u.searchParams.get('ms')) || 0; if (kept) writeFileSync(clockFile, String(offset)) }
  if (u.pathname === '/fail-publish') failPublish = u.searchParams.get('on') === '1'
  if (u.pathname === '/shot' && /^[a-z0-9-]+$/.test(u.searchParams.get('name') ?? '')) execFileSync('xcrun', ['simctl', 'io', 'booted', 'screenshot', join(import.meta.dirname, `../docs/evidence/screens/${u.searchParams.get('name')}.png`)], { stdio: 'ignore' })
  const t = u.pathname === '/tick' ? await tick({ pool, now, channel: { deliver: async () => {} } }) : null
  r.end(JSON.stringify({ now: now(), codes: real ? 'SENT' : 'CAPTURED', tick: t, ...(u.pathname === '/otp' && { otp: captured }) }))
}).listen(3999 + off, '127.0.0.1')
console.log(`E2E stack ready: API http://127.0.0.1:${3000 + off}, control http://127.0.0.1:${3999 + off}, codes ${real ? 'sent through Cerilas' : 'captured'}`)
let stopping = false
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, async () => { if (stopping) return; stopping = true; await app.close(); await pool.end(); await server.stop(); if (!kept) rmSync(dir, { recursive: true, force: true }); process.exit(0) })
