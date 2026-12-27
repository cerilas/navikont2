/** Patient access: clinic card -> code on the phone recorded at the clinic -> own password. Technical access only, never a clinical state. */
import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { insert, one, withTenant, type Pool, type Tx } from '@navikont/db'
import { ApiError, audit, conflict, invalid, type Actor, type Handler } from './engine.ts'
import type { OtpChannel, OtpSender } from './otp.ts'

const MIN = 60_000
export const INVITE_MS = 72 * 60 * MIN
const OTP_MS = 5 * MIN, OTP_GAP_MS = MIN, OTP_SENDS = 5, OTP_TRIES = 5
export const PASSWORD_MIN = 8
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/* ---------- invite code ---------- */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ' // no 0/O, 1/I/L
const newCode = () => Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
/** Accepts what a person types or the QR carries: any case, spaces, dash and the NAVIKONT: prefix. */
export const inviteCode = (v: unknown) => {
  const c = typeof v === 'string' && v.length <= 40 ? v.toUpperCase().replace('NAVIKONT:', '').replace(/[\s-]/g, '') : ''
  return new RegExp(`^[${ALPHABET}]{10}$`).test(c) ? c : null
}
/** Turkish mobile numbers only; the SMS route of the provider supports nothing else. */
export const mobile = (v: string) => {
  const m = /^(?:\+?90|0)?(5\d{9})$/.exec(v.replace(/[\s().-]/g, ''))
  return m ? `+90${m[1]}` : null
}

export const issueInvite: Handler<'issueInvite'> = async (c, b) => {
  const phone = mobile(b.phone)
  if (!phone) throw invalid('PHONE_NOT_VALID')
  const u = await one(c.tx, `SELECT u.subject FROM users u JOIN role_assignments r ON r.user_id=u.id JOIN patient_profiles p ON p.user_id=u.id AND p.tenant_id=r.tenant_id
    WHERE u.id=$1 AND r.tenant_id=$2 AND r.role='PATIENT' AND r.revoked_at IS NULL AND u.status='ACTIVE'`, [c.params.userId, c.actor.tenantId])
  if (!u) throw new ApiError(404, 'NOT_FOUND')
  await c.tx.query(`INSERT INTO patient_contacts (tenant_id, user_id, phone, recorded_by, recorded_at) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (tenant_id, user_id) DO UPDATE SET phone=$3, recorded_by=$4, recorded_at=$5`, [c.actor.tenantId, c.params.userId, phone, c.actor.userId, c.now])
  await c.tx.query('UPDATE patient_invites SET revoked_at=$3 WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL AND revoked_at IS NULL', [c.actor.tenantId, c.params.userId, c.now])
  const code = newCode(), expiresAt = new Date(c.now.getTime() + INVITE_MS)
  const i = await insert(c.tx, 'patient_invites', { tenant_id: c.actor.tenantId, user_id: c.params.userId, code_hash: sha(code), issued_by: c.actor.userId, issued_at: c.now, expires_at: expiresAt })
  return { id: i.id, subject: u.subject, expiresAt: expiresAt.toISOString(), secret: { code: `${code.slice(0, 5)}-${code.slice(5)}` } }
}

/* ---------- password ---------- */
const N = 32768, R = 8, P = 3
const derive = (password: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(password.normalize('NFKC'), salt, 32, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))))
const hashPassword = async (password: string) => { const salt = randomBytes(16); return `scrypt-${N}-${R}-${P}$${salt.toString('base64url')}$${(await derive(password, salt)).toString('base64url')}` }
const NOBODY = `x$${randomBytes(16).toString('base64url')}$${randomBytes(32).toString('base64url')}`
/** A missing account costs the same time as a wrong password. */
export async function passwordMatches(password: string, stored: string | null) {
  const [, salt, key] = (stored ?? NOBODY).split('$')
  return timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64url')), Buffer.from(key!, 'base64url')) && stored !== null
}

/* ---------- card activation ---------- */
interface Invite { id: string; tenant_id: string; user_id: string; subject: string }
const NOT_VALID = () => conflict('INVITE_NOT_VALID') // one answer for unknown, used, revoked and expired
const findInvite = async (db: Pool | Tx, raw: unknown, now: Date): Promise<Invite> => {
  const code = inviteCode(raw)
  const i = code && (await db.query(`SELECT i.id, i.tenant_id, i.user_id, u.subject FROM patient_invites i JOIN users u ON u.id=i.user_id JOIN organizations o ON o.id=i.tenant_id
    JOIN role_assignments r ON r.user_id=i.user_id AND r.tenant_id=i.tenant_id AND r.role='PATIENT' AND r.revoked_at IS NULL
    WHERE i.code_hash=$1 AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > $2 AND u.status='ACTIVE' AND o.status='ACTIVE'`, [sha(code), now])).rows[0]
  if (!i) throw NOT_VALID()
  return i
}
const asPatient = (i: Invite): Actor => ({ userId: i.user_id, tenantId: i.tenant_id, role: 'PATIENT', displayName: '', sessionId: '' })
const lock = (tx: Tx, i: Invite) => tx.query('SELECT 1 FROM patient_invites WHERE id=$1 FOR UPDATE', [i.id])

