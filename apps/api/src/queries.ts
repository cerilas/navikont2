import { many, one, type Tx } from '@navikont/db'
import { applicationDay, comparability, diaryProgress, dueBucket, moduleCompletion, summarizeDiary, summaryDue, B_TEMPLATE, type PlanDecision } from '@navikont/clinical-domain'
import { ApiError, PLAN_TEACHBACK, activateDuePlan, applicationPeriods, audit, bump, loadState, requireEpisode, requireGate, type Actor, type PlanRow, type State } from './engine.ts'
import { currentStep, requireContent, sessionEvents, toView } from './patient.ts'
import { releaseBlockers } from './admin.ts'
import { lessonPodcast, publicPodcastPath, type PodcastSigner } from './podcasts.ts'

/** Exact patient copy of the seven plan-status branches, "Kaynak Ekran Metinleri" row 1989. */
const PLAN_STATUS = {
  ACTIVE: ['Güncel planınız', 'Şu anda geçerli olarak gösterilen planınızı uygulayın.'],
  PENDING_CONTINUE: ['Yeni planınız henüz başlamadı', 'Yeni planınızın tüm başlangıç koşulları tamamlanana kadar yalnız şu anda geçerli olarak gösterilen önceki planınızı uygulayın.'],
  PENDING_SUSPENDED: ['Yeni planınızın başlamasını bekliyorsunuz', 'Önceki planınızı uygulamayın. Yeni planınızı, başlangıç zamanı ve gerekli adımlar tamamlanıp uygulamada geçerli olarak gösterildiğinde uygulayın.'],
  TEACHBACK: ['Yeni planınız için kısa anlama kontrolü gerekiyor', 'Kontrolü tamamlayın; yeni planın başlaması ayrıca başlangıç zamanı ve diğer koşullara bağlıdır.'],
  HOLD: ['Şu anda uygulanacak aktif bir planınız yok', 'Planınız doktorunuz tarafından geçici olarak bekletildi.'],
  TERMINATED: ['Bu plan artık geçerli değil', 'Sonlandırılan planı yeni bir uygulama döneminde kullanmayın. Doktorunuzun belirttiği sonraki bakım yolunu izleyin.'],
} as const
type PlanStatus = keyof typeof PLAN_STATUS

/**
 * Exact patient copy of the seven decision branches. CONTINUE and PROGRESS follow the November rows 1964–1971;
 * the other five exist only in the M6 Digital Pack v1.1 §4.3 (NAV-M6-PAT-SCR-003-C…G) and are taken from there unchanged.
 */
