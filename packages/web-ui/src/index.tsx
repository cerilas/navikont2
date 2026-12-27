import { ChevronRight, CircleCheck, Info, OctagonAlert, TriangleAlert } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { Alert, AlertDescription } from './ui/alert.tsx'
import { Badge as UiBadge } from './ui/badge.tsx'
import { Button } from './ui/button.tsx'
import { Checkbox } from './ui/checkbox.tsx'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible.tsx'
import { Input } from './ui/input.tsx'
import { Label } from './ui/label.tsx'
import { RadioGroup, RadioGroupItem } from './ui/radio-group.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'
import { Table as UiTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table.tsx'
import { Textarea } from './ui/textarea.tsx'
export { Button }

/* ---------- API client: same-origin cookie session, CSRF header kept in memory only ---------- */
let csrf: string | null = null
export class ApiFailure extends Error { constructor(readonly status: number, readonly code: string, readonly details: any) { super(code) } }
async function call(method: string, path: string, body?: unknown, key?: string) {
  let r: Response
  try { r = await fetch(`/api/v1${path}`, { method, credentials: 'same-origin', headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(csrf && { 'x-csrf-token': csrf }), ...(key && { 'idempotency-key': key }) }, body: body === undefined ? undefined : JSON.stringify(body) }) }
  catch { throw new ApiFailure(0, 'NETWORK', null) }
  const j = await r.json().catch(() => null)
  if (!r.ok) throw new ApiFailure(r.status, j?.error ?? 'UNKNOWN', j?.details)
  return j
}
export const api = {
  get: (path: string) => call('GET', path),
  /** The caller passes one key per user intention, so a retry repeats the same command instead of issuing a new one. */
  command: (path: string, body: unknown, key: string = crypto.randomUUID()) => call('POST', path, body, key),
  login: async (subject: string, code: string, role: string) => { const r = await call('POST', '/auth/session', { subject, code, role, client: 'web' }); csrf = r.csrf; return r },
  logout: async () => { await call('POST', '/auth/logout', {}); csrf = null },
  me: async () => { const r = await call('GET', '/me'); csrf = r.csrf; return r },
}

