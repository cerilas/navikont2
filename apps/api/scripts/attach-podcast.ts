/** Operator-only. Never runs at boot, never clears blockers or publishes a lesson. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createPool, one, withTenant } from '@navikont/db'
import { podcastDirectory, podcastStore, publicPodcastPath, validPodcast } from '../src/podcasts.ts'

const { NAVIKONT_RECORDINGS: dir = podcastDirectory, APP_ENV: environment, EXPECTED_DATASET_ID: dataset, DATABASE_URL: db } = process.env
const [key, tenant, draft, expected] = process.argv.slice(2)
if (!dir || !key || !['M1-D1', 'M1-D2', 'M1-D3', 'M4-CORE'].includes(key)) throw new Error('Expected NAVIKONT_RECORDINGS and a podcast key')
const podcast = JSON.parse(readFileSync(join(dir, 'podcasts.json'), 'utf8'))[key]
const audio = readFileSync(join(dir, `${key}.wav`))
if (!validPodcast(podcast) || audio.length !== podcast.bytes || createHash('sha256').update(audio).digest('hex') !== podcast.sha256) {
  throw new Error('Invalid recording or captions')
}
if (!tenant && !draft && !expected) {
  console.log(`${key} · ${podcast.duration} ms · ${podcast.captions.length} captions · ${podcast.sha256} · dry run`)
} else {
  const bundled = publicPodcastPath(key, podcast.sha256)
  const store = bundled ? null : podcastStore(process.env)
  if ((!bundled && !store) || !db || !environment || !dataset || !tenant || !draft || !expected) throw new Error('Missing environment, storage or draft identity')
  const pool = createPool(db, 1)
  try {
    const marker = (await pool.query('SELECT app_env, dataset_id FROM deployment_marker')).rows[0]
    if (marker?.app_env !== environment || marker.dataset_id !== dataset) throw new Error('Wrong database')
    const args = [draft, key, environment, expected]
    const where = `id=$1 AND content_key=$2 AND environment=$3 AND sha256=$4 AND status='DRAFT' AND podcast IS NULL`
    const target = await withTenant(pool, tenant, tx => one(tx, `SELECT tenant_id FROM content_versions WHERE ${where}`, args))
    if (!target) throw new Error('Matching unmodified draft required')
    if (store) await store.upload(target.tenant_id, audio, podcast.sha256)
    const sha = createHash('sha256').update(JSON.stringify({ text: expected, podcast })).digest('hex')
    await withTenant(pool, tenant, async tx => {
      const result = await tx.query(`UPDATE content_versions SET podcast=$5, sha256=$6 WHERE ${where}`, [...args, podcast, sha])
      if (result.rowCount !== 1) throw new Error('Draft changed during upload')
    })
    console.log(`${key}: attached to draft ${draft}; not approved or published`)
  } finally {
    await pool.end()
  }
}