const PLAN_DECISION: Record<PlanDecision, { title: string; text: string[] }> = {
  CONTINUE_CURRENT_PLAN: { title: 'Planınız aynı şekilde devam edecek', text: ['Doktorunuz uygulama döneminizi ve güncel planınızı değerlendirdi. Mevcut planınızın klinik alanlarında değişiklik yapılmadan devam etmesine karar verildi.', 'Planın aynı kalması, değerlendirme yapılmadığı anlamına gelmez. Doktorunuz mevcut planınızı gözden geçirerek devamının uygun olduğuna karar verdi.'] },
  PROGRESS_PLAN: { title: 'Planınız doktorunuz tarafından güncellendi', text: ['Doktorunuz değerlendirme sonrasında planınızda kontrollü bir değişiklik yaptı. Mesane eğitiminde ilerleme, uygun olduğunda işeme aralığının kademeli olarak uzatılmasını içerebilir. Sizin planınızda hangi alanların değişeceğine doktorunuz kişisel klinik değerlendirmenize göre karar verir.', 'Yeni planınızın başlangıç ve geçerlilik bilgilerini bu ekranda kontrol edin. Yeni planı uygulamaya başlamanız, belirtilen zamanın gelmesine ve gerekli adımların tamamlanmasına bağlıdır.', 'Bu değişiklik bir başarı seviyesi veya puan değildir. Plan değerlerinizi kendi başınıza artırmayın veya azaltmayın.'] },
  ADJUST_PLAN: { title: 'Planınız kişisel koşullarınıza göre güncellendi', text: ['Doktorunuz planınızın klinik değerlendirmeniz ve kişisel uygulama koşullarınızla daha iyi uyum sağlaması için bir veya daha fazla alanı yeniden düzenledi.', 'Bu değişiklik planın daha ileri veya daha düşük bir seviyeye getirildiği anlamına gelmez.'] },
  STEP_BACK_PLAN: { title: 'Planınız daha uygulanabilir olacak şekilde yeniden düzenlendi', text: ['Doktorunuz, paylaştığınız deneyimleri ve klinik bilgileri değerlendirerek planınızın yükünü veya uygulama biçimini yeniden düzenledi.', 'Bir planın yeniden düzenlenmesi başarısız olduğunuz veya yeterince çaba göstermediğiniz anlamına gelmez. Yaşadığınız güçlükler, size uygun bir plan oluşturulması için önemli bilgilerdir.'] },
  TEMPORARY_HOLD: { title: 'Planınız geçici olarak bekletildi', text: ['Doktorunuz yeni bir değerlendirme tamamlanana kadar mevcut planınızı geçici olarak durdurdu.', 'Bu süre içinde askıdaki planı uygulamayın. Değerlendirme tamamlandığında hangi planla ve ne zaman devam edeceğiniz ayrıca bildirilecektir.'] },
  RESUME_PLAN: { title: 'Planınıza yeniden başlayabilirsiniz', text: ['Doktorunuz klinik değerlendirmeyi tamamladı ve ekranda gösterilen güncel planla yeniden başlamanıza karar verdi.', 'Daha önce kullandığınız plan yerine yalnızca bu ekranda güncel olarak gösterilen planı uygulayın.'] },
  TERMINATE_PLAN: { title: 'Bu plan doktorunuz tarafından sonlandırıldı', text: ['Doktorunuz mevcut planın artık uygulanmamasına karar verdi.', 'Sonlandırılan planı yeniden uygulamayın. Planın sonlandırılması kişisel başarısızlık anlamına gelmez.'] },
}

/** Most protective state first. Unknown combinations return null, never ACTIVE. */
export function planStatus(s: State): PlanStatus | null {
  if (!s.plans.length) return null
  if (s.episode.state === 'CLOSED' || s.episode.state === 'CLOSURE_PENDING') return 'TERMINATED'
  if (s.holds.length || s.episode.state === 'PAUSED') return 'HOLD'
  if (s.pending) return s.active ? 'PENDING_CONTINUE' : 'PENDING_SUSPENDED'
  if (s.active) return 'ACTIVE'
  return s.suspended ? 'HOLD' : null
}
const planFor = (p: PlanRow, steps: any[]) => ({
  id: p.id, version: p.version, type: p.type, state: p.state, startMinutes: p.start_minutes, targetMinutes: p.target_minutes, daytimeWindow: p.daytime_window, rules: p.rules, preparation: p.preparation,
  effectiveAt: p.effective_at, reviewDueAt: p.review_due_at, approvedBy: p.approved_by_name, approvedAt: p.approved_at, activatedAt: p.activated_at, stepCount: steps.length,
})
const planSteps = (tx: Tx, id: string) => many(tx, 'SELECT position, interval_minutes FROM plan_steps WHERE plan_id=$1 ORDER BY position', [id])

/** The single next thing the patient may do now, or an honest waiting state. */
function nextAction(s: State, x: { appDue: ReturnType<typeof summaryDue>; summaryDone: boolean; finalOpen: boolean }): string {
  const { gates: g, input: i } = s, c = moduleCompletion(i)
  if (g.block === 'AWAITING_ACCEPTANCE') return s.episode.declined_at ? 'DECLINED' : 'ACCEPT_PARTICIPATION'
  if (g.block) return g.block
  if (!c.m1.ok) return 'M1'
  if (x.finalOpen) return 'FINAL_DIARY'
  if (!s.active && !s.pending && !s.suspended) {
    if (!c.m2prep.ok) return 'M2_PREPARATION'
    if (!i.baselineSubmitted) return 'BASELINE_DIARY'
    return i.baselineDataRequested ? 'BASELINE_DATA_REQUESTED' : 'WAITING_FIRST_REVIEW'
  }
  if (s.pending?.requires_teachback) return 'PLAN_TEACHBACK'
  if (!c.m3.ok) return 'M3'
  if (g.modules.M4.open && !c.m4.ok) return 'M4'
  if (!g.modules.M5.open) return 'WAITING'
  if (!s.episode.application_started_at) return 'START_APPLICATION'
  if (x.appDue && !x.summaryDone) return x.appDue.kind === 'DAILY' ? 'DAILY_SUMMARY' : 'WEEKLY_SUMMARY'
  return 'NONE'
}

