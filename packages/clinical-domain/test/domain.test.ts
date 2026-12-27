import { describe, expect, it } from 'vitest'
import {
  applicationDay, B_TEMPLATE, canApproveEligibility, canSubmitDiary, closureCode, closureReady, comparability, dueBucket, evaluateGates,
  evaluateSimulation, evaluateStepCheck, planDecision, previewSteps, samePlanFields, summarizeDiary, summaryDue, validateOrder, validatePlan, type GateInput,
} from '../src/index.ts'

const H = 3_600_000
const t0 = new Date('2026-12-01T08:00:00+03:00')
const at = (h: number) => new Date(t0.getTime() + h * H)
const items = [
  { id: 'M1-D3-Q01', module: 1, critical: true }, { id: 'M2-D07-Q1', module: 2, critical: true },
  { id: 'M3-TB01', module: 3, critical: true }, { id: 'M3-TB08', module: 3, critical: true },
  { id: 'M4-Q02', module: 4, critical: true }, { id: 'M4-Q04', module: 4, critical: true },
]
const ready: GateInput = {
  episodeState: 'ACTIVE', accepted: true, eligibility: 'ELIGIBLE', openHolds: 0, items,
  exposures: new Set(['M1-D1', 'M1-D2', 'M1-D3', 'M1-D3-S08', 'M2-PREP', 'M3-PLAN', 'M3-D13', 'M4-CORE']),
  resolved: new Set(['M1-D3-Q01', 'M2-D07-Q1', 'M3-TB01', 'M4-Q02']),
  baselineSubmitted: true, baselineDataRequested: false, plan: { type: 'B_CONDITIONAL', state: 'ACTIVE', published: true },
  pfmTeachingEnabled: false, simulationComplete: true, applicationStarted: true, activeOrders: [], finalAssessmentAssigned: false,
  decisionPublishedAfterStart: false,
}
const without = (s: ReadonlySet<string>, x: string) => new Set([...s].filter((v) => v !== x))

describe('gates', () => {
  it('opens M1–M5 only when every source condition holds', () => {
    const g = evaluateGates(ready)
    expect([g.modules.M1, g.modules.M2, g.modules.M3, g.modules.M4, g.modules.M5].every((m) => m.open)).toBe(true)
    expect(g.modules.M7.open || g.modules.M8.open || g.modules.M6.open).toBe(false)
  })
  it('safety hold beats everything and closes all modules', () => {
    const g = evaluateGates({ ...ready, openHolds: 1, episodeState: 'PAUSED' })
    expect(g.block).toBe('SAFETY_HOLD')
    expect(Object.values(g.modules).some((m) => m.open)).toBe(false)
  })
  it('unresolved M1 critical item keeps M2 and the live diary closed', () => {
    const g = evaluateGates({ ...ready, resolved: without(ready.resolved, 'M1-D3-Q01') })
    expect(g.modules.M2.open).toBe(false)
    expect(g.liveDiary.open).toBe(false)
  })
  it('PFM item is critical only when PFM teaching is enabled', () => {
    expect(evaluateGates({ ...ready, pfmTeachingEnabled: true }).modules.M5.open).toBe(false)
    expect(evaluateGates({ ...ready, pfmTeachingEnabled: true, resolved: new Set([...ready.resolved, 'M4-Q04']) }).modules.M5.open).toBe(true)
  })
  it('suspended plan never leaves M3–M5 open', () => {
    const g = evaluateGates({ ...ready, plan: { type: 'A_FIXED', state: 'SUSPENDED', published: true } })
    expect([g.modules.M3.open, g.modules.M4.open, g.modules.M5.open]).toEqual([false, false, false])
  })
  it('data request after submission keeps M3 closed', () => {
    expect(evaluateGates({ ...ready, baselineDataRequested: true }).modules.M3.open).toBe(false)
  })
})

describe('eligibility', () => {
  it('needs every protocol item answered ABSENT and a loaded protocol', () => {
    expect(canApproveEligibility([], []).ok).toBe(false)
    expect(canApproveEligibility(['a', 'b'], [{ itemId: 'a', answer: 'ABSENT' }]).unresolved).toEqual(['b'])
    expect(canApproveEligibility(['a'], [{ itemId: 'a', answer: 'PRESENT' }]).ok).toBe(false)
    expect(canApproveEligibility(['a'], [{ itemId: 'a', answer: 'ABSENT' }]).ok).toBe(true)
  })
})

