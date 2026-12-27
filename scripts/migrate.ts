/** Pre-deploy migration. Uses the owner login; the API and worker use a separate restricted login. */
import { createPool, migrate, schemaVersion } from '../packages/db/src/index.ts'

const need = (k: string) => { const v = process.env[k]; if (!v) { console.error(`Missing environment variable: ${k}`); process.exit(1) } return v }
const pool = createPool(need('MIGRATION_DATABASE_URL'), 1)
try {
  await migrate(pool, { appEnv: need('APP_ENV'), datasetId: need('EXPECTED_DATASET_ID') })
  console.log(`Schema ready: ${schemaVersion()}`)
} catch (e) { console.error(`Migration failed: ${(e as Error).message}`); process.exitCode = 1 } finally { await pool.end() }