export async function patientView(tx: Tx, actor: Actor, episodeId: string, now: Date) {
  const e = await requireEpisode(tx, actor, episodeId, true)
  const activated = await activateDuePlan(tx, episodeId, now)
  if (activated) await bump(tx, episodeId)
  const s = await loadState(tx, episodeId)
  const q = (sql: string) => many(tx, sql, [episodeId])
  const status = planStatus(s)
  // teach-back is shown together with the transition branch, it does not replace it
  const answered = s.pending?.requires_teachback ? await many(tx, 'SELECT DISTINCT ON (item_id) item_id, is_correct FROM understanding_responses WHERE episode_id=$1 AND plan_version_id=$2 ORDER BY item_id, seq DESC', [episodeId, s.pending.id]) : []
  const teachbackItems = s.pending?.requires_teachback ? PLAN_TEACHBACK.filter((id) => !answered.some((a) => a.item_id === id && a.is_correct)) : []
  const showCurrent = status === 'ACTIVE' || status === 'PENDING_CONTINUE'
  const step = showCurrent && s.active ? await currentStep(tx, s.active.id) : null
  const branch = (b: PlanStatus | null) => (b ? { code: b, title: PLAN_STATUS[b][0], text: PLAN_STATUS[b][1] } : null)

  const sessions = await q(`SELECT s.*, b.submitted_at, b.recorded_ms, b.target_reached FROM diary_sessions s LEFT JOIN diary_submissions b ON b.session_id=s.id WHERE s.episode_id=$1 AND s.status<>'VOIDED' ORDER BY s.started_at DESC`)
  const diaries = await Promise.all(sessions.map(async (d) => {
    const events = await sessionEvents(tx, d.id)
    return { id: d.id, purpose: d.purpose, status: d.status, startedAt: d.started_at, timezone: d.timezone, ...diaryProgress(d.started_at, d.submitted_at ?? now), submittedAt: d.submitted_at, recordedMs: d.recorded_ms, summary: summarizeDiary(events.filter((x) => !x.removed).map(toView)), events: events.filter((x) => !x.removed) }
  }))
  const day = s.episode.application_started_at ? applicationDay(s.episode.application_started_at, now, s.episode.timezone) : null
  const due = day && s.gates.modules.M5.open ? summaryDue(day) : null
  const done = due ? !!(await one(tx, 'SELECT 1 FROM application_summaries WHERE episode_id=$1 AND kind=$2 AND from_day=$3', [episodeId, due.kind, due.kind === 'DAILY' ? due.day : due.from])) : false
  const decisions = await q(`SELECT d.id, d.code, d.plan_decision, d.patient_message, d.published_at, d.payload->>'currentInstruction' AS current_instruction, u.display_name AS doctor, n.text AS d4 FROM clinical_decisions d JOIN users u ON u.id=d.authored_by LEFT JOIN clinician_notes_d4 n ON n.decision_id=d.id AND n.released_at IS NOT NULL WHERE d.episode_id=$1 AND d.status='PUBLISHED' ORDER BY d.published_at DESC`)
  const closed = e.state === 'CLOSED'
  const holdMessage = s.holds.length ? await one(tx, 'SELECT patient_message, signed_at FROM safety_dispositions WHERE hold_id = ANY($1) ORDER BY signed_at DESC LIMIT 1', [s.holds.map((h) => h.id)]) : null
  const permitted = new Set(s.permissions.filter((p) => p.level === 'TEACH').map((p) => p.skill))
  const items = s.items.filter((i) => s.gates.modules[`M${i.module}` as 'M1'].open && !(i.id === 'M4-Q04' && !s.input.pfmTeachingEnabled) && !(i.id === 'M3-TB08' && !s.suspended))
  return {
    episodeId, version: s.episode.version, serverTime: now, timezone: e.timezone, patient: { name: e.patient_name }, state: e.state, block: s.gates.block, closureCode: closed ? e.closure_code : e.state === 'CLOSURE_PENDING' ? 'C5' : null,
    currentInstruction: decisions.find((d) => d.current_instruction)?.current_instruction ?? null,
    nextAction: nextAction(s, { appDue: due, summaryDone: done, finalOpen: s.gates.modules.M8.open && !diaries.some((d) => d.purpose === 'FINAL' && d.status === 'SUBMITTED') }),
    modules: Object.fromEntries(Object.entries(s.gates.modules).map(([k, g]) => [k, g.open])), liveDiary: s.gates.liveDiary.open, completion: moduleCompletion(s.input), exposures: [...s.input.exposures],
    understanding: items.map((i) => ({ id: i.id, module: i.module, text: i.text, options: i.options, critical: i.critical, resolved: s.answered.get(i.id) ?? null })), teachbackItems,
    plan: {
      status: branch(status), teachback: teachbackItems.length ? branch('TEACHBACK') : null,
      current: showCurrent && s.active ? { ...planFor(s.active, await planSteps(tx, s.active.id)), currentIntervalMinutes: step?.interval_minutes ?? s.active.start_minutes, stepStartedAt: step?.activated_at ?? null } : null,
      // a future version is always a separate object and carries no "do this today" interval
      upcoming: s.pending ? planFor(s.pending, []) : null,
      previous: s.plans.filter((p) => ['SUPERSEDED', 'ENDED', 'SUSPENDED'].includes(p.state)).map((p) => ({ version: p.version, state: p.state, effectiveAt: p.effective_at })),
    },
    permittedSkills: [...permitted], realUseSkills: s.permissions.filter((p) => p.level === 'REAL_USE').map((p) => p.skill),
    diaries, application: { startedAt: s.episode.application_started_at, period: (await applicationPeriods(tx, episodeId)).at(-1) ?? null, day, due, dueCompleted: done, stepCheckAvailable: !!(s.gates.modules.M5.open && s.active?.type === 'B_CONDITIONAL' && step && s.active.min_step_days && now.getTime() - step.activated_at.getTime() >= s.active.min_step_days * 86_400_000 && (await one(tx, 'SELECT 1 FROM plan_steps WHERE plan_id=$1 AND position=$2', [s.active.id, step.position + 1]))) },
    summaries: await q('SELECT id, kind, from_day, to_day, plan_applied, urgency, skill_use, difficulty, recorded_at FROM application_summaries WHERE episode_id=$1 ORDER BY recorded_at DESC'),
    orders: closed ? [] : s.orders.filter((o) => o.state !== 'ENDED').map((o) => ({ id: o.id, component: o.component, mode: o.mode, purpose: o.purpose, instruction: o.instruction, rationale: o.rationale, startAt: o.start_at, reviewAt: o.review_at, state: o.state })),
    measurements: s.gates.modules.M8.open ? await q('SELECT i.id, d.code, d.version, d.items, i.completed_at FROM measurement_instances i JOIN measurement_definitions d ON d.id=i.definition_id WHERE i.episode_id=$1') : [],
    // the branch text describes the state right after that decision, so only the latest one carries it
    decisions: decisions.map(({ current_instruction: _, plan_decision: p, ...d }, n) => ({ ...d, planDecision: p, branch: n === 0 && p ? PLAN_DECISION[p as PlanDecision] : null })), holdMessage: holdMessage?.patient_message ?? null,
    requests: await q('SELECT id, kind, text, recorded_at, delivery, delivered_at, resolution, resolved_at FROM patient_requests WHERE episode_id=$1 ORDER BY recorded_at DESC'),
    reminders: await q('SELECT kind, enabled, local_time, device_permission FROM notification_preferences WHERE episode_id=$1'),
    continuationOffer: await one(tx, 'SELECT id, offered_at, preference FROM continuation_offers WHERE episode_id=$1', [episodeId]),
  }
}

