import { createHash } from 'node:crypto'
import { insert, many, one, type Tx } from '@navikont/db'
import type { DiaryDetail } from '@navikont/contracts'
import { applicationDay, canSubmitDiary, evaluateSimulation, evaluateStepCheck, summarizeDiary, summaryDue, type DiaryEventView } from '@navikont/clinical-domain'
import { ApiError, PLAN_TEACHBACK, activateDuePlan, bump, conflict, forbidden, invalid, loadState, openApplicationPeriod, requireFeature, requireGate, type Ctx, type Handler, type State } from './engine.ts'

const ep = (c: Ctx) => c.params.episodeId!
const base = (c: Ctx) => ({ tenant_id: c.actor.tenantId, episode_id: ep(c) })
const notFound = () => new ApiError(404, 'NOT_FOUND')

/** Which gate and which clinician permission a content key needs. Unknown keys are closed. */
export function contentGate(key: string): { module: 'M1' | 'M2' | 'M3' | 'M4' | 'M7'; teach?: string } | null {
  if (/^M1-D[123](-S08)?$/.test(key)) return { module: 'M1' }
  if (key === 'M2-PREP') return { module: 'M2' }
  if (key === 'M3-PLAN' || key === 'M3-D13') return { module: 'M3' }
  if (key === 'M4-CORE') return { module: 'M4' }
  if (key === 'M4-PFM') return { module: 'M4', teach: 'PFM_CONTRACTION' }
  const adj = /^M4-(ADJ_SIT|ADJ_TOES|ADJ_HEEL|ADJ_CROSS)$/.exec(key)
  return adj ? { module: 'M4', teach: adj[1] } : null
}
export function requireContent(s: State, key: string) {
  const g = contentGate(key)
  if (!g) throw notFound()
  requireGate(s, g.module)
  if (g.teach && !s.permissions.some((p) => p.skill === g.teach && p.level === 'TEACH')) throw forbidden('CONTENT_NOT_ENABLED')
}
const requireUnblocked = (s: State) => { if (s.gates.block) throw conflict('BLOCKED', { block: s.gates.block }) }

/** A separate early-review record; never edits the active plan or the planned checkpoint (DR-04). */
export async function openEarlyReview(c: Ctx, reason: string, requestId: string | null) {
  const planned = await one(c.tx, `SELECT id FROM checkpoints WHERE episode_id=$1 AND kind IN ('CHECKIN_1','CHECKIN_2','CHECKIN_3') AND status <> 'COMPLETED' ORDER BY due_at NULLS LAST LIMIT 1`, [ep(c)])
  const owner = await one(c.tx, 'SELECT clinician_id FROM program_episodes WHERE id=$1', [ep(c)])
  return insert(c.tx, 'checkpoints', { ...base(c), kind: 'EARLY_REVIEW', status: 'READY', owner_id: owner.clinician_id, reason, linked_checkpoint_id: planned?.id ?? null, request_id: requestId, created_at: c.now })
}

export const setPreference: Handler<'setPreference'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  if (s.episode.accepted_at || s.episode.declined_at) throw conflict('PREFERENCE_ALREADY_RECORDED')
  if (['CLOSED', 'CLOSURE_PENDING', 'PAUSED'].includes(s.episode.state)) throw conflict('BLOCKED')
  await c.tx.query(`UPDATE program_episodes SET ${b.choice === 'ACCEPT' ? 'accepted_at' : 'declined_at'}=$2, state = CASE WHEN $3 AND state='ORIENTATION' THEN 'ACTIVE' ELSE state END, version=version+1 WHERE id=$1`, [ep(c), c.now, b.choice === 'ACCEPT'])
  await c.event('PARTICIPATION_PREFERENCE_RECORDED', ep(c), { choice: b.choice })
  return { choice: b.choice }
}

