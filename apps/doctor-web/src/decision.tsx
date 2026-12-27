import { useState } from 'react'
import { Badge, Button, Choice, Disclosure, Notice, Panel, Text, dt, useAction } from '@navikont/web-ui'
import type { Ctx } from './file.tsx'
import { CODE, CODES, DECISION, PLAN_CHANGE, PLAN_TYPE, REVIEW, minutes } from './labels.ts'

const FINAL = ['COMPLETE', 'OFFER_CONTINUATION', 'TRANSFER', 'TERMINATE']
const local = (v: string | null | undefined) => { if (!v) return ''; const d = new Date(v); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) }
const iso = (v: string) => (v ? new Date(v).toISOString() : null)
const num = (v: string) => (v.trim() ? Number(v) : null)

/** Draft → preview → approve and publish. The three axes (review, decision, plan) are always shown separately. */
export function DecisionForm({ f, base, reload, checkpoint: c }: Ctx & { checkpoint: any }) {
  const a = useAction(reload)
  const d = f.decisions.find((x: any) => x.checkpoint_id === c.id && x.status !== 'PUBLISHED'), p0 = d?.payload.plan, tpl = f.planTemplate
  const [code, setCode] = useState<string | null>(d?.code ?? null), [preview, setPreview] = useState(false)
  const [change, setChange] = useState<string | null>(d?.plan_change ?? null)
  const [t, setT] = useState({ rationale: d?.rationale ?? '', patientMessage: d?.patient_message ?? '', d4: d?.payload.d4 ?? '', currentInstruction: d?.payload.currentInstruction ?? '', nextReviewAt: local(d?.payload.nextReviewAt) })
  const [type, setType] = useState<'A_FIXED' | 'B_CONDITIONAL' | 'C_EXTEND_PREPARATION' | null>(p0?.type ?? null), [policy, setPolicy] = useState<'KEEP_OLD_UNTIL_ACTIVATION' | 'SUSPEND_OLD' | null>(p0?.transitionPolicy ?? null)
  const [p, setP] = useState({ start: String(p0?.startMinutes ?? ''), target: String(p0?.targetMinutes ?? tpl.targetMinutes), inc: String(p0?.incrementMinutes ?? tpl.incrementMinutes), days: String(p0?.minStepDays ?? tpl.minStepDays), steps: (p0?.steps ?? []).join(', '), window: p0?.daytimeWindow ?? '', rules: p0?.rules ?? '', preparation: p0?.preparation ?? '', effective: local(p0?.effectiveAt), review: local(p0?.reviewDueAt) })
  const tx = (k: keyof typeof t) => (v: string) => setT({ ...t, [k]: v }), px = (k: keyof typeof p) => (v: string) => setP({ ...p, [k]: v })
  const status = REVIEW[c.status]!
  const publish = () => a.run(`${base}/decisions/${d.id}/publish`, { expectedVersion: f.version })

  if (c.status === 'COMPLETED') return <Panel title="Karar" aside={<Badge tone="ok">{status[0]}</Badge>}><p>Bu kontrol {dt(c.completed_at, f.timezone)} tarihinde tamamlandı. Kararı aşağıdaki geçmişte görebilirsiniz.</p></Panel>
  if (c.status !== 'IN_REVIEW') return (
    <Panel title="Karar" aside={<Badge tone={status[1]}>{status[0]}</Badge>}>
      {c.kind === 'CHECKIN_1' && c.status === 'WAITING_DATA' ? <p>Hastanın günlüğü gönderildiğinde inceleme başlatılabilir.</p> : <p>İnceleme başladığında karar taslağı oluşturabilirsiniz.</p>}
      {a.error && <Notice tone="stop">{a.error}</Notice>}<Button disabled={a.busy || (c.kind === 'CHECKIN_1' && c.status === 'WAITING_DATA' && f.diaries.at(-1)?.status !== 'SUBMITTED')} onClick={() => a.run(`${base}/checkpoints/${c.id}/start`, {})}>İncelemeyi başlat</Button>
      <Reschedule base={base} c={c} reload={reload} />
    </Panel>
  )
  if (d && ['APPROVED', 'PUBLISH_FAILED'].includes(d.status)) return (
    <Panel title="Karar" aside={<Badge tone={DECISION[d.status]![1]}>{DECISION[d.status]![0]}</Badge>}>
      <Notice tone="stop">“{CODE[d.code]}” kararı imzalandı ama yayımlanamadı. Yeni plan etkin değil; hasta önceki durumu görüyor.</Notice>{a.error && <Notice tone="stop">{a.error}</Notice>}<Button disabled={a.busy} onClick={publish}>Yeniden dene</Button>
    </Panel>
  )

  const needsPlan = code === 'PUBLISH_PLAN' || code === 'UPDATE', steps = p.steps.split(',').map((x: string) => Number(x.trim())).filter((n: number) => n > 0)
  const fill = () => { const s = Number(p.start), target = Number(p.target), inc = Number(p.inc); if (s > 0 && inc > 0 && target >= s) { const o = []; for (let x = s; x <= target; x += inc) o.push(x); px('steps')(o.join(', ')) } }
  const plan = needsPlan ? { type, startMinutes: type === 'C_EXTEND_PREPARATION' ? null : num(p.start), targetMinutes: type === 'B_CONDITIONAL' ? num(p.target) : null, incrementMinutes: type === 'B_CONDITIONAL' ? num(p.inc) : null, minStepDays: type === 'B_CONDITIONAL' ? num(p.days) : null, steps: type === 'B_CONDITIONAL' ? steps : [], daytimeWindow: p.window || null, rules: p.rules, preparation: type === 'C_EXTEND_PREPARATION' ? p.preparation : null, effectiveAt: iso(p.effective), reviewDueAt: iso(p.review), ...(policy && { transitionPolicy: policy }) } : null
  const hasPlan = f.plans.some((x: any) => x.state === 'ACTIVE')
  const instruct = !!code && (FINAL.includes(code) || code === 'KEEP_REVIEWING')
  const ready = code && (code !== 'UPDATE' || change) && (code !== 'KEEP_REVIEWING' || t.nextReviewAt) && t.rationale.trim() && t.patientMessage.trim() && (!needsPlan || (type && p.effective && p.review && (!hasPlan || policy))) && (!instruct || t.currentInstruction.trim())
  const save = async () => { if (await a.run(`${base}/checkpoints/${c.id}/decisions`, { code, rationale: t.rationale, patientMessage: t.patientMessage, d4: t.d4 || null, currentInstruction: t.currentInstruction || null, nextReviewAt: iso(t.nextReviewAt), plan, planChange: code === 'UPDATE' ? change : null })) setPreview(true) }

  if (preview && d) return (
    <Panel title="Hasta önizlemesi" aside={<Badge>Taslak</Badge>}>
      <div className="preview"><h3>Doktorunuzun mesajı</h3><p>{d.patient_message}</p>{d.payload.d4 && <p>{d.payload.d4}</p>}{p0 && <><h3>Planınız</h3><p>{p0.startMinutes ? `Başlangıç işeme aralığınız: ${p0.startMinutes} dakika` : 'Hazırlık dönemi uzatıldı'}</p>{p0.preparation && <p>{p0.preparation}</p>}<p>Plan başlangıç tarihi: {dt(p0.effectiveAt, f.timezone)}<br />Klinik gözden geçirme tarihi: {dt(p0.reviewDueAt, f.timezone)}</p></>}{d.payload.currentInstruction && <><h3>Güncel talimat</h3><p>{d.payload.currentInstruction}</p></>}</div>
      <p>Onayladığınızda karar imzalanır ve hastaya yayımlanır. {p0 && 'Plan yalnız geçerlilik tarihi geldiğinde ve gerekli koşullar tamamlandığında etkinleşir.'}</p>
      {a.error && <Notice tone="stop">{a.error}</Notice>}<div className="row"><Button disabled={a.busy} onClick={publish}>{a.busy ? 'Yayımlanıyor…' : 'Onayla ve yayımla'}</Button><Button variant="outline" onClick={() => setPreview(false)}>Düzenle</Button></div>
    </Panel>
  )
  return (
    <Panel title="Karar" aside={<Badge tone={d ? 'neutral' : 'info'}>{d ? 'Taslak kaydedildi' : 'İnceleniyor'}</Badge>}>
      <Choice legend="Karar" value={code} onChange={setCode} options={CODES[c.kind]!.map((x) => [x, CODE[x]!] as const)} />
      {code === 'UPDATE' && <Choice legend="Değişikliğin türü" value={change} onChange={setChange} options={Object.entries(PLAN_CHANGE) as [string, string][]} />}
      {needsPlan && <>
        <Choice legend="Plan türü" value={type} onChange={setType} options={Object.entries(PLAN_TYPE) as [any, string][]} />
        {type && type !== 'C_EXTEND_PREPARATION' && <Text label="Başlangıç aralığı (dakika)" type="number" value={p.start} onChange={px('start')} hint="Bu değeri siz belirlersiniz; hazır değer önerilmez." />}
        {type === 'B_CONDITIONAL' && <><div className="two"><Text label="Üst sınır (dk)" type="number" value={p.target} onChange={px('target')} /><Text label="Artış (dk)" type="number" value={p.inc} onChange={px('inc')} /></div><Text label="Asgari basamak süresi (gün)" type="number" value={p.days} onChange={px('days')} hint="180 / 15 / 7 düzenlenebilir şablon değerleridir, reçete değildir." /><Text label="Onaylanan basamaklar (dk, virgülle)" value={p.steps} onChange={px('steps')} /><Button variant="outline" onClick={fill}>Basamakları değerlerden oluştur</Button></>}
        {type === 'C_EXTEND_PREPARATION' && <Text area label="Tekrarlanacak beceri ve tamamlanma koşulu" value={p.preparation} onChange={px('preparation')} />}
        {type && <><Text label="Gündüz dönemi" value={p.window} onChange={px('window')} /><Text area label="Erken inceleme kuralları" value={p.rules} onChange={px('rules')} /><div className="two"><Text label="Geçerlilik başlangıcı" type="datetime-local" value={p.effective} onChange={px('effective')} /><Text label="Orta kontrol tarihi" type="datetime-local" value={p.review} onChange={px('review')} /></div></>}
        {hasPlan && <Choice legend="Yeni plan başlayana kadar mevcut plan" value={policy} onChange={setPolicy} options={[['KEEP_OLD_UNTIL_ACTIVATION', 'Sürsün'], ['SUSPEND_OLD', 'Askıya alınsın']]} />}
        {p.start && type === 'B_CONDITIONAL' && steps.length > 0 && <p><small>Basamaklar: {steps.map(minutes).join(' → ')}</small></p>}
      </>}
      <Text area label="Gerekçe" value={t.rationale} onChange={tx('rationale')} hint="Hasta görmez." /><Text area label="Hasta mesajı" value={t.patientMessage} onChange={tx('patientMessage')} /><Text area label="Klinik yorum (isteğe bağlı)" value={t.d4} onChange={tx('d4')} hint="İmzanızla birlikte hastaya gösterilir." />
      {instruct && <Text area label={code === 'KEEP_REVIEWING' ? 'İnceleme sürerken güncel talimat' : 'Kapanış sonrası güncel talimat'} value={t.currentInstruction} onChange={tx('currentInstruction')} />}
      {code && !needsPlan && !FINAL.includes(code) && <Text label="Sonraki kontrol tarihi" type="datetime-local" value={t.nextReviewAt} onChange={tx('nextReviewAt')} />}
      {a.error && <Notice tone="stop">{a.error}</Notice>}<div className="row"><Button disabled={!ready || a.busy} onClick={save}>Taslağı kaydet ve önizle</Button></div>
    </Panel>
  )
}
function Reschedule({ base, c, reload }: any) {
  const a = useAction(reload), [at, setAt] = useState(''), [r, setR] = useState('')
  return <Disclosure title="Kontrol tarihini değiştir"><Text label="Yeni tarih" type="datetime-local" value={at} onChange={setAt} /><Text label="Neden" value={r} onChange={setR} />{a.error && <Notice tone="stop">{a.error}</Notice>}<Button variant="outline" disabled={!at || !r.trim() || a.busy} onClick={() => a.run(`${base}/checkpoints/${c.id}/reschedule`, { dueAt: new Date(at).toISOString(), reason: r })}>Tarihi kaydet</Button></Disclosure>
}