export async function simulationContext(tx: Tx, actor: Actor, episodeId: string) {
  await requireEpisode(tx, actor, episodeId)
  const s = await loadState(tx, episodeId)
  requireGate(s, 'M4')
  return { pfmTeachingEnabled: s.input.pfmTeachingEnabled, adjunctsTaught: s.permissions.filter((p) => p.level === 'TEACH' && p.skill.startsWith('ADJ_')).map((p) => p.skill) }
}

export async function patientContent(tx: Tx, actor: Actor, episodeId: string, key: string, mediaEnabled = false) {
  await requireEpisode(tx, actor, episodeId)
  const s = await loadState(tx, episodeId)
  requireContent(s, key)
  const v = await one(tx, `SELECT content_key, version, title, blocks, blockers, approved_by, approved_at, podcast, environment, sha256
    FROM content_versions WHERE content_key=$1 AND status='PUBLISHED' AND environment=(SELECT app_env FROM deployment_marker)`, [key])
  if (!v) throw new ApiError(409, 'CONTENT_NOT_PUBLISHED')
  // unresolved template tokens must never reach a patient
  if (/\{\{.*?\}\}/.test(JSON.stringify(v.blocks))) throw new ApiError(409, 'CONTENT_HAS_UNRESOLVED_TOKEN')
  const podcast = lessonPodcast(v, mediaEnabled)
  return { key: v.content_key, version: v.version, title: v.title, blocks: v.blocks, syntheticPreview: v.blockers.length > 0,
    ...(podcast ? { podcast } : {}) }
}