export const declareSafety: Handler<'declareSafety'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  const d = await insert(c.tx, 'safety_declarations', { ...base(c), declared_by: c.actor.userId, text: b.text, occurred_at: b.occurredAt ?? null, recorded_at: c.now })
  const req = await insert(c.tx, 'patient_requests', { ...base(c), kind: 'CLINICAL', text: b.text, plan_id: s.active?.id ?? null, occurred_at: b.occurredAt ?? null, recorded_at: c.now, delivery: 'RECORDED' })
  if (s.episode.state !== 'CLOSED') await insert(c.tx, 'safety_holds', { ...base(c), declaration_id: d.id, source: 'PATIENT_DECLARATION', reason: 'PATIENT_REPORTED_CONCERN', opened_at: c.now })
  const review = await openEarlyReview(c, 'SAFETY_DECLARATION', req.id)
  await bump(c.tx, ep(c))
  await c.event('SAFETY_DECLARED', d.id, { reviewId: review.id })
  await c.enqueue('request.deliver', req.id, { requestId: req.id })
  return { id: d.id, requestId: req.id, delivery: 'RECORDED' }
}

export const createRequest: Handler<'createRequest'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  const closed = s.episode.state === 'CLOSED'
  const req = await insert(c.tx, 'patient_requests', { ...base(c), kind: b.kind, text: b.text, plan_id: s.active?.id ?? null, occurred_at: b.occurredAt ?? null, recorded_at: c.now, delivery: 'RECORDED' })
  if ((b.kind === 'PAUSE' || b.kind === 'WITHDRAW') && !closed && s.episode.state !== 'CLOSURE_PENDING') {
    // CMD-12/13: stop new exposure at once; the clinician decides how to go on
    await c.tx.query(`UPDATE program_episodes SET state_before_pause = CASE WHEN state='PAUSED' THEN state_before_pause ELSE state END, state='PAUSED', version=version+1 WHERE id=$1`, [ep(c)])
  }
  if (['CLINICAL', 'PAUSE', 'WITHDRAW'].includes(b.kind)) await openEarlyReview(c, `PATIENT_${b.kind}`, req.id)
  await c.event('PATIENT_REQUEST_RECORDED', req.id, { kind: b.kind })
  await c.enqueue('request.deliver', req.id, { requestId: req.id })
  return { id: req.id, delivery: 'RECORDED' }
}

export const recordExposure: Handler<'recordExposure'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  requireContent(s, b.contentKey)
  const v = await one(c.tx, `SELECT id, version, environment, podcast IS NOT NULL AS has_audio FROM content_versions
    WHERE content_key=$1 AND status='PUBLISHED' AND environment=(SELECT app_env FROM deployment_marker) FOR SHARE`, [b.contentKey])
  if (!v) throw conflict('CONTENT_NOT_PUBLISHED')
  if (b.contentVersion !== undefined && b.contentVersion !== v.version) throw conflict('CONTENT_VERSION_CHANGED')
  if (b.modality === 'AUDIO' && v.environment === 'production' && (!v.has_audio || b.contentVersion !== v.version)) {
    throw conflict('PODCAST_UNAVAILABLE')
  }
  // text, audio and video are alternatives: any one records the same single exposure
  const x = (await one(c.tx, 'SELECT id FROM content_exposures WHERE episode_id=$1 AND content_version_id=$2', [ep(c), v.id])) ??
    (await insert(c.tx, 'content_exposures', { ...base(c), content_key: b.contentKey, content_version_id: v.id, modality: b.modality, completed_at: c.now }))
  await c.event('CONTENT_EXPOSED', x.id, { contentKey: b.contentKey })
  return { id: x.id }
}

export const answerUnderstanding: Handler<'answerUnderstanding'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  const item = await one(c.tx, 'SELECT * FROM understanding_items WHERE id=$1', [b.itemId])
  if (!item) throw notFound()
  if (b.selectedIndex >= item.options.length) throw invalid('INVALID_OPTION')
  requireGate(s, `M${item.module}` as 'M1')
  if (item.id === 'M4-Q04' && !s.input.pfmTeachingEnabled) throw forbidden('CONTENT_NOT_ENABLED')
  const planId = item.module !== 3 ? null : s.pending?.requires_teachback && PLAN_TEACHBACK.includes(item.id) ? s.pending.id : (s.active ?? s.pending)?.id ?? null
  const correct = b.selectedIndex === item.correct_index
  const r = await insert(c.tx, 'understanding_responses', { ...base(c), item_id: item.id, item_version: item.version, plan_version_id: planId, selected_index: b.selectedIndex, is_correct: correct, answered_at: c.now })
  const activated = correct ? await activateDuePlan(c.tx, ep(c), c.now) : null
  if (activated) { await bump(c.tx, ep(c)); await c.event('PLAN_ACTIVATED', activated) }
  await c.event('UNDERSTANDING_ANSWERED', r.id, { itemId: item.id, resolved: correct })
  return { id: r.id, resolved: correct, explanation: item.explanation }
}

