import 'reflect-metadata'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { Body, Catch, Controller, Get, HttpCode, HttpException, Inject, Module, Param, Post, Req, Res, UseFilters, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import type { NestExpressApplication } from '@nestjs/platform-express'
import type { Request, Response } from 'express'
import { API_PREFIX, commands, type CommandName } from '@navikont/contracts'
import { simulationAccept } from '@navikont/clinical-domain'
import { many, one, schemaVersion, withTenant, type Pool, type Tx } from '@navikont/db'
import { ApiError, CommandBus, audit, forbidden, type Actor, type Clock, type Handler, type PublicationProbe } from './engine.ts'
import * as patient from './patient.ts'
import * as clinician from './clinician.ts'
import * as admin from './admin.ts'
import * as q from './queries.ts'
import { completeInvite, issueInvite, passwordMatches, sendChallenge } from './access.ts'
import type { OtpSender } from './otp.ts'
import { publicPodcastFile, type PodcastSigner } from './podcasts.ts'

export interface AppConfig { appEnv: 'local' | 'test' | 'staging' | 'production'; datasetId: string; buildId: string; syntheticLoginCode: string | null; allowedOrigins: string[] }
export interface Deps { pool: Pool; clock: Clock; probe: PublicationProbe; config: AppConfig; otp: OtpSender | null; testSessionClock?: Clock; signPodcast?: PodcastSigner }
const DEPS = 'NAVIKONT_DEPS'

const { setPreference, declareSafety, createRequest, recordExposure, answerUnderstanding, submitSimulation, startDiary, addDiaryEvent, reviseDiaryEvent, submitDiary, setReminder, startApplication, recordSummary, recordSelectedEvent, checkStep, activateStep, pauseSupport, recordOrderEntry, answerMeasurement, setContinuationPreference } = patient
const { createEpisode, decideEligibility, disposeHold, startReview, rescheduleReview, draftDecision, publishDecision, setSkillPermission, signOrder, changeOrder, assignFinal, retireEpisode, resolveRequest } = clinician
const { createSite, grantRole, revokeRole, setCredential, approveContent, publishContent, setFeature, recordRelease } = admin
const handlers: { [N in CommandName]: Handler<N> } = {
  setPreference, declareSafety, createRequest, recordExposure, answerUnderstanding, submitSimulation, startDiary, addDiaryEvent, reviseDiaryEvent, submitDiary, setReminder, startApplication, recordSummary, recordSelectedEvent, checkStep, activateStep, pauseSupport, recordOrderEntry, answerMeasurement, setContinuationPreference,
  createEpisode, decideEligibility, disposeHold, startReview, rescheduleReview, draftDecision, publishDecision, setSkillPermission, signOrder, changeOrder, assignFinal, retireEpisode, resolveRequest,
  createSite, grantRole, issueInvite, revokeRole, setCredential, approveContent, publishContent, setFeature, recordRelease,
}

/* ---------- sessions ---------- */
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const csrfOf = (token: string) => sha(`csrf:${token}`)
const same = (a: string, b: string) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return timingSafeEqual(x, y) }
const COOKIE = 'navikont_session'
const SESSION_MS = 12 * 3_600_000
// Only an isolated test harness may move the program clock independently of the 12-hour login lifetime.
const sessionClock = (d: Deps) => d.config.appEnv === 'test' && d.testSessionClock ? d.testSessionClock : d.clock
const cookieName = (d: Deps) => d.config.appEnv === 'test' && d.testSessionClock ? 'navikont_demo_session' : COOKIE
const cookieToken = (d: Deps, req: Request) => new RegExp(`(?:^|;\\s*)${cookieName(d)}=([\\w-]+)`).exec(req.headers.cookie ?? '')?.[1] ?? null

