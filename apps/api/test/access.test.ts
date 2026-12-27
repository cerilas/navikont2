import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { API_PREFIX } from '@navikont/contracts'
import { withTenant } from '@navikont/db'
import { CerilasSender, otpFromEnv } from '../src/otp.ts'
import { createApp } from '../src/app.ts'
import { mobile } from '../src/access.ts'
import { Client, HOUR, World, ok, type Res } from './world.ts'

const PHONE = '0510 000 00 01', E164 = '+905100000001', PW = 'mavi-kapi-42' // unassigned number, never sent to
let w: World
beforeEach(async () => { w = await World.create() })
afterEach(async () => { await w.close() })
const post = async (path: string, body: object, server = w.server): Promise<Res> => { const r = await request(server).post(API_PREFIX + path).send(body); return { status: r.status, body: r.body } }
const issue = async (userId = w.seeded.users.a, phone = PHONE) => ok(await w.admin.cmd('issueInvite', { userId }, { phone }))
const challenge = (code: string, channel?: string) => post('/auth/invite/challenge', { code, channel })
const complete = (code: string, challengeId: string, otp: string, password = PW) => post('/auth/invite/complete', { code, challengeId, otp, password })
const signIn = (subject: string, code: string) => post('/auth/session', { subject, code, client: 'mobile', role: 'PATIENT' })
const activate = async (code: string, password = PW) => { const c = ok(await challenge(code)); return ok(await complete(code, c.challengeId, w.otp.at(-1)!.code, password)) }
const wrong = (code: string) => (code === '000000' ? '000001' : '000000')

describe('clinic card to signed-in patient', () => {
  it('a new patient is added, activates the card with the phone code, sets a password and waits for the doctor', async () => {
    const g = ok(await w.admin.cmd('grantRole', {}, { subject: 'yeni.hasta', displayName: 'Sentetik Yeni', role: 'PATIENT', siteId: w.seeded.tenant.siteId, recordRef: 'SENTETIK-900' }))
    const card = await issue(g.userId)
    expect(card).toMatchObject({ subject: 'yeni.hasta' }); expect(card.code).toMatch(/^[2-9A-Z]{5}-[2-9A-Z]{5}$/)
    const c = ok(await challenge(`navikont:${card.code.toLowerCase()}`))
    expect(c).toMatchObject({ subject: 'yeni.hasta', phone: '•••• 0001', channel: 'WHATSAPP' }); expect(JSON.stringify(c)).not.toContain(w.otp[0]!.code)
    expect(w.otp).toEqual([{ phone: E164, code: expect.stringMatching(/^\d{6}$/), channel: 'WHATSAPP' }])
    const s = ok(await complete(card.code, c.challengeId, w.otp[0]!.code)), me = new Client(w, s.token)
    expect(ok(await me.get('/me')).role).toBe('PATIENT'); expect(ok(await me.get('/me/episode')).episodeId).toBeNull()
    expect((await w.sql('SELECT count(*)::int AS n FROM program_episodes'))[0].n).toBe(0) // access is not a clinical state
    expect(ok(await w.doctor.get('/clinician/patients')).map((p: any) => p.patient)).toContain('Sentetik Yeni')
    expect((await signIn('yeni.hasta', PW)).status).toBe(200)
  })
  it('after activation only the own password works, and other accounts keep the test code', async () => {
    await activate((await issue()).code)
    expect((await signIn('hasta.a', 'test-code')).status).toBe(401); expect((await signIn('hasta.a', PW)).status).toBe(200)
    expect((await signIn('hasta.b', 'test-code')).status).toBe(200); expect((await signIn('hasta.b', PW)).status).toBe(401)
  })
  it('a new card resets a forgotten password, closes the old card and ends open sessions', async () => {
    const first = await issue(), second = await issue()
    expect((await challenge(first.code)).body.error).toBe('INVITE_NOT_VALID')
    const s = await activate(second.code); w.advance(2 * 60_000)
    await activate((await issue()).code, 'yeni-sifre-77')
    expect((await new Client(w, s.token).get('/me')).status).toBe(401)
    expect((await signIn('hasta.a', PW)).status).toBe(401); expect((await signIn('hasta.a', 'yeni-sifre-77')).status).toBe(200)
  })
})

