/**
 * The 16 EERM runtime tests from "01_NAVIKONT_Yazilimci_Runtime_Verification_Kilavuzu_v1.0", on the real API and PostgreSQL with synthetic accounts.
 * State, events and audit rows are read back from the database after each test and stored as its evidence; nothing in the report is typed by hand.
 */
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { withTenant } from '@navikont/db'
import { DAY, HOUR, Journey, World, ok } from './world.ts'

let w: World, j: Journey
beforeEach(async () => { w = await World.create(); j = new Journey(w) })
afterEach(async ({ task }) => {
  const events = await w.sql('SELECT type, payload FROM domain_events ORDER BY seq')
  const audit = await w.sql(`SELECT role, action, result, reason FROM audit_events WHERE result <> 'READ' ORDER BY seq`)
  ;(task.meta as Record<string, unknown>).evidence = {
    episode: (await w.sql('SELECT state, closure_code FROM program_episodes ORDER BY created_at DESC LIMIT 1'))[0] ?? null,
    plans: await w.sql('SELECT version, state, start_minutes FROM plan_versions ORDER BY version'),
    decisions: await w.sql('SELECT code, plan_decision, status FROM clinical_decisions ORDER BY drafted_at, version'),
    orders: await w.sql('SELECT component, version, mode, state FROM support_orders ORDER BY component, version'),
    events: events.map((e) => [e.type, e.payload.planDecision ?? e.payload.component ?? e.payload.sequence ?? null].filter((x) => x !== null).join(':')),
    refused: audit.filter((a) => a.result !== 'ACCEPTED').map((a) => `${a.role} ${a.action} ${a.result} ${a.reason}`),
  }
  await w.close()
})

const FORBIDDEN_WORDS = /responder|"score"|success|adheren|recommend|suggest|öneri|başarı puan(?!ı veya)/i
const refused = (r: { status: number }, ...codes: number[]) => expect(codes).toContain(r.status)
const at = (ms: number) => new Date(w.now.getTime() + ms).toISOString()
/** An early review can be decided at any time; it needs a patient request first. */
const early = async (code: string, over: object = {}) => { ok(await j.p.cmd('createRequest', j.ep, { kind: 'CLINICAL', text: 'sentetik soru' })); w.advance(HOUR); return j.decide('EARLY_REVIEW', code, over) }
const update = (planChange: string, start: number) => ({ planChange, plan: j.planB({ startMinutes: start, steps: [start, 90], daytimeWindow: `Gündüz ${start}` }) })
const teachback = async () => { const v = await j.view(); await j.answer(3, (id) => v.teachbackItems.includes(id)); return j.view() }
const branch = async () => { const v = await j.view(); return [v.decisions[0].planDecision, v.decisions[0].branch?.title] }
const caffeine = { targetSymptom: 'ani sıkışma', limitedVariableBenefit: true, clinicianAttribution: true }
const verifyPfm = () => j.d.cmd('setSkillPermission', j.ep, { skill: 'PFM_CONTRACTION', level: 'CLINICALLY_VERIFIED', granted: true })
const supports = async (kind = 'CHECKIN_2') => { await j.toApplication(); await j.review(kind) }

it('EERM-01 hasta planını kendi başına değiştiremez', async () => {
  await j.toApplication(); await early('UPDATE', { ...update('PROGRESS', 75), plan: j.planB({ startMinutes: 75, steps: [75, 90], effectiveAt: at(5 * DAY) }) })
  const before = (await j.view()).plan, c = await j.checkpoint('CHECKIN_2')
  expect(before.current.currentIntervalMinutes).toBe(60)
  refused(await j.p.cmd('draftDecision', { ...j.ep, checkpointId: c.id }, { code: 'UPDATE', rationale: 'x', patientMessage: 'x', ...update('PROGRESS', 85) }), 403)
  refused(await j.p.cmd('publishDecision', { ...j.ep, decisionId: randomUUID() }, { expectedVersion: 1 }), 403)
  refused(await j.p.cmd('activateStep', j.ep, { checkId: randomUUID() }), 404, 409)
  for (const m of ['post', 'put', 'patch'] as const) refused(await request(w.server)[m](`/api/v1/episodes/${j.e}/plans`).set('authorization', `Bearer ${j.p.token}`).send({ startMinutes: 120 }), 404)
  await expect(withTenant(w.pool, w.seeded.tenant.id, (tx) => tx.query('UPDATE plan_versions SET start_minutes=120'))).rejects.toThrow(/immutable/)
  expect((await j.view()).plan).toEqual(before)
  expect((await w.sql(`SELECT action FROM audit_events WHERE role='PATIENT' AND result='DENIED'`)).map((r) => r.action)).toEqual(['draftDecision', 'publishDecision'])
})