export async function authenticate(d: Deps, req: Request): Promise<Actor & { csrf: string | null }> {
  const bearer = /^Bearer ([\w-]+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null
  const cookie = bearer ? null : cookieToken(d, req)
  const token = bearer ?? cookie
  if (!token) throw new ApiError(401, 'NOT_AUTHENTICATED')
  // role is re-checked against live assignments on every request, not trusted from the session row
  const { rows } = await d.pool.query(`SELECT s.id, s.user_id, s.tenant_id, s.role, u.display_name FROM sessions s JOIN users u ON u.id=s.user_id JOIN organizations o ON o.id=s.tenant_id
    JOIN role_assignments r ON r.user_id=s.user_id AND r.tenant_id=s.tenant_id AND r.role=s.role AND r.revoked_at IS NULL AND r.effective_at <= $2
    WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at > $3 AND u.status='ACTIVE' AND o.status='ACTIVE'`, [sha(token), d.clock.now(), sessionClock(d).now()])
  if (!rows[0]) throw new ApiError(401, 'NOT_AUTHENTICATED')
  if (cookie && req.method !== 'GET') {
    const origin = req.headers.origin
    if (origin && !d.config.allowedOrigins.includes(origin)) throw forbidden('ORIGIN_NOT_ALLOWED')
    if (!same(String(req.headers['x-csrf-token'] ?? ''), csrfOf(cookie))) throw forbidden('CSRF_CHECK_FAILED')
  }
  return { sessionId: rows[0].id, userId: rows[0].user_id, tenantId: rows[0].tenant_id, role: rows[0].role, displayName: rows[0].display_name, csrf: cookie ? csrfOf(cookie) : null }
}

@Catch()
class ErrorFilter implements ExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>()
    if (e instanceof ApiError) return res.status(e.status).json({ error: e.code, details: e.details })
    if (e instanceof HttpException) return res.status(e.getStatus()).json({ error: e.getStatus() === 404 ? 'NOT_FOUND' : 'BAD_REQUEST' })
    // body-parser style errors carry a 4xx status; everything else is logged by name only, never with payloads
    const status = (e as { status?: number })?.status
    if (status && status >= 400 && status < 500) return res.status(status).json({ error: 'BAD_REQUEST' })
    console.error(JSON.stringify({ level: 'error', name: (e as Error)?.name, code: (e as { code?: string })?.code, at: (e as Error)?.stack?.split('\n')[1]?.trim() }))
    return res.status(500).json({ error: 'INTERNAL_ERROR' })
  }
}

@Controller()
class CommandController {
  readonly bus: CommandBus
  constructor(@Inject(DEPS) readonly d: Deps) { this.bus = new CommandBus(d.pool, d.clock) }
  async execute(name: CommandName, req: Request) {
    const actor = await authenticate(this.d, req)
    const params = req.params as Record<string, string>
    const correlation = String(req.headers['x-correlation-id'] ?? '').slice(0, 80) || null
    try {
      const r = await this.bus.run(name, actor, params, req.body, String(req.headers['idempotency-key'] ?? ''), correlation, handlers[name] as Handler<CommandName>)
      return name === 'publishDecision' ? clinician.applyPublication(this.d.pool, this.d.clock, this.d.probe, actor, params.episodeId!, params.decisionId!) : r
    } catch (e) {
      if (name === 'retireEpisode' && actor.role === 'CLINICIAN' && !(e instanceof ApiError && [401, 403, 404, 422].includes(e.status))) await clinician.recordRollback(this.d.pool, actor, this.d.clock.now(), params.episodeId!, e instanceof ApiError ? e.code : 'RETIREMENT_ERROR').catch(() => {})
      throw e
    }
  }
}
// one route per registered command; nothing outside the registry can write
for (const [name, def] of Object.entries(commands)) {
  const fn = function (this: CommandController, req: Request) { return this.execute(name as CommandName, req) }
  const proto = CommandController.prototype as unknown as Record<string, unknown>
  Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true })
  const desc = Object.getOwnPropertyDescriptor(proto, name)!
  Post(API_PREFIX + def.path)(proto, name, desc)
  HttpCode(200)(proto, name, desc)
  Req()(proto, name, 0)
}

@Controller()
class QueryController {
  constructor(@Inject(DEPS) readonly d: Deps) {}
  @Get('podcasts/:key.wav')
  recording(@Param('key') key: string, @Res() res: Response) {
    const file = publicPodcastFile(key)
    if (!file) throw new ApiError(404, 'NOT_FOUND')
    res.type('audio/wav').sendFile(file)
  }

