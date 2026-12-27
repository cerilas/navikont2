import { insert, many, one, withTenant, type Pool } from '@navikont/db'
import type { Body } from '@navikont/contracts'
import { canApproveEligibility, closureCode, closureReady, planDecision, samePlanFields, validateOrder, validatePlan, type FinalPath, type RetirementChild } from '@navikont/clinical-domain'
import { ApiError, activateDuePlan, audit, bump, conflict, invalid, loadState, openApplicationPeriod, requireFeature, type Actor, type Clock, type Ctx, type Handler, type PublicationProbe } from './engine.ts'

const ep = (c: Ctx) => c.params.episodeId!
const base = (c: Ctx) => ({ tenant_id: c.actor.tenantId, episode_id: ep(c) })
const notFound = () => new ApiError(404, 'NOT_FOUND')
const synthetic = async (c: Ctx) => ['local', 'test'].includes((await one(c.tx, 'SELECT app_env FROM deployment_marker'))?.app_env)

type Code = Body<'draftDecision'>['code']
const FINAL: Code[] = ['COMPLETE', 'OFFER_CONTINUATION', 'TRANSFER', 'TERMINATE']
const ALLOWED: Record<string, Code[]> = {
  CHECKIN_1: ['PUBLISH_PLAN', 'REQUEST_EXPLANATION', 'EXTEND_DIARY', 'REPEAT_DIARY', 'CLINICAL_HOLD', 'TERMINATE'],
  CHECKIN_2: ['CONTINUE', 'UPDATE', 'MORE_EVALUATION', 'CLINICAL_HOLD', 'TERMINATE'],
  EARLY_REVIEW: ['CONTINUE', 'UPDATE', 'MORE_EVALUATION', 'CLINICAL_HOLD', 'TERMINATE'],
  CHECKIN_3: ['COMPLETE', 'OFFER_CONTINUATION', 'TRANSFER', 'KEEP_REVIEWING', 'EXTEND_DIARY', 'REPEAT_DIARY', 'TERMINATE'],
}
/** These leave the same checkpoint open, waiting for information. */
const KEEPS_OPEN: Code[] = ['REQUEST_EXPLANATION', 'EXTEND_DIARY', 'REPEAT_DIARY', 'MORE_EVALUATION', 'KEEP_REVIEWING']

export const createEpisode: Handler<'createEpisode'> = async (c, b) => {
  await requireFeature(c.tx, 'CORE_PROGRAM')
  const p = await one(c.tx, 'SELECT id FROM patient_profiles WHERE id=$1', [b.patientId])
  if (!p) throw notFound()
  try { new Intl.DateTimeFormat('tr', { timeZone: b.timezone }) } catch { throw invalid('INVALID_TIMEZONE') }
  const v = await one(c.tx, `SELECT id FROM program_versions WHERE status = ANY($1) ORDER BY version DESC LIMIT 1`, [(await synthetic(c)) ? ['PUBLISHED', 'SYNTHETIC_TEST'] : ['PUBLISHED']])
  if (!v) throw conflict('NO_PUBLISHED_PROGRAM')
  const prev = await one(c.tx, `SELECT id FROM program_episodes WHERE patient_id=$1 ORDER BY created_at DESC LIMIT 1`, [p.id])
  const e = await insert(c.tx, 'program_episodes', { tenant_id: c.actor.tenantId, patient_id: p.id, program_version_id: v.id, clinician_id: c.actor.userId, state: 'ELIGIBILITY_PENDING', timezone: b.timezone, created_at: c.now, previous_episode_id: prev?.id ?? null })
  await insert(c.tx, 'checkpoints', { tenant_id: c.actor.tenantId, episode_id: e.id, kind: 'POINT_0', status: 'READY', owner_id: c.actor.userId, reason: 'PROGRAM_ENTRY', due_at: c.now, created_at: c.now })
  return { id: e.id, version: e.version }
}

