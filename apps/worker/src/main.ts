import { createPool } from '@navikont/db'
import { tick, type Channel } from './index.ts'

const need = (k: string) => { const v = process.env[k]; if (!v) { console.error(`Missing environment variable: ${k}`); process.exit(1) } return v }
const pool = createPool(need('DATABASE_URL'), 4)
const env = need('APP_ENV'), dataset = need('EXPECTED_DATASET_ID')
const m = (await pool.query('SELECT app_env, dataset_id FROM deployment_marker')).rows[0]
if (m?.app_env !== env || m?.dataset_id !== dataset) { console.error('Database identity does not match this environment'); process.exit(1) }

// No push provider is approved yet: the adapter records nothing and sends nothing outside this process.
const channel: Channel = { deliver: async (x) => { if (env === 'production') throw new Error('NOTIFICATION_PROVIDER_NOT_CONFIGURED'); console.log(JSON.stringify({ level: 'info', msg: 'synthetic notification', key: x.dedupeKey })) } }
let stop = false
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { stop = true })
while (!stop) {
  try { console.log(JSON.stringify({ level: 'info', msg: 'heartbeat', ...(await tick({ pool, now: () => new Date(), channel })) })) }
  catch (e) { console.error(JSON.stringify({ level: 'error', name: (e as Error).name, code: (e as { code?: string }).code })) }
  for (let i = 0; i < 15 && !stop; i++) await new Promise((r) => setTimeout(r, 1000))
}
await pool.end()