export const submitSimulation: Handler<'submitSimulation'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  requireGate(s, 'M4')
  const adjunctsTaught = s.permissions.filter((p) => p.level === 'TEACH' && p.skill.startsWith('ADJ_')).map((p) => p.skill)
  const r = evaluateSimulation(b.answers, { pfmTeachingEnabled: s.input.pfmTeachingEnabled, adjunctsTaught })
  const run = await insert(c.tx, 'simulation_runs', { ...base(c), answers: b.answers, complete: r.complete, problems: r.problems, recorded_at: c.now })
  await c.event('SIMULATION_RECORDED', run.id, { complete: r.complete })
  return { id: run.id, ...r }
}

/* ---------- diary ---------- */
export const startDiary: Handler<'startDiary'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  requireGate(s, b.purpose === 'BASELINE' ? 'LIVE_DIARY' : b.purpose === 'FINAL' ? 'M8' : 'M2')
  const last = await one(c.tx, 'SELECT * FROM diary_sessions WHERE episode_id=$1 AND purpose=$2 ORDER BY sequence DESC LIMIT 1', [ep(c), b.purpose])
  if (last?.status === 'OPEN') return { id: last.id, startedAt: last.started_at, resumed: true }
  if (last?.status === 'SUBMITTED' && b.purpose !== 'DEMO') {
    const asked = await one(c.tx, `SELECT 1 FROM clinical_decisions d JOIN checkpoints k ON k.id=d.checkpoint_id WHERE d.episode_id=$1 AND d.status='PUBLISHED' AND d.code IN ('EXTEND_DIARY','REPEAT_DIARY') AND k.status='WAITING_DATA' AND k.kind=$2 LIMIT 1`, [ep(c), b.purpose === 'BASELINE' ? 'CHECKIN_1' : 'CHECKIN_3'])
    if (!asked) throw conflict('DIARY_ALREADY_SUBMITTED')
  }
  const d = await insert(c.tx, 'diary_sessions', { ...base(c), purpose: b.purpose, sequence: (last?.sequence ?? 0) + 1, started_at: c.now, timezone: s.episode.timezone, status: 'OPEN' })
  await c.event('DIARY_STARTED', d.id, { purpose: b.purpose })
  return { id: d.id, startedAt: d.started_at, resumed: false }
}