describe('diary', () => {
  const ok = { startedAt: t0, eventCount: 9, coverageConfirmed: true }
  it('23:59 closed, 24:00 open, 48h open', () => {
    expect(canSubmitDiary({ ...ok, now: new Date(at(24).getTime() - 60_000) }).reasons).toEqual(['MINIMUM_24H_NOT_REACHED'])
    expect(canSubmitDiary({ ...ok, now: at(24) }).ok).toBe(true)
    expect(canSubmitDiary({ ...ok, now: at(48) }).ok).toBe(true)
  })
  it('time alone does not complete an empty or single-event diary', () => {
    expect(canSubmitDiary({ ...ok, eventCount: 0, now: at(80) }).ok).toBe(false)
    expect(canSubmitDiary({ ...ok, eventCount: 1, now: at(80) }).ok).toBe(false)
    expect(canSubmitDiary({ ...ok, coverageConfirmed: false, now: at(80) }).ok).toBe(false)
  })
  it('unmeasured is not zero and linked leakage is counted once', () => {
    const base = { occurredAt: t0, enteredAt: t0, volumeMl: null, volumeStatus: null, leakLinked: false, linkedEventId: null, retrospective: false }
    const s = summarizeDiary([
      { ...base, id: 'v1', type: 'VOID', volumeMl: 200, volumeStatus: 'MEASURED' },
      { ...base, id: 'v2', type: 'VOID', volumeStatus: 'NOT_MEASURED', leakLinked: true },
      { ...base, id: 'l1', type: 'LEAK', linkedEventId: 'v2' },
      { ...base, id: 'v3', type: 'VOID', volumeStatus: 'UNKNOWN', leakLinked: true, occurredAt: null },
    ])
    expect(s).toMatchObject({ voids: 3, leaks: 2, measuredVoids: 1, unmeasuredVoids: 2, measuredVolumesMl: [200], unknownTimes: 1 })
  })
  it('different durations are not comparable', () => {
    expect(comparability(72 * H, 24 * H)).toEqual({ comparable: false, reason: 'DIFFERENT_DURATION' })
    expect(comparability(72 * H, 73 * H).comparable).toBe(true)
    expect(comparability(null, 72 * H).comparable).toBe(false)
  })
})

describe('plan', () => {
  it('previews the source example exactly', () => {
    expect(previewSteps(60, B_TEMPLATE.targetMinutes, B_TEMPLATE.incrementMinutes)).toEqual([60, 75, 90, 105, 120, 135, 150, 165, 180])
    expect(previewSteps(180, 180, 15)).toEqual([180])
    expect(previewSteps(200, 180, 15)).toEqual([])
    expect(previewSteps(60, 180, 0)).toEqual([])
  })
  it('has no hidden default: start interval must be authored', () => {
    const p = { type: 'B_CONDITIONAL' as const, startMinutes: null, targetMinutes: 180, incrementMinutes: 15, minStepDays: 7, steps: [], reviewDueAt: t0, effectiveAt: t0 }
    expect(validatePlan(p)).toContain('START_INTERVAL_REQUIRED')
  })
  const check = {
    planType: 'B_CONDITIONAL' as const, planState: 'ACTIVE' as const, stepStartedAt: t0, minStepDays: 7, now: at(7 * 24), openHolds: 0,
    nextStepApproved: true, answers: { q1: 'YES' as const, q2: 'NO' as const, q3: 'NO' as const },
  }
  it('offers next step only for Evet/Hayır/Hayır after the actual step duration', () => {
    expect(evaluateStepCheck(check).eligible).toBe(true)
    expect(evaluateStepCheck({ ...check, now: at(7 * 24 - 1) }).reasons).toEqual(['STEP_DURATION_NOT_REACHED'])
    for (const q1 of ['PARTLY', 'NO', 'UNSURE', null] as const) expect(evaluateStepCheck({ ...check, answers: { ...check.answers, q1 } }).eligible).toBe(false)
    for (const v of ['YES', 'UNSURE', null] as const) {
      expect(evaluateStepCheck({ ...check, answers: { ...check.answers, q2: v } }).eligible).toBe(false)
      expect(evaluateStepCheck({ ...check, answers: { ...check.answers, q3: v } }).eligible).toBe(false)
    }
    expect(evaluateStepCheck({ ...check, openHolds: 1 }).eligible).toBe(false)
    expect(evaluateStepCheck({ ...check, planState: 'SUSPENDED' }).eligible).toBe(false)
  })
})

describe('M5 windows', () => {
  it('day 29 keeps daily, day 36 is weekly for 29–35 without a daily', () => {
    const program = (d: number) => summaryDue(d - 21)
    expect(program(29)).toEqual({ kind: 'DAILY', day: 8 })
    expect(program(35)).toEqual({ kind: 'DAILY', day: 14 })
    expect(program(36)).toEqual({ kind: 'WEEKLY', from: 8, to: 14 })
    expect(program(37)).toBeNull()
    expect(program(43)).toEqual({ kind: 'WEEKLY', from: 15, to: 21 })
  })
  it('counts local days across a DST change and midnight', () => {
    const start = new Date('2026-03-28T23:30:00+01:00')
    expect(applicationDay(start, new Date('2026-03-29T00:10:00+01:00'), 'Europe/Berlin')).toBe(2)
    expect(applicationDay(start, new Date('2026-03-30T00:10:00+02:00'), 'Europe/Berlin')).toBe(3)
  })
})