export const decideEligibility: Handler<'decideEligibility'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  if (s.episode.state !== 'ELIGIBILITY_PENDING') throw conflict('ELIGIBILITY_ALREADY_DECIDED')
  const proto = await one(c.tx, 'SELECT * FROM safety_protocol_versions WHERE id=$1', [b.protocolVersionId])
  if (!proto) throw notFound()
  // real enrolment stays closed until an approved protocol exists (open decision OD-01)
  if (proto.status !== 'APPROVED' && !(proto.status === 'SYNTHETIC_TEST' && (await synthetic(c)))) throw conflict('SAFETY_PROTOCOL_NOT_APPROVED')
  const items = (await many(c.tx, 'SELECT id FROM safety_item_definitions WHERE protocol_version_id=$1', [proto.id])).map((i) => i.id as string)
  if (b.flags.some((f) => !items.includes(f.itemId))) throw invalid('FLAG_NOT_IN_PROTOCOL')
  if (b.decision === 'ELIGIBLE') {
    const r = canApproveEligibility(items, b.flags)
    if (!r.ok) throw conflict('RED_FLAGS_UNRESOLVED', r.unresolved)
    if (!b.identityConfirmed) throw conflict('IDENTITY_NOT_CONFIRMED')
    if (s.holds.length) throw conflict('HOLD_OPEN')
  }
  const { n } = await one(c.tx, 'SELECT count(*)::int AS n FROM eligibility_reviews WHERE episode_id=$1', [ep(c)])
  const r = await insert(c.tx, 'eligibility_reviews', { ...base(c), version: n + 1, protocol_version_id: proto.id, identity_confirmed: b.identityConfirmed, complaint: b.complaint, history: b.history, medications: b.medications, findings: b.findings, decision: b.decision, rationale: b.rationale, next_step: b.nextStep, signed_by: c.actor.userId, signed_at: c.now })
  for (const i of items) await insert(c.tx, 'eligibility_flag_answers', { tenant_id: c.actor.tenantId, review_id: r.id, item_id: i, answer: b.flags.find((f) => f.itemId === i)?.answer ?? 'NOT_ASSESSED' })
  const eligible = b.decision === 'ELIGIBLE'
  await c.tx.query(`UPDATE checkpoints SET status=$2, completed_at=$3, version=version+1 WHERE episode_id=$1 AND kind='POINT_0'`, [ep(c), eligible ? 'COMPLETED' : 'WAITING_DATA', eligible ? c.now : null])
  if (eligible) {
    await c.tx.query(`UPDATE program_episodes SET state=$2 WHERE id=$1`, [ep(c), s.episode.accepted_at ? 'ACTIVE' : 'ORIENTATION'])
    await insert(c.tx, 'checkpoints', { ...base(c), kind: 'CHECKIN_1', status: 'WAITING_DATA', owner_id: s.episode.clinician_id, reason: 'BASELINE_DIARY', created_at: c.now })
  }
  await bump(c.tx, ep(c))
  await c.event('ELIGIBILITY_DECIDED', r.id, { decision: b.decision })
  return { id: r.id, decision: b.decision }
}

export const disposeHold: Handler<'disposeHold'> = async (c, b) => {
  const h = await one(c.tx, 'SELECT * FROM safety_holds WHERE id=$1 AND episode_id=$2 FOR UPDATE', [c.params.holdId, ep(c)])
  if (!h) throw notFound()
  if (h.cleared_at) throw conflict('HOLD_ALREADY_CLEARED')
  const d = await insert(c.tx, 'safety_dispositions', { tenant_id: c.actor.tenantId, hold_id: h.id, action: b.action, rationale: b.rationale, patient_message: b.patientMessage, signed_by: c.actor.userId, signed_at: c.now })
  if (b.action === 'CLEAR') await c.tx.query('UPDATE safety_holds SET cleared_at=$2 WHERE id=$1', [h.id, c.now])
  // clearing a hold never resumes a suspended plan by itself; that takes a signed CONTINUE decision
  await activateDuePlan(c.tx, ep(c), c.now)
  await bump(c.tx, ep(c))
  await c.event('SAFETY_DISPOSITION_SIGNED', d.id, { action: b.action })
  return { id: d.id, action: b.action }
}