export async function sendChallenge(pool: Pool, otp: OtpSender | null, now: Date, body: { code?: unknown; channel?: unknown }) {
  const channel: OtpChannel = body.channel === 'SMS' ? 'SMS' : 'WHATSAPP'
  const i = await findInvite(pool, body.code, now), actor = asPatient(i)
  if (!otp) throw conflict('OTP_NOT_SENT')
  const id = randomUUID(), code = String(randomInt(1_000_000)).padStart(6, '0')
  // the slot is taken before sending, so parallel requests cannot flood the phone
  const phone = await withTenant(pool, i.tenant_id, async (tx) => {
    await lock(tx, i)
    await findInvite(tx, body.code, now)
    const s = await one(tx, 'SELECT count(*)::int AS n, max(sent_at) AS last FROM phone_challenges WHERE invite_id=$1 AND failed_at IS NULL', [i.id])
    if (s.n >= OTP_SENDS) throw conflict('OTP_LIMIT_REACHED')
    if (s.last && now.getTime() - s.last.getTime() < OTP_GAP_MS) throw conflict('OTP_TOO_SOON')
    await tx.query('UPDATE phone_challenges SET expires_at=$2 WHERE invite_id=$1 AND expires_at > $2', [i.id, now])
    await insert(tx, 'phone_challenges', { id, invite_id: i.id, code_hash: sha(`${id}:${code}`), channel, sent_at: now, expires_at: new Date(now.getTime() + OTP_MS) })
    return (await one(tx, 'SELECT phone FROM patient_contacts WHERE user_id=$1', [i.user_id]))!.phone as string
  })
  try { await otp.send(phone, code, channel) } catch (e) {
    const reason = e instanceof Error && /^CERILAS_[A-Z]+_\d+$/.test(e.message) ? e.message : 'OTP_PROVIDER_UNREACHABLE'
    await withTenant(pool, i.tenant_id, async (tx) => {
      await tx.query('UPDATE phone_challenges SET failed_at=$2, expires_at=$2 WHERE id=$1', [id, now])
      await audit(tx, actor, now, { action: 'sendPhoneCode', result: 'REJECTED', reason, objectId: i.id })
    })
    throw conflict('OTP_NOT_SENT')
  }
  await withTenant(pool, i.tenant_id, (tx) => audit(tx, actor, now, { action: 'sendPhoneCode', result: 'ACCEPTED', reason: channel, objectId: i.id }))
  return { challengeId: id, subject: i.subject, phone: `•••• ${phone.slice(-4)}`, channel }
}

export async function completeInvite(pool: Pool, now: Date, body: { challengeId?: unknown; code?: unknown; otp?: unknown; password?: unknown }, openSession: (tx: Tx, userId: string, tenantId: string) => Promise<string>) {
  const { password, otp } = body
  const i = await findInvite(pool, body.code, now), actor = asPatient(i)
  if (typeof password !== 'string' || password.length < PASSWORD_MIN || password.length > 128 || password.toLowerCase() === i.subject.toLowerCase()) throw invalid('PASSWORD_NOT_VALID')
  if (typeof body.challengeId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.challengeId)) throw conflict('OTP_EXPIRED')
  const hash = await hashPassword(password)
  // refusals are returned, not thrown, so the attempt counter is committed
  const r = await withTenant(pool, i.tenant_id, async (tx): Promise<{ token: string } | { refused: string }> => {
    await lock(tx, i)
    await findInvite(tx, body.code, now)
    const refuse = async (reason: string) => { await audit(tx, actor, now, { action: 'activatePatientAccess', result: 'REJECTED', reason, objectId: i.id }); return { refused: reason } }
    const c = await one(tx, 'SELECT id, code_hash, attempts FROM phone_challenges WHERE id=$1 AND invite_id=$2 AND expires_at > $3 AND failed_at IS NULL', [body.challengeId, i.id, now])
    if (!c || c.attempts >= OTP_TRIES) return refuse('OTP_EXPIRED')
    if (typeof otp !== 'string' || !timingSafeEqual(Buffer.from(sha(`${c.id}:${otp.trim()}`)), Buffer.from(c.code_hash))) {
      await tx.query('UPDATE phone_challenges SET attempts=attempts+1 WHERE id=$1', [c.id])
      return refuse('OTP_WRONG')
    }
    await tx.query('UPDATE patient_invites SET used_at=$2 WHERE id=$1', [i.id, now])
    await tx.query('UPDATE phone_challenges SET expires_at=$2 WHERE id=$1', [c.id, now])
    await tx.query('INSERT INTO patient_passwords (tenant_id, user_id, password_hash, set_at) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, user_id) DO UPDATE SET password_hash=$3, set_at=$4', [i.tenant_id, i.user_id, hash, now])
    await tx.query(`UPDATE sessions SET revoked_at=$3 WHERE user_id=$1 AND tenant_id=$2 AND role='PATIENT' AND revoked_at IS NULL`, [i.user_id, i.tenant_id, now])
    const token = await openSession(tx, i.user_id, i.tenant_id)
    await audit(tx, actor, now, { action: 'activatePatientAccess', result: 'ACCEPTED', objectId: i.id })
    return { token }
  })
  if ('refused' in r) throw conflict(r.refused)
  return { token: r.token, role: 'PATIENT', subject: i.subject }
}
