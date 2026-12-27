import { useState } from 'react'
import { Badge, Button, Check, Choice, Disclosure, Empty, Facts, Notice, Panel, Table, Text, day, dt, duration, useAction, useData } from '@navikont/web-ui'
import { CODE, COMPONENT, DECISION, DELIVERY, EVENT, KIND, ORDER, PLAN, PLAN_CHANGE, PLAN_DECISION, PLAN_TYPE, PURPOSE, REASON, REVIEW, SKILL, STATE, answer, minutes } from './labels.ts'
import { DecisionForm } from './decision.tsx'
import { Eligibility } from './eligibility.tsx'

export interface Ctx { f: any; base: string; reload: () => Promise<void> }

export function PatientFile({ episodeId, checkpointId }: { episodeId: string; checkpointId: string | null }) {
  const { data: f, error, reload } = useData(`/clinician/episodes/${episodeId}`)
  if (!f) return error ? <Notice tone="stop">{error}</Notice> : <Empty>Yükleniyor…</Empty>
  const cx: Ctx = { f, base: `/episodes/${episodeId}`, reload }
  const list = f.checkpoints as any[]
  const current = list.find((c) => c.id === checkpointId) ?? list.filter((c) => ['READY', 'IN_REVIEW'].includes(c.status)).at(-1) ?? list.filter((c) => c.status !== 'COMPLETED').at(-1) ?? list.at(-1)
  const order = ['POINT_0', 'CHECKIN_1', 'CHECKIN_2', 'CHECKIN_3']
  const sorted = [...list].sort((a, b) => (order.indexOf(a.kind) + 9) % 9 - (order.indexOf(b.kind) + 9) % 9)
  const active = f.plans.find((p: any) => p.state === 'ACTIVE'), pending = f.plans.find((p: any) => p.state === 'PENDING')
  return (
    <>
      <div className="head"><div><h1>{f.patient.name}</h1><p>{f.patient.recordRef} · {f.patient.birthYear ?? 'Doğum yılı yok'} · {STATE[f.state]} · Dosya sürümü {f.version}</p></div>
        <div className="row"><span>Geçerli plan: <strong>{active ? `Sürüm ${active.version}` : 'Yok'}</strong></span>{pending && <Badge tone="warn">Sürüm {pending.version} beklemede · {dt(pending.effectiveAt, f.timezone)}</Badge>}{current && current.kind !== 'POINT_0' && current.status !== 'COMPLETED' && <Button variant="outline" size="sm" className="lg:hidden" onClick={() => document.getElementById('karar')?.scrollIntoView()}>Karara git</Button>}</div></div>
      {error && <Notice tone="stop">{error}</Notice>}
      <Holds {...cx} />
      <nav aria-label="Kontroller"><ul className="steps">{sorted.map((c) => <li key={c.id} ref={(el) => { if (el && c.id === current?.id) el.parentElement!.scrollLeft = el.offsetLeft - 16 }}><Button variant="ghost" className="step" aria-current={c.id === current?.id || undefined} onClick={() => { location.hash = `hastalar/${episodeId}/${c.id}` }}>{KIND[c.kind]}<small>{REVIEW[c.status]![0]}{c.due_at ? ` · ${day(c.due_at, f.timezone)}` : ''}</small></Button></li>)}</ul></nav>
      <div className="review">
        <div className="min-w-0">{current?.kind === 'POINT_0' ? <Eligibility {...cx} key={f.version} checkpoint={current} /> : <Sources {...cx} checkpoint={current} />}</div>
        <div id="karar" className="side">{current && current.kind !== 'POINT_0' && <DecisionForm {...cx} key={current.id} checkpoint={current} />}<History {...cx} /></div>
      </div>
    </>
  )
}

