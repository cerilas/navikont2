/**
 * Pure clinical rules. No I/O, no clock access, no UI.
 * Every rule cites its source row. Nothing here proposes, scores or ranks treatment.
 */

/* ---------- shared vocabulary ---------- */
export type EpisodeState = 'ELIGIBILITY_PENDING' | 'ORIENTATION' | 'ACTIVE' | 'PAUSED' | 'CLOSURE_PENDING' | 'CLOSED'
export type Eligibility = 'ELIGIBLE' | 'MORE_EVALUATION' | 'NOT_ELIGIBLE'
export type FlagAnswer = 'PRESENT' | 'ABSENT' | 'NOT_ASSESSED'
export type PlanType = 'A_FIXED' | 'B_CONDITIONAL' | 'C_EXTEND_PREPARATION'
export type PlanState = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'ENDED' | 'SUPERSEDED'
export type ModuleId = 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7' | 'M8'
export type SupportComponent = 'PFM' | 'FLUID' | 'CAFFEINE'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/* ---------- Nokta 0 (DR-00, M1-01) ---------- */
export function canApproveEligibility(expectedItems: string[], flags: { itemId: string; answer: FlagAnswer }[]) {
  const map = new Map(flags.map((f) => [f.itemId, f.answer]))
  const unresolved = expectedItems.filter((id) => (map.get(id) ?? 'NOT_ASSESSED') !== 'ABSENT')
  // An empty protocol means no approved protocol is loaded: fail closed.
  return { ok: expectedItems.length > 0 && unresolved.length === 0, unresolved }
}

/* ---------- understanding (M1-03, M2-D07, M3 Ek B, M4 Ek B) ---------- */
export interface UnderstandingItem { id: string; module: number; critical: boolean }
export interface UnderstandingContext { pfmTeachingEnabled: boolean; planSuspended: boolean }

export function requiredCriticalItems(items: UnderstandingItem[], module: number, ctx: UnderstandingContext) {
  return items.filter((i) => {
    if (i.module !== module || !i.critical) return false
    if (i.id === 'M4-Q04') return ctx.pfmTeachingEnabled // "Yes if enabled"
    if (i.id === 'M3-TB08') return ctx.planSuspended // conditional item
    return true
  })
}

/* ---------- module gates ---------- */
export interface GateInput {
  episodeState: EpisodeState
  accepted: boolean
  eligibility: Eligibility | null
  openHolds: number
  exposures: ReadonlySet<string>
  resolved: ReadonlySet<string>
  items: UnderstandingItem[]
  baselineSubmitted: boolean
  /** clinician asked for additional records after the last submission */
  baselineDataRequested: boolean
  plan: { type: PlanType; state: PlanState; published: boolean } | null
  pfmTeachingEnabled: boolean
  simulationComplete: boolean
  applicationStarted: boolean
  activeOrders: SupportComponent[]
  finalAssessmentAssigned: boolean
  decisionPublishedAfterStart: boolean
}
export interface Gate { open: boolean; reasons: string[] }
export type Block = 'SAFETY_HOLD' | 'PAUSED' | 'CLOSURE_PENDING' | 'CLOSED' | 'AWAITING_ELIGIBILITY' | 'AWAITING_ACCEPTANCE' | null

export const M1_EXPOSURES = ['M1-D1', 'M1-D2', 'M1-D3', 'M1-D3-S08'] as const
export const M2_EXPOSURES = ['M2-PREP'] as const
export const M3_EXPOSURES = ['M3-PLAN', 'M3-D13'] as const
export const M4_EXPOSURES = ['M4-CORE'] as const

/** Precedence follows DEV03 state matrix: safety > pause > closure > pre-program. */
export function currentBlock(i: Pick<GateInput, 'episodeState' | 'openHolds' | 'accepted' | 'eligibility'>): Block {
  if (i.openHolds > 0) return 'SAFETY_HOLD'
  if (i.episodeState === 'PAUSED') return 'PAUSED'
  if (i.episodeState === 'CLOSURE_PENDING') return 'CLOSURE_PENDING'
  if (i.episodeState === 'CLOSED') return 'CLOSED'
  if (i.eligibility !== 'ELIGIBLE' || i.episodeState === 'ELIGIBILITY_PENDING') return 'AWAITING_ELIGIBILITY'
  if (!i.accepted) return 'AWAITING_ACCEPTANCE'
  return null
}

