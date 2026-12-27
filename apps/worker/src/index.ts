import { many, one, withTenant, type Pool, type Tx } from '@navikont/db'
import { localDate } from '@navikont/clinical-domain'

/** Generic text only: nothing about health, plan or symptoms may appear on a lock screen. */
export const NOTIFICATION_TEXT = 'Navikont’ta görüntüleyebileceğiniz bir bilgi var.'
export interface Channel { deliver(m: { recipientUserId: string; text: string; dedupeKey: string }): Promise<void> }
export interface WorkerDeps { pool: Pool; now: () => Date; channel: Channel }

async function record(tx: Tx, tenantId: string, episodeId: string, kind: string, key: string, status: string, reason: string | null, at: Date) {
  await tx.query('INSERT INTO notification_deliveries (tenant_id, episode_id, kind, dedupe_key, status, reason, at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tenant_id, dedupe_key) DO UPDATE SET status=EXCLUDED.status, reason=EXCLUDED.reason, at=EXCLUDED.at WHERE notification_deliveries.status=\'FAILED\'', [tenantId, episodeId, kind, key, status, reason, at])
}

/** Clinical requests become DELIVERED only after the clinician's list really contains them. */
async function deliverRequest(tx: Tx, requestId: string, now: Date) {
  const visible = await one(tx, 'SELECT r.id FROM patient_requests r JOIN program_episodes e ON e.id=r.episode_id JOIN role_assignments a ON a.user_id=e.clinician_id AND a.tenant_id=e.tenant_id AND a.role=\'CLINICIAN\' AND a.revoked_at IS NULL WHERE r.id=$1', [requestId])
  if (!visible) { await tx.query(`UPDATE patient_requests SET delivery='FAILED' WHERE id=$1 AND delivery<>'DELIVERED'`, [requestId]); throw new Error('NO_ACTIVE_OWNER') }
  await tx.query(`UPDATE patient_requests SET delivery='DELIVERED', delivered_at=$2 WHERE id=$1 AND delivery<>'DELIVERED'`, [requestId, now])
}

export async function processOutbox(d: WorkerDeps) {
  const now = d.now()
  let processed = 0, failed = 0
  for (const { id: tenant } of (await d.pool.query(`SELECT id FROM organizations WHERE status='ACTIVE'`)).rows) {
    const ids = await withTenant(d.pool, tenant, (tx) => many(tx, 'SELECT id FROM outbox WHERE processed_at IS NULL AND attempts < 10 ORDER BY created_at LIMIT 100'))
    for (const { id } of ids) {
      try {
        await withTenant(d.pool, tenant, async (tx) => {
          const m = await one(tx, 'SELECT * FROM outbox WHERE id=$1 AND processed_at IS NULL FOR UPDATE SKIP LOCKED', [id])
          if (!m) return
          if (m.topic === 'request.deliver') await deliverRequest(tx, m.payload.requestId, now)
          else if (m.topic === 'notify.patient') {
            const e = await one(tx, 'SELECT p.user_id FROM program_episodes e JOIN patient_profiles p ON p.id=e.patient_id WHERE e.id=$1', [m.payload.episodeId])
            await d.channel.deliver({ recipientUserId: e.user_id, text: NOTIFICATION_TEXT, dedupeKey: m.dedupe_key })
            await record(tx, tenant, m.payload.episodeId, m.payload.kind, m.dedupe_key, 'SENT', null, now)
          }
          await tx.query('UPDATE outbox SET processed_at=$2, attempts=attempts+1 WHERE id=$1', [id, now])
          processed++
        })
      } catch (e) {
        failed++
        await withTenant(d.pool, tenant, (tx) => tx.query('UPDATE outbox SET attempts=attempts+1, last_error=$2 WHERE id=$1', [id, (e as Error).message.slice(0, 200)]))
      }
    }
  }
  return { processed, failed }
}