export async function podcastLink(tx: Tx, actor: Actor, episodeId: string, key: string, sign?: PodcastSigner) {
  const lesson = await patientContent(tx, actor, episodeId, key, !!sign)
  if (!lesson.podcast) throw new ApiError(404, 'PODCAST_UNAVAILABLE')
  const { sha256 } = lesson.podcast
  const url = publicPodcastPath(key, sha256) ?? await sign?.(actor.tenantId, sha256)
  if (!url) throw new ApiError(404, 'PODCAST_UNAVAILABLE')
  return { version: lesson.version, sha256, url }
}

export async function clinicianQueue(tx: Tx, actor: Actor, now: Date) {
  const rows = await many(tx, `SELECT k.id, k.kind, k.status, k.due_at, k.reason, k.created_at, k.completed_at, k.linked_checkpoint_id, e.id AS episode_id, e.timezone, p.display_name AS patient, p.record_ref, u.display_name AS owner, r.delivery
    FROM checkpoints k JOIN program_episodes e ON e.id=k.episode_id JOIN patient_profiles p ON p.id=e.patient_id JOIN users u ON u.id=k.owner_id LEFT JOIN patient_requests r ON r.id=k.request_id
    WHERE e.clinician_id=$1 AND (e.state <> 'CLOSED' OR k.status='COMPLETED' OR k.kind='EARLY_REVIEW') ORDER BY k.due_at NULLS LAST, k.created_at`, [actor.userId])
  return rows.map(({ timezone, ...r }) => ({ ...r, bucket: r.status === 'COMPLETED' ? null : dueBucket(r.due_at, now, timezone) }))
}
export async function clinicianPatients(tx: Tx, actor: Actor) {
  return many(tx, `SELECT p.id AS patient_id, p.display_name AS patient, p.record_ref, e.id AS episode_id, e.state,
      (SELECT version FROM plan_versions v WHERE v.episode_id=e.id AND v.state='ACTIVE') AS plan_version,
      (SELECT min(due_at) FROM checkpoints k WHERE k.episode_id=e.id AND k.status<>'COMPLETED') AS next_review,
      (SELECT count(*)::int FROM patient_requests r WHERE r.episode_id=e.id AND r.resolved_at IS NULL) AS open_topics,
      (SELECT count(*)::int FROM safety_holds h WHERE h.episode_id=e.id AND h.cleared_at IS NULL) AS open_holds
    FROM patient_profiles p LEFT JOIN program_episodes e ON e.patient_id=p.id
    WHERE e.clinician_id=$1 OR (e.id IS NULL AND p.site_id IN (SELECT site_id FROM role_assignments WHERE user_id=$1 AND tenant_id=$2 AND role='CLINICIAN' AND revoked_at IS NULL)) ORDER BY p.display_name, e.created_at DESC`, [actor.userId, actor.tenantId])
}