async function openSession(c: Ctx, sessionId: string) {
  const d = await one(c.tx, 'SELECT * FROM diary_sessions WHERE id=$1 AND episode_id=$2 FOR UPDATE', [sessionId, ep(c)])
  if (!d) throw notFound()
  return d
}
type EventType = 'VOID' | 'FLUID' | 'LEAK' | 'SLEEP_START' | 'SLEEP_END'
async function checkDetail(c: Ctx, session: any, type: EventType, d: DiaryDetail) {
  const p: string[] = []
  const at = d.occurredAt ? new Date(d.occurredAt) : null
  if ((d.timeStatus === 'UNKNOWN') !== !at) p.push('TIME_STATUS_MISMATCH')
  if (at && at > c.now) p.push('OCCURRED_IN_FUTURE')
  if (at && at < session.started_at) p.push('OCCURRED_BEFORE_SESSION')
  if (type === 'VOID') {
    if (!d.volumeStatus) p.push('VOLUME_STATUS_REQUIRED')
    if ((d.volumeStatus === 'MEASURED') !== (d.volumeMl != null)) p.push('VOLUME_MISMATCH')
  } else if (d.volumeStatus || d.volumeMl != null || d.leakLinked) p.push('VOLUME_ONLY_FOR_VOID')
  if (type === 'FLUID') {
    if (!d.fluidSource) p.push('FLUID_SOURCE_REQUIRED')
    if ((d.fluidSource === 'UNKNOWN') !== (d.fluidAmountMl == null)) p.push('FLUID_AMOUNT_MISMATCH')
  } else if (d.fluidSource || d.fluidAmountMl != null || d.fluidType) p.push('FLUID_FIELDS_NOT_ALLOWED')
  if (type !== 'LEAK' && (d.leakUrgency || d.leakAmount || d.leakContext || d.linkedEventId)) p.push('LEAK_FIELDS_NOT_ALLOWED')
  if (d.linkedEventId && !(await one(c.tx, `SELECT 1 FROM diary_events WHERE id=$1 AND session_id=$2 AND type='VOID'`, [d.linkedEventId, session.id]))) p.push('LINKED_EVENT_NOT_IN_SESSION')
  if (p.length) throw invalid('INVALID_DIARY_EVENT', p)
}
const revisionRow = (c: Ctx, eventId: string, revision: number, d: DiaryDetail, extra: { removed?: boolean; reason?: string | null } = {}) => ({
  tenant_id: c.actor.tenantId, event_id: eventId, revision, occurred_at: d.occurredAt ?? null, time_status: d.timeStatus, retrospective: d.retrospective, volume_status: d.volumeStatus ?? null, volume_ml: d.volumeMl ?? null, not_measured_reason: d.notMeasuredReason ?? null,
  sensation: d.sensation ?? null, leak_linked: d.leakLinked, fluid_amount_ml: d.fluidAmountMl ?? null, fluid_source: d.fluidSource ?? null, fluid_type: d.fluidType ?? null, leak_urgency: d.leakUrgency ?? null, leak_amount: d.leakAmount ?? null, leak_context: d.leakContext ?? null,
  linked_event_id: d.linkedEventId ?? null, first_morning_void: d.firstMorningVoid ?? null, removed: extra.removed ?? false, reason: extra.reason ?? null, recorded_by: c.actor.userId, recorded_at: c.now,
})
export const addDiaryEvent: Handler<'addDiaryEvent'> = async (c, b) => {
  requireUnblocked(await loadState(c.tx, ep(c)))
  const session = await openSession(c, c.params.sessionId!)
  const same = await one(c.tx, 'SELECT id, type FROM diary_events WHERE session_id=$1 AND client_event_id=$2', [session.id, b.clientEventId])
  if (same) { if (same.type !== b.type) throw conflict('CLIENT_EVENT_ID_REUSED'); return { id: same.id, duplicate: true } }
  if (session.status !== 'OPEN') throw conflict('DIARY_NOT_OPEN')
  await checkDetail(c, session, b.type, b.detail)
  const e = await insert(c.tx, 'diary_events', { tenant_id: c.actor.tenantId, session_id: session.id, client_event_id: b.clientEventId, type: b.type, entered_at: c.now })
  await insert(c.tx, 'diary_event_revisions', revisionRow(c, e.id, 1, b.detail))
  return { id: e.id, duplicate: false }
}
export const reviseDiaryEvent: Handler<'reviseDiaryEvent'> = async (c, b) => {
  requireUnblocked(await loadState(c.tx, ep(c)))
  const e = await one(c.tx, 'SELECT e.id, e.type, e.session_id FROM diary_events e JOIN diary_sessions s ON s.id=e.session_id WHERE e.id=$1 AND s.episode_id=$2 FOR UPDATE OF e', [c.params.eventId, ep(c)])
  if (!e) throw notFound()
  const session = await openSession(c, e.session_id)
  if (session.status !== 'OPEN') throw conflict('DIARY_NOT_OPEN')
  await checkDetail(c, session, e.type, b.detail)
  const { n } = await one(c.tx, 'SELECT max(revision)::int AS n FROM diary_event_revisions WHERE event_id=$1', [e.id])
  await insert(c.tx, 'diary_event_revisions', revisionRow(c, e.id, n + 1, b.detail, { removed: b.removed, reason: b.reason }))
  return { id: e.id, revision: n + 1 }
}

export async function sessionEvents(tx: Tx, sessionId: string) {
  return many(tx, `SELECT DISTINCT ON (e.id) e.id, e.type, e.entered_at, r.*, e.id AS id, (SELECT count(*)::int FROM diary_event_revisions x WHERE x.event_id=e.id) AS revisions FROM diary_events e JOIN diary_event_revisions r ON r.event_id=e.id WHERE e.session_id=$1 ORDER BY e.id, r.revision DESC`, [sessionId])
}
export const toView = (e: any): DiaryEventView => ({ id: e.id, type: e.type, occurredAt: e.occurred_at, enteredAt: e.entered_at, volumeMl: e.volume_ml, volumeStatus: e.volume_status, leakLinked: e.leak_linked, linkedEventId: e.linked_event_id, retrospective: e.retrospective })

