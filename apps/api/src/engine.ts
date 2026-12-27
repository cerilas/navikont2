import { createHash } from 'node:crypto'
import { many, one, insert, withTenant, type Pool, type Tx } from '@navikont/db'
import { commands, type Body, type CommandName } from '@navikont/contracts'
import {
  evaluateGates, type Eligibility, type EpisodeState, type GateInput, type PlanState, type PlanType, type SupportComponent, type UnderstandingItem,
} from '@navikont/clinical-domain'

export interface Actor { userId: string; tenantId: string; role: 'PATIENT' | 'CLINICIAN' | 'ADMIN'; displayName: string; sessionId: string }
export interface Clock { now(): Date }
/** Seam for the delivery step after a signed decision. A throw here must leave the old plan untouched (DR-06). */
export interface PublicationProbe { beforePublish(decisionId: string): Promise<void> }

export class ApiError extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 503, readonly code: string, readonly details: unknown = null) { super(code) }
}
export const forbidden = (code = 'FORBIDDEN') => new ApiError(403, code)
export const conflict = (code: string, d: unknown = null) => new ApiError(409, code, d)
export const invalid = (code: string, d: unknown = null) => new ApiError(422, code, d)

export interface Ctx {
  tx: Tx; actor: Actor; now: Date; params: Record<string, string>
  event(type: string, aggregateId: string | null, payload?: Record<string, unknown>): Promise<void>
  enqueue(topic: string, dedupeKey: string, payload: Record<string, unknown>): Promise<void>
}
/** `secret` is returned once and never stored: the ledger and every replay omit it. */
export type Handler<N extends CommandName> = (ctx: Ctx, body: Body<N>) => Promise<Record<string, unknown>>

const stable = (v: unknown): string =>
  v && typeof v === 'object' ? (Array.isArray(v) ? `[${v.map(stable)}]` : `{${Object.keys(v).sort().map((k) => `${k}:${stable((v as Record<string, unknown>)[k])}`)}}`) : JSON.stringify(v) ?? 'null'

export async function audit(tx: Tx, actor: Actor, now: Date, a: { action: string; result: string; reason?: string | null; episodeId?: string | null; objectId?: string | null; correlationId?: string | null }) {
  await insert(tx, 'audit_events', { tenant_id: actor.tenantId, actor_id: actor.userId, role: actor.role, episode_id: a.episodeId ?? null, action: a.action, object_id: a.objectId ?? null, result: a.result, reason: a.reason ?? null, correlation_id: a.correlationId ?? null, at: now })
}

export class CommandBus {
  constructor(readonly pool: Pool, readonly clock: Clock) {}