/* ---------- plain-language errors ---------- */
const ERRORS: Record<string, string> = {
  NETWORK: 'Sunucuya ulaşılamadı. İşlem kaydedilmedi; bağlantınızı kontrol edip yeniden deneyin.', NOT_AUTHENTICATED: 'Oturumunuz sona erdi. Yeniden giriş yapın.', LOGIN_FAILED: 'Kullanıcı adı veya giriş kodu hatalı.', TOO_MANY_ATTEMPTS: 'Çok fazla hatalı deneme yapıldı. 15 dakika sonra yeniden deneyin.',
  STALE_VERSION: 'Bu dosya siz açtıktan sonra değişti. Güncel bilgiyi inceleyip yeniden onaylayın.', RED_FLAGS_UNRESOLVED: 'Açık veya değerlendirilmemiş kırmızı bayrak var. Tümü “Yok” olmadan uygunluk onaylanamaz.', IDENTITY_NOT_CONFIRMED: 'Uygunluk için kimlik doğrulaması gerekir.', HOLD_OPEN: 'Açık güvenlik bekletmesi var. Önce bekletme kararını kaydedin.',
  CREDENTIAL_NOT_VALID: 'Hekim yetkiniz geçerli değil. İmza gerektiren işlemler kapalı; yöneticinize başvurun.', CURRENT_INSTRUCTION_REQUIRED: 'Kapanış kararında hastanın göreceği güncel talimat zorunludur.', PFM_CLINICAL_VERIFICATION_REQUIRED: 'Önce doğru kasılmanın klinik doğrulaması kaydedilmelidir.', DECISION_AWAITING_PUBLICATION: 'Onaylanmış ama yayımlanmamış bir karar var. Önce onu yayımlayın.',
  PLAN_CHANGE_REQUIRED: 'Güncellemenin türünü seçin: ilerlet, uyarla veya geri adım.', PLAN_NOT_CHANGED: '“Uyarla” için en az bir plan alanı değişmelidir. Yalnız kontrol tarihini değiştirmek yeni plan oluşturmaz.', NEXT_REVIEW_AND_INSTRUCTION_REQUIRED: 'İnceleme sürecekse yeni kontrol tarihi ve hastanın bu arada izleyeceği talimat zorunludur.',
  FEATURE_DISABLED: 'Bu özellik kurumunuzda kapalı.', RETIREMENT_INCOMPLETE: 'Her etkin destek için bir sonuç seçilmelidir. Program kapatılmadı.', SUPPORT_ALREADY_ASSIGNED: 'Bu destek zaten atanmış.', CONTENT_BLOCKED: 'Bu içeriğin açık onay engelleri var; onaylanamaz.', FEATURE_OUT_OF_SCOPE: 'Bu özellik onaylı kapsam dışında; açılamaz.', ROLE_NOT_ALLOWED: 'Bu işlem için yetkiniz yok.', ASSIGNED_AT_REVIEW_ONLY: 'Destek ataması orta kontrol veya erken inceleme sırasında yapılır.',
  CANNOT_CHANGE_OWN_ROLE: 'Kendi rolünüzü değiştiremezsiniz.', CANNOT_CHANGE_OWN_CREDENTIAL: 'Kendi hekim yetkinizi değiştiremezsiniz.', SAFETY_PROTOCOL_NOT_APPROVED: 'Onaylı güvenlik protokolü yok. Hasta kabulü kapalı.', ALREADY_EXISTS_OR_CHANGED: 'Bu kayıt zaten var veya az önce değişti. Sayfayı yenileyin.', PHONE_NOT_VALID: 'Telefon numarası geçersiz. 05 ile başlayan bir cep telefonu yazın.', NO_PLAN_TO_CONTINUE: 'Sürdürülecek bir plan yok.', WAITING_FOR_DATA: 'Günlük henüz gönderilmedi.',
}
const DETAILS: Record<string, string> = {
  START_INTERVAL_REQUIRED: 'Başlangıç aralığı', TARGET_REQUIRED: 'Üst sınır', INCREMENT_REQUIRED: 'Artış', MIN_STEP_DAYS_REQUIRED: 'Asgari basamak süresi', APPROVED_STEPS_REQUIRED: 'En az iki onaylı basamak', FIRST_STEP_MUST_EQUAL_START: 'İlk basamak başlangıç aralığına eşit olmalı', STEPS_NOT_INCREASING: 'Basamaklar artan sırada olmalı', STEP_ABOVE_TARGET: 'Basamak üst sınırı aşıyor', PREPARATION_REQUIRED: 'Tekrarlanacak hazırlık ve tamamlanma koşulu', EFFECTIVE_AT_REQUIRED: 'Geçerlilik tarihi', REVIEW_DUE_REQUIRED: 'Kontrol tarihi',
  PFM_CLINICAL_VERIFICATION_REQUIRED: 'Doğru kasılmanın klinik doğrulaması', CAFFEINE_TARGET_SYMPTOM_REQUIRED: 'Hedef belirti', CAFFEINE_LIMITED_BENEFIT_REQUIRED: 'Sınırlı ve değişken yarar açıklaması', CAFFEINE_ATTRIBUTION_REQUIRED: 'Hekim değerlendirmesi onayı', REVIEW_BEFORE_START: 'İnceleme tarihi başlangıçtan sonra olmalı',
}
export function errorText(e: unknown) {
  if (!(e instanceof ApiFailure)) return 'Beklenmeyen bir hata oluştu. İşlem kaydedilmedi.'
  if (['INVALID_PLAN', 'INVALID_ORDER'].includes(e.code)) return `Eksik veya hatalı: ${(e.details as string[]).map((d) => DETAILS[d] ?? d).join(', ')}.`
  if (e.code === 'INVALID_INPUT') return 'Zorunlu alanlardan biri boş veya geçersiz.'
  return ERRORS[e.code] ?? `İşlem yapılamadı (${e.code}).`
}