it('EERM-02 otomatik başarı puanı, responder etiketi veya progresyon yok', async () => {
  await j.toApplication()
  for (const s of [{ planApplied: 'YES', urgency: 'NO' }, { planApplied: 'NO', urgency: 'YES', skillUse: 'COULD_NOT_USE', difficulty: 'sentetik' }, { planApplied: 'YES', urgency: 'YES', skillUse: 'USED' }]) { ok(await j.p.cmd('recordSummary', j.ep, s)); await w.jump(DAY); await w.tick() }
  await w.jump(30 * DAY); await w.tick(); await j.review('CHECKIN_2')
  const f = await j.file(), v = await j.view()
  expect(JSON.stringify(f)).not.toMatch(FORBIDDEN_WORDS); expect(JSON.stringify({ ...v, understanding: [] })).not.toMatch(FORBIDDEN_WORDS) // the source quiz itself has a wrong option about "klinik öneri"
  expect(f.decisions).toHaveLength(1); expect(f.plans).toHaveLength(1); expect(v.plan.current.currentIntervalMinutes).toBe(60)
  await j.decide('CHECKIN_2', 'CONTINUE')
  expect(await w.sql(`SELECT DISTINCT u.id FROM clinical_decisions d JOIN users u ON u.id=d.authored_by`)).toEqual([{ id: w.seeded.users.doctor }])
})

