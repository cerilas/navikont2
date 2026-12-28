import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { inject } from 'vitest'
import { API_PREFIX, commands, type CommandName } from '@navikont/contracts'
import { createPool, migrate, pg, type Pool } from '@navikont/db'
import { FIXTURE, seed, type Seeded } from '../../../packages/test-fixtures/src/index.ts'
import { createApp } from '../src/app.ts'
import type { PodcastSigner } from '../src/podcasts.ts'
import { understandingItems } from '../../../packages/content-tools/src/content.ts'
import { tick, type Channel } from '../../worker/src/index.ts'

export const HOUR = 3_600_000, DAY = 24 * HOUR
export const T0 = new Date('2026-03-02T06:00:00Z') // 09:00 Istanbul
export type Res = { status: number; body: any }

let template: Promise<{ name: string; seeded: Seeded }> | null = null
async function admin<T>(fn: (c: pg.Client) => Promise<T>) { const c = new pg.Client(`${inject('pgAdmin')}/postgres`); await c.connect(); try { return await fn(c) } finally { await c.end() } }
const dbUrl = (n: string) => `${inject('pgAdmin')}/${n}`
/** The API and worker under test connect exactly as in production: a login without superuser, BYPASSRLS or ownership. */
const runtimeUrl = (n: string) => { const u = new URL(dbUrl(n)); u.username = 'navikont_runtime'; u.password = 'local-only'; return u.toString() }

