import { useState } from 'react'
import { Badge, Button, Check, Choice, Facts, Notice, Panel, Text, dt, useAction } from '@navikont/web-ui'
import type { Ctx } from './file.tsx'

export function Eligibility({ f, base, reload, checkpoint }: Ctx & { checkpoint: any }) {
  const last = f.eligibility[0], a = useAction(reload)
  const [flags, setFlags] = useState<Record<string, any>>({}), [id, setId] = useState(false), [v, setV] = useState({ complaint: last?.complaint ?? '', history: last?.history ?? '', medications: last?.medications ?? '', findings: last?.findings ?? '', rationale: '', nextStep: '' })
  const [decision, setDecision] = useState<'ELIGIBLE' | 'MORE_EVALUATION' | 'NOT_ELIGIBLE' | null>(null)
  const set = (k: keyof typeof v) => (x: string) => setV({ ...v, [k]: x })
  if (checkpoint.status === 'COMPLETED') return <Panel title="İlk değerlendirme" aside={<Badge tone="ok">Uygun</Badge>}><Facts items={[['Karar veren', last.doctor], ['Tarih', dt(last.signed_at, f.timezone)], ['Hasta kabulü', f.acceptedAt ? dt(f.acceptedAt, f.timezone) : f.declinedAt ? 'Hasta katılmak istemedi' : 'Bekleniyor']]} /><h3>Yakınma</h3><div className="quote">{last.complaint}</div><h3>Öykü</h3><div className="quote">{last.history}</div><h3>İlaçlar</h3><div className="quote">{last.medications}</div><h3>Bulgular</h3><div className="quote">{last.findings}</div></Panel>
  if (!f.protocol) return <Notice tone="stop">Onaylı güvenlik protokolü yüklenmedi. Hasta kabulü kapalıdır.</Notice>
  const items = f.protocol.items as any[], clear = items.every((i) => flags[i.id] === 'ABSENT')
  return (
    <Panel title="İlk değerlendirme" aside={<small>Protokol {f.protocol.code} {f.protocol.version}</small>}>
      {f.protocol.status !== 'APPROVED' && <Notice tone="warn">Bu protokol yalnız test içindir. Gerçek hasta kabulünde kullanılamaz.</Notice>}
      {last && <Notice>Son karar: {last.decision === 'MORE_EVALUATION' ? 'Ek değerlendirme gerekli' : 'Uygun değil'} · {dt(last.signed_at, f.timezone)}</Notice>}
      <Check checked={id} onChange={(on) => setId(on)}>Hastanın kimliğini doğruladım: {f.patient.name}, {f.patient.recordRef}</Check>
      <Text area label="Başvuru yakınması" value={v.complaint} onChange={set('complaint')} /><Text area label="Öykü" value={v.history} onChange={set('history')} /><Text area label="İlaçlar" value={v.medications} onChange={set('medications')} /><Text area label="Değerlendirme bulguları" value={v.findings} onChange={set('findings')} />
      <h3>Kırmızı bayraklar</h3>{items.map((i) => <Choice key={i.id} legend={i.text} value={flags[i.id] ?? null} onChange={(x) => setFlags({ ...flags, [i.id]: x })} options={[['PRESENT', 'Var'], ['ABSENT', 'Yok'], ['NOT_ASSESSED', 'Değerlendirilmedi']]} />)}
      <Choice legend="Uygunluk kararı" value={decision} onChange={setDecision} options={[['ELIGIBLE', 'Uygun'], ['MORE_EVALUATION', 'Ek değerlendirme gerekli'], ['NOT_ELIGIBLE', 'Uygun değil']]} />
      {decision === 'ELIGIBLE' && !clear && <Notice tone="warn">Var veya değerlendirilmemiş bayrak olduğu sürece “Uygun” kararı kaydedilemez.</Notice>}
      <Text area label="Gerekçe" value={v.rationale} onChange={set('rationale')} /><Text area label="Sonraki adım" value={v.nextStep} onChange={set('nextStep')} />{a.error && <Notice tone="stop">{a.error}</Notice>}
      <Button disabled={a.busy || !decision || Object.values(v).some((x) => !x.trim()) || (decision === 'ELIGIBLE' && (!clear || !id))} onClick={() => a.run(`${base}/eligibility-decisions`, { protocolVersionId: f.protocol.id, identityConfirmed: id, ...v, flags: items.map((i) => ({ itemId: i.id, answer: flags[i.id] ?? 'NOT_ASSESSED' })), decision })}>İmzala ve kaydet</Button>
    </Panel>
  )
}