function Holds({ f, base, reload }: Ctx) {
  const open = f.holds.filter((h: any) => !h.cleared_at)
  return open.map((h: any) => <Hold key={h.id} h={h} tz={f.timezone} path={`${base}/holds/${h.id}/dispositions`} reload={reload} />)
}
function Hold({ h, tz, path, reload }: { h: any; tz: string; path: string; reload: () => Promise<void> }) {
  const a = useAction(reload), [action, setAction] = useState<'CLEAR' | 'CONTINUE_HOLD' | 'REFER' | null>(null), [r, setR] = useState(''), [m, setM] = useState('')
  return (
    <Notice tone="stop" label="Güvenlik bekletmesi">
      <strong>Güvenlik bekletmesi açık · {dt(h.opened_at, tz)}</strong><p>{h.source === 'CLINICIAN' ? 'Doktor kararıyla açıldı.' : 'Hastanın bildirimi:'}</p>{h.declaration && <div className="quote">{h.declaration}</div>}
      <Disclosure title="Bekletme kararını kaydet">
        <Choice legend="Karar" value={action} onChange={setAction} options={[['CLEAR', 'Bekletmeyi kaldır'], ['CONTINUE_HOLD', 'Bekletmeyi sürdür'], ['REFER', 'Yönlendir']]} />
        <Text area label="Gerekçe" value={r} onChange={setR} /><Text area label="Hastaya gösterilecek mesaj" value={m} onChange={setM} hint="Bekletmenin kalkması askıdaki planı kendiliğinden başlatmaz." />
        {a.error && <Notice tone="stop">{a.error}</Notice>}<Button disabled={!action || !r.trim() || !m.trim() || a.busy} onClick={() => a.run(path, { action, rationale: r, patientMessage: m })}>İmzala ve kaydet</Button>
      </Disclosure>
    </Notice>
  )
}

function Sources({ checkpoint: c, ...cx }: Ctx & { checkpoint: any }) {
  const { f } = cx, k = c?.kind
  return (
    <>
      {c?.request_text && <Panel title="İnceleme nedeni" aside={<Badge>{DELIVERY[c.delivery]}</Badge>}><p>{REASON[c.reason] ?? c.reason} · {dt(c.created_at, f.timezone)}{c.linked_checkpoint_id && ` · Bağlı planlı kontrol: ${KIND[f.checkpoints.find((x: any) => x.id === c.linked_checkpoint_id)?.kind] ?? '—'}`}</p><div className="quote">{c.request_text}</div></Panel>}
      {k !== 'CHECKIN_1' && <Plans {...cx} />}
      {k === 'CHECKIN_3' && <Comparison {...cx} />}
      <Diaries {...cx} />
      {k !== 'CHECKIN_1' && <Application {...cx} />}
      {k === 'CHECKIN_1' && <Plans {...cx} />}
      <Skills {...cx} />
      {k !== 'CHECKIN_1' && <Supports {...cx} />}
      {k !== 'CHECKIN_3' && f.applicationStartedAt && !f.finalAssignedAt && <AssignFinal {...cx} />}
      {k === 'CHECKIN_3' && <Closure {...cx} />}
      <Requests {...cx} />
    </>
  )
}

const Plans = ({ f }: Ctx) => (
  <Panel title="Plan sürümleri"><Table empty="Yayımlanmış plan yok." head={['Plan', 'Durum', 'Tür', 'Başlangıç → üst sınır', 'Fiili basamak', 'Geçerlilik', 'Onaylayan']} rows={f.plans.map((p: any) => [`Sürüm ${p.version}`, <Badge tone={PLAN[p.state]![1]}>{PLAN[p.state]![0]}</Badge>, PLAN_TYPE[p.type], p.startMinutes ? `${minutes(p.startMinutes)}${p.targetMinutes ? ` → ${minutes(p.targetMinutes)}` : ''}` : '—',
    p.currentStep ? <>{minutes(p.currentStep.interval_minutes)}<br /><small>{dt(p.currentStep.activated_at, f.timezone)}</small></> : 'Uygulama başlamadı', <>{dt(p.effectiveAt, f.timezone)}{p.requiresTeachback && p.state === 'PENDING' && <><br /><small>Hastanın anlama kontrolü de gerekir</small></>}</>, <>{p.approvedBy}<br /><small>{dt(p.approvedAt, f.timezone)}</small></>])} /></Panel>
)