export async function clinicianEpisode(tx: Tx, actor: Actor, episodeId: string, now: Date) {
  const e = await requireEpisode(tx, actor, episodeId, true)
  if (await activateDuePlan(tx, episodeId, now)) await bump(tx, episodeId)
  const s = await loadState(tx, episodeId)
  const q = (sql: string) => many(tx, sql, [episodeId])
  await audit(tx, actor, now, { action: 'viewEpisode', result: 'READ', episodeId })
  const sessions = await q(`SELECT s.*, b.submitted_at, b.recorded_ms, b.target_reached FROM diary_sessions s LEFT JOIN diary_submissions b ON b.session_id=s.id WHERE s.episode_id=$1 AND s.purpose<>'DEMO' ORDER BY s.started_at`)
  const diaries = await Promise.all(sessions.map(async (d) => {
    const events = await sessionEvents(tx, d.id)
    return { id: d.id, purpose: d.purpose, sequence: d.sequence, status: d.status, startedAt: d.started_at, submittedAt: d.submitted_at, recordedMs: d.recorded_ms, targetReached: d.target_reached, summary: summarizeDiary(events.filter((x) => !x.removed).map(toView)), events }
  }))
  const lastMs = (purpose: string) => diaries.filter((d) => d.purpose === purpose && d.recordedMs !== null).at(-1)?.recordedMs ?? null
  const proto = await one(tx, `SELECT id, code, version, status FROM safety_protocol_versions WHERE status IN ('APPROVED','SYNTHETIC_TEST') ORDER BY (status='APPROVED') DESC, version DESC LIMIT 1`)
  const plans = await Promise.all(s.plans.map(async (p) => ({ ...planFor(p, []), incrementMinutes: p.increment_minutes, minStepDays: p.min_step_days, requiresTeachback: p.requires_teachback, transitionPolicy: p.transition_policy, steps: await planSteps(tx, p.id), currentStep: await currentStep(tx, p.id) })))
  return {
    episodeId, version: s.episode.version, serverTime: now, timezone: e.timezone, state: e.state, closureCode: e.closure_code, block: s.gates.block,
    patient: { id: e.patient_id, name: e.patient_name, recordRef: e.record_ref, birthYear: e.birth_year }, acceptedAt: e.accepted_at, declinedAt: e.declined_at, applicationStartedAt: e.application_started_at, applicationPeriods: await applicationPeriods(tx, episodeId), finalAssignedAt: e.final_assigned_at,
    protocol: proto && { ...proto, items: await many(tx, 'SELECT id, text, source_ref FROM safety_item_definitions WHERE protocol_version_id=$1 ORDER BY position', [proto.id]) },
    eligibility: await q('SELECT r.*, u.display_name AS doctor FROM eligibility_reviews r JOIN users u ON u.id=r.signed_by WHERE episode_id=$1 ORDER BY version DESC'),
    checkpoints: await q('SELECT k.*, r.text AS request_text, r.delivery, r.occurred_at AS request_occurred_at FROM checkpoints k LEFT JOIN patient_requests r ON r.id=k.request_id WHERE k.episode_id=$1 ORDER BY k.created_at'),
    decisions: await q('SELECT d.*, u.display_name AS doctor, n.text AS d4 FROM clinical_decisions d JOIN users u ON u.id=d.authored_by LEFT JOIN clinician_notes_d4 n ON n.decision_id=d.id WHERE d.episode_id=$1 ORDER BY d.drafted_at DESC'),
    holds: await q('SELECT h.*, d.text AS declaration FROM safety_holds h LEFT JOIN safety_declarations d ON d.id=h.declaration_id WHERE h.episode_id=$1 ORDER BY h.opened_at DESC'),
    diaries, comparison: { baselineMs: lastMs('BASELINE'), finalMs: lastMs('FINAL'), ...comparability(lastMs('BASELINE'), lastMs('FINAL')) },
    plans, planTemplate: B_TEMPLATE, permissions: s.permissions,
    stepChecks: await q('SELECT c.* FROM plan_step_checks c JOIN plan_versions p ON p.id=c.plan_id WHERE p.episode_id=$1 ORDER BY c.seq DESC'),
    summaries: await q('SELECT * FROM application_summaries WHERE episode_id=$1 ORDER BY recorded_at'), selectedEvents: await q('SELECT * FROM selected_events WHERE episode_id=$1 ORDER BY recorded_at'),
    orders: await Promise.all(s.orders.map(async (o) => ({ ...o, records: await many(tx, 'SELECT * FROM order_records WHERE order_id=$1 ORDER BY recorded_at', [o.id]), history: await many(tx, 'SELECT from_state, to_state, reason, at FROM order_events WHERE order_id=$1 ORDER BY at', [o.id]) }))),
    measurements: await q('SELECT i.id, d.code, d.version, d.language, i.assigned_at, i.responses, i.completed_at FROM measurement_instances i JOIN measurement_definitions d ON d.id=i.definition_id WHERE i.episode_id=$1'),
    measurementDefinitions: await many(tx, `SELECT id, code, version FROM measurement_definitions WHERE status='APPROVED'`),
    requests: await q('SELECT * FROM patient_requests WHERE episode_id=$1 ORDER BY recorded_at DESC'), retirement: await q('SELECT * FROM retirement_transactions WHERE episode_id=$1 ORDER BY seq DESC'), continuation: await one(tx, 'SELECT * FROM continuation_offers WHERE episode_id=$1', [episodeId]),
    timeline: await q('SELECT type, occurred_at FROM domain_events WHERE episode_id=$1 ORDER BY seq DESC LIMIT 200'),
  }
}

