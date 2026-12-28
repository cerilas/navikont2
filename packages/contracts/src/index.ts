/** Single registry of governed commands. API routing, runtime validation and OpenAPI are all derived from it. */
import { z } from 'zod'

export const API_PREFIX = '/api/v1'
const id = z.uuid()
const at = z.iso.datetime({ offset: true })
const txt = (max = 2000) => z.string().trim().min(1).max(max)
const opt = (max = 2000) => z.string().trim().max(max).nullish()

export const planBody = z.strictObject({
  type: z.enum(['A_FIXED', 'B_CONDITIONAL', 'C_EXTEND_PREPARATION']),
  startMinutes: z.int().positive().nullish(), targetMinutes: z.int().positive().nullish(), incrementMinutes: z.int().positive().nullish(), minStepDays: z.int().positive().nullish(),
  steps: z.array(z.int().positive()).max(60).default([]), daytimeWindow: opt(200), rules: z.string().max(2000).default(''), preparation: opt(),
  effectiveAt: at, reviewDueAt: at, transitionPolicy: z.enum(['KEEP_OLD_UNTIL_ACTIVATION', 'SUSPEND_OLD']).default('KEEP_OLD_UNTIL_ACTIVATION'),
})
export const diaryDetail = z.strictObject({
  occurredAt: at.nullish(), timeStatus: z.enum(['EXACT', 'APPROXIMATE', 'UNKNOWN']), retrospective: z.boolean().default(false),
  volumeStatus: z.enum(['MEASURED', 'NOT_MEASURED', 'UNKNOWN']).nullish(), volumeMl: z.int().min(0).max(5000).nullish(), notMeasuredReason: opt(300), sensation: opt(100), leakLinked: z.boolean().default(false),
  fluidAmountMl: z.int().min(0).max(5000).nullish(), fluidSource: z.enum(['MEASURED', 'CONTAINER', 'PACKAGING', 'APPROXIMATE', 'UNKNOWN']).nullish(), fluidType: opt(100),
  leakUrgency: z.enum(['YES', 'NO', 'DONT_REMEMBER']).nullish(), leakAmount: opt(100), leakContext: opt(300), linkedEventId: id.nullish(), firstMorningVoid: z.boolean().nullish(),
})
export type DiaryDetail = z.infer<typeof diaryDetail>

type Role = 'PATIENT' | 'CLINICIAN' | 'ADMIN'
export interface CommandDef { method: 'POST'; path: string; roles: Role[]; body: z.ZodType; signs?: boolean; summary: string }
const c = <T extends z.ZodType>(roles: Role | Role[], path: string, summary: string, body: T, signs = false) => ({ method: 'POST' as const, path, roles: ([] as Role[]).concat(roles), body, signs, summary })
const E = '/episodes/:episodeId'
const supportState = z.enum(['ACTIVE', 'PATIENT_PAUSED', 'CLINICAL_HOLD', 'ENDED'])
const skill = z.enum(['PFM_CONTRACTION', 'ADJ_SIT', 'ADJ_TOES', 'ADJ_HEEL', 'ADJ_CROSS'])