export const submitDiary: Handler<'submitDiary'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  const session = await openSession(c, c.params.sessionId!)
  const prior = await one(c.tx, 'SELECT id, submitted_at, recorded_ms FROM diary_submissions WHERE session_id=$1', [session.id])
  if (prior) return { id: prior.id, submittedAt: prior.submitted_at, recordedMs: prior.recorded_ms, alreadySubmitted: true }
  if (session.purpose === 'DEMO') throw conflict('DEMO_IS_NOT_CLINICAL_DATA')
  requireUnblocked(s)
  const events = (await sessionEvents(c.tx, session.id)).filter((e) => !e.removed)
  const ok = canSubmitDiary({ startedAt: session.started_at, now: c.now, eventCount: events.length, coverageConfirmed: b.coverageConfirmed })
  if (!ok.ok) throw conflict('DIARY_NOT_SUBMITTABLE', ok.reasons)
  const recordedMs = c.now.getTime() - session.started_at.getTime()
  const snapshot = { summary: summarizeDiary(events.map(toView)), eventIds: events.map((e) => ({ id: e.id, revision: e.revision })) }
  const sub = await insert(c.tx, 'diary_submissions', { tenant_id: c.actor.tenantId, session_id: session.id, submitted_at: c.now, recorded_ms: recordedMs, target_reached: recordedMs >= 72 * 3_600_000, snapshot, snapshot_sha256: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') })
  await c.tx.query(`UPDATE diary_sessions SET status='SUBMITTED' WHERE id=$1`, [session.id])
  await c.tx.query(`UPDATE checkpoints SET status='READY', version=version+1 WHERE episode_id=$1 AND kind=$2 AND status='WAITING_DATA'`, [ep(c), session.purpose === 'BASELINE' ? 'CHECKIN_1' : 'CHECKIN_3'])
  await bump(c.tx, ep(c))
  await c.event('DIARY_SUBMITTED', sub.id, { purpose: session.purpose })
  return { id: sub.id, submittedAt: sub.submitted_at, recordedMs, alreadySubmitted: false }
}

export const setReminder: Handler<'setReminder'> = async (c, b) => {
  requireUnblocked(await loadState(c.tx, ep(c)))
  if (b.enabled && b.kind === 'DIARY') await requireFeature(c.tx, 'DIARY_REMINDER')
  if (b.enabled && !b.localTime) throw invalid('REMINDER_TIME_REQUIRED')
  if (b.enabled && b.kind !== 'DIARY' && !(await one(c.tx, `SELECT 1 FROM support_orders WHERE episode_id=$1 AND component=$2 AND state='ACTIVE'`, [ep(c), b.kind]))) throw conflict('NO_ASSIGNED_SUPPORT')
  await c.tx.query(`INSERT INTO notification_preferences (tenant_id, episode_id, kind, enabled, local_time, device_permission, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT (tenant_id, episode_id, kind) DO UPDATE SET enabled=EXCLUDED.enabled, local_time=EXCLUDED.local_time, device_permission=EXCLUDED.device_permission, updated_at=EXCLUDED.updated_at`, [c.actor.tenantId, ep(c), b.kind, b.enabled, b.enabled ? b.localTime : null, b.devicePermission, c.now])
  return { kind: b.kind, enabled: b.enabled }
}

/* ---------- M5 ---------- */
export const startApplication: Handler<'startApplication'> = async (c) => {
  const s = await loadState(c.tx, ep(c))
  requireGate(s, 'M5')
  if (s.episode.application_started_at) return { startedAt: s.episode.application_started_at, alreadyStarted: true }
  await c.tx.query('UPDATE program_episodes SET application_started_at=$2, version=version+1 WHERE id=$1', [ep(c), c.now])
  await insert(c.tx, 'plan_step_activations', { tenant_id: c.actor.tenantId, plan_id: s.active!.id, position: 0, activated_at: c.now, activated_by: c.actor.userId })
  await c.event('APPLICATION_STARTED', s.active!.id)
  await openApplicationPeriod(c.tx, ep(c), s.active!.id, c.actor.userId, c.now)
  return { startedAt: c.now, alreadyStarted: false }
}
export const currentStep = (tx: Tx, planId: string) =>
  one<{ position: number; interval_minutes: number; activated_at: Date }>(tx, 'SELECT a.position, s.interval_minutes, a.activated_at FROM plan_step_activations a JOIN plan_steps s ON s.plan_id=a.plan_id AND s.position=a.position WHERE a.plan_id=$1 ORDER BY a.position DESC LIMIT 1', [planId])

async function started(c: Ctx) {
  const s = await loadState(c.tx, ep(c))
  requireGate(s, 'M5')
  if (!s.episode.application_started_at) throw conflict('APPLICATION_NOT_STARTED')
  return s as State & { active: NonNullable<State['active']> }
}
export const recordSummary: Handler<'recordSummary'> = async (c, b) => {
  const s = await started(c)
  const due = summaryDue(applicationDay(s.episode.application_started_at!, c.now, s.episode.timezone))
  if (!due) throw conflict('NO_SUMMARY_DUE')
  if (b.skillUse && b.urgency !== 'YES') throw invalid('SKILL_USE_ONLY_WHEN_URGENCY')
  if (b.independentUse && due.kind !== 'WEEKLY') throw invalid('WEEKLY_FIELD_ONLY')
  const [from, to] = due.kind === 'DAILY' ? [due.day, due.day] : [due.from, due.to]
  const step = await currentStep(c.tx, s.active.id)
  const r = await insert(c.tx, 'application_summaries', { ...base(c), kind: due.kind, from_day: from, to_day: to, plan_id: s.active.id, plan_position: step?.position ?? null, plan_applied: b.planApplied ?? null, urgency: b.urgency ?? null, skill_use: b.skillUse ?? null, difficulty: b.difficulty ?? null, independent_use: b.independentUse ?? null, recorded_at: c.now })
  return { id: r.id, kind: due.kind, fromDay: from, toDay: to }
}
export const recordSelectedEvent: Handler<'recordSelectedEvent'> = async (c, b) => {
  const s = await started(c)
  if (b.occurredAt && new Date(b.occurredAt) > c.now) throw invalid('OCCURRED_IN_FUTURE')
  const r = await insert(c.tx, 'selected_events', { ...base(c), plan_id: s.active.id, occurred_at: b.occurredAt ?? null, context: b.context ?? null, skill_use: b.skillUse ?? null, sensation_course: b.sensationCourse ?? null, note: b.note ?? null, recorded_at: c.now })
  return { id: r.id }
}
export const checkStep: Handler<'checkStep'> = async (c, b) => {
  const s = await started(c)
  const step = await currentStep(c.tx, s.active.id)
  const next = step ? await one(c.tx, 'SELECT interval_minutes FROM plan_steps WHERE plan_id=$1 AND position=$2', [s.active.id, step.position + 1]) : null
  const r = evaluateStepCheck({ planType: s.active.type, planState: s.active.state, stepStartedAt: step?.activated_at ?? null, minStepDays: s.active.min_step_days, now: c.now, openHolds: s.holds.length, nextStepApproved: !!next, answers: { q1: b.q1 ?? null, q2: b.q2 ?? null, q3: b.q3 ?? null } })
  const k = await insert(c.tx, 'plan_step_checks', { tenant_id: c.actor.tenantId, plan_id: s.active.id, position: step?.position ?? 0, q1: b.q1 ?? null, q2: b.q2 ?? null, q3: b.q3 ?? null, eligible: r.eligible, reasons: r.reasons, answered_at: c.now })
  return { id: k.id, eligible: r.eligible, reasons: r.reasons, offerHelp: r.offerHelp, nextIntervalMinutes: r.eligible ? next!.interval_minutes : null }
}
export const activateStep: Handler<'activateStep'> = async (c, b) => {
  const s = await started(c)
  const step = await currentStep(c.tx, s.active.id)
  const latest = await one(c.tx, 'SELECT * FROM plan_step_checks WHERE plan_id=$1 ORDER BY seq DESC LIMIT 1', [s.active.id])
  if (!step || !latest || latest.id !== b.checkId || !latest.eligible || latest.position !== step.position) throw conflict('STEP_CHECK_NOT_VALID')
  const next = await one(c.tx, 'SELECT position, interval_minutes FROM plan_steps WHERE plan_id=$1 AND position=$2', [s.active.id, step.position + 1])
  if (!next) throw conflict('NO_APPROVED_NEXT_STEP')
  const a = await insert(c.tx, 'plan_step_activations', { tenant_id: c.actor.tenantId, plan_id: s.active.id, position: next.position, activated_at: c.now, activated_by: c.actor.userId, check_id: latest.id })
  await bump(c.tx, ep(c))
  await c.event('PLAN_STEP_ACTIVATED', a.id, { planId: s.active.id, position: next.position })
  return { id: a.id, position: next.position, intervalMinutes: next.interval_minutes }
}

/* ---------- M7, M8 ---------- */
async function liveOrder(c: Ctx) {
  const s = await loadState(c.tx, ep(c))
  requireGate(s, 'M7')
  const o = await one(c.tx, 'SELECT * FROM support_orders WHERE id=$1 AND episode_id=$2 FOR UPDATE', [c.params.orderId, ep(c)])
  if (!o) throw notFound()
  if (o.state !== 'ACTIVE') throw conflict('SUPPORT_NOT_ACTIVE')
  if (o.start_at > c.now) throw conflict('SUPPORT_NOT_STARTED')
  return o
}
export const pauseSupport: Handler<'pauseSupport'> = async (c, b) => {
  const o = await liveOrder(c)
  await c.tx.query(`UPDATE support_orders SET state='PATIENT_PAUSED' WHERE id=$1`, [o.id])
  await insert(c.tx, 'order_events', { tenant_id: c.actor.tenantId, order_id: o.id, from_state: o.state, to_state: 'PATIENT_PAUSED', actor_id: c.actor.userId, reason: b.reason, at: c.now })
  await c.event('SUPPORT_PAUSED_BY_PATIENT', o.id, { component: o.component })
  return { id: o.id, state: 'PATIENT_PAUSED' }
}
export const recordOrderEntry: Handler<'recordOrderEntry'> = async (c, b) => {
  const o = await liveOrder(c)
  if (b.occurredAt && new Date(b.occurredAt) > c.now) throw invalid('OCCURRED_IN_FUTURE')
  const r = await insert(c.tx, 'order_records', { tenant_id: c.actor.tenantId, order_id: o.id, occurred_at: b.occurredAt ?? null, entry: b.entry, amount: b.amount ?? null, recorded_at: c.now })
  return { id: r.id }
}
export const answerMeasurement: Handler<'answerMeasurement'> = async (c, b) => {
  requireGate(await loadState(c.tx, ep(c)), 'M8')
  const m = await one(c.tx, 'SELECT i.*, d.items FROM measurement_instances i JOIN measurement_definitions d ON d.id=i.definition_id WHERE i.id=$1 AND i.episode_id=$2 FOR UPDATE OF i', [c.params.measurementId, ep(c)])
  if (!m) throw notFound()
  if (m.completed_at) throw conflict('MEASUREMENT_ALREADY_COMPLETED')
  const known = new Set((m.items as { id: string }[]).map((i) => i.id))
  if (Object.keys(b.responses).some((k) => !known.has(k))) throw invalid('UNKNOWN_MEASUREMENT_ITEM')
  await c.tx.query('UPDATE measurement_instances SET responses=$2, completed_at=$3 WHERE id=$1', [m.id, JSON.stringify(b.responses), c.now])
  // unanswered items stay visible as missing; nothing is scored here
  return { id: m.id, missing: [...known].filter((k) => !(k in b.responses)) }
}
export const setContinuationPreference: Handler<'setContinuationPreference'> = async (c, b) => {
  const o = await one(c.tx, 'SELECT id FROM continuation_offers WHERE episode_id=$1 FOR UPDATE', [ep(c)])
  if (!o) throw conflict('NO_CONTINUATION_OFFER')
  await c.tx.query('UPDATE continuation_offers SET preference=$2, preference_at=$3 WHERE id=$1', [o.id, b.preference, c.now])
  await c.event('CONTINUATION_PREFERENCE_RECORDED', o.id, { preference: b.preference })
  return { id: o.id, preference: b.preference }
}