export function moduleCompletion(i: GateInput) {
  const ctx = { pfmTeachingEnabled: i.pfmTeachingEnabled, planSuspended: i.plan?.state === 'SUSPENDED' }
  const done = (module: number, exposures: readonly string[]) => ({
    missingExposures: exposures.filter((e) => !i.exposures.has(e)),
    unresolved: requiredCriticalItems(i.items, module, ctx).filter((q) => !i.resolved.has(q.id)).map((q) => q.id),
  })
  const ok = (d: { missingExposures: string[]; unresolved: string[] }) => d.missingExposures.length === 0 && d.unresolved.length === 0
  const m1 = done(1, M1_EXPOSURES), m2 = done(2, M2_EXPOSURES), m3 = done(3, M3_EXPOSURES), m4 = done(4, M4_EXPOSURES)
  return { m1: { ...m1, ok: ok(m1) }, m2prep: { ...m2, ok: ok(m2) }, m3: { ...m3, ok: ok(m3) }, m4: { ...m4, ok: ok(m4) && i.simulationComplete } }
}

export function evaluateGates(i: GateInput): { block: Block; modules: Record<ModuleId, Gate>; liveDiary: Gate } {
  const block = currentBlock(i)
  const c = moduleCompletion(i)
  const has = (cond: boolean, reason: string) => (cond ? [] : [reason])
  const planUsable = !!i.plan?.published && (i.plan.state === 'ACTIVE' || i.plan.state === 'PENDING')
  const raw: Record<ModuleId, string[]> = {
    M1: [],
    M2: has(c.m1.ok, 'M1_NOT_COMPLETE'),
    M3: [
      ...has(i.baselineSubmitted, 'BASELINE_NOT_SUBMITTED'),
      ...has(!i.baselineDataRequested, 'CLINICIAN_REQUESTED_MORE_DATA'),
      ...has(planUsable, 'NO_PUBLISHED_PLAN'),
    ],
    M4: [...has(planUsable, 'NO_PUBLISHED_PLAN'), ...has(c.m3.ok, 'M3_NOT_COMPLETE')],
    // M5-19: active plan + full safe rehearsal + resolved critical items + no block. Calendar is not an input.
    M5: [
      ...has(i.plan?.state === 'ACTIVE' && i.plan.published, 'NO_ACTIVE_PLAN'),
      ...has(i.plan?.type !== 'C_EXTEND_PREPARATION', 'PREPARATION_EXTENDED'),
      ...has(c.m3.ok, 'M3_NOT_COMPLETE'),
      ...has(c.m4.ok, 'M4_NOT_COMPLETE'),
    ],
    M6: has(i.decisionPublishedAfterStart, 'NO_PUBLISHED_DECISION'),
    M7: has(i.activeOrders.length > 0, 'NO_ASSIGNED_SUPPORT'),
    M8: has(i.finalAssessmentAssigned, 'FINAL_ASSESSMENT_NOT_ASSIGNED'),
  }
  const modules = Object.fromEntries(
    Object.entries(raw).map(([k, reasons]) => [k, block ? { open: false, reasons: [block, ...reasons] } : { open: reasons.length === 0, reasons }]),
  ) as Record<ModuleId, Gate>
  const diaryReasons = [...(block ? [block as string] : []), ...raw.M2, ...has(c.m2prep.ok, 'M2_PREPARATION_NOT_COMPLETE')]
  return { block, modules, liveDiary: { open: diaryReasons.length === 0, reasons: diaryReasons } }
}

/* ---------- diary (rows 425, 528–555; M8-30) ---------- */
export const DIARY_MIN_MS = 24 * HOUR
export const DIARY_TARGET_MS = 72 * HOUR
export type DiaryEventType = 'VOID' | 'FLUID' | 'LEAK' | 'SLEEP_START' | 'SLEEP_END'

