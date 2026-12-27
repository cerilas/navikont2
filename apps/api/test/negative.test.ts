/** Mandatory negatives from section 9: scope, role, stale source, idempotency, immutability, sessions. */
import request from 'supertest'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { commands, type CommandName } from '@navikont/contracts'
import { withTenant } from '@navikont/db'
import { DAY, HOUR, Journey, World, ok } from './world.ts'

let w: World, j: Journey
beforeEach(async () => { w = await World.create(); j = new Journey(w) })
afterEach(async () => { await w.close() })
const U = '00000000-0000-4000-8000-000000000000'
const ids = (e: string) => ({ episodeId: e, sessionId: U, eventId: U, orderId: U, measurementId: U, holdId: U, checkpointId: U, decisionId: U, requestId: U, roleId: U, contentId: U })

it('every clinical and patient command refuses the admin, and leaves a denied audit event', async () => {
  await j.open()
  const names = (Object.keys(commands) as CommandName[]).filter((n) => !(commands[n].roles as string[]).includes('ADMIN'))
  for (const n of names) expect([n, (await w.admin.cmd(n, ids(j.e))).status]).toEqual([n, 403])
  const [{ n }] = await w.sql(`SELECT count(*)::int AS n FROM audit_events WHERE role='ADMIN' AND result='DENIED'`); expect(n).toBe(names.length)
  expect((await w.admin.get(`/clinician/episodes/${j.e}`)).status).toBe(403); expect((await w.admin.get(`/episodes/${j.e}/patient-view`)).status).toBe(403)
  const overview = JSON.stringify(ok(await w.admin.get('/admin/overview'))); expect(overview).not.toContain('SENTETIK-00'); expect(overview).not.toContain('Sentetik Hasta')
})
it('another doctor, another tenant and another patient see nothing', async () => {
  await j.toPlan()
  w.doctor2 = await w.login('dr.ikinci'); w.otherDoctor = await w.login('dr.diger-kurum'); w.otherPatient = await w.login('hasta.diger-kurum')
  for (const c of [w.doctor2, w.otherDoctor]) { expect((await c.get(`/clinician/episodes/${j.e}`)).status).toBe(404); expect((await c.cmd('signOrder', j.ep, j.order('FLUID'))).status).toBe(404); expect(ok(await c.get('/clinician/queue'))).toEqual([]) }
  for (const c of [w.a, w.otherPatient]) { expect((await c.get(`/episodes/${j.e}/patient-view`)).status).toBe(404); expect((await c.cmd('createRequest', j.ep, { kind: 'CLINICAL', text: 'x' })).status).toBe(404) }
  expect((await w.otherDoctor.cmd('createEpisode', {}, { patientId: w.seeded.patients.a, timezone: 'Europe/Istanbul' })).status).toBe(404)
})
it('row level security isolates tenants even for raw SQL, and the runtime role cannot delete or rewrite history', async () => {
  await j.toDiary(); const s = await j.start(); await w.jump(HOUR); await j.fill(s)
  const other = w.seeded.otherTenant.id, own = w.seeded.tenant.id
  const count = (t: string | null) => withTenant(w.pool, t, async (tx) => (await tx.query('SELECT count(*)::int AS n FROM program_episodes')).rows[0].n)
  expect(await count(own)).toBe(1); expect(await count(other)).toBe(0); expect(await count(null)).toBe(0)
  await expect(withTenant(w.pool, other, (tx) => tx.query(`INSERT INTO sites (tenant_id, name) VALUES ($1,'x')`, [own]))).rejects.toThrow(/row-level security/)
  await expect(withTenant(w.pool, own, (tx) => tx.query('UPDATE diary_event_revisions SET volume_ml=1'))).rejects.toThrow(/append-only/)
  await expect(withTenant(w.pool, own, (tx) => tx.query('DELETE FROM diary_events'))).rejects.toThrow(/permission denied/)
  await expect(withTenant(w.pool, own, (tx) => tx.query('UPDATE audit_events SET result=\'READ\''))).rejects.toThrow(/append-only/)
  const [r] = await w.sql(`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname='navikont_app'`); expect(r).toEqual({ rolbypassrls: false, rolsuper: false })
})
it('published plan parameters are immutable and only one plan can be active', async () => {
  await j.toPlan()
  await expect(w.sql('UPDATE plan_versions SET start_minutes=30')).rejects.toThrow(/immutable/)
  await expect(w.sql('UPDATE plan_steps SET interval_minutes=30')).rejects.toThrow(/append-only/)
  await expect(w.sql(`INSERT INTO plan_versions SELECT gen_random_uuid(), tenant_id, episode_id, 9, gen_random_uuid(), type, 'ACTIVE', start_minutes, target_minutes, increment_minutes, min_step_days, daytime_window, rules, preparation, effective_at, review_due_at, requires_teachback, transition_policy, approved_by, approved_at, published_at, activated_at, ended_at FROM plan_versions`)).rejects.toThrow(/one_active_plan|foreign key/)
})
it('idempotency: same key and payload replays, same key with other payload conflicts, missing key is refused', async () => {
  await j.toDiary(); const s = await j.start(), p = { ...j.ep, sessionId: s }, body = j.voidEvent()
  const first = ok(await j.p.cmd('addDiaryEvent', p, body, 'k')); expect(ok(await j.p.cmd('addDiaryEvent', p, body, 'k'))).toMatchObject({ id: first.id, replayed: true })
  const other = await j.p.cmd('addDiaryEvent', p, j.voidEvent(), 'k'); expect(other).toMatchObject({ status: 409, body: { error: 'IDEMPOTENCY_KEY_REUSED' } })
  expect(ok(await j.p.cmd('addDiaryEvent', p, body, 'k2'))).toMatchObject({ id: first.id, duplicate: true }) // same client event through a new request
  await Promise.all(Array.from({ length: 8 }, () => j.p.cmd('addDiaryEvent', p, { ...j.voidEvent(), clientEventId: 'burst' })))
  expect((await w.sql('SELECT count(*)::int AS n FROM diary_events'))[0].n).toBe(2)
  expect((await j.p.cmd('addDiaryEvent', p, body, '')).status).toBe(400)
})
it('diary corrections append, keep the original and never mix sessions; linked leaks count once', async () => {
  await j.toDiary(); const s = await j.start(), p = { ...j.ep, sessionId: s }; w.advance(HOUR)
  const v = ok(await j.p.cmd('addDiaryEvent', p, j.voidEvent(w.now, { leakLinked: true }))).id
  ok(await j.p.cmd('addDiaryEvent', p, { clientEventId: 'l', type: 'LEAK', detail: { occurredAt: w.now.toISOString(), timeStatus: 'EXACT', leakUrgency: 'YES', linkedEventId: v } }))
  ok(await j.p.cmd('reviseDiaryEvent', { ...j.ep, eventId: v }, { detail: { ...j.voidEvent().detail, volumeMl: 250, leakLinked: true }, reason: 'düzeltme' }))
  const d = (await j.view()).diaries[0]; expect(d.summary).toMatchObject({ voids: 1, leaks: 1, measuredVolumesMl: [250] })
  expect((await w.sql('SELECT volume_ml FROM diary_event_revisions WHERE event_id=$1 ORDER BY revision', [v])).map((r) => r.volume_ml)).toEqual([200, 250])
  expect((await j.p.cmd('addDiaryEvent', p, j.voidEvent(new Date(w.now.getTime() + HOUR)))).body.details).toEqual(['OCCURRED_IN_FUTURE'])
  expect((await j.p.cmd('addDiaryEvent', p, j.voidEvent(new Date(w.now.getTime() - 5 * HOUR)))).body.details).toEqual(['OCCURRED_BEFORE_SESSION'])
})
it('safety hold: patient and admin cannot clear it, time does not clear it, clearing does not resume a held plan', async () => {
  await j.toApplication(); await j.decide('CHECKIN_2', 'CLINICAL_HOLD')
  let v = await j.view(); expect(v).toMatchObject({ block: 'SAFETY_HOLD', plan: { status: { code: 'HOLD' }, current: null } })
  const hold = (await j.file()).holds[0].id, body = { action: 'CLEAR', rationale: 'x', patientMessage: 'x' }
  expect((await j.p.cmd('disposeHold', { ...j.ep, holdId: hold }, body)).status).toBe(403); expect((await w.admin.cmd('disposeHold', { ...j.ep, holdId: hold }, body)).status).toBe(403)
  await w.jump(60 * DAY); await w.tick(); expect((await j.view()).block).toBe('SAFETY_HOLD')
  ok(await j.d.cmd('disposeHold', { ...j.ep, holdId: hold }, body)); v = await j.view(); expect(v.block).toBeNull(); expect(v.plan.current).toBeNull(); expect(v.modules.M5).toBe(false)
  ok(await j.p.cmd('createRequest', j.ep, { kind: 'CLINICAL', text: 'devam edebilir miyim' })); await j.decide('EARLY_REVIEW', 'CONTINUE'); expect((await j.view()).plan.current.version).toBe(1)
})
it('pause and withdrawal stop exposure at once; only a signed decision resumes', async () => {
  await j.toApplication(); ok(await j.p.cmd('createRequest', j.ep, { kind: 'PAUSE', text: 'ara vermek istiyorum' }))
  expect((await j.view()).block).toBe('PAUSED'); expect((await j.p.cmd('recordSummary', j.ep, {})).status).toBe(409)
  await j.decide('EARLY_REVIEW', 'CONTINUE'); expect((await j.view())).toMatchObject({ block: null, state: 'ACTIVE' })
  ok(await j.p.cmd('createRequest', j.ep, { kind: 'WITHDRAW', text: 'ayrılmak istiyorum' })); await j.decide('EARLY_REVIEW', 'TERMINATE', { currentInstruction: 'sentetik' })
  expect(ok(await j.d.cmd('retireEpisode', j.ep, { expectedVersion: (await j.file()).version })).closureCode).toBe('C9')
})
it('stale version, expired credential and revoked role are refused', async () => {
  await j.toDiary(); await j.baseline(); const c = await j.review('CHECKIN_1'), d = ok(await j.draft(c, 'PUBLISH_PLAN', { plan: j.planB() }))
  const stale = (await j.file()).version; ok(await j.p.cmd('declareSafety', j.ep, { text: 'x' }))
  expect((await j.d.cmd('publishDecision', { ...j.ep, decisionId: d.id }, { expectedVersion: stale })).body.error).toBe('STALE_VERSION')
  ok(await w.admin.cmd('setCredential', {}, { userId: w.seeded.users.doctor, status: 'SUSPENDED', validUntil: new Date(w.now.getTime() + DAY).toISOString() }))
  expect((await j.publish(d.id)).body.error).toBe('CREDENTIAL_NOT_VALID')
  const role = ok(await w.admin.get('/admin/overview')).roles.find((r: any) => r.user_id === w.seeded.users.doctor)
  ok(await w.admin.cmd('revokeRole', { roleId: role.id }, { reason: 'sentetik' })); expect((await j.d.get('/clinician/queue')).status).toBe(401)
  expect((await w.admin.cmd('grantRole', {}, { subject: 'yonetici', displayName: 'x', role: 'CLINICIAN' })).body.error).toBe('CANNOT_CHANGE_OWN_ROLE')
})
it('blocked content cannot be approved, out-of-scope features cannot be enabled, a release stays blocked', async () => {
  const content = ok(await w.admin.get('/admin/content')); const row = content.find((c: any) => c.content_key === 'M1-D1')
  await w.sql(`UPDATE content_versions SET status='DRAFT' WHERE id=$1`, [row.id]); expect((await w.admin.cmd('approveContent', { contentId: row.id }, { note: 'x' })).body.error).toBe('CONTENT_BLOCKED')
  for (const code of ['CONTINUE_PROGRAM', 'M4_RESEARCH_ADJUNCTS']) expect((await w.admin.cmd('setFeature', {}, { code, enabled: true })).status).toBe(403)
  const r = ok(await w.admin.cmd('recordRelease', {}, { buildId: 'test' })); expect(r.status).toBe('BLOCKED'); expect(r.blockers).toEqual(expect.arrayContaining(['NO_APPROVED_SAFETY_PROTOCOL', 'HUMAN_RELEASE_APPROVAL_REQUIRED']))
})
it('reminders: default off, one per day, suppressed on hold, generic text only; failed delivery is retried once per key', async () => {
  await j.toDiary(); await j.start(); await w.tick(); expect(w.sent).toEqual([])
  ok(await j.p.cmd('setReminder', j.ep, { kind: 'DIARY', enabled: true, localTime: '08:00', devicePermission: 'GRANTED' })); await w.tick(); expect(w.sent).toEqual([]) // chosen after 08:00, starts tomorrow
  await w.jump(DAY); w.channelFails = true; await w.tick(); w.channelFails = false; await w.tick(); await w.tick(); expect(w.sent).toHaveLength(1)
  expect(w.sent[0]!.text).not.toMatch(/mesane|idrar|günlük|plan|sıkış/i)
  await w.jump(DAY); ok(await j.p.cmd('declareSafety', j.ep, { text: 'x' })); w.sent = []; await w.tick(); expect(w.sent).toEqual([])
  expect((await w.sql(`SELECT reason FROM notification_deliveries WHERE status='SUPPRESSED'`))[0].reason).toBe('SAFETY_HOLD')
})
it('sessions: cookie writes need CSRF and an allowed origin; bad logins fail; logout and expiry end access', async () => {
  const api = request(w.server), login = await api.post('/api/v1/auth/session').send({ subject: 'yonetici', code: 'test-code' }); const cookie = login.headers['set-cookie']![0]!
  expect(cookie).toMatch(/HttpOnly/); expect(cookie).toMatch(/SameSite=Strict/); expect(login.body.token).toBeUndefined()
  const post = (h: Record<string, string>) => request(w.server).post('/api/v1/admin/sites').set({ cookie, 'idempotency-key': Math.random().toString(), ...h }).send({ name: 'x' })
  expect((await post({})).status).toBe(403); expect((await post({ 'x-csrf-token': login.body.csrf, origin: 'https://evil.example' })).status).toBe(403); expect((await post({ 'x-csrf-token': login.body.csrf, origin: 'http://localhost' })).status).toBe(200)
  expect((await api.post('/api/v1/auth/session').send({ subject: 'yonetici', code: 'wrong' })).status).toBe(401)
  await api.post('/api/v1/auth/logout').set({ cookie, 'x-csrf-token': login.body.csrf }); expect((await api.get('/api/v1/me').set({ cookie })).status).toBe(401)
  w.advance(13 * HOUR); expect((await w.b.get('/me')).status).toBe(401); expect((await api.get('/api/v1/me')).status).toBe(401)
})
it('there is no generic write surface', async () => {
  await j.open()
  for (const path of [`/episodes/${j.e}`, `/episodes/${j.e}/state`, `/episodes/${j.e}/plans`, `/episodes/${j.e}/modules/completed`, '/admin/force-status']) for (const m of ['post', 'patch', 'put', 'delete'] as const)
    expect((await request(w.server)[m](`/api/v1${path}`).set('authorization', `Bearer ${w.admin.token}`).send({ state: 'ACTIVE' })).status).toBe(404)
  expect((await request(w.server).get('/health/ready')).body).toEqual({ status: 'ready' })
})
it('daylight saving and local midnight decide the application day, not 24-hour blocks', async () => {
  await j.open(); await w.sql(`UPDATE program_episodes SET timezone='Europe/Berlin'`)
  w.now = new Date('2026-03-27T21:30:00Z') // 22:30 Berlin, two days before the clock change
  await w.jump(0); await j.eligible(); await j.m1(); await j.m2prep(); await j.baseline(); await j.plan(); await j.m3(); await j.m4(); ok(await j.p.cmd('startApplication', j.ep))
  expect((await j.view()).application.day).toBe(1); await w.jump(HOUR); expect((await j.view()).application.day).toBe(1); w.advance(45 * 60_000); expect((await j.view()).application.day).toBe(2)
})

