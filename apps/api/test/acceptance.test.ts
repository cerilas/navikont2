/** The 41 November acceptance tests, run against the real API and a real PostgreSQL. Expected results are the source wording. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DAY, HOUR, Journey, World, ok } from './world.ts'
import { PATIENT_LANGUAGE, buildContent } from '../../../packages/content-tools/src/content.ts'

/** Payload without random ids and timestamps, so digit checks look at clinical values only. */
const clinicalText = (v: unknown) => JSON.stringify(v).replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\d{4}-\d\d-\d\d(T[\d:.]+Z)?/g, '')
let w: World, j: Journey
beforeEach(async () => { w = await World.create(); j = new Journey(w) })
afterEach(async () => { await w.close() })
const blocked = (r: any, code = 'GATE_CLOSED') => { expect(r.status).toBe(409); expect(r.body.error).toBe(code) }
const noTreatmentTimer = (v: unknown) => expect(JSON.stringify(v)).not.toMatch(/countdown|timer|sayaç|geri sayım|streak|score|puan"/i)

describe('M1', () => {
  it('KT-01 onaysız hastada M1 kapalı', async () => {
    await j.open()
    expect((await j.view()).modules.M1).toBe(false)
    blocked(await j.p.cmd('recordExposure', j.ep, { contentKey: 'M1-D1' }))
    blocked(await j.p.get(`/episodes/${j.e}/content/M1-D1`))
    await j.eligible()
    expect((await j.view()).modules.M1).toBe(true)
  })
  it('KT-02 ilk iki günde sayaç ve paralel kayıt yok', async () => {
    await j.open(); await j.eligible(); await j.expose('M1-D1')
    const v = await j.view()
    expect(v.nextAction).toBe('M1')
    expect(v.liveDiary).toBe(false); expect(v.modules.M2).toBe(false)
    blocked(await j.p.cmd('startDiary', j.ep, { purpose: 'BASELINE' })); blocked(await j.p.cmd('startDiary', j.ep, { purpose: 'DEMO' }))
    noTreatmentTimer(v)
  })
  it('KT-03 kritik yanlışta açıklama ve tekrar; çözülmeden M2 açılmaz', async () => {
    await j.open(); await j.eligible(); await j.expose('M1-D1', 'M1-D2', 'M1-D3', 'M1-D3-S08')
    await j.answer(1, (id) => id !== 'M1-D3-Q01')
    const r = ok(await j.p.cmd('answerUnderstanding', j.ep, j.wrong('M1-D3-Q01')))
    expect(r.resolved).toBe(false); expect(r.explanation.length).toBeGreaterThan(20)
    expect((await j.view()).modules.M2).toBe(false)
    await j.answer(1, (id) => id === 'M1-D3-Q01')
    expect((await j.view()).modules.M2).toBe(true)
  })
  it('KT-04 M1 bitince yalnız M2 hazırlığı açılır', async () => {
    await j.open(); await j.eligible(); await j.m1()
    const v = await j.view()
    expect(v.modules).toEqual({ M1: true, M2: true, M3: false, M4: false, M5: false, M6: false, M7: false, M8: false })
    expect(v.liveDiary).toBe(false); expect(v.nextAction).toBe('M2_PREPARATION')
  })
})

describe('M2', () => {
  it('KT-05 deneme kaydı klinik veri kümesine girmez', async () => {
    await j.open(); await j.eligible(); await j.m1()
    const demo = await j.start('DEMO'); await w.jump(25 * HOUR); await j.fill(demo)
    blocked(await j.submit(demo), 'DEMO_IS_NOT_CLINICAL_DATA')
    const f = await j.file()
    expect(f.diaries).toEqual([]); expect((await j.checkpoint('CHECKIN_1')).status).toBe('WAITING_DATA')
  })
  it('KT-06 tekrar açınca aynı oturum; bilinmeyen ve ölçülmeyen sıfır olmaz', async () => {
    await j.toDiary()
    const s = await j.start(); w.advance(HOUR); expect(await j.start()).toBe(s)
    const add = (b: object) => j.p.cmd('addDiaryEvent', { ...j.ep, sessionId: s }, b)
    ok(await add(j.voidEvent(w.now, { volumeStatus: 'NOT_MEASURED', volumeMl: null }))); ok(await add(j.voidEvent(null, { volumeStatus: 'UNKNOWN', volumeMl: null })))
    ok(await add({ clientEventId: 'f', type: 'FLUID', detail: { occurredAt: w.now.toISOString(), timeStatus: 'APPROXIMATE', fluidSource: 'UNKNOWN' } }))
    expect((await add(j.voidEvent(w.now, { volumeStatus: 'NOT_MEASURED', volumeMl: 0 }))).status).toBe(422)
    const d = (await j.view()).diaries[0]
    expect(d.events.map((e: any) => e.volume_ml)).toEqual([null, null, null]); expect(d.events.find((e: any) => e.type === 'FLUID').fluid_amount_ml).toBeNull()
    expect(d.summary).toMatchObject({ voids: 2, measuredVoids: 0, unmeasuredVoids: 2, measuredVolumesMl: [], unknownTimes: 1 })
    ok(await add(j.voidEvent(w.now, { volumeMl: 0 }))) // a measured zero is a real zero
    expect((await j.view()).diaries[0].summary.measuredVolumesMl).toEqual([0])
  })
  it('KT-07 23:59 kapalı; 24/48 saatte gönderilebilir; tekrar gönderim çoğaltmaz', async () => {
    await j.toDiary()
    const s = await j.start(); await w.jump(24 * HOUR - 60_000); await j.fill(s)
    let r = await j.submit(s); blocked(r, 'DIARY_NOT_SUBMITTABLE'); expect(r.body.details).toEqual(['MINIMUM_24H_NOT_REACHED'])
    w.advance(60_000)
    const first = ok(await j.submit(s, 'k1')); expect(first.recordedMs).toBe(24 * HOUR)
    expect(ok(await j.submit(s, 'k1')).id).toBe(first.id); expect(ok(await j.submit(s, 'k2'))).toMatchObject({ id: first.id, alreadySubmitted: true })
    expect((await w.sql('SELECT count(*)::int AS n FROM diary_submissions'))[0].n).toBe(1)
    const j2 = new Journey(w, 'a'); await j2.toDiary()
    const s2 = await j2.start(); await w.jump(48 * HOUR)
    r = await j2.submit(s2); expect(r.body.details).toEqual(['NO_EVENTS_RECORDED'])
    ok(await j2.p.cmd('addDiaryEvent', { ...j2.ep, sessionId: s2 }, j2.voidEvent())); r = await j2.submit(s2); expect(r.body.details).toEqual(['SINGLE_EVENT_ONLY'])
    await j2.fill(s2); expect(ok(await j2.submit(s2)).recordedMs).toBe(48 * HOUR)
  })
  it('KT-08 gönderim sonrası M3 kapalı; plan yayımlanınca açılır', async () => {
    await j.toDiary(); await j.baseline()
    expect((await j.view()).modules.M3).toBe(false); expect((await j.view()).nextAction).toBe('WAITING_FIRST_REVIEW')
    const c = await j.review('CHECKIN_1'), d = ok(await j.draft(c, 'PUBLISH_PLAN', { plan: j.planB() }))
    expect((await j.view()).modules.M3).toBe(false)
    ok(await j.publish(d.id)); expect((await j.view()).modules.M3).toBe(true)
  })
})

describe('M3', () => {
  it('KT-09 taslak yayımlanmaz; örnek değer hastaya reçete olmaz', async () => {
    await j.toDiary(); await j.baseline()
    const c = await j.review('CHECKIN_1')
    ok(await j.draft(c, 'PUBLISH_PLAN', { plan: j.planB() }))
    const v = await j.view(); expect(v.plan.current).toBeNull(); expect(v.plan.upcoming).toBeNull(); expect(clinicalText(v)).not.toContain('180')
    expect((await j.file()).planTemplate).toEqual({ targetMinutes: 180, incrementMinutes: 15, minStepDays: 7 })
    const r = await j.draft(c, 'PUBLISH_PLAN', { plan: j.planB({ targetMinutes: null, incrementMinutes: null, minStepDays: null }) })
    expect(r.status).toBe(422); expect(r.body.details).toEqual(expect.arrayContaining(['TARGET_REQUIRED', 'INCREMENT_REQUIRED', 'MIN_STEP_DAYS_REQUIRED']))
  })
  it('KT-10 doğru hasta ve plan sürümü; gelecek basamak bugünkü talimat gibi gösterilmez', async () => {
    await j.toPlan()
    const v = await j.view()
    expect(v.patient.name).toBe('Sentetik Hasta B'); expect(v.plan.current).toMatchObject({ version: 1, currentIntervalMinutes: 60, approvedBy: 'Dr. Sentetik Hekim', stepCount: 3 })
    expect(v.plan.current.steps).toBeUndefined(); expect(clinicalText(v.plan)).not.toContain('75')
    expect((await w.a.get(`/episodes/${j.e}/patient-view`)).status).toBe(404)
  })
  it('KT-11 kritik yanlış veya güvenlik engeliyle M4 kapalı', async () => {
    await j.toPlan(); await j.expose('M3-PLAN', 'M3-D13'); await j.answer(3)
    expect((await j.view()).modules.M4).toBe(true)
    ok(await j.p.cmd('answerUnderstanding', j.ep, j.wrong('M3-TB02'))); expect((await j.view()).modules.M4).toBe(false)
    await j.answer(3); expect((await j.view()).modules.M4).toBe(true)
    ok(await j.p.cmd('declareSafety', j.ep, { text: 'sentetik bildirim' }))
    const v = await j.view(); expect(v.modules.M4).toBe(false); expect(v.block).toBe('SAFETY_HOLD'); noTreatmentTimer(v)
  })
})

describe('M4', () => {
  beforeEach(async () => { await j.toPlan(); await j.m3() })
  it('KT-12 gerçek sıkışma oluşturma, geri sayım ve bekleme hedefi yok', async () => {
    const sim = ok(await j.p.get(`/episodes/${j.e}/simulation`)); expect(sim).toHaveLength(13); expect(sim[0].prompt).toContain('gerçek bir sıkışma oluşturmanız istenmiyor')
    expect(sim.every((s: any) => s.rule === undefined)).toBe(true); noTreatmentTimer(sim)
    const r = ok(await j.p.cmd('submitSimulation', j.ep, j.sim({ 'SIM-A03': { choice: 0 } }))); expect(r).toMatchObject({ complete: false, problems: ['SIM-A03:UNRESOLVED'] })
  })
  it('KT-13 planlı zamanı koru; yeni işeme aralığı veya bekleme görevi üretme', async () => {
    const before = (await j.view()).plan
    await j.m4()
    expect((await j.view()).plan).toEqual(before)
    expect((await w.sql('SELECT count(*)::int AS n FROM plan_versions'))[0].n).toBe(1)
  })
  it('KT-14 izleme klinik doğrulama oluşturmaz; onaysız hastaya içerik açılmaz', async () => {
    const view = () => j.p.cmd('recordExposure', j.ep, { contentKey: 'M4-PFM', modality: 'VIDEO' })
    expect((await view()).body.error).toBe('CONTENT_NOT_ENABLED'); expect((await j.p.get(`/episodes/${j.e}/content/M4-PFM`)).status).toBe(403)
    const perm = (level: string) => j.d.cmd('setSkillPermission', j.ep, { skill: 'PFM_CONTRACTION', level, granted: true })
    ok(await perm('TEACH')); ok(await view())
    expect((await j.file()).permissions).toEqual([{ skill: 'PFM_CONTRACTION', level: 'TEACH' }]); expect((await j.view()).realUseSkills).toEqual([])
    blocked(await perm('REAL_USE'), 'PFM_CLINICAL_VERIFICATION_REQUIRED')
    ok(await perm('CLINICALLY_VERIFIED')); expect((await j.view()).realUseSkills).toEqual([])
    ok(await perm('REAL_USE')); expect((await j.view()).realUseSkills).toEqual(['PFM_CONTRACTION'])
  })
  it('KT-15 puan ve geri sayım yok; atla geçerli', async () => {
    for (const choice of [0, 1]) expect(ok(await j.p.cmd('submitSimulation', j.ep, j.sim({ 'SIM-A06': { choice } }))).complete).toBe(true)
    const r = ok(await j.p.cmd('submitSimulation', j.ep, j.sim())); expect(Object.keys(r).sort()).toEqual(['complete', 'id', 'problems'])
  })
  it('KT-16 atamasız hastada dal atlanır; tam provada tek ek teknik', async () => {
    expect(ok(await j.p.cmd('submitSimulation', j.ep, j.sim())).complete).toBe(true)
    expect(ok(await j.p.cmd('submitSimulation', j.ep, j.sim({ 'SIM-A07': { choice: 0, adjunct: 'ADJ_SIT' } }))).complete).toBe(false)
    expect((await j.p.get(`/episodes/${j.e}/content/M4-ADJ_SIT`)).status).toBe(403)
    for (const skill of ['ADJ_SIT', 'ADJ_TOES']) ok(await j.d.cmd('setSkillPermission', j.ep, { skill, level: 'TEACH', granted: true }))
    expect(ok(await j.p.cmd('submitSimulation', j.ep, j.sim({ 'SIM-A07': { choice: 0, adjunct: 'ADJ_SIT' } }))).complete).toBe(true)
    const two = j.sim({ 'SIM-A07': { choice: 0, adjunct: 'ADJ_SIT' } }); two.answers.unshift({ node: 'SIM-A07', choice: 0, adjunct: 'ADJ_TOES' })
    expect(ok(await j.p.cmd('submitSimulation', j.ep, two)).problems).toContain('MORE_THAN_ONE_ADJUNCT')
    expect((await j.d.cmd('setSkillPermission', j.ep, { skill: 'ADJ_NOSE', level: 'TEACH', granted: true })).status).toBe(422)
  })
  it('KT-17 kritik yanlış çözülmeden M5 açılmaz; açık engel geçişi durdurur', async () => {
    await j.m4(); expect((await j.view()).modules.M5).toBe(true)
    ok(await j.p.cmd('answerUnderstanding', j.ep, j.wrong('M4-Q02'))); expect((await j.view()).modules.M5).toBe(false)
    blocked(await j.p.cmd('startApplication', j.ep))
    await j.answer(4); expect((await j.view()).modules.M5).toBe(true)
    for (const choice of [0, 1, 2, 3]) expect(ok(await j.p.cmd('submitSimulation', j.ep, j.sim({ 'SIM-A08': { choice } }))).complete).toBe(true)
    ok(await j.p.cmd('declareSafety', j.ep, { text: 'sentetik' })); blocked(await j.p.cmd('startApplication', j.ep))
  })
  it('KT-18 olay yeni eğitim, sayaç, M4 tamamlama ya da M5 kaydı tetiklemez', async () => {
    blocked(await j.p.cmd('recordSelectedEvent', j.ep, { context: 'doğal sıkışma' }))
    const v = await j.view(); expect(v.completion.m4.ok).toBe(false); expect(v.modules.M5).toBe(false); expect(v.application.startedAt).toBeNull()
  })
})

describe('M5', () => {
  it('KT-19 takvim tek başına M5 açmaz', async () => {
    await j.toPlan(); await j.m3(); await w.jump(60 * DAY)
    expect((await j.view()).modules.M5).toBe(false); blocked(await j.p.cmd('startApplication', j.ep))
  })
  it('KT-20 yanıtsız, sıkışma olmadı ve kullanamadı ayrı', async () => {
    await j.toApplication()
    expect((await j.p.cmd('recordSummary', j.ep, { urgency: 'NO', skillUse: 'COULD_NOT_USE' })).status).toBe(422)
    ok(await j.p.cmd('recordSummary', j.ep, { planApplied: 'YES' })); await w.jump(DAY)
    ok(await j.p.cmd('recordSummary', j.ep, { planApplied: 'YES', urgency: 'NO' })); await w.jump(DAY)
    ok(await j.p.cmd('recordSummary', j.ep, { planApplied: 'YES', urgency: 'YES', skillUse: 'COULD_NOT_USE' }))
    expect((await j.file()).summaries.map((s: any) => [s.urgency, s.skill_use])).toEqual([[null, null], ['NO', null], ['YES', 'COULD_NOT_USE']])
  })
  it('KT-21 kayıt yoksa olay yok varsayılmaz; beceri kullanımı ve belirti sonucu ayrı', async () => {
    await j.toApplication(); expect((await j.file()).selectedEvents).toEqual([])
    ok(await j.p.cmd('recordSelectedEvent', j.ep, { skillUse: 'Kullandım' }))
    expect((await j.file()).selectedEvents[0]).toMatchObject({ skill_use: 'Kullandım', sensation_course: null, occurred_at: null })
  })
  it('KT-22 29. günde günlük özet korunur; 36. günde yalnız haftalık; plan kontrolü ayrı kayıt', async () => {
    await j.toApplication() // application day 1 = example day 22
    await w.jump(7 * DAY); expect((await j.view()).application.due).toEqual({ kind: 'DAILY', day: 8 }) // example day 29
    expect((await j.view()).application.stepCheckAvailable).toBe(true)
    ok(await j.p.cmd('recordSummary', j.ep, { planApplied: 'YES' })); ok(await j.p.cmd('checkStep', j.ep, { q1: 'NO', q2: 'NO', q3: 'NO' }))
    await w.jump(7 * DAY); expect((await j.view()).application.due).toEqual({ kind: 'WEEKLY', from: 8, to: 14 }) // example day 36, period 29–35
    expect(ok(await j.p.cmd('recordSummary', j.ep, { independentUse: 'sentetik' }))).toMatchObject({ kind: 'WEEKLY', fromDay: 8, toDay: 14 })
    expect((await j.p.cmd('recordSummary', j.ep, {})).status).toBe(409)
    const f = await j.file(); expect(f.summaries).toHaveLength(2); expect(f.stepChecks).toHaveLength(1)
  })
  it('KT-23 olumsuz/eksik yanıtta artış yok; basamak atlanmaz; yeni doktor işi oluşmaz', async () => {
    await j.toApplication()
    const check = async (q1: any, q2: any, q3: any) => ok(await j.p.cmd('checkStep', j.ep, { q1, q2, q3 }))
    expect((await check('YES', 'NO', 'NO')).reasons).toEqual(['STEP_DURATION_NOT_REACHED'])
    await w.jump(21 * DAY)
    for (const x of [['PARTLY', 'NO', 'NO'], ['YES', 'YES', 'NO'], ['YES', 'NO', 'UNSURE'], ['YES', 'NO', null]] as const) {
      const r = await check(x[0], x[1], x[2]); expect(r).toMatchObject({ eligible: false, nextIntervalMinutes: null }); blocked(await j.p.cmd('activateStep', j.ep, { checkId: r.id }), 'STEP_CHECK_NOT_VALID')
    }
    const queue = ok(await j.d.get('/clinician/queue')).length
    const good = await check('YES', 'NO', 'NO'); expect(good.nextIntervalMinutes).toBe(75) // three weeks passed, still only one step
    expect((await j.view()).plan.current.currentIntervalMinutes).toBe(60) // nothing moves until the patient chooses
    ok(await j.p.cmd('activateStep', j.ep, { checkId: good.id })); expect((await j.view()).plan.current.currentIntervalMinutes).toBe(75)
    blocked(await j.p.cmd('activateStep', j.ep, { checkId: good.id }), 'STEP_CHECK_NOT_VALID'); expect((await check('YES', 'NO', 'NO')).reasons).toEqual(['STEP_DURATION_NOT_REACHED'])
    expect(ok(await j.d.get('/clinician/queue'))).toHaveLength(queue)
  })
})

describe('M6', () => {
  it('KT-24 haftalık özet M6 incelemesi açmaz; orta kontrol veya erken inceleme tetikler', async () => {
    await j.toApplication(); await w.jump(14 * DAY); ok(await j.p.cmd('recordSummary', j.ep, {})); await w.tick()
    expect((await j.checkpoint('CHECKIN_2')).status).toBe('PLANNED'); expect((await j.view()).modules.M6).toBe(false)
    await w.jump(16 * DAY); await w.tick(); expect((await j.checkpoint('CHECKIN_2')).status).toBe('READY')
    await j.decide('CHECKIN_2', 'CONTINUE'); expect((await j.view()).modules.M6).toBe(true)
  })
  it('KT-25 eski plan yalnız geçiş politikası uygunsa sürer; askıda eski plan gösterilmez', async () => {
    await j.toApplication()
    const later = new Date(w.now.getTime() + 2 * DAY).toISOString()
    await j.decide('CHECKIN_2', 'UPDATE', { planChange: 'PROGRESS', plan: j.planB({ startMinutes: 80, steps: [80, 90], effectiveAt: later }) })
    let v = await j.view()
    expect(v.plan.status.code).toBe('PENDING_CONTINUE'); expect(v.plan.current.version).toBe(1); expect(v.plan.upcoming).toMatchObject({ version: 2 }); expect(v.plan.teachback.code).toBe('TEACHBACK')
    await w.jump(3 * DAY); v = await j.view(); expect(v.plan.current.version).toBe(1) // date alone is not enough
    await j.answer(3, (id) => v.teachbackItems.includes(id)); v = await j.view()
    expect(v.plan).toMatchObject({ upcoming: null, status: { code: 'ACTIVE' } }); expect(v.plan.current).toMatchObject({ version: 2, currentIntervalMinutes: 80 })
    await j.decide('CHECKIN_2', 'UPDATE', { planChange: 'STEP_BACK', plan: j.planB({ transitionPolicy: 'SUSPEND_OLD', effectiveAt: new Date(w.now.getTime() + DAY).toISOString() }) })
    v = await j.view(); expect(v.plan.status.code).toBe('PENDING_SUSPENDED'); expect(v.plan.current).toBeNull(); expect(v.plan.upcoming.version).toBe(3); expect(v.modules.M5).toBe(false)
  })
})

describe('M7', () => {
  beforeEach(async () => { await j.toApplication(); await j.review('CHECKIN_2') })
  it('KT-26 atama yoksa görev yok; ana plan korunur', async () => {
    const before = await j.view(); expect(before.orders).toEqual([]); expect(before.modules.M7).toBe(false)
    ok(await j.d.cmd('signOrder', j.ep, j.order('FLUID')))
    const v = await j.view(); expect(v.orders).toHaveLength(1); expect(v.orders[0]).toMatchObject({ component: 'FLUID', purpose: 'sentetik amaç' }); expect(v.plan).toEqual(before.plan)
  })
  it('KT-27 M4 kısa sıkışma becerisi ile M7 egzersiz programı ayrı', async () => {
    ok(await j.d.cmd('setSkillPermission', j.ep, { skill: 'PFM_CONTRACTION', level: 'TEACH', granted: true }))
    const r = await j.d.cmd('signOrder', j.ep, j.order('PFM')); expect(r.body.details).toEqual(['PFM_CLINICAL_VERIFICATION_REQUIRED'])
    ok(await j.d.cmd('setSkillPermission', j.ep, { skill: 'PFM_CONTRACTION', level: 'CLINICALLY_VERIFIED', granted: true }))
    expect((await j.view()).orders).toEqual([])
    ok(await j.d.cmd('signOrder', j.ep, j.order('PFM'))); expect((await j.view()).realUseSkills).toEqual([])
  })
  it('KT-28 gözlemden otomatik hedef veya nedensellik üretilmez', async () => {
    const id = ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE'))).id
    ok(await j.p.cmd('recordOrderEntry', { ...j.ep, orderId: id }, { entry: 'Çay', amount: '1 bardak' }))
    const o = (await j.file()).orders[0]; expect(o).toMatchObject({ mode: 'OBSERVE_ONLY', instruction: 'sentetik yönerge' }); expect(o.records).toHaveLength(1)
    expect((await w.sql('SELECT count(*)::int AS n FROM support_orders'))[0].n).toBe(1)
    ok(await j.d.cmd('changeOrder', { ...j.ep, orderId: id }, { state: 'ENDED', reason: 'sentetik' }))
    const r = await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE', { mode: 'MODIFY' })); expect(r.status).toBe(422)
    expect(r.body.details).toEqual(['CAFFEINE_TARGET_SYMPTOM_REQUIRED', 'CAFFEINE_LIMITED_BENEFIT_REQUIRED', 'CAFFEINE_ATTRIBUTION_REQUIRED'])
  })
  it('KT-29 kapatılan desteğin hatırlatıcısı durur; ana plan ve diğer destek korunur', async () => {
    const fluid = ok(await j.d.cmd('signOrder', j.ep, j.order('FLUID'))).id, caf = ok(await j.d.cmd('signOrder', j.ep, j.order('CAFFEINE'))).id
    for (const kind of ['FLUID', 'CAFFEINE']) ok(await j.p.cmd('setReminder', j.ep, { kind, enabled: true, localTime: '08:00', devicePermission: 'GRANTED' }))
    const plan = (await j.view()).plan
    ok(await j.d.cmd('changeOrder', { ...j.ep, orderId: fluid }, { state: 'ENDED', reason: 'sentetik' }))
    await w.jump(DAY); w.sent = []; await w.tick(); await w.tick()
    expect(w.sent.filter((s) => s.dedupeKey.startsWith('reminder:')).map((s) => s.dedupeKey.split(':')[2])).toEqual(['CAFFEINE'])
    const v = await j.view(); expect(v.orders.map((o: any) => o.id)).toEqual([caf]); expect(v.plan).toEqual(plan)
    ok(await j.p.cmd('pauseSupport', { ...j.ep, orderId: caf }, { reason: 'ara' })); expect((await j.view()).orders[0].state).toBe('PATIENT_PAUSED')
    blocked(await j.p.cmd('recordOrderEntry', { ...j.ep, orderId: caf }, { entry: 'x' }))
  })
})

describe('M8', () => {
  it('KT-30 M2 kaydı üzerine yazılmaz; 23:59 göndermez; devam aynı oturumu korur', async () => {
    await j.toFinal()
    const s = await j.start('FINAL'); expect(await j.start('FINAL')).toBe(s)
    await w.jump(24 * HOUR - 60_000); await j.fill(s); blocked(await j.submit(s), 'DIARY_NOT_SUBMITTABLE')
    w.advance(60_000); ok(await j.submit(s))
    const f = await j.file(); expect(f.diaries.map((d: any) => [d.purpose, d.status])).toEqual([['BASELINE', 'SUBMITTED'], ['FINAL', 'SUBMITTED']]); expect(f.diaries[0].id).not.toBe(s)
    expect((await j.checkpoint('CHECKIN_3')).status).toBe('READY')
  })
  it('KT-31 yalnız atanmış onaylı ölçek; farklı sürede karşılaştırma yok; puan ve responder yok', async () => {
    await j.toApplication()
    const [def] = await w.sql(`INSERT INTO measurement_definitions (tenant_id, code, version, language, items, status) VALUES ($1,'SENTETIK','1','tr','[{"id":"i1","text":"x"}]','DRAFT') RETURNING id`, [w.seeded.tenant.id])
    blocked(await j.d.cmd('assignFinal', j.ep, { measurementDefinitionIds: [def.id], dueAt: w.now.toISOString() }), 'MEASUREMENT_NOT_APPROVED')
    ok(await j.d.cmd('assignFinal', j.ep, { dueAt: w.now.toISOString() })); expect((await j.view()).measurements).toEqual([])
    const s = await j.start('FINAL'); await w.jump(48 * HOUR); await j.fill(s); ok(await j.submit(s))
    const f = await j.file(); expect(f.comparison).toEqual({ baselineMs: 24 * HOUR, finalMs: 48 * HOUR, comparable: false, reason: 'DIFFERENT_DURATION' })
    expect(JSON.stringify([f, await j.view()])).not.toMatch(/responder|"score"|delta|successRate/i)
  })
  it('KT-32 karar ve kapanış ayrı; doğrulanmadan kapandı görünmez; eski bildirim görevi açmaz', async () => {
    await j.toFinal()
    await j.decide('CHECKIN_3', 'COMPLETE', { currentInstruction: 'sentetik güncel talimat' })
    let v = await j.view(); expect(v).toMatchObject({ state: 'CLOSURE_PENDING', closureCode: 'C5', block: 'CLOSURE_PENDING' })
    ok(await j.d.cmd('retireEpisode', j.ep, { expectedVersion: (await j.file()).version }))
    v = await j.view(); expect(v).toMatchObject({ state: 'CLOSED', closureCode: 'C6', currentInstruction: 'sentetik güncel talimat' }); expect(v.plan.current).toBeNull()
    for (const [n, b] of [['recordSummary', {}], ['startDiary', { purpose: 'FINAL' }], ['checkStep', {}], ['recordExposure', { contentKey: 'M4-CORE' }]] as const) blocked(await j.p.cmd(n, j.ep, b))
    expect((await j.p.get(`/episodes/${j.e}/content/M4-CORE`)).status).toBe(409)
    expect(v.diaries).toHaveLength(1); ok(await j.p.cmd('createRequest', j.ep, { kind: 'CLINICAL', text: 'kapanış sonrası soru' })) // records and help stay
  })
  it('KT-33 90. gün tek başına kapanış değil; çocuk işlemi başarısızsa yarım kapanış yok', async () => {
    await j.toFinal(); await j.review('CHECKIN_2'); const id = ok(await j.d.cmd('signOrder', j.ep, j.order('FLUID'))).id
    await w.jump(95 * DAY); await w.tick(); expect((await j.view()).state).toBe('ACTIVE')
    await j.decide('CHECKIN_3', 'OFFER_CONTINUATION', { currentInstruction: 'sentetik' })
    const retire = async (supports: object[] = []) => j.d.cmd('retireEpisode', j.ep, { expectedVersion: (await j.file()).version, supports })
    blocked(await retire(), 'RETIREMENT_INCOMPLETE')
    // a database failure in the middle of the child updates
    await w.sql(`CREATE FUNCTION boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic child failure'; END $$`); await w.sql(`CREATE TRIGGER boom BEFORE UPDATE ON plan_versions FOR EACH ROW EXECUTE FUNCTION boom()`)
    expect((await retire([{ orderId: id, disposition: 'END' }])).status).toBe(500)
    let f = await j.file(); expect(f.state).toBe('CLOSURE_PENDING'); expect(f.orders[0].state).toBe('ACTIVE'); expect(f.retirement.map((r: any) => r.status)).toEqual(['ROLLED_BACK', 'ROLLED_BACK']); expect((await j.view()).closureCode).toBe('C5')
    await w.sql('DROP TRIGGER boom ON plan_versions')
    expect(ok(await retire([{ orderId: id, disposition: 'CONTINUE_UNDER_CLINIC' }])).closureCode).toBe('C7')
    const v = await j.view(); expect(v.continuationOffer.preference).toBeNull()
    ok(await j.p.cmd('setContinuationPreference', j.ep, { preference: 'INTERESTED' })); expect((await w.sql('SELECT count(*)::int AS n FROM program_episodes'))[0].n).toBe(1) // a preference activates nothing
    f = await j.file(); expect(f.retirement[0].children.find((c: any) => c.kind === 'SUPPORT_FLUID').disposition).toBe('CONTINUE_UNDER_CLINIC')
  })
})

describe('Doktor kontrolleri', () => {
  it('KT-DR-0 yalnız doktor onayı M1’i açar; açık veya belirsiz bayrakta giriş bekler', async () => {
    await j.open()
    for (const a of ['PRESENT', 'NOT_ASSESSED'] as const) blocked(await j.d.cmd('decideEligibility', j.ep, await j.eligibilityBody(a)), 'RED_FLAGS_UNRESOLVED')
    const body = await j.eligibilityBody()
    for (const c of [w.admin, w.b]) expect((await c.cmd('decideEligibility', j.ep, body)).status).toBe(403)
    expect((await j.view()).modules.M1).toBe(false)
    ok(await j.d.cmd('decideEligibility', j.ep, await j.eligibilityBody('NOT_ASSESSED', 'MORE_EVALUATION'))); expect((await j.view()).block).toBe('AWAITING_ELIGIBILITY')
    ok(await j.d.cmd('decideEligibility', j.ep, body)); ok(await j.p.cmd('setPreference', j.ep, { choice: 'ACCEPT' })); expect((await j.view()).modules.M1).toBe(true)
  })
  it('KT-DR-1 yayımlanan plan M3’te görünür; ek kayıt istenirse inceleme bekler', async () => {
    await j.toDiary(); await j.baseline(); await j.decide('CHECKIN_1', 'EXTEND_DIARY')
    expect((await j.checkpoint('CHECKIN_1')).status).toBe('WAITING_DATA'); let v = await j.view(); expect(v.modules.M3).toBe(false)
    const s = await j.start(); await w.jump(25 * HOUR); await j.fill(s); ok(await j.submit(s))
    expect((await j.file()).diaries).toHaveLength(2) // first record is kept
    await j.plan(); v = await j.view(); expect(v.modules.M3).toBe(true); expect(v.plan.current.version).toBe(1)
  })
  it('KT-DR-2 şu anki talimat ve gelecekteki plan ayrı; atamasız M7 görev üretmez', async () => {
    await j.toApplication(); await j.decide('CHECKIN_2', 'UPDATE', { planChange: 'PROGRESS', plan: j.planB({ startMinutes: 70, steps: [70, 85], effectiveAt: new Date(w.now.getTime() + DAY).toISOString() }) })
    const v = await j.view(); expect(v.plan.current.currentIntervalMinutes).toBe(60); expect(v.plan.upcoming.currentIntervalMinutes).toBeUndefined(); expect(v.orders).toEqual([])
  })
  it('KT-DR-3 güncel talimat ve takip gösterilir; kapanış tüm işlemler doğrulanınca', async () => {
    await j.toFinal(); const c = await j.review('CHECKIN_3')
    expect((await j.draft(c, 'TRANSFER')).body.error).toBe('CURRENT_INSTRUCTION_REQUIRED')
    const d = ok(await j.draft(c, 'TRANSFER', { currentInstruction: 'sentetik devir talimatı' })); ok(await j.publish(d.id))
    expect((await j.view()).currentInstruction).toBe('sentetik devir talimatı')
    expect(ok(await j.d.cmd('retireEpisode', j.ep, { expectedVersion: (await j.file()).version })).closureCode).toBe('C8')
  })
  it('KT-DR-4 erken inceleme planı ve planlı kontrolü değiştirmez; teslim doğrulanmadan ulaştı denmez', async () => {
    await j.toApplication(); const before = await j.checkpoint('CHECKIN_2'), plan = (await j.view()).plan
    ok(await j.p.cmd('createRequest', j.ep, { kind: 'CLINICAL', text: 'sentetik soru' }))
    expect((await j.view()).requests[0]).toMatchObject({ delivery: 'RECORDED', delivered_at: null })
    const er = await j.checkpoint('EARLY_REVIEW'); expect(er).toMatchObject({ linked_checkpoint_id: before.id, delivery: 'RECORDED' })
    expect(await j.checkpoint('CHECKIN_2')).toEqual(before); expect((await j.view()).plan).toEqual(plan)
    await w.tick(); expect((await j.view()).requests[0].delivery).toBe('DELIVERED')
  })
  it('KT-DR-5 gecikme zaman bilgisidir; özetlerden doktor görevi oluşmaz', async () => {
    await j.toApplication(); const n = ok(await j.d.get('/clinician/queue')).length
    for (let i = 0; i < 15; i++) { ok(await j.p.cmd('recordSummary', j.ep, { planApplied: 'NO', difficulty: 'sentetik güçlük' })); await w.jump(DAY); await w.tick() }
    expect(ok(await j.d.get('/clinician/queue'))).toHaveLength(n)
    await w.jump(20 * DAY); const row = ok(await j.d.get('/clinician/queue')).find((r: any) => r.kind === 'CHECKIN_2'); expect(row.bucket).toBe('OVERDUE'); expect(Object.keys(row).join()).not.toMatch(/risk|priority|score/i)
  })
  it('KT-DR-6 tekrarlı gönderim tek karar; başarısız yayında yeni plan etkin görünmez', async () => {
    await j.toDiary(); await j.baseline(); const c = await j.review('CHECKIN_1'), d = ok(await j.draft(c, 'PUBLISH_PLAN', { plan: j.planB() }))
    w.failPublish = true; const key = 'publish-1', version = (await j.file()).version
    const send = (k: string) => j.d.cmd('publishDecision', { ...j.ep, decisionId: d.id }, { expectedVersion: version }, k)
    expect(ok(await send(key)).status).toBe('PUBLISH_FAILED')
    const v = await j.view(); expect(v.plan.current).toBeNull(); expect(v.modules.M3).toBe(false); expect(v.decisions).toEqual([])
    w.failPublish = false
    const results = await Promise.all([send(key), send(key), send('publish-2')]); expect(results.map((r) => ok(r).status)).toEqual(['PUBLISHED', 'PUBLISHED', 'PUBLISHED'])
    const f = await j.file(); expect(f.decisions).toHaveLength(1); expect(f.plans).toHaveLength(1); expect(f.decisions[0]).toMatchObject({ status: 'PUBLISHED', doctor: 'Dr. Sentetik Hekim', publish_attempts: 2 })
  })
})

it('KT-DİL (kısmi) yayımlanan ekran metninde OAB veya klinisyen yok', () => {
  // Screens only: four quiz items and seven screen rows still wait for a language decision, see docs/open-decisions.md OD-10.
  for (const c of buildContent()) for (const b of c.blocks) expect(b.text).not.toMatch(PATIENT_LANGUAGE)
})