export function diaryProgress(startedAt: Date, now: Date) {
  const elapsedMs = Math.max(0, now.getTime() - startedAt.getTime())
  return {
    elapsedMs,
    minimumReached: elapsedMs >= DIARY_MIN_MS,
    targetReached: elapsedMs >= DIARY_TARGET_MS,
    remainingToMinimumMs: Math.max(0, DIARY_MIN_MS - elapsedMs),
  }
}

/** Time alone never completes a diary; no invented numeric adequacy threshold beyond "not empty / not a single event". */
export function canSubmitDiary(d: { startedAt: Date; now: Date; eventCount: number; coverageConfirmed: boolean }) {
  const reasons: string[] = []
  if (!diaryProgress(d.startedAt, d.now).minimumReached) reasons.push('MINIMUM_24H_NOT_REACHED')
  if (d.eventCount === 0) reasons.push('NO_EVENTS_RECORDED')
  else if (d.eventCount === 1) reasons.push('SINGLE_EVENT_ONLY')
  if (!d.coverageConfirmed) reasons.push('COVERAGE_NOT_REVIEWED')
  return { ok: reasons.length === 0, reasons }
}

export interface DiaryEventView {
  id: string; type: DiaryEventType; occurredAt: Date | null; enteredAt: Date
  volumeMl: number | null; volumeStatus: 'MEASURED' | 'NOT_MEASURED' | 'UNKNOWN' | null
  leakLinked: boolean; linkedEventId: string | null; retrospective: boolean
}
/** Descriptive technical summary (row 552). Missing values are counted, never turned into zero. */
export function summarizeDiary(events: DiaryEventView[]) {
  const voids = events.filter((e) => e.type === 'VOID')
  const measured = voids.filter((e) => e.volumeStatus === 'MEASURED' && e.volumeMl !== null)
  const leaks = events.filter((e) => e.type === 'LEAK')
  const linked = new Set(leaks.map((l) => l.linkedEventId).filter(Boolean))
  return {
    voids: voids.length,
    fluids: events.filter((e) => e.type === 'FLUID').length,
    // a leak reported on the void form AND as its own linked event is one leak
    leaks: leaks.length + voids.filter((v) => v.leakLinked && !linked.has(v.id)).length,
    sleepStarts: events.filter((e) => e.type === 'SLEEP_START').length,
    sleepEnds: events.filter((e) => e.type === 'SLEEP_END').length,
    measuredVoids: measured.length,
    unmeasuredVoids: voids.length - measured.length,
    measuredVolumesMl: measured.map((e) => e.volumeMl!),
    unknownTimes: events.filter((e) => e.occurredAt === null).length,
    retrospective: events.filter((e) => e.retrospective).length,
  }
}

/** M8-31: raw totals over different durations are never compared; no delta is produced at all. */
export function comparability(baselineMs: number | null, finalMs: number | null) {
  if (baselineMs === null || finalMs === null) return { comparable: false, reason: 'MISSING_RECORD' as const }
  const bucket = (ms: number) => Math.floor(ms / DAY)
  return bucket(baselineMs) === bucket(finalMs)
    ? { comparable: true, reason: null }
    : { comparable: false, reason: 'DIFFERENT_DURATION' as const }
}

/* ---------- plan authoring (rows 563–568) ---------- */
export interface PlanDraft {
  type: PlanType; startMinutes: number | null; targetMinutes: number | null; incrementMinutes: number | null
  minStepDays: number | null; steps: number[]; reviewDueAt: Date | null; effectiveAt: Date | null
}
/** Editable template values for the clinician form. Never used as a default on the server. */
export const B_TEMPLATE = { targetMinutes: 180, incrementMinutes: 15, minStepDays: 7 } as const