async function checkpoint(c: Ctx, id: string) {
  const k = await one(c.tx, 'SELECT * FROM checkpoints WHERE id=$1 AND episode_id=$2 FOR UPDATE', [id, ep(c)])
  if (!k) throw notFound()
  return k
}
export const startReview: Handler<'startReview'> = async (c) => {
  const k = await checkpoint(c, c.params.checkpointId!)
  if (k.kind === 'POINT_0') throw conflict('USE_ELIGIBILITY_DECISION')
  if (k.status === 'IN_REVIEW') return { id: k.id, status: 'IN_REVIEW' }
  if (k.status === 'COMPLETED') throw conflict('CHECKPOINT_COMPLETED')
  if (k.kind === 'CHECKIN_1' && !(await loadState(c.tx, ep(c))).input.baselineSubmitted) throw conflict('WAITING_FOR_DATA')
  await c.tx.query(`UPDATE checkpoints SET status='IN_REVIEW', version=version+1 WHERE id=$1`, [k.id])
  await c.event('REVIEW_STARTED', k.id, { kind: k.kind })
  return { id: k.id, status: 'IN_REVIEW' }
}
export const rescheduleReview: Handler<'rescheduleReview'> = async (c, b) => {
  const k = await checkpoint(c, c.params.checkpointId!)
  if (k.status === 'COMPLETED') throw conflict('CHECKPOINT_COMPLETED')
  await c.tx.query('UPDATE checkpoints SET due_at=$2, version=version+1 WHERE id=$1', [k.id, b.dueAt])
  await c.event('REVIEW_RESCHEDULED', k.id, { from: k.due_at, to: b.dueAt, reason: b.reason })
  return { id: k.id, dueAt: b.dueAt }
}

export const draftDecision: Handler<'draftDecision'> = async (c, b) => {
  const k = await checkpoint(c, c.params.checkpointId!)
  if (k.status !== 'IN_REVIEW') throw conflict('REVIEW_NOT_STARTED')
  if (!ALLOWED[k.kind]?.includes(b.code)) throw invalid('DECISION_NOT_ALLOWED_HERE')
  const needsPlan = b.code === 'PUBLISH_PLAN' || b.code === 'UPDATE'
  if (needsPlan !== !!b.plan) throw invalid(needsPlan ? 'PLAN_REQUIRED' : 'PLAN_NOT_ALLOWED')
  if (b.plan) {
    const p = b.plan
    const errors = validatePlan({ type: p.type, startMinutes: p.startMinutes ?? null, targetMinutes: p.targetMinutes ?? null, incrementMinutes: p.incrementMinutes ?? null, minStepDays: p.minStepDays ?? null, steps: p.steps, reviewDueAt: new Date(p.reviewDueAt), effectiveAt: new Date(p.effectiveAt) })
    if (p.type === 'C_EXTEND_PREPARATION' && !p.preparation) errors.push('PREPARATION_REQUIRED')
    if (errors.length) throw invalid('INVALID_PLAN', errors)
  }
  // "Güncelle" covers three different M6 decisions; the doctor names which one, nothing is preselected (M6-BR-002)
  if ((b.code === 'UPDATE') !== !!b.planChange) throw invalid(b.code === 'UPDATE' ? 'PLAN_CHANGE_REQUIRED' : 'PLAN_CHANGE_NOT_ALLOWED')
  if (b.planChange === 'ADJUST' && b.plan) {
    const s = await loadState(c.tx, ep(c)), old = s.active ?? s.pending ?? s.suspended
    const steps = old ? (await many(c.tx, 'SELECT interval_minutes FROM plan_steps WHERE plan_id=$1 ORDER BY position', [old.id])).map((x) => x.interval_minutes as number) : []
    const p = b.plan, next = { type: p.type, startMinutes: p.startMinutes ?? null, targetMinutes: p.targetMinutes ?? null, incrementMinutes: p.incrementMinutes ?? null, minStepDays: p.minStepDays ?? null, steps: p.steps, daytimeWindow: p.daytimeWindow ?? null, rules: p.rules, preparation: p.preparation ?? null }
    if (old && samePlanFields(next, { type: old.type, startMinutes: old.start_minutes, targetMinutes: old.target_minutes, incrementMinutes: old.increment_minutes, minStepDays: old.min_step_days, steps, daytimeWindow: old.daytime_window, rules: old.rules, preparation: old.preparation })) throw invalid('PLAN_NOT_CHANGED')
  }
  // M8-BR-015: a rescheduled final review needs a date and an interim instruction; reason and owner are always recorded
  if (b.code === 'KEEP_REVIEWING' && !(b.nextReviewAt && b.currentInstruction)) throw invalid('NEXT_REVIEW_AND_INSTRUCTION_REQUIRED')
  // C6 renders the clinician-authored instruction; there is no fallback text (row 3293)
  if (FINAL.includes(b.code) && !b.currentInstruction) throw invalid('CURRENT_INSTRUCTION_REQUIRED')
  const payload = { plan: b.plan ?? null, d4: b.d4 ?? null, nextReviewAt: b.nextReviewAt ?? null, currentInstruction: b.currentInstruction ?? null }
  const last = await one(c.tx, 'SELECT * FROM clinical_decisions WHERE checkpoint_id=$1 ORDER BY version DESC LIMIT 1', [k.id])
  if (last && ['APPROVED', 'PUBLISH_FAILED'].includes(last.status)) throw conflict('DECISION_AWAITING_PUBLICATION')
  if (last?.status === 'DRAFT') {
    await c.tx.query('UPDATE clinical_decisions SET code=$2, rationale=$3, patient_message=$4, payload=$5, authored_by=$6, drafted_at=$7, plan_change=$8 WHERE id=$1', [last.id, b.code, b.rationale, b.patientMessage, JSON.stringify(payload), c.actor.userId, c.now, b.planChange ?? null])
    return { id: last.id, status: 'DRAFT', version: last.version }
  }
  const d = await insert(c.tx, 'clinical_decisions', { ...base(c), checkpoint_id: k.id, version: (last?.version ?? 0) + 1, code: b.code, plan_change: b.planChange ?? null, status: 'DRAFT', rationale: b.rationale, patient_message: b.patientMessage, payload, authored_by: c.actor.userId, drafted_at: c.now })
  return { id: d.id, status: 'DRAFT', version: d.version }
}

