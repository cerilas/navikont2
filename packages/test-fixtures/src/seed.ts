import { createPool, migrate } from '@navikont/db'
import { FIXTURE, seed } from './index.ts'

const url = process.env.DATABASE_URL, env = process.env.APP_ENV, dataset = process.env.EXPECTED_DATASET_ID
if (!url || !env || !dataset) { console.error('DATABASE_URL, APP_ENV and EXPECTED_DATASET_ID are required'); process.exit(1) }
const pool = createPool(url, 2)
await migrate(pool, { appEnv: env, datasetId: dataset })
await seed(pool, new Date())
console.log('Synthetic accounts:', Object.values(FIXTURE).join(', '))
await pool.end()
