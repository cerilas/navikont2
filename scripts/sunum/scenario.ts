import { randomUUID } from 'node:crypto'
import { createPool, migrate, one, withTenant, type Pool } from '../../packages/db/src/index.ts'
import { applicationDay, DIARY_TARGET_MS } from '../../packages/clinical-domain/src/index.ts'
import { seed } from '../../packages/test-fixtures/src/index.ts'
import { understandingItems } from '../../packages/content-tools/src/content.ts'
import { createApp } from '../../apps/api/src/app.ts'
import { CommandBus, type Actor } from '../../apps/api/src/engine.ts'
import { patientView } from '../../apps/api/src/queries.ts'
import { addDiaryEvent, answerUnderstanding, recordExposure, recordSummary } from '../../apps/api/src/patient.ts'
import { tick } from '../../apps/worker/src/index.ts'

const DAY = 86_400_000
const zone = 'Europe/Istanbul'
const marker = { appEnv: 'test', datasetId: 'navikont-sunum' } as const
const lessons = new Map([['M1', 1], ['M2_PREPARATION', 2], ['M3', 3], ['M4', 4]])
export const milestones = [6, 9, 10, 22, 29, 36, 64, 76, 82, 85, 87, 90]
export class PresentationError extends Error {}

// Each run gets its own newly created database in the presentation process's temporary cluster.
export async function newScenario(cluster: Pool, url: (name: string) => string, origin: string, adminOrigin: string) {
  const id = randomUUID()
  const name = `show_${id.replaceAll('-', '')}`
  await cluster.query(`CREATE DATABASE ${name}`)
  const pool = createPool(url(name))
  try {
    await migrate(pool, marker)
    const start = new Date(`${new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date())}T09:00:00+03:00`)
    const { tenant } = await seed(pool, start)
    let offset = start.getTime() - Date.now()
    const now = () => new Date(Date.now() + offset)
    const bus = new CommandBus(pool, { now })
    let message: { code: string; until: number } | null = null
    const app = await createApp({
      pool, clock: { now }, testSessionClock: { now: () => new Date() },
      probe: { async beforePublish() {} },
      config: { ...marker, buildId: 'sunum', allowedOrigins: [origin, adminOrigin], syntheticLoginCode: 'test-code' },
      // No external transport, even if the shell has credentials for the regular demo.
      otp: { async send(_phone, code) { message = { code, until: now().getTime() + 300_000 } } },
    })
    await app.init()
    const runWorker = () => tick({ pool, now, channel: { async deliver() {} } })
    let revision = 0
    const version = () => `${id}:${revision}`
    const changed = () => { revision++ }
    const day = () => applicationDay(start, now(), zone)

    async function context() {
      return withTenant(pool, tenant.id, async tx => {
        const e = await one(tx, `SELECT e.id, p.user_id, p.display_name, p.record_ref FROM program_episodes e
          JOIN patient_profiles p ON p.id=e.patient_id ORDER BY e.created_at DESC LIMIT 1`)
        if (!e) return null
        const actor: Actor = { userId: e.user_id, tenantId: tenant.id, displayName: e.display_name, role: 'PATIENT', sessionId: id }
        const view = await patientView(tx, actor, e.id, now())
        const next = await one(tx, `SELECT kind, due_at FROM checkpoints WHERE episode_id=$1 AND
          status IN ('PLANNED','WAITING_DATA','READY') AND due_at > $2 ORDER BY due_at LIMIT 1`, [e.id, now()])
        const mid = await one(tx, `SELECT status FROM checkpoints WHERE episode_id=$1 AND kind='CHECKIN_2' ORDER BY created_at DESC LIMIT 1`, [e.id])
        const diary = view.diaries.find(d => d.status === 'OPEN' && d.purpose !== 'DEMO')
        const module = lessons.get(view.nextAction)
        const completion = [null, view.completion.m1, view.completion.m2prep, view.completion.m3, view.completion.m4][module ?? 0]
        const unanswered = view.understanding.filter(q => q.module === module && !q.resolved)
        const missing = completion?.missingExposures ?? []
        const summary = view.application.due && !view.application.dueCompleted && !view.block ? view.application.due.kind : null
        const sampled = diary && await one(tx, `SELECT 1 FROM command_ledger WHERE actor_id=$1 AND operation='addDiaryEvent' AND idempotency_key=$2`, [actor.userId, `sunum:${diary.id}:done`])
        return { actor, view, next, diary, missing, unanswered, status: {
          patient: `${e.display_name} · ${e.record_ref}`, next: next?.due_at ?? null, kind: next?.kind,
          action: view.nextAction, appDay: view.application.day, summary, summaryCount: view.summaries.length,
          midpoint: mid?.status, finalSubmitted: view.diaries.some(d => d.purpose === 'FINAL' && d.status === 'SUBMITTED'),
          lesson: missing.length || unanswered.length ? module : null,
          diary: diary ? { purpose: diary.purpose, hours: Math.floor(diary.elapsedMs / 3_600_000), count: diary.events.length, canFill: !sampled && !view.block } : null,
        } }
      })
    }
    async function status() {
      const snapshot = version()
      const c = await context()
      return { revision: snapshot, day: day(), now: now(), milestones,
        code: message && now().getTime() < message.until ? message.code : null, current: c?.status ?? null }
    }
    async function jump(ms: number) {
      if (ms <= 0 || ms > 180 * DAY || day() + Math.ceil(ms / DAY) > 365) throw new PresentationError('Bu tarih sunum aralığının dışında.')
      offset += ms
      await runWorker()
    }
    async function act(action: string) {
      const delta = new Map([['day', 1], ['three', 3], ['week', 7]]).get(action)
      if (delta) return jump(delta * DAY)
      const target = milestones.find(d => `day-${d}` === action)
      if (target) return jump((target - day()) * DAY)
      const c = await context()
      if (!c) throw new PresentationError('Önce doktor panelinden Nokta 0’ı başlat.')
      const { actor, view, diary } = c
      const ep = { episodeId: view.episodeId }
      if (action === 'next' && c.next) return jump(c.next.due_at.getTime() - now().getTime() + 1000)
      // Fixture actions go through the same gates, validation, ledger and audit as the mobile app.
      // They never sign decisions, consent to treatment, submit diaries or close the program.
      if (action === 'lesson' && c.status.lesson) {
        const keys = understandingItems()
        for (const contentKey of c.missing) await bus.run('recordExposure', actor, ep, { contentKey }, randomUUID(), 'sunum', recordExposure)
        for (const q of c.unanswered) {
          const item = keys.find(i => i.id === q.id)!
          await bus.run('answerUnderstanding', actor, ep, { itemId: q.id, selectedIndex: item.correct }, randomUUID(), 'sunum', answerUnderstanding)
        }
        return
      }
      if (action === 'summary' && c.status.summary) {
        const body = { planApplied: 'PARTLY', urgency: 'YES', skillUse: 'USED', difficulty: 'Sunum örneği: yolculuk sırasında zorlandım.' }
        await bus.run('recordSummary', actor, ep, body, randomUUID(), 'sunum', recordSummary)
        return
      }
      if (action === 'diary' && diary && c.status.diary?.canFill) {
        const startMs = diary.startedAt.getTime()
        const remaining = startMs + DIARY_TARGET_MS - now().getTime()
        if (remaining > 0) await jump(remaining)
        const samples: [number, string, object][] = [
          [1, 'FLUID', { fluidAmountMl: 200, fluidSource: 'CONTAINER', fluidType: 'Su' }],
          [3, 'VOID', { volumeStatus: 'MEASURED', volumeMl: 220 }],
          [5, 'VOID', { volumeStatus: 'NOT_MEASURED' }],
          [8, 'FLUID', { fluidAmountMl: 150, fluidSource: 'MEASURED', fluidType: 'Çay' }],
          [11, 'VOID', { volumeStatus: 'MEASURED', volumeMl: 290 }],
          [14, 'SLEEP_START', {}], [22, 'SLEEP_END', {}],
        ]
        for (let i = 0; i < samples.length * 3; i++) {
          const [hour, type, fields] = samples[i % samples.length]!
          const occurredAt = new Date(startMs + Math.floor(i / samples.length) * DAY + hour * 3_600_000).toISOString()
          const detail = { occurredAt, timeStatus: 'EXACT', retrospective: true, ...fields }
          const key = `sunum:${diary.id}:${i === samples.length * 3 - 1 ? 'done' : i}`
          await bus.run('addDiaryEvent', actor, { ...ep, sessionId: diary.id }, { clientEventId: key, type, detail }, key, 'sunum', addDiaryEvent)
        }
        return
      }
      throw new PresentationError('Bu adım şu anda açık değil. Güncel aşamayı kontrol et.')
    }
    return {
      version, changed, status, act, runWorker, handle: app.getHttpAdapter().getInstance(),
      clearMessage() { message = null },
      async close() { await app.close(); await pool.end() },
    }
  } catch (error) {
    await pool.end()
    throw error
  }
}