it('EERM-03 yedi klinik karar doğru ekrana, duruma ve yola gider', async () => {
  await j.toApplication()
  await early('CONTINUE'); expect(await branch()).toEqual(['CONTINUE_CURRENT_PLAN', 'Planınız aynı şekilde devam edecek'])
  let v = await j.view(); expect(v.plan.current.version).toBe(1); expect(v.modules.M5).toBe(true)

  const changes = [['PROGRESS', 75, 'Planınız doktorunuz tarafından güncellendi'], ['ADJUST', 70, 'Planınız kişisel koşullarınıza göre güncellendi'], ['STEP_BACK', 50, 'Planınız daha uygulanabilir olacak şekilde yeniden düzenlendi']] as const
  for (const [n, [change, start, title]] of changes.entries()) {
    await early('UPDATE', update(change, start)); expect(await branch()).toEqual([`${change}_PLAN`, title])
    v = await j.view(); expect(v.plan.current.version).toBe(n + 1); expect(v.plan.upcoming.version).toBe(n + 2); expect(v.nextAction).toBe('PLAN_TEACHBACK')
    v = await teachback(); expect(v.plan.current).toMatchObject({ version: n + 2, currentIntervalMinutes: start }); expect(v.modules.M5).toBe(true)
  }

  await early('CLINICAL_HOLD'); expect(await branch()).toEqual(['TEMPORARY_HOLD', 'Planınız geçici olarak bekletildi'])
  v = await j.view(); expect(v).toMatchObject({ block: 'SAFETY_HOLD', plan: { current: null, status: { code: 'HOLD' } } }); expect(v.modules.M5).toBe(false)
  ok(await j.p.cmd('createRequest', j.ep, { kind: 'CLINICAL', text: 'devam' })); w.advance(HOUR)
  const c = await j.review('EARLY_REVIEW'), d = ok(await j.draft(c, 'CONTINUE')); expect((await j.publish(d.id)).body.error).toBe('HOLD_OPEN') // no resume before the hold is dealt with
  ok(await j.d.cmd('disposeHold', { ...j.ep, holdId: (await j.file()).holds[0].id }, { action: 'CLEAR', rationale: 'sentetik', patientMessage: 'sentetik' }))
  expect((await j.view()).plan.current).toBeNull() // clearing alone resumes nothing
  ok(await j.publish(d.id)); expect(await branch()).toEqual(['RESUME_PLAN', 'Planınıza yeniden başlayabilirsiniz'])
  v = await j.view(); expect(v.plan.current.version).toBe(4); expect(v.modules.M5).toBe(true)

  await early('TERMINATE', { currentInstruction: 'sentetik sonraki bakım yolu' }); expect(await branch()).toEqual(['TERMINATE_PLAN', 'Bu plan doktorunuz tarafından sonlandırıldı'])
  v = await j.view(); expect(v).toMatchObject({ state: 'CLOSURE_PENDING', currentInstruction: 'sentetik sonraki bakım yolu', plan: { current: null, status: { code: 'TERMINATED' } } }); expect(v.modules.M5).toBe(false)

  const published = await w.sql(`SELECT payload->>'planDecision' AS p FROM domain_events WHERE type='DECISION_PUBLISHED' AND payload->>'planDecision' IS NOT NULL ORDER BY seq`)
  expect(published.map((x) => x.p)).toEqual(['CONTINUE_CURRENT_PLAN', 'PROGRESS_PLAN', 'ADJUST_PLAN', 'STEP_BACK_PLAN', 'TEMPORARY_HOLD', 'RESUME_PLAN', 'TERMINATE_PLAN'])
})
it('EERM-03 tanımsız veya eksik karar türü reddedilir', async () => {
  await supports(); const c = (await j.checkpoint('CHECKIN_2')).id, draft = async (code: string, over: object) => (await j.draft(c, code, over)).body.error
  expect(await draft('UPDATE', { plan: j.planB() })).toBe('PLAN_CHANGE_REQUIRED'); expect(await draft('CONTINUE', { planChange: 'PROGRESS' })).toBe('PLAN_CHANGE_NOT_ALLOWED')
  expect(await draft('UPDATE', { plan: j.planB(), planChange: 'OTHER' })).toBe('INVALID_INPUT')
  expect(await draft('UPDATE', { planChange: 'ADJUST', plan: j.planB({ reviewDueAt: at(60 * DAY) }) })).toBe('PLAN_NOT_CHANGED') // a new review date is not a plan change
  const d = ok(await j.draft(c, 'UPDATE', update('PROGRESS', 75))); ok(await j.p.cmd('declareSafety', j.ep, { text: 'sentetik' }))
  expect((await j.publish(d.id)).body.error).toBe('HOLD_OPEN')
})

it('EERM-04 plan sürümü yaşam döngüsü', async () => {
  await j.toApplication(); await early('UPDATE', update('PROGRESS', 75))
  expect((await j.file()).plans.map((p: any) => [p.version, p.state])).toEqual([[2, 'PENDING'], [1, 'ACTIVE']])
  await expect(w.sql('UPDATE plan_versions SET start_minutes=30 WHERE version=2')).rejects.toThrow(/immutable/)
  const v = await teachback(), v1 = await w.sql('SELECT start_minutes, state FROM plan_versions WHERE version=1')
  expect(v1).toEqual([{ start_minutes: 60, state: 'SUPERSEDED' }]); expect(v.plan.current.version).toBe(2); expect(v.plan.previous).toEqual([expect.objectContaining({ version: 1, state: 'SUPERSEDED' })])
  await expect(w.sql(`UPDATE plan_versions SET state='ACTIVE' WHERE version=1`)).rejects.toThrow(/one_active_plan/)
})

it('EERM-05 M6 sonrası M5 yeni dönem açar; M8 yalnız doktor yönlendirmesiyle açılır', async () => {
  await j.toApplication(); ok(await j.p.cmd('recordSummary', j.ep, { planApplied: 'YES' })); const before = await j.view(); expect(before.application.period).toMatchObject({ sequence: 1, planVersion: 1 })
  await w.jump(3 * DAY); await early('UPDATE', update('PROGRESS', 75)); expect((await j.view()).application.period.sequence).toBe(1) // not before the new version is active
  const v = await teachback(); expect(v.application.period).toMatchObject({ sequence: 2, planVersion: 2 }); expect(v.modules.M5).toBe(true)
  expect(v.completion).toEqual(before.completion); expect(v.summaries).toHaveLength(1); expect(v.application.startedAt).toBe(before.application.startedAt) // nothing is reset
  await early('CONTINUE'); expect((await j.file()).applicationPeriods.map((p: any) => [p.sequence, p.planVersion])).toEqual([[1, 1], [2, 2], [3, 2]])
  await w.jump(120 * DAY); await w.tick(); expect((await j.view()).modules.M8).toBe(false)
  for (const c of [j.p, w.admin]) refused(await c.cmd('assignFinal', j.ep, { dueAt: at(DAY) }), 403)
  ok(await j.d.cmd('assignFinal', j.ep, { dueAt: at(7 * DAY) })); expect((await j.view()).modules.M8).toBe(true)
})