const Diaries = ({ f }: Ctx) => (
  <Panel title="Günlük kayıtları">{f.diaries.length === 0 && <Empty>Henüz günlük kaydı yok.</Empty>}{f.diaries.map((d: any) => (
    <div key={d.id}><h3>{PURPOSE[d.purpose]}{d.sequence > 1 ? ` (${d.sequence}. kayıt)` : ''} <Badge tone={d.status === 'SUBMITTED' ? 'ok' : 'neutral'}>{d.status === 'SUBMITTED' ? 'Gönderildi' : d.status === 'OPEN' ? 'Sürüyor' : 'Kapandı'}</Badge></h3>
      <Facts items={[['Gerçek kayıt süresi', duration(d.recordedMs)], ['72 saat hedefi', d.targetReached === null ? '—' : d.targetReached ? 'Ulaşıldı' : 'Ulaşılmadı'], ['İşeme', d.summary.voids], ['Ölçülen işeme', d.summary.measuredVoids], ['Ölçülmeyen işeme', d.summary.unmeasuredVoids], ['Sıvı', d.summary.fluids], ['İdrar kaçırma', d.summary.leaks], ['Zamanı bilinmeyen', d.summary.unknownTimes], ['Sonradan girilen', d.summary.retrospective], ['Ana uyku', `${d.summary.sleepStarts} başlangıç / ${d.summary.sleepEnds} son`]]} />
      <Disclosure title={<>Kaynak kayıtlar ({d.events.length})</>}><Table empty="Kayıt yok." head={['Olay', 'Olay zamanı', 'Giriş zamanı', 'Ayrıntı', 'Düzeltme']} rows={[...d.events].sort((a: any, b: any) => (a.occurred_at ?? a.entered_at).localeCompare(b.occurred_at ?? b.entered_at)).map((e: any) => [EVENT[e.type], e.occurred_at ? `${dt(e.occurred_at, f.timezone)}${e.time_status === 'APPROXIMATE' ? ' (yaklaşık)' : ''}` : 'Bilinmiyor', dt(e.entered_at, f.timezone), detail(e), e.removed ? 'Hasta kaldırdı' : e.revisions > 1 ? `${e.revisions - 1} düzeltme` : '—'])} /></Disclosure></div>
  ))}</Panel>
)
const detail = (e: any) => e.type === 'VOID' ? [e.volume_status === 'MEASURED' ? `${e.volume_ml} ml` : e.volume_status === 'UNKNOWN' ? 'Miktar bilinmiyor' : 'Ölçülmedi', e.sensation, e.leak_linked && 'kaçırma eşlik etti'].filter(Boolean).join(', ') : e.type === 'FLUID' ? [e.fluid_type, e.fluid_amount_ml === null ? 'miktar bilinmiyor' : `${e.fluid_amount_ml} ml`].filter(Boolean).join(', ') : e.type === 'LEAK' ? [`Sıkışma: ${({ YES: 'evet', NO: 'hayır', DONT_REMEMBER: 'hatırlamıyor' } as any)[e.leak_urgency] ?? 'yanıtsız'}`, e.leak_amount, e.leak_context].filter(Boolean).join(', ') : '—'

const Comparison = ({ f }: Ctx) => (
  <Panel title="Başlangıç ve son kayıt"><Facts items={[['Başlangıç süresi', duration(f.comparison.baselineMs)], ['Son kayıt süresi', duration(f.comparison.finalMs)]]} />
    {f.comparison.comparable ? <p>Süreler aynı gün sayısını kapsıyor. Kaynak sayılar aşağıda yan yana incelenebilir; uygulama değişim hesaplamaz.</p> : <Notice tone="warn">{f.comparison.reason === 'MISSING_RECORD' ? 'Kayıtlardan biri eksik; karşılaştırma yapılamaz.' : 'Kayıt süreleri farklı; ham toplamlar karşılaştırılamaz.'}</Notice>}
    <Table empty="Atanmış onaylı ölçek yok." head={['Ölçek', 'Sürüm', 'Durum']} rows={f.measurements.map((m: any) => [m.code, `${m.version} (${m.language})`, m.completed_at ? `Yanıtlandı · ${dt(m.completed_at, f.timezone)}` : 'Yanıt bekleniyor'])} /></Panel>
)
const Application = ({ f }: Ctx) => (
  <Panel title="Gerçek yaşam uygulaması" aside={<small>{f.applicationStartedAt ? `Başlangıç ${dt(f.applicationStartedAt, f.timezone)}` : 'Başlamadı'}</small>}>
    {f.applicationPeriods.length > 0 && <p><small>Uygulama dönemleri: {f.applicationPeriods.map((x: any) => `${x.sequence}. dönem ${dt(x.startedAt, f.timezone)}, plan sürümü ${x.planVersion}`).join(' · ')}</small></p>}
    <Table empty="Özet kaydı yok. Kayıt olmaması olay olmadığı anlamına gelmez." head={['Dönem', 'Plan uygulaması', 'Sıkışma', 'Beceri', 'Güçlük']} rows={f.summaries.map((s: any) => [s.kind === 'DAILY' ? `Gün ${s.from_day}` : `Hafta: gün ${s.from_day}–${s.to_day}`, answer(s.plan_applied), answer(s.urgency), s.urgency === 'YES' ? answer(s.skill_use) : '—', s.difficulty ?? '—'])} />
    {f.stepChecks.length > 0 && <Disclosure title={<>Basamak kontrolleri ({f.stepChecks.length})</>}><Table empty="" head={['Zaman', 'Yanıtlar', 'Sonuç']} rows={f.stepChecks.map((c: any) => [dt(c.answered_at, f.timezone), [c.q1, c.q2, c.q3].map(answer).join(' / '), c.eligible ? 'Onaylı basamak sunuldu' : 'Mevcut aralık korundu'])} /></Disclosure>}
    {f.selectedEvents.length > 0 && <Disclosure title={<>Seçilmiş olaylar ({f.selectedEvents.length})</>}><Table empty="" head={['Zaman', 'Bağlam', 'Beceri', 'Hissin seyri', 'Not']} rows={f.selectedEvents.map((e: any) => [e.occurred_at ? dt(e.occurred_at, f.timezone) : 'Belirtilmedi', e.context ?? '—', e.skill_use ?? 'Yanıtsız', e.sensation_course ?? 'Yanıtsız', e.note ?? '—'])} /></Disclosure>}
  </Panel>
)