describe('M4 rehearsal', () => {
  const base = [0, 1, 0, 1, 1, 0, 1, 2, 3, 0, 0, 0, 2].map((choice, i) => ({ node: `SIM-A${String(i).padStart(2, '0')}`, choice }))
  const none = { pfmTeachingEnabled: false, adjunctsTaught: [] }
  it('completes with skipped branches when nothing is assigned; all A08 answers are valid', () => {
    for (const c of [0, 1, 2, 3]) expect(evaluateSimulation(base.map((a) => (a.node === 'SIM-A08' ? { ...a, choice: c } : a)), none).complete).toBe(true)
  })
  it('blocks rushing, unassigned adjuncts, more than one adjunct and missing nodes', () => {
    expect(evaluateSimulation([...base, { node: 'SIM-A01', choice: 0 }], none).complete).toBe(false)
    expect(evaluateSimulation([...base, { node: 'SIM-A07', choice: 0, adjunct: 'ADJ_SIT' }], none).complete).toBe(false)
    const taught = { pfmTeachingEnabled: false, adjunctsTaught: ['ADJ_SIT', 'ADJ_TOES'] }
    expect(evaluateSimulation([...base, { node: 'SIM-A07', choice: 0, adjunct: 'ADJ_SIT' }], taught).complete).toBe(true)
    expect(evaluateSimulation([...base, { node: 'SIM-A07', choice: 0, adjunct: 'ADJ_SIT' }, { node: 'SIM-A07', choice: 0, adjunct: 'ADJ_TOES' }], taught).problems).toContain('MORE_THAN_ONE_ADJUNCT')
    expect(evaluateSimulation(base.slice(0, -1), none).complete).toBe(false)
  })
})

describe('M7 and closure', () => {
  const o = { component: 'CAFFEINE' as const, mode: 'MODIFY' as const, purpose: 'x', instruction: 'y', startAt: t0, reviewAt: t0, pfmVerified: false }
  it('caffeine change needs all three rationale parts, observation does not', () => {
    expect(validateOrder(o)).toHaveLength(3)
    expect(validateOrder({ ...o, mode: 'OBSERVE_ONLY' })).toEqual([])
    expect(validateOrder({ ...o, component: 'PFM', mode: 'EXERCISE' })).toEqual(['PFM_CLINICAL_VERIFICATION_REQUIRED'])
  })
  it('signed decision without retirement is C5, never closed', () => {
    expect(closureCode('COMPLETE', false)).toBe('C5')
    expect(closureCode('COMPLETE', true)).toBe('C6')
    expect(closureCode('KEEP_REVIEWING', true)).toBeNull()
    expect(closureReady([{ kind: 'order', id: '1', disposition: null, retired: true }]).ok).toBe(false)
    expect(closureReady([{ kind: 'plan', id: '1', disposition: 'END', retired: false }]).ok).toBe(false)
  })
  it('names the seven M6 decisions and never guesses the kind of change', () => {
    expect((['PROGRESS', 'ADJUST', 'STEP_BACK'] as const).map((c) => planDecision('UPDATE', c, false))).toEqual(['PROGRESS_PLAN', 'ADJUST_PLAN', 'STEP_BACK_PLAN'])
    expect(planDecision('UPDATE', null, false)).toBeNull()
    expect([planDecision('CONTINUE', null, false), planDecision('CONTINUE', null, true), planDecision('CLINICAL_HOLD', null, false), planDecision('TERMINATE', null, false)]).toEqual(['CONTINUE_CURRENT_PLAN', 'RESUME_PLAN', 'TEMPORARY_HOLD', 'TERMINATE_PLAN'])
    expect(planDecision('MORE_EVALUATION', null, false)).toBeNull()
  })
  it('sees a change in any clinical plan field, and none when nothing changed', () => {
    const p = { type: 'B_CONDITIONAL' as const, startMinutes: 60, targetMinutes: 90, incrementMinutes: 15, minStepDays: 7, steps: [60, 75, 90], daytimeWindow: 'Gündüz', rules: 'x', preparation: null }
    expect(samePlanFields(p, { ...p, preparation: '' })).toBe(true)
    for (const c of [{ startMinutes: 75 }, { steps: [60, 90] }, { daytimeWindow: 'Sabah' }, { rules: 'y' }]) expect(samePlanFields(p, { ...p, ...c })).toBe(false)
  })
  it('overdue is time information only', () => {
    expect(dueBucket(at(-48), t0, 'Europe/Istanbul')).toBe('OVERDUE')
    expect(dueBucket(at(2), t0, 'Europe/Istanbul')).toBe('TODAY')
  })
})