  private async as<T>(req: Request, role: Actor['role'] | null, fn: (tx: Tx, a: Actor, now: Date) => Promise<T>): Promise<T> {
    const a = await authenticate(this.d, req)
    const now = this.d.clock.now()
    const episodeId = /^[0-9a-f-]{36}$/i.test(String(req.params.episodeId ?? '')) ? String(req.params.episodeId) : null
    try {
      if (role && a.role !== role) throw forbidden('ROLE_NOT_ALLOWED')
      if (req.params.episodeId && !episodeId) throw new ApiError(404, 'NOT_FOUND')
      return await withTenant(this.d.pool, a.tenantId, (tx) => fn(tx, a, now))
    } catch (e) {
      if (e instanceof ApiError && [403, 404].includes(e.status)) await withTenant(this.d.pool, a.tenantId, (tx) => audit(tx, a, now, { action: `GET ${req.route?.path ?? ''}`, result: 'DENIED', reason: e.code, episodeId }))
      throw e
    }
  }
  @Get(`${API_PREFIX}/me`) async me(@Req() req: Request) {
    const a = await authenticate(this.d, req)
    return { userId: a.userId, role: a.role, displayName: a.displayName, tenantId: a.tenantId, csrf: a.csrf, environment: this.d.config.appEnv }
  }
  @Get(`${API_PREFIX}/me/episode`) mine(@Req() req: Request) {
    return this.as(req, 'PATIENT', async (tx, a) => ({ episodeId: (await one(tx, `SELECT e.id FROM program_episodes e JOIN patient_profiles p ON p.id=e.patient_id WHERE p.user_id=$1 ORDER BY (e.state<>'CLOSED') DESC, e.created_at DESC LIMIT 1`, [a.userId]))?.id ?? null }))
  }
  @Get(`${API_PREFIX}/episodes/:episodeId/patient-view`) view(@Req() req: Request, @Param('episodeId') id: string) { return this.as(req, 'PATIENT', (tx, a, now) => q.patientView(tx, a, id, now)) }
  @Get(`${API_PREFIX}/episodes/:episodeId/content/:contentKey`) content(@Req() req: Request, @Param('episodeId') id: string, @Param('contentKey') key: string) { return this.as(req, 'PATIENT', (tx, a) => q.patientContent(tx, a, id, key, !!this.d.signPodcast)) }
  @Get(`${API_PREFIX}/episodes/:episodeId/content/:contentKey/podcast`) podcast(@Req() req: Request, @Param('episodeId') id: string, @Param('contentKey') key: string) { return this.as(req, 'PATIENT', (tx, a) => q.podcastLink(tx, a, id, key, this.d.signPodcast)) }
  @Get(`${API_PREFIX}/episodes/:episodeId/simulation`) simulation(@Req() req: Request, @Param('episodeId') id: string) { return this.as(req, 'PATIENT', async (tx, a) => simulationFor(await q.simulationContext(tx, a, id))) }
  @Get(`${API_PREFIX}/clinician/queue`) queue(@Req() req: Request) { return this.as(req, 'CLINICIAN', q.clinicianQueue) }
  @Get(`${API_PREFIX}/clinician/patients`) patients(@Req() req: Request) { return this.as(req, 'CLINICIAN', q.clinicianPatients) }
  @Get(`${API_PREFIX}/clinician/episodes/:episodeId`) episode(@Req() req: Request, @Param('episodeId') id: string) { return this.as(req, 'CLINICIAN', (tx, a, now) => q.clinicianEpisode(tx, a, id, now)) }
  @Get(`${API_PREFIX}/admin/overview`) overview(@Req() req: Request) { return this.as(req, 'ADMIN', q.adminOverview) }
  @Get(`${API_PREFIX}/admin/content`) contents(@Req() req: Request) { return this.as(req, 'ADMIN', q.adminContent) }
  @Get(`${API_PREFIX}/admin/audit`) auditLog(@Req() req: Request) { return this.as(req, 'ADMIN', q.adminAudit) }
}
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
const simulation = JSON.parse(readFileSync(join(import.meta.dirname, '../../../docs/spec/simulation.json'), 'utf8'))
/** Internal rule notes stay on the server. */
const simulationFor = (ctx: Parameters<typeof simulationAccept>[1]) => (Array.isArray(simulation) ? simulation : (Object.values(simulation).find(Array.isArray) as any[])).map(({ code, prompt, options, feedback }: any) => ({ code, prompt, options, feedback, accept: simulationAccept(code, ctx) }))