describe('refusals', () => {
  it('a card works once, expires after 72 hours and stops when the role is revoked; every case looks the same', async () => {
    const used = await issue(); await activate(used.code)
    const late = await issue(w.seeded.users.b); w.advance(73 * HOUR)
    for (const code of [used.code, late.code, 'AAAAA-AAAAA', '', null]) expect(await challenge(code as string)).toMatchObject({ status: 409, body: { error: 'INVITE_NOT_VALID' } })
    w.admin = await w.login('yonetici')
    const open = await issue(w.seeded.users.b), role = ok(await w.admin.get('/admin/overview')).roles.find((r: any) => r.user_id === w.seeded.users.b)
    ok(await w.admin.cmd('revokeRole', { roleId: role.id }, { reason: 'sentetik' })); expect((await challenge(open.code)).body.error).toBe('INVITE_NOT_VALID')
  })
  it('a wrong code is counted, five close the challenge, and a late or replaced code is refused', async () => {
    const { code } = await issue(), a = ok(await challenge(code)), right = w.otp[0]!.code
    for (let n = 0; n < 5; n++) expect((await complete(code, a.challengeId, wrong(right))).body.error).toBe('OTP_WRONG')
    expect((await complete(code, a.challengeId, right)).body.error).toBe('OTP_EXPIRED')
    w.advance(61_000); const b = ok(await challenge(code)); w.advance(61_000); const c = ok(await challenge(code))
    expect((await complete(code, b.challengeId, w.otp[1]!.code)).body.error).toBe('OTP_EXPIRED')
    w.advance(5 * 60_000 + 1); expect((await complete(code, c.challengeId, w.otp[2]!.code)).body.error).toBe('OTP_EXPIRED')
  })
  it('one phone cannot be flooded: a minute between codes, five per card, also in parallel', async () => {
    const { code } = await issue()
    const burst = await Promise.all(Array.from({ length: 6 }, () => challenge(code)))
    expect(burst.filter((r) => r.status === 200)).toHaveLength(1); expect(w.otp).toHaveLength(1); expect((await challenge(code)).body.error).toBe('OTP_TOO_SOON')
    for (let n = 0; n < 4; n++) { w.advance(61_000); ok(await challenge(code, 'SMS')) }
    w.advance(61_000); expect((await challenge(code)).body.error).toBe('OTP_LIMIT_REACHED'); expect(w.otp.at(-1)!.channel).toBe('SMS')
  })
  it('a failed delivery is reported, leaves no usable code and can be retried at once', async () => {
    const { code } = await issue(); w.otpFails = true; expect(await challenge(code)).toMatchObject({ status: 409, body: { error: 'OTP_NOT_SENT' } })
    w.otpFails = false; ok(await challenge(code, 'SMS'))
  })
  it('two phones finishing the same card at once: exactly one wins', async () => {
    const { code } = await issue(), c = ok(await challenge(code)), otp = w.otp[0]!.code
    const r = await Promise.all([complete(code, c.challengeId, otp, 'sifre-bir-1'), complete(code, c.challengeId, otp, 'sifre-iki-2')])
    expect(r.map((x) => x.status).sort()).toEqual([200, 409])
  })
  it('weak passwords are refused without spending the card or an attempt', async () => {
    const { code } = await issue(), c = ok(await challenge(code)), otp = w.otp[0]!.code
    for (const p of ['kisa', 'hasta.a', 'x'.repeat(129)]) expect((await complete(code, c.challengeId, otp, p)).body.error).toBe('PASSWORD_NOT_VALID')
    ok(await complete(code, c.challengeId, otp))
  })
  it('only an admin issues cards, only for a patient of the own clinic, only to a Turkish mobile number', async () => {
    for (const c of [w.doctor, w.a]) expect((await c.cmd('issueInvite', { userId: w.seeded.users.a }, { phone: PHONE })).status).toBe(403)
    for (const userId of [w.seeded.users.op, w.seeded.users.doctor, crypto.randomUUID()]) expect((await w.admin.cmd('issueInvite', { userId }, { phone: PHONE })).status).toBe(404)
    for (const phone of ['0212 000 00 00', '+4915100000000', '123']) expect((await w.admin.cmd('issueInvite', { userId: w.seeded.users.a }, { phone })).body.error).toBe('PHONE_NOT_VALID')
    expect(['5100000001', '05100000001', '905100000001', '+90 (510) 000-00-01'].map(mobile)).toEqual([E164, E164, E164, E164])
  })
  it('guessing is limited per account and per address', async () => {
    for (let n = 0; n < 10; n++) expect((await signIn('hasta.a', 'yanlis-sifre')).status).toBe(401)
    expect((await signIn('hasta.a', 'test-code')).body.error).toBe('TOO_MANY_ATTEMPTS')
    for (let n = 0; n < 10; n++) await challenge('AAAAA-AAAAA')
    expect((await challenge((await issue()).code)).body.error).toBe('TOO_MANY_ATTEMPTS')
  })
  it('production stays closed until the identity decision is made (OD-07)', async () => {
    const app = await createApp({ pool: w.pool, clock: { now: () => w.now }, probe: { beforePublish: async () => {} }, otp: null, config: { appEnv: 'production', datasetId: 'x', buildId: 'x', syntheticLoginCode: null, allowedOrigins: [] } })
    await app.init()
    try { for (const p of ['/auth/session', '/auth/invite/challenge', '/auth/invite/complete']) expect(await post(p, {}, app.getHttpServer())).toMatchObject({ status: 503, body: { error: 'IDENTITY_PROVIDER_NOT_CONFIGURED' } }) } finally { await app.close() }
  })
})