function Skills({ f, base, reload }: Ctx) {
  const a = useAction(reload), has = (s: string, l: string) => f.permissions.some((p: any) => p.skill === s && p.level === l)
  const cell = (s: string, level: string) => <Check name={`${SKILL[s]}: ${{ TEACH: "Öğretim", CLINICALLY_VERIFIED: "Klinik doğrulama", REAL_USE: "Gerçek kullanım" }[level]}`} checked={has(s, level)} disabled={a.busy} onChange={(on) => a.run(`${base}/skill-permissions`, { skill: s, level, granted: on })}>{null}</Check>
  return <Panel title="Beceri izinleri" fold aside={f.permissions.length ? `${f.permissions.length} izin açık` : 'Kapalı'}>{a.error && <Notice tone="stop">{a.error}</Notice>}<p>Öğretim, klinik doğrulama ve gerçek kullanım ayrı izinlerdir. Video izlemek doğrulama sayılmaz.</p><Table empty="" head={['Beceri', 'Öğretim', 'Klinik doğrulama', 'Gerçek kullanım']} rows={Object.entries(SKILL).map(([s, l]) => [l, cell(s, 'TEACH'), cell(s, 'CLINICALLY_VERIFIED'), cell(s, 'REAL_USE')])} /></Panel>
}