/* ---------- data + actions ---------- */
export function useData<T = any>(path: string | null) {
  const [s, set] = useState<{ data: T | null; error: string | null }>({ data: null, error: null })
  const load = useCallback(async () => { if (!path) return; try { set({ data: await api.get(path), error: null }) } catch (e) { set((p) => ({ ...p, error: errorText(e) })) } }, [path])
  useEffect(() => { set({ data: null, error: null }); void load() }, [load])
  return { ...s, reload: load }
}
/** Runs one command at a time and keeps its idempotency key until it succeeds. */
export function useAction(done?: () => unknown) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [key, setKey] = useState(() => crypto.randomUUID())
  const run = async (path: string, body: unknown) => {
    if (busy) return null
    setBusy(true); setError(null)
    try { const r = await api.command(path, body, key); setKey(crypto.randomUUID()); await done?.(); return r }
    catch (e) { if (!(e instanceof ApiFailure && e.status === 0)) setKey(crypto.randomUUID()); setError(errorText(e)); return null }
    finally { setBusy(false) }
  }
  return { run, busy, error }
}

/* ---------- formatting ---------- */
export const dt = (v: string | null | undefined, tz?: string) => (v ? new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(new Date(v)) : '—')
export const day = (v: string | null | undefined, tz?: string) => (v ? new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeZone: tz }).format(new Date(v)) : '—')
export const duration = (ms: number | null) => (ms === null ? 'Kayıt yok' : `${Math.floor(ms / 3_600_000)} sa ${Math.floor((ms % 3_600_000) / 60_000)} dk`)