async function openSession(db: Pool | Tx, userId: string, tenantId: string, role: string, now: Date) {
  const token = randomBytes(32).toString('base64url')
  await db.query('INSERT INTO sessions (token_hash, csrf_hash, user_id, tenant_id, role, created_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [sha(token), sha(csrfOf(token)), userId, tenantId, role, now, new Date(now.getTime() + SESSION_MS)])
  return token
}
/** Ten failures close a key for 15 minutes. Held in memory, so each API process counts on its own. */
class Attempts {
  private readonly m = new Map<string, { n: number; until: number }>()
  private live(k: string) { const a = this.m.get(k); return a && a.until > Date.now() ? a : null }
  check(keys: string[]) { if (keys.some((k) => (this.live(k)?.n ?? 0) >= 10)) throw new ApiError(403, 'TOO_MANY_ATTEMPTS') }
  fail(keys: string[]) {
    if (this.m.size > 10_000) for (const k of this.m.keys()) if (!this.live(k)) this.m.delete(k)
    for (const k of keys) this.m.set(k, { n: (this.live(k)?.n ?? 0) + 1, until: Date.now() + 15 * 60_000 })
  }
  clear(keys: string[]) { for (const k of keys) this.m.delete(k) }
}

@Controller()
class SystemController {
  private readonly attempts = new Attempts()
  constructor(@Inject(DEPS) readonly d: Deps) {}
  @Get('/health/live') live() { return { status: 'ok' } }
  @Get('/health/ready') async ready() {
    try {
      const m = (await this.d.pool.query('SELECT app_env, dataset_id FROM deployment_marker')).rows[0]
      const v = (await this.d.pool.query('SELECT max(name) AS name FROM schema_migrations')).rows[0]
      if (m?.app_env === this.d.config.appEnv && m?.dataset_id === this.d.config.datasetId && v?.name === `${schemaVersion()}.sql`) return { status: 'ready' }
    } catch { /* reported as not ready */ }
    throw new ApiError(503, 'NOT_READY')
  }
  /**
   * A patient who activated a clinic card signs in with their own password. Everyone else uses the synthetic code, which exists only outside production.
   * Production stays closed: the approved provider, MFA and signature protocol are open decisions (OD-07).
   */
  @Post(`${API_PREFIX}/auth/session`) @HttpCode(200) async login(@Body() body: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { config, pool, clock } = this.d
    this.requireOpen()
    const now = clock.now(), { subject, code, role, client } = body ?? {}
    const keys = [`ip:${req.ip ?? ''}`, `user:${String(subject).slice(0, 200)}`]
    this.attempts.check(keys)
    const text = typeof subject === 'string' && typeof code === 'string' && code.length <= 128
    const candidates = text ? (await pool.query(`SELECT u.id, r.tenant_id, r.role, p.password_hash FROM users u JOIN role_assignments r ON r.user_id=u.id LEFT JOIN patient_passwords p ON p.user_id=u.id AND p.tenant_id=r.tenant_id AND r.role='PATIENT' WHERE u.subject=$1 AND u.status='ACTIVE' AND r.revoked_at IS NULL AND r.effective_at <= $2 AND ($3::text IS NULL OR r.role=$3) ORDER BY r.effective_at`, [subject, now, role ?? null])).rows : []
    const synthetic = text && !!config.syntheticLoginCode && same(code, config.syntheticLoginCode)
    if (text && !candidates.some((c) => c.password_hash) && !synthetic) await passwordMatches(code, null)
    const found = []
    for (const c of candidates) if (c.password_hash ? await passwordMatches(code, c.password_hash) : synthetic) found.push(c)
    if (!found[0]) { this.attempts.fail(keys); throw new ApiError(401, 'LOGIN_FAILED') }
    if (found.length > 1) throw new ApiError(409, 'CONTEXT_SELECTION_REQUIRED')
    this.attempts.clear(keys)
    const token = await openSession(pool, found[0].id, found[0].tenant_id, found[0].role, sessionClock(this.d).now())
    if (client === 'mobile') return { token, role: found[0].role }
    res.cookie(cookieName(this.d), token, { httpOnly: true, sameSite: 'strict', secure: config.appEnv === 'staging', path: '/', maxAge: SESSION_MS })
    return { csrf: csrfOf(token), role: found[0].role }
  }
  private requireOpen() { if (this.d.config.appEnv === 'production') throw new ApiError(503, 'IDENTITY_PROVIDER_NOT_CONFIGURED') }
  /** Guessing a card is limited per address; the codes sent to one phone are limited per card in the database. */
  private async guarded<T>(req: Request, fn: () => Promise<T>) {
    this.requireOpen()
    const keys = [`card:${req.ip ?? ''}`]
    this.attempts.check(keys)
    try { return await fn() } catch (e) { if (e instanceof ApiError && ['INVITE_NOT_VALID', 'OTP_WRONG'].includes(e.code)) this.attempts.fail(keys); throw e }
  }
  @Post(`${API_PREFIX}/auth/invite/challenge`) @HttpCode(200) challenge(@Body() body: any, @Req() req: Request) {
    return this.guarded(req, () => sendChallenge(this.d.pool, this.d.otp, this.d.clock.now(), body ?? {}))
  }
  @Post(`${API_PREFIX}/auth/invite/complete`) @HttpCode(200) complete(@Body() body: any, @Req() req: Request) {
    const now = this.d.clock.now()
    return this.guarded(req, () => completeInvite(this.d.pool, now, body ?? {}, (tx, userId, tenantId) => openSession(tx, userId, tenantId, 'PATIENT', sessionClock(this.d).now())))
  }
  @Post(`${API_PREFIX}/auth/logout`) @HttpCode(200) async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const a = await authenticate(this.d, req)
    await this.d.pool.query('UPDATE sessions SET revoked_at=$2 WHERE id=$1', [a.sessionId, sessionClock(this.d).now()])
    res.clearCookie(cookieName(this.d), { path: '/' })
    return { ok: true }
  }
}

export async function createApp(deps: Deps): Promise<NestExpressApplication> {
  @Module({ controllers: [SystemController, QueryController, CommandController], providers: [{ provide: DEPS, useValue: deps }] })
  class AppModule {}
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'] })
  app.useGlobalFilters(new ErrorFilter())
  app.disable('x-powered-by')
  app.use((_: Request, res: Response, next: () => void) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); next() })
  return app
}