const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
function Supports(cx: Ctx) {
  return <Panel title="Ek destekler">{(['PFM', 'FLUID', 'CAFFEINE'] as const).map((c) => <Support key={c} component={c} {...cx} />)}</Panel>
}
function Support({ component, f, base, reload }: Ctx & { component: 'PFM' | 'FLUID' | 'CAFFEINE' }) {
  const a = useAction(reload), o = f.orders.find((x: any) => x.component === component && x.state !== 'ENDED')
  const [mode, setMode] = useState<'OBSERVE_ONLY' | 'MODIFY' | null>(null), [purpose, setP] = useState(''), [instruction, setI] = useState(''), [start, setS] = useState(local(new Date())), [review, setR] = useState(''), [reason, setReason] = useState(''), [sym, setSym] = useState(''), [lim, setLim] = useState(false), [att, setAtt] = useState(false)
  const change = (state: string) => a.run(`${base}/orders/${o.id}/state`, { state, reason })
  return (
    <div><h3>{COMPONENT[component]} {o ? <Badge tone={ORDER[o.state]![1]}>{ORDER[o.state]![0]}</Badge> : <Badge>Atanmadı</Badge>}</h3>
      {a.error && <Notice tone="stop">{a.error}</Notice>}
      {o ? <><Facts items={[['Amaç', o.purpose], ['Görev', o.instruction], ['Tür', o.mode === 'OBSERVE_ONLY' ? 'Yalnız gözlem' : o.mode === 'MODIFY' ? 'Kişisel değişiklik' : 'Egzersiz'], ['Başlangıç', day(o.start_at, f.timezone)], ['İnceleme', day(o.review_at, f.timezone)], ['Hasta kaydı', o.records.length]]} />
        <Disclosure title="Durumu değiştir"><Text label="Gerekçe" value={reason} onChange={setReason} /><div className="row">{o.state === 'ACTIVE' ? <Button variant="outline" disabled={!reason.trim() || a.busy} onClick={() => change('CLINICAL_HOLD')}>Klinik beklet</Button> : <Button variant="outline" disabled={!reason.trim() || a.busy} onClick={() => change('ACTIVE')}>Yeniden başlat</Button>}<Button variant="destructive" disabled={!reason.trim() || a.busy} onClick={() => change('ENDED')}>Sonlandır</Button></div></Disclosure></>
        : <Disclosure title="Desteği ata">
          {component !== 'PFM' && <Choice legend="Tür" value={mode} onChange={setMode} options={[['OBSERVE_ONLY', 'Yalnız gözlem'], ['MODIFY', 'Kişisel değişiklik']]} />}
          <Text label="Amaç (hasta görür)" value={purpose} onChange={setP} /><Text area label={component === 'PFM' ? 'Egzersiz planı (hasta görür)' : 'Görev (hasta görür)'} value={instruction} onChange={setI} />
          <div className="two"><Text label="Başlangıç" type="datetime-local" value={start} onChange={setS} /><Text label="İnceleme" type="datetime-local" value={review} onChange={setR} /></div>
          {component === 'CAFFEINE' && mode === 'MODIFY' && <><Text label="Hedef belirti" value={sym} onChange={setSym} /><Check checked={lim} onChange={(on) => setLim(on)}>Yararın sınırlı ve kişiden kişiye değişken olduğu hastaya gösterilecek</Check><Check checked={att} onChange={(on) => setAtt(on)}>Bu öneri benim klinik değerlendirmemdir</Check></>}
          <Button disabled={!purpose.trim() || !instruction.trim() || !start || !review || (component !== 'PFM' && !mode) || a.busy} onClick={() => a.run(`${base}/orders`, { component, mode: component === 'PFM' ? 'EXERCISE' : mode, purpose, instruction, startAt: new Date(start).toISOString(), reviewAt: new Date(review).toISOString(), ...(component === 'CAFFEINE' && mode === 'MODIFY' && { caffeine: { targetSymptom: sym, limitedVariableBenefit: lim, clinicianAttribution: att } }) })}>İmzala ve ata</Button></Disclosure>}
    </div>
  )
}

function AssignFinal({ f, base, reload }: Ctx) {
  const a = useAction(reload), [due, setDue] = useState(''), [ids, setIds] = useState<string[]>([])
  return <Panel title="Son değerlendirmeyi başlat"><p>Hastaya ayrı bir son günlük açılır. Başlangıç günlüğü korunur.</p>{f.measurementDefinitions.length === 0 ? <Empty>Onaylı ve lisanslı ölçek yok; yalnız son günlük atanabilir.</Empty> : f.measurementDefinitions.map((m: any) => <Check key={m.id} checked={ids.includes(m.id)} onChange={(on) => setIds(on ? [...ids, m.id] : ids.filter((x) => x !== m.id))}>{m.code} {m.version}</Check>)}
    <Text label="Son kontrol tarihi" type="datetime-local" value={due} onChange={setDue} />{a.error && <Notice tone="stop">{a.error}</Notice>}<Button variant="outline" disabled={!due || a.busy} onClick={() => a.run(`${base}/final-assessments`, { measurementDefinitionIds: ids, dueAt: new Date(due).toISOString() })}>İmzala ve ata</Button></Panel>
}

