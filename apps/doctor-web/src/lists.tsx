import { useState } from 'react'
import { Badge, Button, Choice, Empty, Notice, Panel, Table, Text, day, dt, useAction, useData } from '@navikont/web-ui'
import { BUCKET, DELIVERY, KIND, REASON, REVIEW, STATE } from './labels.ts'

const GROUPS: [string, (r: any) => boolean][] = [
  ['İlk değerlendirmeler', (r) => r.kind === 'POINT_0' && r.status !== 'COMPLETED'],
  ['İnceleme gerekenler', (r) => r.kind !== 'POINT_0' && ['READY', 'IN_REVIEW'].includes(r.status)],
  ['Planlı kontroller', (r) => r.kind !== 'POINT_0' && ['PLANNED', 'WAITING_DATA'].includes(r.status)],
  ['Tamamlanan kontroller', (r) => r.status === 'COMPLETED'],
]
export function Queue() {
  const { data, error } = useData<any[]>('/clinician/queue'), [f, setF] = useState<'ALL' | 'TODAY' | 'UPCOMING' | 'OVERDUE'>('ALL')
  return (
    <>
      <div className="head"><div><h1>Kontroller</h1><p>Sıralama yalnız hedef tarihe göredir.</p></div><Choice filter legend="Zaman" value={f} onChange={setF} options={[['TODAY', 'Bugün'], ['UPCOMING', 'Yaklaşan'], ['OVERDUE', 'Gecikmiş'], ['ALL', 'Tümü']]} /></div>
      {error && <Notice tone="stop">{error}</Notice>}
      {!data ? !error && <Empty>Yükleniyor…</Empty> : GROUPS.map(([title, test], g) => {
        const rows = data.filter(test).filter((r) => f === 'ALL' || r.bucket === f)
        if (rows.length === 0) return <Panel key={title} title={title} aside="Kontrol yok" />
        return (
          <Panel key={title} title={title} aside={rows.length} fold={g === 3}>
            <Table empty="Bu bölümde kontrol yok." head={['Hasta', 'Kontrol', 'Hedef tarih', 'Durum', '']} rows={rows.map((r) => [
              <><strong>{r.patient}</strong><br /><small>{r.record_ref}</small></>, <>{KIND[r.kind]}<br /><small>{REASON[r.reason] ?? r.reason} · {r.owner}{r.delivery && ` · ${DELIVERY[r.delivery]}`}</small></>,
              <>{day(r.due_at)} {r.bucket && r.bucket !== 'NO_DATE' && <Badge tone={BUCKET[r.bucket]![1]}>{BUCKET[r.bucket]![0]}</Badge>}</>, <Badge tone={REVIEW[r.status]![1]}>{REVIEW[r.status]![0]}</Badge>, <a href={`#hastalar/${r.episode_id}/${r.id}`}>Kontrolü aç</a>])} />
          </Panel>
        )
      })}
    </>
  )
}

export function Patients() {
  const { data, error, reload } = useData<any[]>('/clinician/patients'), [q, setQ] = useState(''), start = useAction(reload)
  const rows = (data ?? []).filter((r) => `${r.patient} ${r.record_ref}`.toLocaleLowerCase('tr').includes(q.toLocaleLowerCase('tr')))
  return (
    <>
      <div className="head"><h1>Hastalar</h1><Text label="Ad veya hasta kimliği ara" value={q} onChange={setQ} /></div>
      {(error || start.error) && <Notice tone="stop">{error ?? start.error}</Notice>}
      <section>
        <Table empty={data ? 'Eşleşen hasta yok.' : 'Yükleniyor…'} head={['Hasta', 'Program durumu', 'Geçerli plan', 'Sonraki kontrol', 'Açık konular', '']} rows={rows.map((r) => [
          <><strong>{r.patient}</strong><br /><small>{r.record_ref}</small></>, r.state ? STATE[r.state] : 'Program başlatılmadı', r.plan_version ? `Sürüm ${r.plan_version}` : 'Yok', dt(r.next_review),
          <>{r.open_holds > 0 && <Badge tone="stop">Güvenlik bekletmesi</Badge>} {r.open_topics || (r.open_holds ? '' : 'Yok')}</>,
          r.episode_id ? <a href={`#hastalar/${r.episode_id}`}>Hasta dosyasını aç</a> : <Button variant="outline" size="sm" disabled={start.busy} onClick={async () => { const e = await start.run('/program-episodes', { patientId: r.patient_id, timezone: 'Europe/Istanbul' }); if (e) location.hash = `hastalar/${e.id}` }}>Nokta 0’ı başlat</Button>])} />
      </section>
    </>
  )
}