/** Step 1 of publication: sign. Committed on its own, so a delivery failure can never look like an unsigned or an effective plan. */
export const publishDecision: Handler<'publishDecision'> = async (c, b) => {
  const d = await one(c.tx, 'SELECT * FROM clinical_decisions WHERE id=$1 AND episode_id=$2 FOR UPDATE', [c.params.decisionId, ep(c)])
  if (!d) throw notFound()
  if (d.status !== 'DRAFT') return { id: d.id }
  const s = await loadState(c.tx, ep(c))
  if (s.episode.version !== b.expectedVersion) throw conflict('STALE_VERSION', { currentVersion: s.episode.version })
  if (['CLOSED', 'CLOSURE_PENDING'].includes(s.episode.state) && d.code !== 'MORE_EVALUATION') throw conflict('EPISODE_NOT_ACTIVE')
  if (['CONTINUE', 'COMPLETE', 'OFFER_CONTINUATION'].includes(d.code) && s.holds.length) throw conflict('HOLD_OPEN')
  if (d.plan_change === 'PROGRESS' && s.holds.length) throw conflict('HOLD_OPEN') // M6-BR-005
  if (d.code === 'CONTINUE' && s.episode.state !== 'PAUSED' && !s.active && !s.suspended) throw conflict('NO_PLAN_TO_CONTINUE')
  await c.tx.query(`UPDATE clinical_decisions SET status='APPROVED', approved_at=$2, authored_by=$3 WHERE id=$1`, [d.id, c.now, c.actor.userId])
  if (d.payload.d4) await insert(c.tx, 'clinician_notes_d4', { tenant_id: c.actor.tenantId, decision_id: d.id, text: d.payload.d4, signed_by: c.actor.userId, signed_at: c.now })
  await c.event('DECISION_APPROVED', d.id, { code: d.code })
  return { id: d.id }
}