export function previewSteps(start: number, target: number, increment: number): number[] {
  if (![start, target, increment].every((n) => Number.isInteger(n) && n > 0) || target < start) return []
  const steps = [start]
  while (steps.at(-1)! + increment <= target) steps.push(steps.at(-1)! + increment)
  return steps
}
export function validatePlan(p: PlanDraft): string[] {
  const e: string[] = []
  if (!p.effectiveAt) e.push('EFFECTIVE_AT_REQUIRED')
  if (!p.reviewDueAt) e.push('REVIEW_DUE_REQUIRED')
  if (p.type === 'C_EXTEND_PREPARATION') return e
  if (!p.startMinutes || p.startMinutes <= 0) e.push('START_INTERVAL_REQUIRED')
  if (p.type === 'A_FIXED' && p.steps.length > 1) e.push('FIXED_PLAN_HAS_STEPS')
  if (p.type === 'B_CONDITIONAL') {
    if (!p.targetMinutes) e.push('TARGET_REQUIRED')
    if (!p.incrementMinutes) e.push('INCREMENT_REQUIRED')
    if (!p.minStepDays || p.minStepDays < 1) e.push('MIN_STEP_DAYS_REQUIRED')
    if (p.steps.length < 2) e.push('APPROVED_STEPS_REQUIRED')
    if (p.steps[0] !== p.startMinutes) e.push('FIRST_STEP_MUST_EQUAL_START')
    if (p.steps.some((s, i) => i > 0 && s <= p.steps[i - 1]!)) e.push('STEPS_NOT_INCREASING')
    if (p.targetMinutes && p.steps.some((s) => s > p.targetMinutes!)) e.push('STEP_ABOVE_TARGET')
  }
  return e
}

/* ---------- conditional progression (row 598, M5-23) ---------- */
export type Q1 = 'YES' | 'PARTLY' | 'NO' | 'UNSURE' | null
export type Q23 = 'YES' | 'NO' | 'UNSURE' | null
export interface StepCheckInput {
  planType: PlanType; planState: PlanState; stepStartedAt: Date | null; minStepDays: number | null; now: Date
  openHolds: number; nextStepApproved: boolean; answers: { q1: Q1; q2: Q23; q3: Q23 }
}
export function evaluateStepCheck(i: StepCheckInput) {
  const r: string[] = []
  if (i.planType !== 'B_CONDITIONAL') r.push('NOT_CONDITIONAL_PLAN')
  if (i.planState !== 'ACTIVE') r.push('PLAN_NOT_ACTIVE')
  if (i.openHolds > 0) r.push('SAFETY_HOLD')
  if (!i.nextStepApproved) r.push('NO_APPROVED_NEXT_STEP')
  // actual time since this step was activated, not calendar days
  if (!i.stepStartedAt || !i.minStepDays || i.now.getTime() - i.stepStartedAt.getTime() < i.minStepDays * DAY) r.push('STEP_DURATION_NOT_REACHED')
  const { q1, q2, q3 } = i.answers
  if (q1 === null || q2 === null || q3 === null) r.push('ANSWERS_INCOMPLETE')
  else if (!(q1 === 'YES' && q2 === 'NO' && q3 === 'NO')) r.push('ANSWERS_DO_NOT_ALLOW_PROGRESSION')
  // q3 = YES routes to help; it is never interpreted by the app
  return { eligible: r.length === 0, reasons: r, offerHelp: q3 === 'YES' || q3 === 'UNSURE' || q2 === 'YES' }
}

/* ---------- M5 reporting windows (M5-20, M5-22) ---------- */
export function localDate(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}
const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY)
/** Application day 1 is the local date on which real-life application actually started. (Program day 22 in the example.) */
export function applicationDay(startedAt: Date, now: Date, timeZone: string) {
  return dayNumber(localDate(now, timeZone)) - dayNumber(localDate(startedAt, timeZone)) + 1
}
/** Days 1–14 daily (example 22–35); day 15 (36) first weekly for days 8–14 (29–35), then every 7 days. Never both. */
export function summaryDue(day: number): { kind: 'DAILY'; day: number } | { kind: 'WEEKLY'; from: number; to: number } | null {
  if (day >= 1 && day <= 14) return { kind: 'DAILY', day }
  if (day >= 15 && (day - 15) % 7 === 0) return { kind: 'WEEKLY', from: day - 7, to: day - 1 }
  return null
}