/** A migrated and seeded template is cloned per world, so tests never share state. */
async function getTemplate() {
  return (template ??= (async () => {
    const name = `tpl_${randomUUID().slice(0, 8)}`
    await admin((c) => c.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='navikont_runtime') THEN CREATE ROLE navikont_runtime LOGIN PASSWORD 'local-only' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE; END IF; END $$`))
    await admin((c) => c.query(`CREATE DATABASE ${name}`))
    const pool = createPool(dbUrl(name), 2)
    await migrate(pool, { appEnv: 'test', datasetId: 'navikont-v2-test' })
    await pool.query('GRANT navikont_app TO navikont_runtime')
    const seeded = await seed(pool, T0)
    await pool.end()
    return { name, seeded }
  })())
}

export class Client {
  constructor(readonly w: World, readonly token: string) {}
  async cmd(name: CommandName, params: Record<string, string> = {}, body: unknown = {}, key: string = randomUUID()): Promise<Res> {
    const path = commands[name].path.replace(/:(\w+)/g, (_, k) => params[k] ?? `missing-${k}`)
    const r = await request(this.w.server).post(API_PREFIX + path).set('authorization', `Bearer ${this.token}`).set('idempotency-key', key).send(body as object)
    return { status: r.status, body: r.body }
  }
  async get(path: string): Promise<Res> { const r = await request(this.w.server).get(API_PREFIX + path).set('authorization', `Bearer ${this.token}`); return { status: r.status, body: r.body } }
}
export const ok = (r: Res) => { if (r.status !== 200) throw new Error(`Expected 200, got ${r.status}: ${JSON.stringify(r.body)}`); return r.body }

export class World {
  now = new Date(T0)
  failPublish = false
  sent: { recipientUserId: string; text: string; dedupeKey: string }[] = []
  channelFails = false
  otp: { phone: string; code: string; channel: string }[] = []
  otpFails = false
  pool!: Pool; owner!: Pool; server!: any; seeded!: Seeded; app!: any
  doctor!: Client; doctor2!: Client; admin!: Client; a!: Client; b!: Client; otherDoctor!: Client; otherPatient!: Client
  static async create(signPodcast?: PodcastSigner) {
    const w = new World(), t = await getTemplate(), name = `w_${randomUUID().slice(0, 8)}`
    await admin((c) => c.query(`CREATE DATABASE ${name} TEMPLATE ${t.name} STRATEGY FILE_COPY`))
    w.seeded = t.seeded
    w.pool = createPool(runtimeUrl(name), 6)
    w.owner = createPool(dbUrl(name), 1)
    w.app = await createApp({ signPodcast, pool: w.pool, clock: { now: () => new Date(w.now) }, probe: { beforePublish: async () => { if (w.failPublish) throw new Error('synthetic delivery failure') } }, config: { appEnv: 'test', datasetId: 'navikont-v2-test', buildId: 'test', syntheticLoginCode: 'test-code', allowedOrigins: ['http://localhost'] }, otp: { send: async (phone, code, channel) => { if (w.otpFails) throw new Error('synthetic outage'); w.otp.push({ phone, code, channel }) } } })
    await w.app.init()
    w.server = w.app.getHttpServer()
    ;[w.doctor, w.doctor2, w.admin, w.a, w.b, w.otherDoctor, w.otherPatient] = (await Promise.all([FIXTURE.doctor, FIXTURE.doctor2, FIXTURE.admin, FIXTURE.patientA, FIXTURE.patientB, FIXTURE.otherDoctor, FIXTURE.otherPatient].map((s) => w.login(s)))) as [Client, Client, Client, Client, Client, Client, Client]
    return w
  }
  async close() { await this.app.close(); await this.pool.end(); await this.owner.end() }
  async login(subject: string) { const r = await request(this.server).post(`${API_PREFIX}/auth/session`).send({ subject, code: 'test-code', client: 'mobile' }); if (r.status !== 200) throw new Error(`login ${subject}: ${r.status}`); return new Client(this, r.body.token) }
  advance(ms: number) { this.now = new Date(this.now.getTime() + ms) }
  /** Sessions expire after 12 h, so long time jumps need a fresh login, as in real life. */
  async jump(ms: number) { this.advance(ms); this.doctor = await this.login(FIXTURE.doctor); this.a = await this.login(FIXTURE.patientA); this.b = await this.login(FIXTURE.patientB); this.admin = await this.login(FIXTURE.admin) }
  async sql<T = any>(text: string, args: unknown[] = []): Promise<T[]> { return (await this.owner.query(text, args)).rows }
  channel: Channel = { deliver: async (m) => { if (this.channelFails) throw new Error('channel down'); this.sent.push(m) } }
  tick() { return tick({ pool: this.pool, now: () => new Date(this.now), channel: this.channel }) }
}

/** Walks one synthetic patient through the real commands only. */
export class Journey {
  e!: string
  constructor(readonly w: World, readonly who: 'a' | 'b' = 'b') {}
  get p() { return this.w[this.who] }
  get d() { return this.w.doctor }
  get ep() { return { episodeId: this.e } }
  async view() { return ok(await this.p.get(`/episodes/${this.e}/patient-view`)) }
  async file() { return ok(await this.d.get(`/clinician/episodes/${this.e}`)) }
  async open() { this.e = ok(await this.d.cmd('createEpisode', {}, { patientId: this.w.seeded.patients[this.who], timezone: 'Europe/Istanbul' })).id; return this }
  async eligibilityBody(answer: 'ABSENT' | 'PRESENT' | 'NOT_ASSESSED' = 'ABSENT', decision = 'ELIGIBLE') {
    const { protocol } = await this.file()
    return { protocolVersionId: protocol.id, identityConfirmed: true, complaint: 'sentetik', history: 'sentetik', medications: 'sentetik', findings: 'sentetik', flags: protocol.items.map((i: any, n: number) => ({ itemId: i.id, answer: n === 0 ? answer : 'ABSENT' })), decision, rationale: 'sentetik gerekçe', nextStep: 'sentetik adım' }
  }
  async eligible() { ok(await this.d.cmd('decideEligibility', this.ep, await this.eligibilityBody())); ok(await this.p.cmd('setPreference', this.ep, { choice: 'ACCEPT' })); return this }
  async expose(...keys: string[]) { for (const contentKey of keys) ok(await this.p.cmd('recordExposure', this.ep, { contentKey })) }
  async answer(module: number, only?: (id: string) => boolean) {
    const shown = new Set((await this.view()).understanding.map((i: any) => i.id))
    for (const i of understandingItems().filter((x) => x.module === module && shown.has(x.id) && (!only || only(x.id)))) ok(await this.p.cmd('answerUnderstanding', this.ep, { itemId: i.id, selectedIndex: i.correct }))
  }
  wrong(id: string) { const i = understandingItems().find((x) => x.id === id)!; return { itemId: id, selectedIndex: i.correct === 0 ? 1 : 0 } }
  async m1() { await this.expose('M1-D1', 'M1-D2', 'M1-D3', 'M1-D3-S08'); await this.answer(1); return this }
  async m2prep() { await this.expose('M2-PREP'); await this.answer(2); return this }
  async start(purpose = 'BASELINE') { return ok(await this.p.cmd('startDiary', this.ep, { purpose })).id as string }
  voidEvent(at: Date | null = this.w.now, extra: object = {}) { return { clientEventId: randomUUID(), type: 'VOID', detail: { occurredAt: at?.toISOString() ?? null, timeStatus: at ? 'EXACT' : 'UNKNOWN', volumeStatus: 'MEASURED', volumeMl: 200, ...extra } } }
  async fill(sessionId: string) {
    ok(await this.p.cmd('addDiaryEvent', { ...this.ep, sessionId }, this.voidEvent()))
    ok(await this.p.cmd('addDiaryEvent', { ...this.ep, sessionId }, this.voidEvent(this.w.now, { volumeStatus: 'NOT_MEASURED', volumeMl: null })))
  }
  submit(sessionId: string, key?: string) { return this.p.cmd('submitDiary', { ...this.ep, sessionId }, { coverageConfirmed: true }, key) }
  async baseline(ms = 24 * HOUR) { const s = await this.start(); await this.w.jump(ms); await this.fill(s); ok(await this.submit(s)); return this }
  async checkpoint(kind: string) { return (await this.file()).checkpoints.filter((c: any) => c.kind === kind && c.status !== 'COMPLETED').at(-1) }
  async review(kind: string) { const c = await this.checkpoint(kind); ok(await this.d.cmd('startReview', { ...this.ep, checkpointId: c.id })); return c.id as string }
  planB(over: object = {}) { const n = this.w.now.getTime(); return { type: 'B_CONDITIONAL', startMinutes: 60, targetMinutes: 90, incrementMinutes: 15, minStepDays: 7, steps: [60, 75, 90], daytimeWindow: 'Gündüz', rules: 'sentetik', effectiveAt: new Date(n).toISOString(), reviewDueAt: new Date(n + 30 * DAY).toISOString(), ...over } }
  draft(checkpointId: string, code: string, over: object = {}) { return this.d.cmd('draftDecision', { ...this.ep, checkpointId }, { code, rationale: 'sentetik gerekçe', patientMessage: 'sentetik mesaj', ...over }) }
  async publish(decisionId: string, key?: string) { return this.d.cmd('publishDecision', { ...this.ep, decisionId }, { expectedVersion: (await this.file()).version }, key) }
  async decide(kind: string, code: string, over: object = {}) { const c = await this.review(kind); const d = ok(await this.draft(c, code, over)); return ok(await this.publish(d.id)) }
  async plan(over: object = {}) { return this.decide('CHECKIN_1', 'PUBLISH_PLAN', { plan: this.planB(over) }) }
  async m3() { await this.expose('M3-PLAN', 'M3-D13'); await this.answer(3); return this }
  sim(over: Record<string, { choice: number; adjunct?: string }> = {}) {
    const good: Record<string, { choice: number; adjunct?: string }> = { 'SIM-A00': { choice: 0 }, 'SIM-A01': { choice: 1 }, 'SIM-A02': { choice: 0 }, 'SIM-A03': { choice: 1 }, 'SIM-A04': { choice: 1 }, 'SIM-A05': { choice: 0 }, 'SIM-A06': { choice: 1 }, 'SIM-A07': { choice: 2 }, 'SIM-A08': { choice: 1 }, 'SIM-A09': { choice: 0 }, 'SIM-A10': { choice: 0 }, 'SIM-A11': { choice: 0 }, 'SIM-A12': { choice: 2 }, ...over }
    return { answers: Object.entries(good).map(([node, x]) => ({ node, ...x })) }
  }
  async m4() { await this.expose('M4-CORE'); await this.answer(4); const r = ok(await this.p.cmd('submitSimulation', this.ep, this.sim())); if (!r.complete) throw new Error(JSON.stringify(r.problems)); return this }
  async toDiary() { await this.open(); await this.eligible(); await this.m1(); await this.m2prep(); return this }
  async toPlan(over: object = {}) { await this.toDiary(); await this.baseline(); await this.plan(over); return this }
  async toApplication(over: object = {}) { await this.toPlan(over); await this.m3(); await this.m4(); ok(await this.p.cmd('startApplication', this.ep)); return this }
  async toFinal() { await this.toApplication(); ok(await this.d.cmd('assignFinal', this.ep, { dueAt: new Date(this.w.now.getTime() + 7 * DAY).toISOString() })); return this }
  order(component: string, over: object = {}) { const n = this.w.now.getTime(); return { component, mode: component === 'PFM' ? 'EXERCISE' : 'OBSERVE_ONLY', purpose: 'sentetik amaç', instruction: 'sentetik yönerge', startAt: new Date(n).toISOString(), reviewAt: new Date(n + 14 * DAY).toISOString(), ...over } }
}