/** Step 2: apply and publish in one transaction. Safe to call again; the decision row is locked and applied at most once. */
export async function applyPublication(pool: Pool, clock: Clock, probe: PublicationProbe, actor: Actor, episodeId: string, decisionId: string) {
  const now = clock.now()
  try {
    return await withTenant(pool, actor.tenantId, async (tx) => {
      const d = await one(tx, 'SELECT * FROM clinical_decisions WHERE id=$1 AND episode_id=$2 FOR UPDATE', [decisionId, episodeId])
      const plan = () => one(tx, 'SELECT id, version, state, effective_at FROM plan_versions WHERE decision_id=$1', [decisionId])
      if (d.status === 'PUBLISHED') return { id: d.id, status: 'PUBLISHED', plan: await plan(), publishedAt: d.published_at }
      await probe.beforePublish(decisionId)
      await tx.query('SELECT 1 FROM program_episodes WHERE id=$1 FOR UPDATE', [episodeId])
      const s = await loadState(tx, episodeId)
      const k = await one(tx, 'SELECT * FROM checkpoints WHERE id=$1 FOR UPDATE', [d.checkpoint_id])
      const row = { tenant_id: actor.tenantId, episode_id: episodeId }
      const code = d.code as Code
      const decision = ['CHECKIN_2', 'EARLY_REVIEW'].includes(k.kind) ? planDecision(code, d.plan_change, s.episode.state === 'PAUSED' || (!s.active && !!s.suspended)) : null
      const setState = (state: string) => tx.query('UPDATE program_episodes SET state=$2, state_before_pause=NULL WHERE id=$1', [episodeId, state])

      if (code === 'PUBLISH_PLAN' || code === 'UPDATE') {
        const p = d.payload.plan
        await tx.query(`UPDATE plan_versions SET state='SUPERSEDED', ended_at=$2 WHERE episode_id=$1 AND state='PENDING'`, [episodeId, now])
        if (p.transitionPolicy === 'SUSPEND_OLD') await tx.query(`UPDATE plan_versions SET state='SUSPENDED' WHERE episode_id=$1 AND state='ACTIVE'`, [episodeId])
        const v = await insert(tx, 'plan_versions', {
          ...row, version: (s.plans[0]?.version ?? 0) + 1, decision_id: d.id, type: p.type, state: 'PENDING', start_minutes: p.startMinutes ?? null, target_minutes: p.targetMinutes ?? null, increment_minutes: p.incrementMinutes ?? null, min_step_days: p.minStepDays ?? null,
          daytime_window: p.daytimeWindow ?? null, rules: p.rules, preparation: p.preparation ?? null, effective_at: p.effectiveAt, review_due_at: p.reviewDueAt, requires_teachback: s.plans.length > 0, transition_policy: p.transitionPolicy, approved_by: d.authored_by, approved_at: d.approved_at, published_at: now,
        })
        const steps: number[] = p.type === 'B_CONDITIONAL' ? p.steps : p.startMinutes ? [p.startMinutes] : []
        for (const [position, interval_minutes] of steps.entries()) await insert(tx, 'plan_steps', { tenant_id: actor.tenantId, plan_id: v.id, position, interval_minutes })
        // an updating decision after a pause also ends the pause
        if (s.episode.state === 'PAUSED') await setState(s.episode.state_before_pause ?? 'ACTIVE')
        await activateDuePlan(tx, episodeId, now)
        if (k.kind !== 'EARLY_REVIEW') await planMidpoint(p.reviewDueAt)
      }
      if (code === 'CONTINUE') {
        if (s.episode.state === 'PAUSED') await setState(s.episode.state_before_pause ?? 'ACTIVE')
        if (!s.active && !s.pending && s.suspended) await tx.query(`UPDATE plan_versions SET state='ACTIVE' WHERE id=$1`, [s.suspended.id])
        const switched = await activateDuePlan(tx, episodeId, now)
        const running = await one(tx, `SELECT id FROM plan_versions WHERE episode_id=$1 AND state='ACTIVE'`, [episodeId])
        if (!switched && running && s.episode.application_started_at) await openApplicationPeriod(tx, episodeId, running.id, actor.userId, now)
        if (k.kind === 'CHECKIN_2' && d.payload.nextReviewAt) await planMidpoint(d.payload.nextReviewAt)
      }
      if (code === 'CLINICAL_HOLD') {
        await insert(tx, 'safety_holds', { ...row, source: 'CLINICIAN', reason: 'CLINICAL_HOLD_DECISION', opened_at: now })
        await tx.query(`UPDATE plan_versions SET state='SUSPENDED' WHERE episode_id=$1 AND state='ACTIVE'`, [episodeId])
      }
      if (FINAL.includes(code)) await setState('CLOSURE_PENDING')

      const open = KEEPS_OPEN.includes(code)
      await tx.query('UPDATE checkpoints SET status=$2, completed_at=$3, due_at=COALESCE($4, due_at), version=version+1 WHERE id=$1', [k.id, open ? 'WAITING_DATA' : 'COMPLETED', open ? null : now, open ? d.payload.nextReviewAt : null])
      await tx.query(`UPDATE clinical_decisions SET status='PUBLISHED', published_at=$2, plan_decision=$3, publish_attempts=publish_attempts+1, last_error=NULL WHERE id=$1`, [d.id, now, decision])
      await tx.query('UPDATE clinician_notes_d4 SET released_at=$2 WHERE decision_id=$1', [d.id, now])
      await bump(tx, episodeId)
      await insert(tx, 'domain_events', { ...row, type: 'DECISION_PUBLISHED', aggregate_id: d.id, actor_id: actor.userId, payload: { code, planDecision: decision }, occurred_at: now })
      await insert(tx, 'outbox', { tenant_id: actor.tenantId, topic: 'notify.patient', dedupe_key: `decision:${d.id}`, payload: { episodeId, kind: 'DECISION' }, created_at: now })
      return { id: d.id, status: 'PUBLISHED', plan: await plan(), publishedAt: now }

      async function planMidpoint(due: string) {
        // the checkpoint being decided is about to complete; keep exactly one open midpoint
        if (k.kind === 'CHECKIN_2') await tx.query(`UPDATE checkpoints SET status='COMPLETED', completed_at=$2 WHERE id=$1`, [k.id, now])
        await tx.query(`INSERT INTO checkpoints (tenant_id, episode_id, kind, status, owner_id, due_at, reason, created_at) VALUES ($1,$2,'CHECKIN_2','PLANNED',$3,$4,'PLANNED_MIDPOINT',$5) ON CONFLICT DO NOTHING`, [actor.tenantId, episodeId, s.episode.clinician_id, due, now])
      }
    })
  } catch (e) {
    await withTenant(pool, actor.tenantId, async (tx) => {
      await tx.query(`UPDATE clinical_decisions SET status='PUBLISH_FAILED', publish_attempts=publish_attempts+1, last_error=$2 WHERE id=$1 AND status IN ('APPROVED','PUBLISH_FAILED')`, [decisionId, (e as { code?: string }).code ?? 'PUBLICATION_ERROR'])
      await audit(tx, actor, now, { action: 'publishDecision.apply', result: 'REJECTED', reason: 'PUBLISH_FAILED', episodeId, objectId: decisionId })
    })
    return { id: decisionId, status: 'PUBLISH_FAILED', plan: null, publishedAt: null }
  }
}