/* ---------- M6 decisions (M6-24; M6 Clinical Master v1.1 Ek A, M6-BR-005/010/021) ---------- */
export type PlanChange = 'PROGRESS' | 'ADJUST' | 'STEP_BACK'
export type PlanDecision = 'CONTINUE_CURRENT_PLAN' | 'PROGRESS_PLAN' | 'ADJUST_PLAN' | 'STEP_BACK_PLAN' | 'TEMPORARY_HOLD' | 'RESUME_PLAN' | 'TERMINATE_PLAN'
/** Names the doctor's own choice; it never suggests one. `stopped` = the patient had no plan running because of a hold or a pause. */
export function planDecision(code: string, change: PlanChange | null, stopped: boolean): PlanDecision | null {
  if (code === 'UPDATE') return change ? `${change}_PLAN` : null
  if (code === 'CONTINUE') return stopped ? 'RESUME_PLAN' : 'CONTINUE_CURRENT_PLAN'
  return code === 'CLINICAL_HOLD' ? 'TEMPORARY_HOLD' : code === 'TERMINATE' ? 'TERMINATE_PLAN' : null
}
export type PlanFields = Pick<PlanDraft, 'type' | 'startMinutes' | 'targetMinutes' | 'incrementMinutes' | 'minStepDays' | 'steps'> & { daytimeWindow: string | null; rules: string; preparation: string | null }
/** A new review date alone is not a clinical change (M6-BR-021). */
export function samePlanFields(a: PlanFields, b: PlanFields) {
  const key = (p: PlanFields) => JSON.stringify([p.type, p.startMinutes, p.targetMinutes, p.incrementMinutes, p.minStepDays, p.type === 'B_CONDITIONAL' ? p.steps : [], p.daytimeWindow || null, p.rules, p.preparation || null])
  return key(a) === key(b)
}

/* ---------- M7 orders (rows 2440, M7-26..29) ---------- */
export interface OrderDraft {
  component: SupportComponent; mode: 'OBSERVE_ONLY' | 'MODIFY' | 'EXERCISE'; purpose: string; instruction: string
  startAt: Date | null; reviewAt: Date | null; pfmVerified: boolean
  caffeine?: { targetSymptom: string; limitedVariableBenefit: boolean; clinicianAttribution: boolean }
}
export function validateOrder(o: OrderDraft): string[] {
  const e: string[] = []
  if (!o.purpose.trim()) e.push('PURPOSE_REQUIRED')
  if (!o.instruction.trim()) e.push('INSTRUCTION_REQUIRED')
  if (!o.startAt) e.push('START_REQUIRED')
  if (!o.reviewAt) e.push('REVIEW_REQUIRED')
  if (o.component === 'PFM') {
    if (o.mode !== 'EXERCISE') e.push('PFM_MODE_INVALID')
    if (!o.pfmVerified) e.push('PFM_CLINICAL_VERIFICATION_REQUIRED')
  } else if (o.mode === 'EXERCISE') e.push('MODE_INVALID')
  if (o.component === 'CAFFEINE' && o.mode === 'MODIFY') {
    if (!o.caffeine?.targetSymptom.trim()) e.push('CAFFEINE_TARGET_SYMPTOM_REQUIRED')
    if (!o.caffeine?.limitedVariableBenefit) e.push('CAFFEINE_LIMITED_BENEFIT_REQUIRED')
    if (!o.caffeine?.clinicianAttribution) e.push('CAFFEINE_ATTRIBUTION_REQUIRED')
  }
  return e
}

/* ---------- M4 rehearsal ---------- */
export const DISTRACTION_CARDS = [
  'Nesneye odaklanma', 'Bir sesi fark etme', 'Kış meyveleri', 'Yaz meyveleri', 'Ülke ve başkent',
  'Hayvan isimleri', 'Yemek tarifi', 'Aynı harfle başlayan isimler', 'Kısa sayma', 'Tanıdık bir ezgi',
] as const
export const ADJUNCTS = ['ADJ_SIT', 'ADJ_TOES', 'ADJ_HEEL', 'ADJ_CROSS'] as const
export const RESEARCH_ADJUNCTS = ['ADJ_NOSE', 'ADJ_EARLOBE', 'ADJ_IMAGERY'] as const // M4 v1.1: patient access closed
export type SkillCode = 'PFM_CONTRACTION' | (typeof ADJUNCTS)[number]

