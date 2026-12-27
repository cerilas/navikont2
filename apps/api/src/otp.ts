/** Delivery of one-time codes. Neither the code nor the phone number may appear in a log or an error. */
export type OtpChannel = 'WHATSAPP' | 'SMS'
export interface OtpSender { send(phone: string, code: string, channel: OtpChannel): Promise<void> }

export interface CerilasConfig { baseUrl: string; email: string; password: string }
/** For the whole delivery, sign-in included: shorter than the 15 s the patient app waits for an answer. */
const TIMEOUT_MS = 12_000

export class CerilasSender implements OtpSender {
  private token: string | null = null
  constructor(private readonly c: CerilasConfig, private readonly http: typeof fetch = fetch) {
    if (new URL(c.baseUrl).protocol !== 'https:') throw new Error('CERILAS_BASE_URL must use https')
  }
  private post(path: string, body: unknown, signal: AbortSignal, token?: string) {
    return this.http(new URL(path, this.c.baseUrl), { method: 'POST', redirect: 'error', signal, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
  }
  private async login(signal: AbortSignal) {
    const r = await this.post('/api/auth/login', { email: this.c.email, password: this.c.password }, signal)
    const token = r.ok ? ((await r.json().catch(() => null)) as { token?: unknown } | null)?.token : null
    if (typeof token !== 'string' || !token) throw new Error(`CERILAS_LOGIN_${r.status}`)
    return (this.token = token)
  }
  async send(phone: string, code: string, channel: OtpChannel) {
    const [path, body]: [string, object] = channel === 'WHATSAPP'
      ? ['/api/sms/whatsapp-otp', { to: phone, code }]
      : ['/api/sms/send', { no: phone.replace(/^\+90/, ''), msg: `Navikont doğrulama kodunuz: ${code}. Kodu kimseyle paylaşmayın.` }]
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    let r = await this.post(path, body, signal, this.token ?? (await this.login(signal)))
    if (r.status === 401) r = await this.post(path, body, signal, await this.login(signal)) // the stored token expired; a refused request sent nothing
    const reply = (await r.json().catch(() => null)) as { success?: unknown; error?: unknown } | null
    if (!r.ok || reply?.success === false || reply?.error) throw new Error(`CERILAS_SEND_${r.status}`)
  }
}

/** All three variables or none: a half-configured provider stops the start instead of failing at the first patient. */
export function otpFromEnv(env: NodeJS.ProcessEnv): OtpSender | null {
  const { CERILAS_BASE_URL: baseUrl, CERILAS_EMAIL: email, CERILAS_PASSWORD: password } = env
  if (!baseUrl && !email && !password) return null
  if (!baseUrl || !email || !password) throw new Error('CERILAS_BASE_URL, CERILAS_EMAIL and CERILAS_PASSWORD must be set together')
  return new CerilasSender({ baseUrl, email, password })
}