export const setSkillPermission: Handler<'setSkillPermission'> = async (c, b) => {
  const live = (level: string) => one(c.tx, 'SELECT id FROM skill_permissions WHERE episode_id=$1 AND skill=$2 AND level=$3 AND revoked_at IS NULL', [ep(c), b.skill, level])
  const cur = await live(b.level)
  if (b.granted) {
    if (b.level === 'REAL_USE' && b.skill === 'PFM_CONTRACTION' && !(await live('CLINICALLY_VERIFIED'))) throw conflict('PFM_CLINICAL_VERIFICATION_REQUIRED')
    if (!cur) await insert(c.tx, 'skill_permissions', { ...base(c), skill: b.skill, level: b.level, granted_by: c.actor.userId, granted_at: c.now })
  } else {
    const levels = b.level === 'CLINICALLY_VERIFIED' ? ['CLINICALLY_VERIFIED', 'REAL_USE'] : [b.level]
    await c.tx.query('UPDATE skill_permissions SET revoked_at=$4 WHERE episode_id=$1 AND skill=$2 AND level=ANY($3) AND revoked_at IS NULL', [ep(c), b.skill, levels, c.now])
  }
  await c.event('SKILL_PERMISSION_CHANGED', null, b)
  return { ...b }
}

export const signOrder: Handler<'signOrder'> = async (c, b) => {
  await requireFeature(c.tx, 'M7_SUPPORTS')
  const s = await loadState(c.tx, ep(c))
  if (s.gates.block) throw conflict('BLOCKED', { block: s.gates.block })
  if (!(await one(c.tx, `SELECT 1 FROM checkpoints WHERE episode_id=$1 AND kind IN ('CHECKIN_2','EARLY_REVIEW') AND status IN ('IN_REVIEW','COMPLETED') LIMIT 1`, [ep(c)]))) throw conflict('ASSIGNED_AT_REVIEW_ONLY')
  const errors = validateOrder({ component: b.component, mode: b.mode, purpose: b.purpose, instruction: b.instruction, startAt: new Date(b.startAt), reviewAt: new Date(b.reviewAt), pfmVerified: s.permissions.some((p) => p.skill === 'PFM_CONTRACTION' && p.level === 'CLINICALLY_VERIFIED'), caffeine: b.caffeine ?? undefined })
  if (new Date(b.reviewAt) <= new Date(b.startAt)) errors.push('REVIEW_BEFORE_START')
  if (errors.length) throw invalid('INVALID_ORDER', errors)
  if (s.orders.some((o) => o.component === b.component && o.state !== 'ENDED')) throw conflict('SUPPORT_ALREADY_ASSIGNED')
  // the benefit rationale belongs to a behaviour change only; an observation order never carries it (M7-BR-026)
  const version = Math.max(0, ...s.orders.filter((o) => o.component === b.component).map((o) => o.version)) + 1
  const o = await insert(c.tx, 'support_orders', { ...base(c), component: b.component, version, mode: b.mode, purpose: b.purpose, instruction: b.instruction, rationale: b.component === 'CAFFEINE' && b.mode === 'MODIFY' ? b.caffeine : {}, start_at: b.startAt, review_at: b.reviewAt, state: 'ACTIVE', signed_by: c.actor.userId, signed_at: c.now })
  await insert(c.tx, 'order_events', { tenant_id: c.actor.tenantId, order_id: o.id, to_state: 'ACTIVE', actor_id: c.actor.userId, reason: b.purpose, at: c.now })
  await bump(c.tx, ep(c))
  await c.event('SUPPORT_ORDER_SIGNED', o.id, { component: b.component, mode: b.mode })
  return { id: o.id, version }
}
export const changeOrder: Handler<'changeOrder'> = async (c, b) => {
  const o = await one(c.tx, 'SELECT * FROM support_orders WHERE id=$1 AND episode_id=$2 FOR UPDATE', [c.params.orderId, ep(c)])
  if (!o) throw notFound()
  if (o.state === 'ENDED') throw conflict('SUPPORT_ENDED')
  if (b.state === 'PATIENT_PAUSED') throw invalid('PATIENT_STATE_ONLY')
  await c.tx.query('UPDATE support_orders SET state=$2, ended_at=$3 WHERE id=$1', [o.id, b.state, b.state === 'ENDED' ? c.now : null])
  if (b.state === 'ENDED') await c.tx.query('UPDATE notification_preferences SET enabled=false, local_time=NULL, updated_at=$3 WHERE episode_id=$1 AND kind=$2', [ep(c), o.component, c.now])
  await insert(c.tx, 'order_events', { tenant_id: c.actor.tenantId, order_id: o.id, from_state: o.state, to_state: b.state, actor_id: c.actor.userId, reason: b.reason, at: c.now })
  await bump(c.tx, ep(c))
  await c.event('SUPPORT_ORDER_CHANGED', o.id, { component: o.component, state: b.state })
  return { id: o.id, state: b.state }
}