export const commands = {
  // patient
  setPreference: c('PATIENT', `${E}/preferences`, 'Accept or decline participation (CMD-02)', z.strictObject({ choice: z.enum(['ACCEPT', 'DECLINE']) })),
  declareSafety: c('PATIENT', `${E}/safety-declarations`, 'Report a concern; opens a protective hold (CMD-03)', z.strictObject({ text: txt(), occurredAt: at.nullish() })),
  createRequest: c('PATIENT', `${E}/requests`, 'Clinical/technical/plan/correction/pause/withdraw request (CMD-12/13/28)', z.strictObject({ kind: z.enum(['CLINICAL', 'TECHNICAL', 'PLAN_QUESTION', 'CORRECTION', 'PAUSE', 'WITHDRAW']), text: txt(), occurredAt: at.nullish() })),
  recordExposure: c('PATIENT', `${E}/content-exposures`, 'Content viewed; not clinical acceptance (CMD-05)', z.strictObject({ contentKey: txt(60), modality: z.enum(['TEXT', 'AUDIO', 'VIDEO']).default('TEXT'), contentVersion: z.int().positive().optional() })),
  answerUnderstanding: c('PATIENT', `${E}/understanding-responses`, 'Answer an understanding item (CMD-06)', z.strictObject({ itemId: txt(30), selectedIndex: z.int().min(0).max(9) })),
  submitSimulation: c('PATIENT', `${E}/simulation-runs`, 'M4 rehearsal sequence', z.strictObject({ answers: z.array(z.strictObject({ node: z.string().regex(/^SIM-A(0\d|1[0-2])$/), choice: z.int().min(0).max(9), adjunct: z.string().nullish() })).min(1).max(60) })),
  startDiary: c('PATIENT', `${E}/diary-sessions`, 'Start or resume the diary for a purpose', z.strictObject({ purpose: z.enum(['BASELINE', 'FINAL', 'DEMO']) })),
  addDiaryEvent: c('PATIENT', `${E}/diary-sessions/:sessionId/events`, 'Record an actual event', z.strictObject({ clientEventId: txt(80), type: z.enum(['VOID', 'FLUID', 'LEAK', 'SLEEP_START', 'SLEEP_END']), detail: diaryDetail })),
  reviseDiaryEvent: c('PATIENT', `${E}/diary-events/:eventId/revisions`, 'Append a correction; original is kept', z.strictObject({ detail: diaryDetail, reason: opt(300), removed: z.boolean().default(false) })),
  submitDiary: c('PATIENT', `${E}/diary-sessions/:sessionId/submit`, 'Submit to clinician review', z.strictObject({ coverageConfirmed: z.boolean() })),
  setReminder: c('PATIENT', `${E}/notification-preferences`, 'Optional reminder, default off', z.strictObject({ kind: z.enum(['DIARY', 'PFM', 'FLUID', 'CAFFEINE']), enabled: z.boolean(), localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullish(), devicePermission: z.enum(['GRANTED', 'DENIED', 'UNKNOWN']) })),
  startApplication: c('PATIENT', `${E}/application-start`, 'Start real-life application of the active plan', z.strictObject({})),
  recordSummary: c('PATIENT', `${E}/application-summaries`, 'Neutral daily/weekly summary', z.strictObject({ planApplied: z.enum(['YES', 'PARTLY', 'NO', 'UNSURE']).nullish(), urgency: z.enum(['YES', 'NO', 'UNSURE']).nullish(), skillUse: z.enum(['USED', 'COULD_NOT_USE', 'DID_NOT_USE', 'UNSURE']).nullish(), difficulty: opt(), independentUse: opt(300) })),
  recordSelectedEvent: c('PATIENT', `${E}/selected-events`, 'Optional event, recorded at a safe time', z.strictObject({ occurredAt: at.nullish(), context: opt(300), skillUse: opt(100), sensationCourse: opt(100), note: opt() })),
  checkStep: c('PATIENT', `${E}/plan-step-checks`, 'Three-question check for a pre-approved step (row 598)', z.strictObject({ q1: z.enum(['YES', 'PARTLY', 'NO', 'UNSURE']).nullish(), q2: z.enum(['YES', 'NO', 'UNSURE']).nullish(), q3: z.enum(['YES', 'NO', 'UNSURE']).nullish() })),
  activateStep: c('PATIENT', `${E}/step-activations`, 'Patient chooses the offered pre-approved step', z.strictObject({ checkId: id })),
  pauseSupport: c('PATIENT', `${E}/orders/:orderId/pause`, 'Patient break for one support', z.strictObject({ reason: txt(500) })),
  recordOrderEntry: c('PATIENT', `${E}/orders/:orderId/records`, 'Record only the assigned area', z.strictObject({ occurredAt: at.nullish(), entry: txt(500), amount: opt(100) })),
  answerMeasurement: c('PATIENT', `${E}/measurements/:measurementId/responses`, 'Answer an assigned approved instrument', z.strictObject({ responses: z.record(z.string(), z.union([z.string(), z.number()])) })),
  setContinuationPreference: c('PATIENT', `${E}/continuation-preference`, 'Neutral preference; activates nothing (CMD-26)', z.strictObject({ preference: z.enum(['INTERESTED', 'LATER', 'DECLINED']) })),
  // clinician
  createEpisode: c('CLINICIAN', '/program-episodes', 'Create an episode with Nokta 0 pending (API-01)', z.strictObject({ patientId: id, timezone: txt(60) }), true),
  decideEligibility: c('CLINICIAN', `${E}/eligibility-decisions`, 'Nokta 0 signed decision (DR-00)', z.strictObject({
    protocolVersionId: id, identityConfirmed: z.boolean(), complaint: txt(), history: txt(), medications: txt(), findings: txt(),
    flags: z.array(z.strictObject({ itemId: id, answer: z.enum(['PRESENT', 'ABSENT', 'NOT_ASSESSED']) })), decision: z.enum(['ELIGIBLE', 'MORE_EVALUATION', 'NOT_ELIGIBLE']), rationale: txt(), nextStep: txt() }), true),
  disposeHold: c('CLINICIAN', `${E}/holds/:holdId/dispositions`, 'Signed safety disposition (CMD-04)', z.strictObject({ action: z.enum(['CLEAR', 'CONTINUE_HOLD', 'REFER']), rationale: txt(), patientMessage: txt() }), true),
  startReview: c('CLINICIAN', `${E}/checkpoints/:checkpointId/start`, 'Start clinical review (CMD-18)', z.strictObject({})),
  rescheduleReview: c('CLINICIAN', `${E}/checkpoints/:checkpointId/reschedule`, 'Reschedule with reason (CMD-20)', z.strictObject({ dueAt: at, reason: txt(500) })),
  draftDecision: c('CLINICIAN', `${E}/checkpoints/:checkpointId/decisions`, 'Save decision draft (CMD-14)', z.strictObject({
    code: z.enum(['PUBLISH_PLAN', 'REQUEST_EXPLANATION', 'EXTEND_DIARY', 'REPEAT_DIARY', 'CONTINUE', 'UPDATE', 'MORE_EVALUATION', 'CLINICAL_HOLD', 'COMPLETE', 'OFFER_CONTINUATION', 'TRANSFER', 'KEEP_REVIEWING', 'TERMINATE']),
    rationale: txt(), patientMessage: txt(), d4: opt(), plan: planBody.nullish(), planChange: z.enum(['PROGRESS', 'ADJUST', 'STEP_BACK']).nullish(), nextReviewAt: at.nullish(), currentInstruction: opt() })),
  publishDecision: c('CLINICIAN', `${E}/decisions/:decisionId/publish`, 'Approve and publish; retry-safe (DR-06)', z.strictObject({ expectedVersion: z.int() }), true),
  setSkillPermission: c('CLINICIAN', `${E}/skill-permissions`, 'Teach / verify / real-use are independent', z.strictObject({ skill, level: z.enum(['TEACH', 'CLINICALLY_VERIFIED', 'REAL_USE']), granted: z.boolean() }), true),
  signOrder: c('CLINICIAN', `${E}/orders`, 'Assign one independent M7 support (CMD-08)', z.strictObject({
    component: z.enum(['PFM', 'FLUID', 'CAFFEINE']), mode: z.enum(['OBSERVE_ONLY', 'MODIFY', 'EXERCISE']), purpose: txt(), instruction: txt(), startAt: at, reviewAt: at,
    caffeine: z.strictObject({ targetSymptom: z.string().trim().max(300), limitedVariableBenefit: z.boolean(), clinicianAttribution: z.boolean() }).nullish() }), true),
  changeOrder: c('CLINICIAN', `${E}/orders/:orderId/state`, 'Resume/hold/end one support only', z.strictObject({ state: supportState, reason: txt(500) }), true),
  assignFinal: c('CLINICIAN', `${E}/final-assessments`, 'Assign M8 final diary and approved instruments', z.strictObject({ measurementDefinitionIds: z.array(id).default([]), dueAt: at }), true),
  retireEpisode: c('CLINICIAN', `${E}/retirement-transactions`, 'Atomic closure after signed decision (CMD-24)', z.strictObject({ expectedVersion: z.int(), supports: z.array(z.strictObject({ orderId: id, disposition: z.enum(['END', 'CONTINUE_UNDER_CLINIC', 'TRANSFER']) })).default([]) }), true),
  resolveRequest: c('CLINICIAN', `${E}/requests/:requestId/resolution`, 'Record the action taken', z.strictObject({ resolution: txt() })),
  // admin: organisational and technical authority only
  createSite: c('ADMIN', '/admin/sites', 'Create site', z.strictObject({ name: txt(200) })),
  grantRole: c('ADMIN', '/admin/roles', 'Grant a scoped role', z.strictObject({ subject: txt(200), displayName: txt(200), role: z.enum(['PATIENT', 'CLINICIAN', 'ADMIN']), siteId: id.nullish(), recordRef: opt(80) })),
  issueInvite: c('ADMIN', '/admin/patients/:userId/invites', 'Issue a one-time access card to a patient; replaces an open one', z.strictObject({ phone: txt(30) })),
  revokeRole: c('ADMIN', '/admin/roles/:roleId/revoke', 'Revoke a role and its sessions', z.strictObject({ reason: txt(500) })),
  setCredential: c('ADMIN', '/admin/credentials', 'Record clinician credential status', z.strictObject({ userId: id, status: z.enum(['VERIFIED', 'SUSPENDED', 'REVOKED']), validUntil: at })),
  approveContent: c('ADMIN', '/admin/content-versions/:contentId/approve', 'Approve an unblocked draft', z.strictObject({ note: txt(500), expectedSha256: z.string().regex(/^[a-f0-9]{64}$/).optional() })),
  publishContent: c('ADMIN', '/admin/content-versions/:contentId/publish', 'Publish approved version to this environment', z.strictObject({ environment: z.enum(['local', 'test', 'staging', 'production']) })),
  setFeature: c('ADMIN', '/admin/feature-config', 'Toggle an in-scope feature', z.strictObject({ code: txt(60), enabled: z.boolean() })),
  recordRelease: c('ADMIN', '/admin/releases', 'Record a release candidate manifest', z.strictObject({ buildId: txt(100) })),
} satisfies Record<string, CommandDef>

