import { expect, it } from 'vitest'
import { podcastStore, validPodcast } from '../src/podcasts.ts'
import { Journey, World, ok } from './world.ts'

const podcast = { locale: 'tr-TR', title: 'Örnek', duration: 3000, bytes: 144044, starts: [0, 1100],
  captions: ['Bir.', 'İki.'], sha256: 'a'.repeat(64) } as const

it('delivers only the approved version to an eligible patient, with a short-lived private URL', async () => {
  const store = podcastStore({ APP_ENV: 'test', MEDIA_ENDPOINT: 'https://objects.invalid', MEDIA_BUCKET: 'private',
    MEDIA_REGION: 'auto', MEDIA_ACCESS_KEY_ID: 'fake', MEDIA_SECRET_ACCESS_KEY: 'fake' })!
  const w = await World.create(store.sign)
  try {
    const j = await new Journey(w).open()
    const url = `/episodes/${j.e}/content/M1-D1`
    const link = `${url}/podcast`
    const [draft] = await w.sql(`INSERT INTO content_versions(tenant_id, content_key, version, module, title, blocks, source_refs, sha256, status, environment, podcast)
      SELECT tenant_id, content_key, 2, module, title, blocks, source_refs, $1, 'DRAFT', environment, $2
      FROM content_versions WHERE id=$3 RETURNING id, tenant_id`, ['b'.repeat(64), podcast,
        ok(await w.admin.get('/admin/content')).find((v: any) => v.content_key === 'M1-D1').id])
    const params = { contentId: draft.id }
    expect((await j.p.get(link)).body.error).toBe('GATE_CLOSED')
    await j.eligible()
    expect(ok(await j.p.get(url)).podcast).toBeUndefined()
    expect((await j.p.get(link)).status).toBe(404)
    expect((await w.admin.cmd('approveContent', params, { note: 'test' })).body.error).toBe('CONTENT_VERSION_CHANGED')
    ok(await w.admin.cmd('approveContent', params, { note: 'test', expectedSha256: 'b'.repeat(64) }))
    expect((await j.p.get(link)).status).toBe(404)
    ok(await w.admin.cmd('publishContent', params, { environment: 'test' }))
    expect(ok(await j.p.get(url))).toMatchObject({ version: 2, podcast, syntheticPreview: false })
    const signed = new URL(ok(await j.p.get(link)).url)
    expect(signed.pathname).toBe(`/private/test/${draft.tenant_id}/podcasts/${podcast.sha256}.wav`)
    expect(signed.searchParams.get('X-Amz-Expires')).toBe('120')
    expect((await w.otherPatient.get(link)).status).not.toBe(200)
    expect((await w.doctor.get(link)).status).toBe(403)
    expect((await j.view()).exposures).toEqual([])
    const exposure = { contentKey: 'M1-D1', modality: 'AUDIO', contentVersion: 2 }
    expect((await j.p.cmd('recordExposure', j.ep, { ...exposure, contentVersion: 1 })).body.error).toBe('CONTENT_VERSION_CHANGED')
    ok(await j.p.cmd('recordExposure', j.ep, exposure))
    expect((await j.view()).exposures).toEqual(['M1-D1'])
    await expect(w.sql('UPDATE content_versions SET podcast=NULL WHERE id=$1', [draft.id])).rejects.toThrow(/new draft/)
    ok(await j.p.cmd('declareSafety', j.ep, { text: 'test' }))
    expect((await j.p.get(link)).status).not.toBe(200)
  } finally { await w.close() }
})

it('rejects mismatched cue boundaries and incomplete media configuration', () => {
  expect(validPodcast({ ...podcast, starts: [0, 0], captions: [...podcast.captions] })).toBe(false)
  expect(podcastStore({})).toBeNull()
  expect(() => podcastStore({ MEDIA_BUCKET: 'private' })).toThrow()
})