it('admin feature switches stop new starts on the server and leave current patients untouched', async () => {
  const j = await new Journey(w).open(); const before = (await j.file()).state
  const set = (code: string, enabled: boolean) => w.admin.cmd('setFeature', {}, { code, enabled })
  await j.eligible()
  ok(await set('CORE_PROGRAM', false)); ok(await set('DIARY_REMINDER', false))
  const start = () => w.doctor.cmd('createEpisode', {}, { patientId: w.seeded.patients.a, timezone: 'Europe/Istanbul' })
  expect((await start()).body).toMatchObject({ error: 'FEATURE_DISABLED' })
  expect((await j.p.cmd('setReminder', j.ep, { kind: 'DIARY', enabled: true, localTime: '08:00', devicePermission: 'GRANTED' })).body.error).toBe('FEATURE_DISABLED')
  ok(await j.p.cmd('setReminder', j.ep, { kind: 'DIARY', enabled: false, devicePermission: 'UNKNOWN' })) // switching off always works
  expect(before).toBe('ELIGIBILITY_PENDING'); expect((await j.view()).nextAction).toBe('M1')
  expect((await set('CONTINUE_PROGRAM', true)).status).toBe(403)
  ok(await set('CORE_PROGRAM', true)); expect((await start()).body.error).not.toBe('FEATURE_DISABLED')
})

it('switching the diary reminder off also stops reminders that were already chosen', async () => {
  await j.toDiary(); await j.start(); ok(await j.p.cmd('setReminder', j.ep, { kind: 'DIARY', enabled: true, localTime: '08:00', devicePermission: 'GRANTED' }))
  ok(await w.admin.cmd('setFeature', {}, { code: 'DIARY_REMINDER', enabled: false }))
  await w.jump(DAY); await w.tick(); expect(w.sent.filter((s) => s.dedupeKey.startsWith('reminder:'))).toEqual([])
  expect((await w.sql(`SELECT reason FROM notification_deliveries WHERE status='SUPPRESSED'`))[0].reason).toBe('FEATURE_DISABLED')
})