export const assignFinal: Handler<'assignFinal'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  if (s.gates.block) throw conflict('BLOCKED', { block: s.gates.block })
  if (!s.episode.application_started_at) throw conflict('APPLICATION_NOT_STARTED')
  if (s.episode.final_assigned_at) throw conflict('FINAL_ALREADY_ASSIGNED')
  for (const id of b.measurementDefinitionIds) {
    const d = await one(c.tx, 'SELECT status FROM measurement_definitions WHERE id=$1', [id])
    if (d?.status !== 'APPROVED') throw conflict('MEASUREMENT_NOT_APPROVED')
    await insert(c.tx, 'measurement_instances', { ...base(c), definition_id: id, assigned_by: c.actor.userId, assigned_at: c.now })
  }
  await c.tx.query('UPDATE program_episodes SET final_assigned_at=$2, version=version+1 WHERE id=$1', [ep(c), c.now])
  const k = await insert(c.tx, 'checkpoints', { ...base(c), kind: 'CHECKIN_3', status: 'WAITING_DATA', owner_id: s.episode.clinician_id, due_at: b.dueAt, reason: 'FINAL_ASSESSMENT', created_at: c.now })
  await c.event('FINAL_ASSESSMENT_ASSIGNED', k.id)
  return { id: k.id }
}