describe('nothing secret is kept', () => {
  it('the code is shown once; no table holds a code, password or token, and the admin view shows no phone or name', async () => {
    const key = 'card-1', args = [{ userId: w.seeded.users.a }, { phone: PHONE }] as const
    const card = ok(await w.admin.cmd('issueInvite', ...args, key)), replay = ok(await w.admin.cmd('issueInvite', ...args, key))
    expect(replay).toMatchObject({ id: card.id, replayed: true }); expect(replay.code).toBeUndefined()
    const roles = () => w.admin.get('/admin/overview').then((r) => ok(r).roles.find((x: any) => x.user_id === w.seeded.users.a))
    expect(await roles()).toMatchObject({ subject: 'hasta.a', name: 'Hasta hesabı', access: 'CARD_ISSUED' })
    const s = await activate(card.code); expect(await roles()).toMatchObject({ access: 'ACTIVE' })
    const overview = JSON.stringify(ok(await w.admin.get('/admin/overview'))); for (const x of ['SENTETIK-00', 'Sentetik Hasta', '5100000001']) expect(overview).not.toContain(x)
    const secrets = [card.code, card.code.replace('-', ''), PW, s.token]
    for (const { t } of await w.sql(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`)) {
      const dump = JSON.stringify(await w.sql(`SELECT * FROM ${t}`)); for (const x of secrets) expect(dump, t).not.toContain(x)
      if (t !== 'patient_contacts') expect(dump, t).not.toContain('5100000001')
    }
    const actions = (await w.sql(`SELECT action, result FROM audit_events WHERE object_id=$1 ORDER BY seq`, [card.id])).map((a) => `${a.action}:${a.result}`)
    expect(actions).toEqual(['issueInvite:ACCEPTED', 'sendPhoneCode:ACCEPTED', 'activatePatientAccess:ACCEPTED'])
  })
  it('phone numbers are invisible to another clinic', async () => {
    await issue(); const n = (t: string) => withTenant(w.pool, t, async (tx) => (await tx.query('SELECT count(*)::int AS n FROM patient_contacts')).rows[0].n)
    expect(await n(w.seeded.tenant.id)).toBe(1); expect(await n(w.seeded.otherTenant.id)).toBe(0)
  })
})

describe('Cerilas adapter', () => {
  const fake = (...replies: [number, unknown][]) => {
    const calls: { url: string; auth: string | undefined; body: any }[] = []
    const http = (async (url: URL, init: RequestInit) => { calls.push({ url: String(url), auth: (init.headers as Record<string, string>).authorization, body: JSON.parse(String(init.body)) }); const [status, body] = replies.shift()!; return new Response(JSON.stringify(body), { status }) }) as unknown as typeof fetch
    return { calls, sender: new CerilasSender({ baseUrl: 'https://sms.example', email: 'e', password: 'p' }, http) }
  }
  it('logs in once, reuses the token, logs in again after 401 and uses the documented shapes', async () => {
    const { calls, sender } = fake([200, { token: 't1' }], [200, { success: true }], [401, {}], [200, { token: 't2' }], [200, {}])
    await sender.send(E164, '123456', 'WHATSAPP'); await sender.send(E164, '654321', 'SMS')
    expect(calls.map((c) => [new URL(c.url).pathname, c.auth])).toEqual([['/api/auth/login', undefined], ['/api/sms/whatsapp-otp', 'Bearer t1'], ['/api/sms/send', 'Bearer t1'], ['/api/auth/login', undefined], ['/api/sms/send', 'Bearer t2']])
    expect(calls[1]!.body).toEqual({ to: E164, code: '123456' }); expect(calls[4]!.body).toMatchObject({ no: '5100000001', msg: expect.stringContaining('654321') })
    expect(calls[4]!.body.msg).not.toMatch(/mesane|idrar|hasta|klinik|tedavi/i)
  })
  it('treats every refusal as not sent and never puts the code or phone in the error', async () => {
    for (const reply of [[500, {}], [400, { error: 'x' }], [200, { success: false }]] as [number, unknown][]) {
      const e = await fake([200, { token: 't' }], reply).sender.send(E164, '123456', 'WHATSAPP').catch((x) => x)
      expect(e).toBeInstanceOf(Error); expect(String(e)).not.toMatch(/123456|510000/)
    }
    await expect(fake([401, {}]).sender.send(E164, '1', 'SMS')).rejects.toThrow('CERILAS_LOGIN_401')
  })
  it('needs all settings or none, and https', () => {
    expect(otpFromEnv({})).toBeNull(); expect(() => otpFromEnv({ CERILAS_EMAIL: 'e' })).toThrow(/together/)
    expect(() => otpFromEnv({ CERILAS_BASE_URL: 'http://x', CERILAS_EMAIL: 'e', CERILAS_PASSWORD: 'p' })).toThrow(/https/)
  })
})