function Closure({ f, base, reload }: Ctx) {
  const a = useAction(reload), live = f.orders.filter((o: any) => o.state !== 'ENDED'), [d, setD] = useState<Record<string, any>>({}), last = f.retirement[0]
  if (f.state === 'CLOSED') return <Panel title="Kapanış" aside={<Badge tone="ok">{f.closureCode}</Badge>}><p>Kapanış {dt(last?.at, f.timezone)} tarihinde tamamlandı. {last?.children.length} bağlı kayıt doğrulanarak sonlandırıldı.</p>{f.continuation && <p>Devam teklifi: {f.continuation.preference ? ({ INTERESTED: 'Hasta katılmak istiyor', LATER: 'Hasta erteledi', DECLINED: 'Hasta istemiyor' } as any)[f.continuation.preference] : 'Yanıt bekleniyor'}. Yeni program ayrı değerlendirme ve atama gerektirir.</p>}</Panel>
  if (f.state !== 'CLOSURE_PENDING') return null
  return (
    <Panel title="Kapanışı tamamla" aside={<Badge tone="warn">Karar yayımlandı, kapanış bekliyor</Badge>}>
      {last?.status === 'ROLLED_BACK' && <Notice tone="stop">Son deneme geri alındı; hiçbir kayıt kapatılmadı.</Notice>}
      {live.map((o: any) => <Choice key={o.id} legend={`${COMPONENT[o.component]} desteğinin sonucu`} value={d[o.id] ?? null} onChange={(v) => setD({ ...d, [o.id]: v })} options={[['END', 'Sonlandır'], ['CONTINUE_UNDER_CLINIC', 'Klinikte sürdür'], ['TRANSFER', 'Devret']]} />)}
      {live.length === 0 && <p>Etkin ek destek yok. Plan ve hatırlatıcılar kapatılacak.</p>}{a.error && <Notice tone="stop">{a.error}</Notice>}
      <Button disabled={a.busy || live.some((o: any) => !d[o.id])} onClick={() => a.run(`${base}/retirement-transactions`, { expectedVersion: f.version, supports: live.map((o: any) => ({ orderId: o.id, disposition: d[o.id] })) })}>Programı kapat</Button>
    </Panel>
  )
}

const REQ: Record<string, string> = { CLINICAL: 'Klinik yardım', TECHNICAL: 'Teknik yardım', PLAN_QUESTION: 'Plan sorusu', CORRECTION: 'Düzeltme talebi', PAUSE: 'Ara verme', WITHDRAW: 'Ayrılma' }
function Requests({ f, base, reload }: Ctx) {
  const open = f.requests.filter((r: any) => !r.resolved_at)
  return <Panel title="Açık konular" aside={open.length || 'Yok'}>{open.map((r: any) => <Request key={r.id} r={r} tz={f.timezone} path={`${base}/requests/${r.id}/resolution`} reload={reload} />)}</Panel>
}
function Request({ r, tz, path, reload }: any) {
  const a = useAction(reload), [t, setT] = useState('')
  return <div><strong>{REQ[r.kind]}</strong> · {dt(r.recorded_at, tz)} · {DELIVERY[r.delivery]}<div className="quote">{r.text}</div><Disclosure title="Yanıtla"><Text area label="Yapılan işlem (hasta görür)" value={t} onChange={setT} />{a.error && <Notice tone="stop">{a.error}</Notice>}<Button variant="outline" disabled={!t.trim() || a.busy} onClick={() => a.run(path, { resolution: t })}>Kaydet</Button></Disclosure></div>
}

const History = ({ f }: Ctx) => (
  <Panel title="Karar geçmişi">{f.decisions.length === 0 && f.eligibility.length === 0 && <Empty>Kayıtlı karar yok.</Empty>}
    {f.decisions.map((d: any) => <Disclosure key={d.id} title={<>{CODE[d.code]}{(d.plan_decision || d.plan_change) && ` • ${PLAN_DECISION[d.plan_decision] ?? PLAN_CHANGE[d.plan_change]}`} <Badge tone={DECISION[d.status]![1]}>{DECISION[d.status]![0]}</Badge></>}><p><small>{d.doctor} · {dt(d.published_at ?? d.approved_at ?? d.drafted_at, f.timezone)} · Karar sürümü {d.version}</small></p><h3>Gerekçe</h3><div className="quote">{d.rationale}</div><h3>Hasta mesajı</h3><div className="quote">{d.patient_message}</div>{d.d4 && <><h3>Klinik yorum</h3><div className="quote">{d.d4}</div></>}</Disclosure>)}
    {f.eligibility.map((e: any) => <Disclosure key={e.id} title={<>Uygunluk: {({ ELIGIBLE: 'Uygun', MORE_EVALUATION: 'Ek değerlendirme gerekli', NOT_ELIGIBLE: 'Uygun değil' } as any)[e.decision]}</>}><p><small>{e.doctor} · {dt(e.signed_at, f.timezone)}</small></p><div className="quote">{e.rationale}</div></Disclosure>)}
  </Panel>
)