export async function adminOverview(tx: Tx, actor: Actor, now: Date) {
  const marker = await one(tx, 'SELECT app_env, dataset_id FROM deployment_marker')
  return {
    environment: marker.app_env, datasetId: marker.dataset_id, organization: await one(tx, 'SELECT id, name, status FROM organizations WHERE id=$1', [actor.tenantId]), sites: await many(tx, 'SELECT id, name, status FROM sites ORDER BY name'),
    // patients appear only as accounts; record references and clinical data are not part of the admin surface
    // `access` is technical: whether the patient has a password, or a card that is still open
    roles: await many(tx, `SELECT r.id, r.role, r.effective_at, r.revoked_at, r.user_id, CASE WHEN r.role='PATIENT' THEN 'Hasta hesabı' ELSE u.display_name END AS name, CASE WHEN r.role='PATIENT' THEN u.subject END AS subject, s.name AS site,
      CASE WHEN r.role='PATIENT' THEN CASE WHEN i.id IS NOT NULL THEN 'CARD_ISSUED' WHEN w.user_id IS NOT NULL THEN 'ACTIVE' ELSE 'NONE' END END AS access, i.expires_at AS card_expires_at
      FROM role_assignments r JOIN users u ON u.id=r.user_id LEFT JOIN sites s ON s.id=r.site_id LEFT JOIN patient_passwords w ON w.user_id=r.user_id AND w.tenant_id=r.tenant_id AND r.role='PATIENT'
      LEFT JOIN patient_invites i ON i.user_id=r.user_id AND i.tenant_id=r.tenant_id AND r.role='PATIENT' AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > $2 WHERE r.tenant_id=$1 ORDER BY r.role, r.effective_at`, [actor.tenantId, now]),
    credentials: await many(tx, 'SELECT DISTINCT ON (c.user_id) c.user_id, u.display_name AS name, c.status, c.valid_until, c.version FROM clinician_credentials c JOIN users u ON u.id=c.user_id ORDER BY c.user_id, c.version DESC'),
    features: await many(tx, 'SELECT code, scope_class, enabled, note FROM feature_configs ORDER BY scope_class, code'), releases: await many(tx, 'SELECT * FROM release_manifests ORDER BY created_at DESC LIMIT 20'), releaseBlockers: await releaseBlockers(tx),
  }
}
export const adminContent = (tx: Tx) => many(tx, 'SELECT id, content_key, version, module, title, status, environment, blockers, sha256, blocks, podcast, source_refs, published_at FROM content_versions ORDER BY module, content_key, version DESC')
export const adminAudit = (tx: Tx) => many(tx, 'SELECT a.at, a.role, u.display_name AS actor, a.action, a.result, a.reason FROM audit_events a LEFT JOIN users u ON u.id=a.actor_id AND a.role <> \'PATIENT\' ORDER BY a.seq DESC LIMIT 200')