/** All children retire or nothing does. The caller records a ROLLED_BACK row when this throws. */
export const retireEpisode: Handler<'retireEpisode'> = async (c, b) => {
  const s = await loadState(c.tx, ep(c))
  if (s.episode.state !== 'CLOSURE_PENDING') throw conflict('NO_SIGNED_FINAL_DECISION')
  if (s.episode.version !== b.expectedVersion) throw conflict('STALE_VERSION', { currentVersion: s.episode.version })
  const d = await one(c.tx, `SELECT * FROM clinical_decisions WHERE episode_id=$1 AND status='PUBLISHED' AND code = ANY($2) ORDER BY published_at DESC LIMIT 1`, [ep(c), FINAL])
  if (!d) throw conflict('NO_SIGNED_FINAL_DECISION')
  if (['COMPLETE', 'OFFER_CONTINUATION'].includes(d.code) && s.holds.length) throw conflict('HOLD_OPEN')
  const live = s.orders.filter((o) => o.state !== 'ENDED')
  const children: RetirementChild[] = live.map((o) => ({ kind: `SUPPORT_${o.component}`, id: o.id, disposition: b.supports.find((x) => x.orderId === o.id)?.disposition ?? null, retired: false }))
  if (children.some((x) => x.disposition === null)) throw conflict('RETIREMENT_INCOMPLETE', closureReady(children).missing)
  await c.tx.query(`UPDATE support_orders SET state='ENDED', ended_at=$2 WHERE episode_id=$1 AND state <> 'ENDED'`, [ep(c), c.now])
  for (const o of live) await insert(c.tx, 'order_events', { tenant_id: c.actor.tenantId, order_id: o.id, from_state: o.state, to_state: 'ENDED', actor_id: c.actor.userId, reason: `CLOSURE:${children.find((x) => x.id === o.id)!.disposition}`, at: c.now })
  const plans = s.plans.filter((p) => ['ACTIVE', 'PENDING', 'SUSPENDED'].includes(p.state))
  await c.tx.query(`UPDATE plan_versions SET state='ENDED', ended_at=$2 WHERE episode_id=$1 AND state IN ('ACTIVE','PENDING','SUSPENDED')`, [ep(c), c.now])
  await c.tx.query('UPDATE notification_preferences SET enabled=false, local_time=NULL, updated_at=$2 WHERE episode_id=$1', [ep(c), c.now])
  await c.tx.query(`UPDATE diary_sessions SET status='VOIDED' WHERE episode_id=$1 AND status='OPEN'`, [ep(c)])
  // verify against the database rather than trusting the updates above
  const left = await one(c.tx, `SELECT (SELECT count(*) FROM support_orders WHERE episode_id=$1 AND state<>'ENDED')::int AS orders, (SELECT count(*) FROM plan_versions WHERE episode_id=$1 AND state IN ('ACTIVE','PENDING','SUSPENDED'))::int AS plans, (SELECT count(*) FROM notification_preferences WHERE episode_id=$1 AND enabled)::int AS reminders`, [ep(c)])
  const all: RetirementChild[] = [...children.map((x) => ({ ...x, retired: left.orders === 0 })), ...plans.map((p) => ({ kind: 'PLAN', id: p.id, disposition: 'END' as const, retired: left.plans === 0 })), { kind: 'REMINDERS', id: ep(c), disposition: 'END', retired: left.reminders === 0 }]
  if (!closureReady(all).ok) throw conflict('RETIREMENT_INCOMPLETE', closureReady(all).pending)
  const code = closureCode(d.code as FinalPath, true)
  if (d.code === 'OFFER_CONTINUATION') await insert(c.tx, 'continuation_offers', { ...base(c), offered_by: d.authored_by, offered_at: c.now })
  const r = await insert(c.tx, 'retirement_transactions', { ...base(c), decision_id: d.id, path: d.code, status: 'COMPLETED', children: all, at: c.now })
  await c.tx.query(`UPDATE program_episodes SET state='CLOSED', closed_at=$2, closure_code=$3, version=version+1 WHERE id=$1`, [ep(c), c.now, code])
  await c.event('PROGRAM_CLOSED', r.id, { closureCode: code })
  return { id: r.id, closureCode: code }
}
export async function recordRollback(pool: Pool, actor: Actor, now: Date, episodeId: string, error: string) {
  await withTenant(pool, actor.tenantId, async (tx) => {
    const d = await one(tx, `SELECT id, code FROM clinical_decisions WHERE episode_id=$1 AND status='PUBLISHED' AND code = ANY($2) ORDER BY published_at DESC LIMIT 1`, [episodeId, FINAL])
    if (d) await insert(tx, 'retirement_transactions', { tenant_id: actor.tenantId, episode_id: episodeId, decision_id: d.id, path: d.code, status: 'ROLLED_BACK', children: [], error, at: now })
  })
}

export const resolveRequest: Handler<'resolveRequest'> = async (c, b) => {
  const r = await one(c.tx, 'SELECT * FROM patient_requests WHERE id=$1 AND episode_id=$2 FOR UPDATE', [c.params.requestId, ep(c)])
  if (!r) throw notFound()
  if (r.resolved_at) throw conflict('REQUEST_ALREADY_RESOLVED')
  await c.tx.query('UPDATE patient_requests SET resolution=$2, resolved_by=$3, resolved_at=$4 WHERE id=$1', [r.id, b.resolution, c.actor.userId, c.now])
  // after closure there is no plan to decide on, so answering the request completes its review
  await c.tx.query(`UPDATE checkpoints k SET status='COMPLETED', completed_at=$2 FROM program_episodes e WHERE k.request_id=$1 AND e.id=k.episode_id AND e.state='CLOSED' AND k.status<>'COMPLETED'`, [r.id, c.now])
  await c.event('REQUEST_RESOLVED', r.id)
  return { id: r.id }
}