const localTime = (d: Date, timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(d)

/** One opted-in reminder per kind and local day. The current source state is re-read immediately before sending. */
export async function sendReminders(d: WorkerDeps) {
  const now = d.now()
  let sent = 0, suppressed = 0
  for (const { id: tenant } of (await d.pool.query(`SELECT id FROM organizations WHERE status='ACTIVE'`)).rows) {
    const due = await withTenant(d.pool, tenant, (tx) => many(tx, `SELECT n.episode_id, n.kind, n.local_time, n.device_permission, n.updated_at, e.timezone, e.state, p.user_id FROM notification_preferences n JOIN program_episodes e ON e.id=n.episode_id JOIN patient_profiles p ON p.id=e.patient_id WHERE n.enabled`))
    for (const n of due) {
      const day = localDate(now, n.timezone), at = localTime(now, n.timezone)
      if (at < n.local_time) continue
      // a preference saved after today's chosen time starts tomorrow
      if (localDate(n.updated_at, n.timezone) === day && localTime(n.updated_at, n.timezone) >= n.local_time) continue
      const key = `reminder:${n.episode_id}:${n.kind}:${day}`
      await withTenant(d.pool, tenant, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
        if (await one(tx, `SELECT 1 FROM notification_deliveries WHERE dedupe_key=$1 AND status<>'FAILED'`, [key])) return
        const reason = await suppression(tx, n)
        if (reason) { suppressed++; return record(tx, tenant, n.episode_id, n.kind, key, 'SUPPRESSED', reason, now) }
        try { await d.channel.deliver({ recipientUserId: n.user_id, text: NOTIFICATION_TEXT, dedupeKey: key }); sent++; await record(tx, tenant, n.episode_id, n.kind, key, 'SENT', null, now) }
        catch { await record(tx, tenant, n.episode_id, n.kind, key, 'FAILED', 'CHANNEL_ERROR', now) }
      })
    }
  }
  return { sent, suppressed }
}
async function suppression(tx: Tx, n: any): Promise<string | null> {
  if (n.device_permission !== 'GRANTED') return 'DEVICE_PERMISSION_MISSING'
  const e = await one(tx, 'SELECT state FROM program_episodes WHERE id=$1', [n.episode_id])
  if (e.state !== 'ACTIVE') return `EPISODE_${e.state}`
  if (await one(tx, 'SELECT 1 FROM safety_holds WHERE episode_id=$1 AND cleared_at IS NULL LIMIT 1', [n.episode_id])) return 'SAFETY_HOLD'
  if (n.kind === 'DIARY' && !(await one(tx, `SELECT 1 FROM feature_configs WHERE code='DIARY_REMINDER' AND enabled`))) return 'FEATURE_DISABLED'
  if (n.kind === 'DIARY') return (await one(tx, `SELECT 1 FROM diary_sessions WHERE episode_id=$1 AND status='OPEN' AND purpose<>'DEMO' LIMIT 1`, [n.episode_id])) ? null : 'NO_OPEN_DIARY'
  return (await one(tx, `SELECT 1 FROM support_orders WHERE episode_id=$1 AND component=$2 AND state='ACTIVE' LIMIT 1`, [n.episode_id, n.kind])) ? null : 'SUPPORT_NOT_ACTIVE'
}

/** Moves a planned midpoint to READY when its own date arrives. Diaries and summaries never do this. */
export async function releaseDueCheckpoints(d: WorkerDeps) {
  const now = d.now()
  let n = 0
  for (const { id: tenant } of (await d.pool.query(`SELECT id FROM organizations WHERE status='ACTIVE'`)).rows)
    n += await withTenant(d.pool, tenant, async (tx) => (await tx.query(`UPDATE checkpoints k SET status='READY', version=k.version+1 FROM program_episodes e WHERE e.id=k.episode_id AND e.state NOT IN ('CLOSED','CLOSURE_PENDING') AND k.kind='CHECKIN_2' AND k.status='PLANNED' AND k.due_at <= $1`, [now])).rowCount ?? 0)
  return n
}
export async function tick(d: WorkerDeps) { return { outbox: await processOutbox(d), reminders: await sendReminders(d), checkpoints: await releaseDueCheckpoints(d) } }