export interface SimAnswer { node: string; choice: number; adjunct?: string | null }
const SIM_ORDER = Array.from({ length: 13 }, (_, i) => `SIM-A${String(i).padStart(2, '0')}`)
/** Accepted option indices per node, from "Beklenen seçim/kural". */
const SIM_ACCEPT: Record<string, number[]> = {
  'SIM-A00': [0, 1], 'SIM-A01': [1], 'SIM-A02': [0, 1], 'SIM-A03': [1], 'SIM-A05': [0, 1, 2, 3], 'SIM-A06': [0, 1],
  'SIM-A08': [0, 1, 2, 3], 'SIM-A09': [0, 1], 'SIM-A10': [0], 'SIM-A11': [0], 'SIM-A12': [2],
}
/** Accepted options for this patient. A04 and A07 depend only on what the clinician enabled. */
export function simulationAccept(node: string, ctx: { pfmTeachingEnabled: boolean; adjunctsTaught: readonly string[] }): number[] {
  if (node === 'SIM-A04') return ctx.pfmTeachingEnabled ? [0] : [1]
  if (node === 'SIM-A07') return ctx.adjunctsTaught.length === 0 ? [2] : [0, 1, 2]
  return SIM_ACCEPT[node] ?? []
}
export function evaluateSimulation(answers: SimAnswer[], ctx: { pfmTeachingEnabled: boolean; adjunctsTaught: readonly string[] }) {
  const last = new Map(answers.map((a) => [a.node, a]))
  const problems: string[] = []
  for (const node of SIM_ORDER) {
    const a = last.get(node)
    if (!a) { problems.push(`${node}:MISSING`); continue }
    const adjunctOk = node !== 'SIM-A07' || (a.choice === 0 ? !!a.adjunct && ctx.adjunctsTaught.includes(a.adjunct) : ctx.adjunctsTaught.length > 0 || !a.adjunct)
    if (!simulationAccept(node, ctx).includes(a.choice) || !adjunctOk) problems.push(`${node}:UNRESOLVED`)
  }
  // at most one adjunct in a full rehearsal
  if (new Set(answers.map((a) => a.adjunct).filter(Boolean)).size > 1) problems.push('MORE_THAN_ONE_ADJUNCT')
  return { complete: problems.length === 0, problems }
}

/* ---------- closure (rows 3293–3295, M8-32/33) ---------- */
export type FinalPath = 'COMPLETE' | 'OFFER_CONTINUATION' | 'TRANSFER' | 'KEEP_REVIEWING' | 'TERMINATE'
export type SupportDisposition = 'END' | 'CONTINUE_UNDER_CLINIC' | 'TRANSFER'
export interface RetirementChild { kind: string; id: string; disposition: SupportDisposition | null; retired: boolean }
export function closureReady(children: RetirementChild[]) {
  const missing = children.filter((c) => c.disposition === null).map((c) => c.id)
  const pending = children.filter((c) => !c.retired).map((c) => c.id)
  return { ok: missing.length === 0 && pending.length === 0, missing, pending }
}
/** Patient-facing closure code. Signed decision alone is C5, never "closed". */
export function closureCode(path: FinalPath | null, retirementCompleted: boolean): 'C5' | 'C6' | 'C7' | 'C8' | 'C9' | null {
  if (!path || path === 'KEEP_REVIEWING') return null
  if (!retirementCompleted) return 'C5'
  return ({ COMPLETE: 'C6', OFFER_CONTINUATION: 'C7', TRANSFER: 'C8', TERMINATE: 'C9' } as const)[path]
}

/* ---------- doctor queue (DR-05): time only, no risk rank ---------- */
export function dueBucket(dueAt: Date | null, now: Date, timeZone: string): 'TODAY' | 'UPCOMING' | 'OVERDUE' | 'NO_DATE' {
  if (!dueAt) return 'NO_DATE'
  const a = localDate(dueAt, timeZone), b = localDate(now, timeZone)
  return a === b ? 'TODAY' : a < b ? 'OVERDUE' : 'UPCOMING'
}