  async run<N extends CommandName>(name: N, actor: Actor, params: Record<string, string>, raw: unknown, key: string, correlationId: string | null, handler: Handler<N>) {
    const def = commands[name]
    const now = this.clock.now()
    const uuid = /^[0-9a-f-]{36}$/i
    const episodeId = params.episodeId && uuid.test(params.episodeId) ? params.episodeId : null
    try {
      if (Object.values(params).some((p) => !uuid.test(p))) throw new ApiError(404, 'NOT_FOUND')
      if (!(def.roles as string[]).includes(actor.role)) throw forbidden('ROLE_NOT_ALLOWED')
      if (!key || key.length > 200) throw new ApiError(400, 'IDEMPOTENCY_KEY_REQUIRED')
      const parsed = def.body.safeParse(raw ?? {})
      if (!parsed.success) throw invalid('INVALID_INPUT', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })))
      const fingerprint = createHash('sha256').update(stable({ params, body: parsed.data })).digest('hex')

      return await withTenant(this.pool, actor.tenantId, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${actor.tenantId}:${actor.userId}:${name}:${key}`])
        const prior = await one(tx, 'SELECT fingerprint, status, response FROM command_ledger WHERE actor_id=$1 AND operation=$2 AND idempotency_key=$3', [actor.userId, name, key])
        if (prior) {
          if (prior.fingerprint !== fingerprint) throw conflict('IDEMPOTENCY_KEY_REUSED')
          return { ...prior.response, replayed: true }
        }
        if (def.signs) await requireCredential(tx, actor, now)
        if (episodeId) await requireEpisode(tx, actor, episodeId, true)
        const ctx: Ctx = {
          tx, actor, now, params,
          event: async (type, aggregateId, payload = {}) => { await insert(tx, 'domain_events', { tenant_id: actor.tenantId, episode_id: episodeId, type, aggregate_id: aggregateId, actor_id: actor.userId, payload, occurred_at: now }) },
          enqueue: async (topic, dedupeKey, payload) => { await tx.query('INSERT INTO outbox (tenant_id, topic, dedupe_key, payload, created_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [actor.tenantId, topic, dedupeKey, JSON.stringify(payload), now]) },
        }
        const { secret, ...response } = await handler(ctx, parsed.data as Body<N>)
        await insert(tx, 'command_ledger', { tenant_id: actor.tenantId, actor_id: actor.userId, operation: name, idempotency_key: key, fingerprint, status: 200, response, at: now })
        await audit(tx, actor, now, { action: name, result: 'ACCEPTED', episodeId, objectId: (response.id as string) ?? null, correlationId })
        return { ...response, ...(secret as Record<string, unknown> | undefined) }
      })
    } catch (e) {
      const err = mapDbError(e)
      if (err instanceof ApiError) {
        const result = err.status === 403 || err.status === 404 ? 'DENIED' : err.status === 409 ? 'CONFLICT' : 'REJECTED'
        await withTenant(this.pool, actor.tenantId, (tx) => audit(tx, actor, now, { action: name, result, reason: err.code, episodeId, correlationId }))
      }
      throw err
    }
  }
}

function mapDbError(e: unknown): unknown {
  const code = (e as { code?: string })?.code
  if (code === '23505') return conflict('ALREADY_EXISTS_OR_CHANGED')
  if (code === '23514' || code === '23503') return invalid('DATA_INTEGRITY')
  if (code === '42501') return forbidden('IMMUTABLE_OR_OUT_OF_SCOPE')
  return e
}

export async function requireCredential(tx: Tx, actor: Actor, now: Date) {
  const c = await one(tx, 'SELECT status, valid_until FROM clinician_credentials WHERE user_id=$1 ORDER BY version DESC LIMIT 1', [actor.userId])
  if (!c || c.status !== 'VERIFIED' || c.valid_until <= now) throw forbidden('CREDENTIAL_NOT_VALID')
}

export interface EpisodeRow {
  id: string; patient_id: string; clinician_id: string; state: EpisodeState; state_before_pause: string | null; accepted_at: Date | null; declined_at: Date | null; timezone: string; version: number
  created_at: Date; closed_at: Date | null; closure_code: string | null; application_started_at: Date | null; final_assigned_at: Date | null; patient_user_id: string; patient_name: string; record_ref: string; birth_year: number | null
}
/** Object-level scope: own episode for patients, assigned episodes for clinicians, never for admins. Unknown and foreign look identical. */
export async function requireEpisode(tx: Tx, actor: Actor, episodeId: string, lock = false): Promise<EpisodeRow> {
  const e = await one<EpisodeRow>(tx, `SELECT e.*, p.user_id AS patient_user_id, p.display_name AS patient_name, p.record_ref, p.birth_year FROM program_episodes e JOIN patient_profiles p ON p.id = e.patient_id WHERE e.id = $1 ${lock ? 'FOR UPDATE OF e' : ''}`, [episodeId])
  const ok = e && ((actor.role === 'PATIENT' && e.patient_user_id === actor.userId) || (actor.role === 'CLINICIAN' && e.clinician_id === actor.userId))
  if (!ok) throw new ApiError(404, 'NOT_FOUND')
  return e
}

export interface PlanRow {
  id: string; version: number; type: PlanType; state: PlanState; start_minutes: number | null; target_minutes: number | null; increment_minutes: number | null; min_step_days: number | null; daytime_window: string | null; rules: string; preparation: string | null
  effective_at: Date; review_due_at: Date; requires_teachback: boolean; transition_policy: string; approved_at: Date; published_at: Date; activated_at: Date | null; approved_by_name: string
}
export const loadPlans = (tx: Tx, episodeId: string) =>
  many<PlanRow>(tx, 'SELECT p.*, u.display_name AS approved_by_name FROM plan_versions p JOIN users u ON u.id = p.approved_by WHERE episode_id=$1 ORDER BY version DESC', [episodeId])

/** Teach-back items that must be answered again for a changed plan version (M3 Ek C.2: değişen kritik alanlar). */
export const PLAN_TEACHBACK = ['M3-TB02', 'M3-TB03', 'M3-TB05']

export async function loadState(tx: Tx, episodeId: string) {
  const e = (await one<EpisodeRow>(tx, 'SELECT * FROM program_episodes WHERE id=$1', [episodeId]))!
  const q = <T = any>(sql: string) => many<T>(tx, sql, [episodeId])
  const holds = await q('SELECT id, reason, source, opened_at FROM safety_holds WHERE episode_id=$1 AND cleared_at IS NULL ORDER BY opened_at')
  const review = await one(tx, 'SELECT decision, next_step, signed_at FROM eligibility_reviews WHERE episode_id=$1 ORDER BY version DESC LIMIT 1', [episodeId])
  const exposures = await q<{ content_key: string }>('SELECT DISTINCT content_key FROM content_exposures WHERE episode_id=$1')
  const items = await many<UnderstandingItem & { text: string; options: string[] }>(tx, 'SELECT id, module, critical, text, options FROM understanding_items ORDER BY id')
  // the latest answer to an item decides; a later wrong answer re-opens the misunderstanding
  const answers = await q<{ item_id: string; is_correct: boolean }>('SELECT DISTINCT ON (item_id) item_id, is_correct FROM understanding_responses WHERE episode_id=$1 ORDER BY item_id, seq DESC')
  const baseline = await one(tx, `SELECT s.id, s.status, s.started_at, s.sequence, b.submitted_at, b.recorded_ms FROM diary_sessions s LEFT JOIN diary_submissions b ON b.session_id = s.id WHERE s.episode_id=$1 AND s.purpose='BASELINE' AND s.status <> 'VOIDED' ORDER BY s.sequence DESC LIMIT 1`, [episodeId])
  const check1 = await one(tx, `SELECT status FROM checkpoints WHERE episode_id=$1 AND kind='CHECKIN_1'`, [episodeId])
  const plans = await loadPlans(tx, episodeId)
  const permissions = await q<{ skill: string; level: string }>('SELECT skill, level FROM skill_permissions WHERE episode_id=$1 AND revoked_at IS NULL')
  const sim = await one(tx, 'SELECT 1 AS ok FROM simulation_runs WHERE episode_id=$1 AND complete LIMIT 1', [episodeId])
  const orders = await q('SELECT * FROM support_orders WHERE episode_id=$1 ORDER BY component, version DESC')
  const m6 = await one(tx, `SELECT 1 AS ok FROM clinical_decisions d JOIN checkpoints c ON c.id = d.checkpoint_id WHERE d.episode_id=$1 AND d.status='PUBLISHED' AND c.kind IN ('CHECKIN_2','EARLY_REVIEW') LIMIT 1`, [episodeId])

  const active = plans.find((p) => p.state === 'ACTIVE') ?? null
  const pending = plans.find((p) => p.state === 'PENDING') ?? null
  const suspended = plans.find((p) => p.state === 'SUSPENDED') ?? null
  const governing = active ?? pending ?? suspended
  const pfmTeachingEnabled = permissions.some((p) => p.skill === 'PFM_CONTRACTION' && p.level === 'TEACH')
  const input: GateInput = {
    episodeState: e.state, accepted: !!e.accepted_at, eligibility: (review?.decision as Eligibility) ?? null, openHolds: holds.length, items,
    exposures: new Set(exposures.map((x) => x.content_key)), resolved: new Set(answers.filter((a) => a.is_correct).map((a) => a.item_id)),
    baselineSubmitted: baseline?.status === 'SUBMITTED', baselineDataRequested: check1?.status === 'WAITING_DATA',
    plan: governing ? { type: governing.type, state: governing.state, published: true } : null, pfmTeachingEnabled, simulationComplete: !!sim, applicationStarted: !!e.application_started_at,
    activeOrders: orders.filter((o) => o.state === 'ACTIVE').map((o) => o.component as SupportComponent), finalAssessmentAssigned: !!e.final_assigned_at, decisionPublishedAfterStart: !!m6,
  }
  return { episode: e, holds, review, items, input, gates: evaluateGates(input), baseline, plans, active, pending, suspended, permissions, orders, answered: new Map(answers.map((a) => [a.item_id, a.is_correct])) }
}
export type State = Awaited<ReturnType<typeof loadState>>

export function requireGate(s: State, module: keyof State['gates']['modules'] | 'LIVE_DIARY') {
  const g = module === 'LIVE_DIARY' ? s.gates.liveDiary : s.gates.modules[module]
  if (!g.open) throw conflict('GATE_CLOSED', { module, reasons: g.reasons })
}
export const bump = (tx: Tx, episodeId: string) => tx.query('UPDATE program_episodes SET version = version + 1 WHERE id=$1', [episodeId])

/**
 * Activates a pending plan only when every source gate holds (row 1989): effective time reached, required teach-back done on this
 * exact version, no hold, episode running. Old version is superseded in the same transaction; at most one plan is ACTIVE.
 */
export async function activateDuePlan(tx: Tx, episodeId: string, now: Date): Promise<string | null> {
  const p = await one(tx, `SELECT p.id, p.effective_at, p.requires_teachback, e.state FROM plan_versions p JOIN program_episodes e ON e.id = p.episode_id WHERE p.episode_id=$1 AND p.state='PENDING' FOR UPDATE OF p`, [episodeId])
  if (!p || p.effective_at > now || p.state !== 'ACTIVE') return null
  if (await one(tx, 'SELECT 1 FROM safety_holds WHERE episode_id=$1 AND cleared_at IS NULL LIMIT 1', [episodeId])) return null
  if (p.requires_teachback) {
    const done = await many(tx, 'SELECT DISTINCT ON (item_id) item_id, is_correct FROM understanding_responses WHERE episode_id=$1 AND plan_version_id=$2 AND item_id = ANY($3) ORDER BY item_id, seq DESC', [episodeId, p.id, PLAN_TEACHBACK])
    if (done.filter((d) => d.is_correct).length !== PLAN_TEACHBACK.length) return null
  }
  await tx.query(`UPDATE plan_versions SET state='SUPERSEDED', ended_at=$2 WHERE episode_id=$1 AND state IN ('ACTIVE','SUSPENDED')`, [episodeId, now])
  await tx.query(`UPDATE plan_versions SET state='ACTIVE', activated_at=$2 WHERE id=$1`, [p.id, now])
  const started = await one(tx, 'SELECT application_started_at, clinician_id FROM program_episodes WHERE id=$1', [episodeId])
  // when real-life application is already running, the new version's first step starts now
  if (started.application_started_at && (await one(tx, 'SELECT 1 FROM plan_steps WHERE plan_id=$1 AND position=0', [p.id]))) {
    await insert(tx, 'plan_step_activations', { tenant_id: (await one(tx, 'SELECT tenant_id FROM plan_versions WHERE id=$1', [p.id])).tenant_id, plan_id: p.id, position: 0, activated_at: now, activated_by: started.clinician_id })
  }
  if (started.application_started_at) await openApplicationPeriod(tx, episodeId, p.id, started.clinician_id, now)
  return p.id as string
}

/** M6-BR-015: going back to M5 opens a new real-life period and resets nothing: completions, summaries and day count stay. */
export async function openApplicationPeriod(tx: Tx, episodeId: string, planId: string, actorId: string, now: Date) {
  const p = await one(tx, `SELECT tenant_id, version, (SELECT count(*)::int FROM domain_events WHERE episode_id=$2 AND type='APPLICATION_PERIOD_OPENED') AS n FROM plan_versions WHERE id=$1`, [planId, episodeId])
  await insert(tx, 'domain_events', { tenant_id: p.tenant_id, episode_id: episodeId, type: 'APPLICATION_PERIOD_OPENED', aggregate_id: planId, actor_id: actorId, payload: { sequence: p.n + 1, planVersion: p.version }, occurred_at: now })
}
export const applicationPeriods = (tx: Tx, episodeId: string) =>
  many<{ sequence: number; planVersion: number; startedAt: Date }>(tx, `SELECT (payload->>'sequence')::int AS sequence, (payload->>'planVersion')::int AS "planVersion", occurred_at AS "startedAt" FROM domain_events WHERE episode_id=$1 AND type='APPLICATION_PERIOD_OPENED' ORDER BY seq`, [episodeId])

/** Admin switches act on new starts only; they never change an existing patient's clinical state. A missing row counts as off. */
export async function requireFeature(tx: Tx, code: 'CORE_PROGRAM' | 'M7_SUPPORTS' | 'DIARY_REMINDER') {
  if (!(await one(tx, 'SELECT 1 FROM feature_configs WHERE code=$1 AND enabled', [code]))) throw conflict('FEATURE_DISABLED', { feature: code })
}