export type CommandName = keyof typeof commands
export type Body<N extends CommandName> = z.infer<(typeof commands)[N]['body']>

export const queries = [
  { path: '/me', roles: ['PATIENT', 'CLINICIAN', 'ADMIN'], summary: 'Current actor, role, tenant' },
  { path: '/me/episode', roles: ['PATIENT'], summary: 'Own current episode id' },
  { path: '/episodes/:episodeId/patient-view', roles: ['PATIENT'], summary: 'Authoritative patient state and allowed actions' },
  { path: '/episodes/:episodeId/content/:contentKey', roles: ['PATIENT'], summary: 'Published content only; gate-checked' },
  { path: '/episodes/:episodeId/content/:contentKey/podcast', roles: ['PATIENT'], summary: 'Same-origin public WAV path or signed private HTTPS URL, version and SHA-256 for the active lesson; gate-checked' },
  { path: '/episodes/:episodeId/simulation', roles: ['PATIENT'], summary: 'M4 rehearsal nodes with the options accepted for this patient' },
  { path: '/clinician/queue', roles: ['CLINICIAN'], summary: 'Checkpoint queue; time information only' },
  { path: '/clinician/patients', roles: ['CLINICIAN'], summary: 'Own patients' },
  { path: '/clinician/episodes/:episodeId', roles: ['CLINICIAN'], summary: 'Patient file with source records' },
  { path: '/admin/overview', roles: ['ADMIN'], summary: 'Sites, users, credentials, features, releases (no clinical data)' },
  { path: '/admin/content', roles: ['ADMIN'], summary: 'Content versions and blockers' },
  { path: '/admin/audit', roles: ['ADMIN'], summary: 'Minimal audit trail' },
] as const