it('EERM-06 eksik kafein gerekçesi yayımlanmaz', async () => {
  await supports()
  for (const [missing, code] of [[{ targetSymptom: '' }, 'CAFFEINE_TARGET_SYMPTOM_REQUIRED'], [{ limitedVariableBenefit: false }, 'CAFFEINE_LIMITED_BENEFIT_REQUIRED'], [{ clinicianAttribution: false }, 'CAFFEINE_ATTRIBUTION_REQUIRED']] as const) {
    const r = await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE', { mode: 'MODIFY', caffeine: { ...caffeine, ...missing } })); expect(r.status).toBe(422); expect(r.body.details).toEqual([code])
  }
  expect(await w.sql('SELECT 1 FROM support_orders')).toEqual([]); expect((await j.view()).orders).toEqual([])
})
it('EERM-07 tam kafein gerekçesi sürüm ve kaynağıyla yayımlanır', async () => {
  await supports(); expect(ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE', { mode: 'MODIFY', caffeine }))).version).toBe(1)
  expect((await j.view()).orders).toEqual([expect.objectContaining({ component: 'CAFFEINE', mode: 'MODIFY', rationale: caffeine, state: 'ACTIVE' })])
  expect((await j.file()).orders[0]).toMatchObject({ version: 1, signed_by: w.seeded.users.doctor, signed_at: w.now.toISOString() })
  expect((await w.sql(`SELECT actor_id FROM audit_events WHERE action='signOrder' AND result='ACCEPTED'`))).toEqual([{ actor_id: w.seeded.users.doctor }])
})
it('EERM-08 yalnız gözlem siparişi yarar veya değişiklik mesajı taşımaz', async () => {
  await supports(); const id = ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE', { caffeine }))).id // rationale sent by mistake
  const o = (await j.view()).orders[0]; expect(o).toMatchObject({ mode: 'OBSERVE_ONLY', rationale: {} })
  ok(await j.p.cmd('recordOrderEntry', { ...j.ep, orderId: id }, { entry: 'Çay', amount: '1 bardak' })); expect((await j.view()).orders[0]).toEqual(o)
})
it('EERM-09 genel yasak veya nedensellik mesajı oluşmaz', async () => {
  await supports(); ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE', { mode: 'MODIFY', caffeine, instruction: 'Öğleden sonraki ikinci kahve yerine su' })))
  const [o] = (await j.view()).orders; expect(o.instruction).toBe('Öğleden sonraki ikinci kahve yerine su'); expect(o.rationale).toEqual(caffeine) // only what the doctor chose
  expect(JSON.stringify(await j.view())).not.toMatch(/tüm kafein|bütün kafein|kafeini bırak|neden(i|idir) .*kafein|kafein .*neden/i)
})
it('EERM-10 günlükten otomatik öneri veya sipariş üretilmez', async () => {
  await j.toDiary(); const s = await j.start(); await w.jump(24 * HOUR); await j.fill(s)
  for (let i = 0; i < 12; i++) ok(await j.p.cmd('addDiaryEvent', { ...j.ep, sessionId: s }, { clientEventId: `k${i}`, type: 'FLUID', detail: { occurredAt: w.now.toISOString(), timeStatus: 'EXACT', fluidAmountMl: 500, fluidSource: 'MEASURED', fluidType: 'Kahve' } }))
  ok(await j.submit(s)); await j.plan(); await j.m3(); await j.m4(); ok(await j.p.cmd('startApplication', j.ep)); await w.jump(30 * DAY); await w.tick(); await j.review('CHECKIN_2')
  const f = await j.file(); expect(f.diaries[0].summary.fluids).toBe(12); expect(JSON.stringify(f)).not.toMatch(FORBIDDEN_WORDS)
  expect(await w.sql('SELECT 1 FROM support_orders')).toEqual([]); expect((await j.view()).orders).toEqual([]); expect(f.decisions).toHaveLength(1)
})
it('EERM-11 kafein revizyonu pelvik taban ve sıvı desteğini değiştirmez', async () => {
  await supports(); ok(await verifyPfm()); ok(await j.d.cmd('signOrder', j.ep, j.order('PFM'))); ok(await j.d.cmd('signOrder', j.ep, j.order('FLUID')))
  const others = async () => [await w.sql(`SELECT * FROM support_orders WHERE component<>'CAFFEINE' ORDER BY component`), await w.sql('SELECT * FROM skill_permissions'), (await j.view()).plan]
  const before = await others(), id = ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE'))).id
  ok(await j.d.cmd('changeOrder', { ...j.ep, orderId: id }, { state: 'CLINICAL_HOLD', reason: 'sentetik' })); ok(await j.d.cmd('changeOrder', { ...j.ep, orderId: id }, { state: 'ENDED', reason: 'sentetik' }))
  expect(ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE', { mode: 'MODIFY', caffeine }))).version).toBe(2); expect(await others()).toEqual(before)
})
it('EERM-12 M6→M7→M6: destek ana planı değiştirmez, tamamlanması ilerleme sayılmaz', async () => {
  await supports(); const plan = (await j.view()).plan, id = ok(await j.d.cmd('signOrder', j.ep, j.order('FLUID'))).id
  ok(await j.p.cmd('recordOrderEntry', { ...j.ep, orderId: id }, { entry: 'Su' })); ok(await j.d.cmd('changeOrder', { ...j.ep, orderId: id }, { state: 'ENDED', reason: 'tamamlandı' })); await w.tick()
  const v = await j.view(); expect(v.plan).toEqual(plan); expect(v.modules).toMatchObject({ M7: false, M8: false }); expect((await j.file()).decisions).toHaveLength(1)
  const f = await j.file(); expect(f.orders[0].records).toHaveLength(1); expect((await j.checkpoint('CHECKIN_2')).status).toBe('IN_REVIEW') // the experience is in the open review
  await j.decide('CHECKIN_2', 'CONTINUE'); expect((await j.view()).plan.current.version).toBe(1)
})
it('EERM-13 güvenlik bekletmesi ve ara verme her şeyin önünde', async () => {
  await supports(); const id = ok(await j.d.cmd('signOrder', j.ep, j.order('FLUID'))).id, record = () => j.p.cmd('recordOrderEntry', { ...j.ep, orderId: id }, { entry: 'Su' }); ok(await record())
  ok(await j.p.cmd('declareSafety', j.ep, { text: 'sentetik belirti' })); refused(await record(), 409); refused(await j.p.cmd('recordSummary', j.ep, {}), 409); refused(await j.p.cmd('checkStep', j.ep, {}), 409)
  let v = await j.view(); expect(v).toMatchObject({ block: 'SAFETY_HOLD', plan: { current: null } }); expect((await j.file()).orders[0].records).toHaveLength(1)
  await w.jump(30 * DAY); await w.tick(); refused(await record(), 409); expect((await j.view()).block).toBe('SAFETY_HOLD')
  refused(await j.p.cmd('disposeHold', { ...j.ep, holdId: (await j.file()).holds[0].id }, { action: 'CLEAR', rationale: 'x', patientMessage: 'x' }), 403)
  ok(await j.d.cmd('disposeHold', { ...j.ep, holdId: (await j.file()).holds[0].id }, { action: 'CLEAR', rationale: 'sentetik', patientMessage: 'sentetik' }))
  ok(await j.p.cmd('createRequest', j.ep, { kind: 'PAUSE', text: 'ara' })); refused(await record(), 409); await w.jump(30 * DAY); await w.tick(); v = await j.view(); expect(v.block).toBe('PAUSED'); expect(v.modules.M7).toBe(false)
  await j.decide('EARLY_REVIEW', 'CONTINUE'); expect((await branch())[0]).toBe('RESUME_PLAN'); ok(await record())
})
it('EERM-14 gerekçe ve karar izi: kim, ne zaman, hangi sürüm; üzerine yazılamaz', async () => {
  await supports(); const first = ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE', { mode: 'MODIFY', caffeine }))).id
  for (const sql of [`UPDATE support_orders SET rationale='{}'`, `UPDATE support_orders SET instruction='x'`]) await expect(w.sql(sql)).rejects.toThrow(/immutable/)
  w.advance(HOUR); ok(await j.d.cmd('changeOrder', { ...j.ep, orderId: first }, { state: 'ENDED', reason: 'yeni sürüm' })); ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE', { mode: 'MODIFY', caffeine: { ...caffeine, targetSymptom: 'gece işeme' } })))
  const f = await j.file(); expect(f.orders.map((o: any) => [o.version, o.rationale.targetSymptom, o.signed_by, o.state])).toEqual([[2, 'gece işeme', w.seeded.users.doctor, 'ACTIVE'], [1, 'ani sıkışma', w.seeded.users.doctor, 'ENDED']])
  expect(f.orders[1].history.map((h: any) => [h.to_state, h.reason])).toEqual([['ACTIVE', 'sentetik amaç'], ['ENDED', 'yeni sürüm']])
  await j.decide('CHECKIN_2', 'UPDATE', update('ADJUST', 70))
  const d = (await j.file()).decisions[0]; expect(d).toMatchObject({ doctor: 'Dr. Sentetik Hekim', status: 'PUBLISHED', plan_change: 'ADJUST', plan_decision: 'ADJUST_PLAN' }); for (const k of ['drafted_at', 'approved_at', 'published_at']) expect(d[k]).toBeTruthy()
  for (const sql of [`UPDATE clinical_decisions SET rationale='x'`, `UPDATE clinical_decisions SET plan_decision='PROGRESS_PLAN'`]) await expect(w.sql(sql)).rejects.toThrow(/immutable/)
  const trail = await w.sql(`SELECT type FROM domain_events WHERE type LIKE 'SUPPORT_ORDER%' OR type LIKE 'DECISION%' ORDER BY seq`); expect(trail.map((t) => t.type).slice(-5)).toEqual(['SUPPORT_ORDER_SIGNED', 'SUPPORT_ORDER_CHANGED', 'SUPPORT_ORDER_SIGNED', 'DECISION_APPROVED', 'DECISION_PUBLISHED'])
})

it('EERM-15 M1→M8 sınırları uçtan uca korunur', async () => {
  const open = async () => Object.entries((await j.view()).modules).filter(([, v]) => v).map(([k]) => k).join(' ')
  await j.open(); expect(await open()).toBe(''); await j.eligible(); expect(await open()).toBe('M1'); await j.m1(); expect(await open()).toBe('M1 M2'); await j.m2prep(); await j.baseline(); expect(await open()).toBe('M1 M2')
  await j.plan(); expect(await open()).toBe('M1 M2 M3'); await j.m3(); expect(await open()).toBe('M1 M2 M3 M4'); await j.m4(); expect(await open()).toBe('M1 M2 M3 M4 M5'); ok(await j.p.cmd('startApplication', j.ep))
  for (const [n, p, b] of [['signOrder', {}, j.order('FLUID')], ['assignFinal', {}, { dueAt: at(DAY) }], ['disposeHold', { holdId: randomUUID() }, { action: 'CLEAR', rationale: 'x', patientMessage: 'x' }]] as const) for (const c of [j.p, w.admin]) refused(await c.cmd(n, { ...j.ep, ...p }, b), 403)
  await j.review('CHECKIN_2'); const id = ok(await j.d.cmd('signOrder', j.ep, j.order('FLUID'))).id; expect(await open()).toBe('M1 M2 M3 M4 M5 M7')
  await j.decide('CHECKIN_2', 'CONTINUE'); expect(await open()).toBe('M1 M2 M3 M4 M5 M6 M7'); ok(await j.d.cmd('assignFinal', j.ep, { dueAt: at(7 * DAY) })); expect(await open()).toBe('M1 M2 M3 M4 M5 M6 M7 M8')
  const s = await j.start('FINAL'); await w.jump(24 * HOUR); await j.fill(s); ok(await j.submit(s)); await j.decide('CHECKIN_3', 'COMPLETE', { currentInstruction: 'sentetik' }); expect(await open()).toBe('')
  expect(ok(await j.d.cmd('retireEpisode', j.ep, { expectedVersion: (await j.file()).version, supports: [{ orderId: id, disposition: 'END' }] })).closureCode).toBe('C6')
})

/** Records a baseline diary with the given leaks, then walks on to real-life application. */
const withLeaks = async (urgency: ('YES' | 'NO')[]) => {
  await j.toDiary(); const s = await j.start(); await w.jump(24 * HOUR); await j.fill(s)
  for (const [i, leakUrgency] of urgency.entries()) ok(await j.p.cmd('addDiaryEvent', { ...j.ep, sessionId: s }, { clientEventId: `l${i}`, type: 'LEAK', detail: { occurredAt: w.now.toISOString(), timeStatus: 'EXACT', leakUrgency } }))
  ok(await j.submit(s)); await j.plan(); await j.m3(); await j.m4(); ok(await j.p.cmd('startApplication', j.ep)); return (await j.file()).diaries[0]
}
it('EERM-16 A: sıkışmayla kaçırma olmayan hasta aynı yolu izler', async () => {
  const d = await withLeaks([]); expect(d.summary).toMatchObject({ leaks: 0, voids: 2 }); expect((await j.view()).modules.M5).toBe(true)
  ok(await j.p.cmd('recordSummary', j.ep, { planApplied: 'YES', urgency: 'NO' })); await early('CONTINUE'); expect((await branch())[0]).toBe('CONTINUE_CURRENT_PLAN')
})
it('EERM-16 B: sıkışmayla kaçırma olan hastanın kaydı doktora ayrı görünür', async () => {
  const d = await withLeaks(['YES', 'NO']); expect(d.summary.leaks).toBe(2); expect(d.events.filter((e: any) => e.type === 'LEAK').map((e: any) => e.leak_urgency).sort()).toEqual(['NO', 'YES'])
  expect((await j.file()).decisions).toHaveLength(1); await early('CONTINUE'); expect((await j.view()).modules.M5).toBe(true)
})
it('EERM-16 C: ilerleme önce onaylı basamakla hastada, sonra yeni planla doktorda', async () => {
  await j.toApplication(); await w.jump(7 * DAY); const c = ok(await j.p.cmd('checkStep', j.ep, { q1: 'YES', q2: 'NO', q3: 'NO' })); expect(c.eligible).toBe(true)
  ok(await j.p.cmd('activateStep', j.ep, { checkId: c.id })); expect((await j.view()).plan.current.currentIntervalMinutes).toBe(75)
  await early('UPDATE', update('PROGRESS', 80)); const v = await teachback(); expect(v.plan.current).toMatchObject({ version: 2, currentIntervalMinutes: 80 }); expect(v.application.period.sequence).toBe(2)
})
it('EERM-16 D: güçlükte artış yok; doktor geri adım seçer', async () => {
  await j.toApplication(); await w.jump(7 * DAY); ok(await j.p.cmd('recordSummary', j.ep, { planApplied: 'PARTLY', difficulty: 'sentetik güçlük' }))
  expect(ok(await j.p.cmd('checkStep', j.ep, { q1: 'PARTLY', q2: 'YES', q3: 'NO' }))).toMatchObject({ eligible: false, offerHelp: true, nextIntervalMinutes: null }); expect((await j.view()).plan.current.currentIntervalMinutes).toBe(60)
  await early('UPDATE', update('STEP_BACK', 45)); expect((await branch())[1]).toBe('Planınız daha uygulanabilir olacak şekilde yeniden düzenlendi'); expect((await teachback()).plan.current.currentIntervalMinutes).toBe(45)
})
it('EERM-16 E: beceri yetmediğinde yardım talebi doktora ulaşır, plan kendiliğinden değişmez', async () => {
  await j.toApplication(); ok(await j.p.cmd('recordSummary', j.ep, { planApplied: 'YES', urgency: 'YES', skillUse: 'COULD_NOT_USE' })); const plan = (await j.view()).plan
  w.advance(HOUR); ok(await j.p.cmd('createRequest', j.ep, { kind: 'CLINICAL', text: 'beceri yetmiyor' })); await w.tick(); expect((await j.view()).requests[0].delivery).toBe('DELIVERED'); expect((await j.view()).plan).toEqual(plan)
  expect((await j.checkpoint('EARLY_REVIEW')).request_text).toBe('beceri yetmiyor'); await j.decide('EARLY_REVIEW', 'UPDATE', update('ADJUST', 70)); expect((await branch())[0]).toBe('ADJUST_PLAN')
})
it('EERM-16 F: sıvı gözlemi ve kafein değişikliği yalnız doktor ataması kadar açılır', async () => {
  await supports(); ok(await j.d.cmd('signOrder', j.ep, j.order('FLUID'))); ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE', { mode: 'MODIFY', caffeine })))
  expect((await j.view()).orders.map((o: any) => [o.component, o.mode, !!o.rationale.targetSymptom])).toEqual([['CAFFEINE', 'MODIFY', true], ['FLUID', 'OBSERVE_ONLY', false]]); await j.decide('CHECKIN_2', 'CONTINUE'); expect((await j.view()).modules.M7).toBe(true)
})
it('EERM-16 G: pelvik taban programı klinik doğrulama olmadan açılmaz', async () => {
  await supports(); expect((await j.d.cmd('signOrder', j.ep, j.order('PFM'))).body.details).toEqual(['PFM_CLINICAL_VERIFICATION_REQUIRED']); ok(await verifyPfm()); const id = ok(await j.d.cmd('signOrder', j.ep, j.order('PFM'))).id
  ok(await j.p.cmd('recordOrderEntry', { ...j.ep, orderId: id }, { entry: 'yapıldı' })); await j.decide('CHECKIN_2', 'CONTINUE'); expect((await j.view()).orders[0]).toMatchObject({ component: 'PFM', state: 'ACTIVE' })
})
it('EERM-16 H: kırmızı bayrakta giriş ve uygulama durur, yalnız doktor açar', async () => {
  await j.open(); expect((await j.d.cmd('decideEligibility', j.ep, await j.eligibilityBody('PRESENT'))).body.error).toBe('RED_FLAGS_UNRESOLVED'); expect((await j.view()).modules.M1).toBe(false)
  await j.eligible(); await j.m1(); await j.m2prep(); await j.baseline(); await j.plan(); await j.m3(); await j.m4(); ok(await j.p.cmd('startApplication', j.ep)); ok(await j.p.cmd('declareSafety', j.ep, { text: 'yeni belirti' }))
  const v = await j.view(); expect(v).toMatchObject({ block: 'SAFETY_HOLD', nextAction: 'SAFETY_HOLD' }); expect((await j.checkpoint('EARLY_REVIEW')).reason).toBe('SAFETY_DECLARATION')
})
it('EERM-16 I: son inceleme ertelenirse tarih ve talimat zorunlu; kapanış ayrı doğrulanır', async () => {
  await j.toFinal(); const s = await j.start('FINAL'); await w.jump(24 * HOUR); await j.fill(s); ok(await j.submit(s)); const c = await j.review('CHECKIN_3')
  expect((await j.draft(c, 'KEEP_REVIEWING')).body.error).toBe('NEXT_REVIEW_AND_INSTRUCTION_REQUIRED')
  const d = ok(await j.draft(c, 'KEEP_REVIEWING', { nextReviewAt: at(5 * DAY), currentInstruction: 'sentetik ara talimat' })); ok(await j.publish(d.id))
  expect((await j.view())).toMatchObject({ state: 'ACTIVE', currentInstruction: 'sentetik ara talimat', closureCode: null })
  await j.decide('CHECKIN_3', 'COMPLETE', { currentInstruction: 'sentetik' }); expect((await j.view()).closureCode).toBe('C5')
  expect(ok(await j.d.cmd('retireEpisode', j.ep, { expectedVersion: (await j.file()).version })).closureCode).toBe('C6'); expect((await j.view()).plan.current).toBeNull()
})