/* ---------- components ---------- */
export type Tone = 'neutral' | 'info' | 'ok' | 'warn' | 'stop'
const TEXT: Record<Tone, string> = { neutral: 'text-muted-foreground', info: 'text-info', ok: 'text-ok', warn: 'text-warn', stop: 'text-stop' }
const TONE: Record<Tone, string> = { neutral: 'border-border bg-secondary text-foreground', info: 'border-info-line bg-info-bg text-info', ok: 'border-ok-line bg-ok-bg text-ok', warn: 'border-warn-line bg-warn-bg text-warn', stop: 'border-stop-line bg-stop-bg text-stop' }
const ICON = { neutral: Info, info: Info, ok: CircleCheck, warn: TriangleAlert, stop: OctagonAlert }
/** Status is a dot and a word; the word always carries the meaning. */
export const Badge = ({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) => <UiBadge variant="outline" className={`gap-1.5 border-0 px-0 text-[13px] whitespace-normal ${TEXT[tone]}`}><span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" /><span>{children}</span></UiBadge>
/** `label` turns the message into a named region, used for an open safety hold. */
export function Notice({ tone = 'info', label, children }: { tone?: Tone; label?: string; children: ReactNode }) {
  const Icon = ICON[tone]
  return <Alert role={label ? 'region' : tone === 'stop' ? 'alert' : 'status'} aria-label={label} className={`my-3 ${TONE[tone]}`}><Icon aria-hidden /><AlertDescription className="block text-foreground">{children}</AlertDescription></Alert>
}
/** A plain section. `fold` keeps secondary information one tap away. */
export function Panel({ title, aside, fold, children }: { title: string; aside?: ReactNode; fold?: boolean; children?: ReactNode }) {
  const extra = aside !== undefined && <div className="shrink-0 text-[13px] text-muted-foreground tabular-nums">{aside}</div>
  if (!fold) return <section className="panel"><div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><h2>{title}</h2>{extra}</div>{children && <div className="mt-3">{children}</div>}</section>
  return <Collapsible asChild><section className="panel"><div className="flex items-baseline justify-between gap-3"><h2><CollapsibleTrigger className="group -mx-1.5 flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11">{title}<ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" /></CollapsibleTrigger></h2>{extra}</div><CollapsibleContent className="mt-3">{children}</CollapsibleContent></section></Collapsible>
}
export const Empty = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>
export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string, hintId?: string) => ReactNode }) { const id = useId(); return <div className="my-4 grid max-w-2xl gap-2"><Label htmlFor={id}>{label}</Label>{children(id, hint ? `${id}-h` : undefined)}{hint && <small id={`${id}-h`}>{hint}</small>}</div> }
export const Text = ({ label, value, onChange, area, type = 'text', hint, required }: { label: string; value: string; onChange: (v: string) => void; area?: boolean; type?: string; hint?: string; required?: boolean }) => (
  <Field label={label} hint={hint}>{(id, h) => (area ? <Textarea id={id} aria-describedby={h} rows={3} value={value} required={required} onChange={(e) => onChange(e.target.value)} className="bg-card shadow-none" /> : <Input id={id} aria-describedby={h} type={type} value={value} required={required} onChange={(e) => onChange(e.target.value)} className="bg-card shadow-none" />)}</Field>
)
/** Nothing is ever preselected: an empty value leaves every option off. */
export function Choice<T extends string>({ legend, value, options, onChange, filter }: { filter?: boolean; legend: string; value: T | null; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  const id = useId()
  if (filter) return <fieldset className="max-w-full"><legend className="sr-only">{legend}</legend><RadioGroup aria-label={legend} value={value ?? ''} onValueChange={(v) => onChange(v as T)} className="flex gap-1 overflow-x-auto rounded-lg bg-secondary p-1">{options.map(([v, l]) => <Label key={v} htmlFor={`${id}-${v}`} className="min-h-8 cursor-pointer rounded-md px-3 whitespace-nowrap text-muted-foreground hover:text-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring has-data-[state=checked]:bg-card has-data-[state=checked]:text-foreground has-data-[state=checked]:shadow-xs"><RadioGroupItem id={`${id}-${v}`} value={v} className="sr-only" />{l}</Label>)}</RadioGroup></fieldset>
  return <fieldset className="my-4"><legend className="mb-2 text-sm font-medium">{legend}</legend><RadioGroup aria-label={legend} value={value ?? ''} onValueChange={(v) => onChange(v as T)} className="flex flex-wrap gap-2">{options.map(([v, l]) => <Label key={v} htmlFor={`${id}-${v}`} className="min-h-9 cursor-pointer rounded-md border border-input bg-card px-3 py-1.5 leading-5 hover:bg-accent has-data-[state=checked]:border-info has-data-[state=checked]:bg-info-bg has-data-[state=checked]:text-info"><RadioGroupItem id={`${id}-${v}`} value={v} className="shadow-none data-[state=checked]:border-info [&_svg]:fill-info" />{l}</Label>)}</RadioGroup></fieldset>
}
export function Check({ checked, onChange, disabled, name, children }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; name?: string; children: ReactNode }) {
  const id = useId()
  return <div className="my-2 flex items-start gap-2"><Checkbox id={id} aria-label={name} checked={checked} disabled={disabled} onCheckedChange={(x) => onChange(x === true)} className="mt-0.5 shadow-none" />{children && <Label htmlFor={id} className="leading-5 font-normal">{children}</Label>}</div>
}
export const Pick = ({ label, value, options, onChange }: { label: string; value: string; options: readonly (readonly [string, string])[]; onChange: (v: string) => void }) => (
  <Field label={label}>{(id) => <Select value={value} onValueChange={onChange}><SelectTrigger id={id} className="w-full bg-card shadow-none"><SelectValue placeholder="Seçin" /></SelectTrigger><SelectContent position="popper">{options.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent></Select>}</Field>
)
export const Disclosure = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <Collapsible className="my-2"><CollapsibleTrigger className="group -mx-1.5 flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left font-medium outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"><ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />{title}</CollapsibleTrigger><CollapsibleContent className="pt-1 pb-2">{children}</CollapsibleContent></Collapsible>
)
/** On a narrow surface each row becomes a short labelled list (styles.css `.tbl`); the explicit roles keep it a table for assistive technology. */
export const Table = ({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) => (rows.length === 0 ? <Empty>{empty}</Empty> : <div className="tbl"><UiTable role="table"><TableHeader role="rowgroup"><TableRow role="row" className="hover:bg-transparent">{head.map((h) => <TableHead key={h} scope="col" role="columnheader" className="h-9 text-[13px] font-normal text-muted-foreground first:pl-0">{h}</TableHead>)}</TableRow></TableHeader><TableBody role="rowgroup">{rows.map((r, i) => <TableRow key={i} role="row" className="hover:bg-transparent">{r.map((c, k) => <TableCell key={k} role="cell" data-label={head[k]} className="py-3 align-top whitespace-normal tabular-nums first:pl-0">{c}</TableCell>)}</TableRow>)}</TableBody></UiTable></div>)
export const Facts = ({ items }: { items: [string, ReactNode][] }) => <dl className="my-3 grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-4">{items.map(([k, v]) => <div key={k}><dt className="text-[13px] text-muted-foreground">{k}</dt><dd className="mt-0.5 font-medium tabular-nums">{v}</dd></div>)}</dl>

/* ---------- shell ---------- */
const Me = createContext<any>(null)
export const useMe = () => useContext(Me)
export function useHash() { const [h, set] = useState(location.hash.slice(1)); useEffect(() => { const f = () => { set(location.hash.slice(1)); window.scrollTo(0, 0) }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, []); return h }
export function Shell({ surface, role, nav, children }: { surface: string; role: string; nav: [string, string][]; children: ReactNode }) {
  const [me, setMe] = useState<any>(undefined), hash = useHash()
  useEffect(() => { api.me().then((m) => setMe(m.role === role ? m : null)).catch(() => setMe(null)) }, [role])
  if (me === undefined) return <p className="p-6 text-muted-foreground">Yükleniyor…</p>
  if (!me) return <Login surface={surface} role={role} onDone={async () => setMe(await api.me())} />
  return (
    <Me.Provider value={me}>
      <a className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus() }}>İçeriğe geç</a>
      <header className="z-40 border-b bg-background md:sticky md:top-0"><div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-3 px-4 sm:px-6 md:gap-x-8">
        <div className="flex min-h-14 items-center"><Brand surface={surface} /></div>
        <div className="ml-auto flex items-center gap-3 md:order-3">{me.environment !== 'production' && <Badge tone="warn">Test ortamı</Badge>}<span className="hidden text-muted-foreground lg:inline">{me.displayName}</span><Button variant="ghost" size="sm" className="-mr-3" onClick={async () => { await api.logout().catch(() => {}); setMe(null) }}>Çıkış</Button></div>
        <nav aria-label="Ana menü" className="-mx-1 flex w-full gap-5 overflow-x-auto px-1 md:order-2 md:w-auto md:flex-1">{nav.map(([h, l]) => <a key={h} href={`#${h}`} aria-current={(hash || nav[0]![0]).startsWith(h) ? 'page' : undefined} className="flex min-h-11 items-center border-b-2 border-transparent whitespace-nowrap text-muted-foreground no-underline hover:text-foreground hover:no-underline md:min-h-14 aria-[current]:border-foreground aria-[current]:text-foreground">{l}</a>)}</nav></div></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-[1280px] px-4 pt-6 pb-16 sm:px-6 sm:pt-10">{children}</main>
    </Me.Provider>
  )
}
function Brand({ surface, large = false }: { surface: string; large?: boolean }) {
  const size = large ? 50 : 32
  return (
    <span className={large ? 'mb-7 flex items-center gap-3' : 'flex items-center gap-2'}>
      <img src="/navikont.svg" alt="" width={size} height={size} className="shrink-0" />
      <span className="flex flex-col">
        <span className={`font-semibold tracking-[-0.045em] ${large ? 'text-[26px] leading-7' : 'text-base leading-5'}`}>Navikont</span>
        <span className={`font-medium tracking-normal text-muted-foreground ${large ? 'text-sm leading-5' : 'text-xs leading-4'}`}>{surface}</span>
      </span>
    </span>
  )
}
function Login({ surface, role, onDone }: { surface: string; role: string; onDone: () => void }) {
  const [u, setU] = useState(''), [c, setC] = useState(''), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(null); try { await api.login(u.trim(), c, role); onDone() } catch (x) { setErr(errorText(x)) } finally { setBusy(false) } }
  return <main className="grid min-h-svh place-items-center p-6"><form onSubmit={submit} className="w-full max-w-xs"><h1><Brand surface={surface} large /></h1><Text label="Kullanıcı adı" value={u} onChange={setU} required /><Text label="Giriş kodu" type="password" value={c} onChange={setC} required />{err && <Notice tone="stop">{err}</Notice>}<Button className="mt-2 mb-4 h-10 w-full" disabled={busy}>{busy ? 'Giriş yapılıyor…' : 'Giriş yap'}</Button><small className="block leading-5">Test ortamı. Gerçek kimlik doğrulama henüz bağlanmadı.</small></form></main>
}
