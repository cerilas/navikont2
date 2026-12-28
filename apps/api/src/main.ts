import { createPool } from '@navikont/db'
import { createApp, type AppConfig } from './app.ts'
import { otpFromEnv } from './otp.ts'
import { podcastStore } from './podcasts.ts'

const need = (k: string) => { const v = process.env[k]; if (!v) { console.error(`Missing environment variable: ${k}`); process.exit(1) } return v }
const appEnv = need('APP_ENV') as AppConfig['appEnv']
if (!['local', 'test', 'staging', 'production'].includes(appEnv)) { console.error('Invalid APP_ENV'); process.exit(1) }

const pool = createPool(need('DATABASE_URL'))
const config: AppConfig = {
  appEnv, datasetId: need('EXPECTED_DATASET_ID'), buildId: process.env.BUILD_ID ?? 'dev',
  syntheticLoginCode: appEnv === 'production' ? null : (process.env.SYNTHETIC_LOGIN_CODE ?? null),
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean),
}
// refuse to serve against the wrong database (old system, wrong environment)
const m = (await pool.query('SELECT app_env, dataset_id FROM deployment_marker').catch(() => ({ rows: [] as any[] }))).rows[0]
if (m?.app_env !== config.appEnv || m?.dataset_id !== config.datasetId) { console.error('Database identity does not match this environment'); process.exit(1) }

// row level security is void for owners and superusers, so a deployed API must not run as one
const who = (await pool.query(`SELECT rolsuper OR rolbypassrls OR EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND tableowner=current_user) AS privileged FROM pg_roles WHERE rolname=current_user`)).rows[0]
if (who?.privileged && ['staging', 'production'].includes(appEnv)) { console.error('DATABASE_URL must use the restricted runtime login'); process.exit(1) }

const media = podcastStore(process.env)
if (!media && appEnv === 'production') console.warn('Private media not configured. Podcast delivery is disabled.')
const app = await createApp({ pool, clock: { now: () => new Date() }, probe: { beforePublish: async () => {} }, config, otp: otpFromEnv(process.env), signPodcast: media?.sign })
app.enableShutdownHooks()
const port = Number(process.env.PORT ?? 3000)
await app.listen(port)
console.log(`API listening on ${port} (${appEnv})`)
