import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Badge, Button, Choice, Disclosure, Empty, Facts, Notice, Panel, Pick, Shell, Table, Text, day, dt, useAction, useData, useHash } from '@navikont/web-ui'
import '@navikont/web-ui/styles.css'
import { AccessCard, AddPatient, IssueCard, type Card } from './access.tsx'
import { Content } from './content.tsx'

const ROLE: Record<string, string> = { PATIENT: 'Hasta', CLINICIAN: 'Doktor', ADMIN: 'Yönetici' }
const ACCESS: Record<string, [string, 'neutral' | 'ok' | 'warn']> = { NONE: ['Kart verilmedi', 'neutral'], CARD_ISSUED: ['Kart bekliyor', 'warn'], ACTIVE: ['Giriş yapabiliyor', 'ok'] }
const CRED: Record<string, string> = { VERIFIED: 'Geçerli', SUSPENDED: 'Askıda', REVOKED: 'İptal' }
const SCOPE: Record<string, string> = { CORE: 'Ana program', CONDITIONAL: 'Koşullu', RESEARCH: 'Araştırma', OUT_OF_SCOPE: 'Kapsam dışı' }
const BLOCK: Record<string, string> = { NO_APPROVED_SAFETY_PROTOCOL: 'Onaylı kırmızı bayrak protokolü yok', CONTENT_AWAITING_CLINICAL_APPROVAL: 'Klinik onay bekleyen içerik var', UNCONFIRMED_ANSWER_KEYS: 'M1 bilgi kontrolünün yanıt anahtarı kaynakta boş, doğrulanmadı', NO_PUBLISHED_PROGRAM_VERSION: 'Yayımlanmış program sürümü yok', HUMAN_RELEASE_APPROVAL_REQUIRED: 'Yetkili kişinin yayın onayı gerekir', CLINICAL_APPROVAL_PENDING: 'Klinik onay bekliyor' }
const blocker = (b: string) => BLOCK[b] ?? b.replace('LANGUAGE_REVIEW:row', 'Dil kararı bekleyen satır').replace('DEVELOPER_NOTE:row', 'Geliştirici notu içeren satır')

function Organization() {
  const { data: o, error, reload } = useData('/admin/overview'), site = useAction(reload), grant = useAction(reload), cred = useAction(reload), revoke = useAction(reload)
  const [name, setName] = useState(''), [g, setG] = useState({ subject: '', displayName: '', siteId: '' }), [role, setRole] = useState<'CLINICIAN' | 'ADMIN' | null>(null), [card, setCard] = useState<Card | null>(null), [until, setUntil] = useState(''), [reason, setReason] = useState('')
  if (!o) return error ? <Notice tone="stop">{error}</Notice> : <Empty>Yükleniyor…</Empty>
  const showCard = (c: Card) => { setCard(c); window.scrollTo(0, 0) }
  const doctors = o.roles.filter((r: any) => r.role === 'CLINICIAN' && !r.revoked_at)
  return (
    <>
      <div className="head"><div><h1>{o.organization.name}</h1><p>Hasta klinik verileri bu panelde gösterilmez.</p></div></div>
      {revoke.error && <Notice tone="stop">{revoke.error}</Notice>}
      {card && <AccessCard card={card} onClose={() => setCard(null)} />}
      <AddPatient sites={o.sites} reload={reload} onCard={showCard} />
      <Panel title="Merkezler"><Table empty="Merkez yok." head={['Merkez', 'Durum']} rows={o.sites.map((s: any) => [s.name, s.status === 'ACTIVE' ? 'Etkin' : s.status])} /><Disclosure title="Merkez ekle"><Text label="Merkez adı" value={name} onChange={setName} />{site.error && <Notice tone="stop">{site.error}</Notice>}<Button variant="outline" disabled={!name.trim() || site.busy} onClick={async () => { if (await site.run('/admin/sites', { name })) setName('') }}>Ekle</Button></Disclosure></Panel>
      <Panel title="Kullanıcılar ve roller">
        <Table empty="Rol yok." head={['Kullanıcı', 'Rol', 'Başlangıç', 'Durum', '']} rows={o.roles.map((r: any) => [r.subject ?? r.name, <>{ROLE[r.role]}<br /><small>{r.site ?? '—'}</small></>, day(r.effective_at), r.revoked_at ? <Badge>Kaldırıldı</Badge> : r.access ? <><Badge tone={ACCESS[r.access]![1]}>{ACCESS[r.access]![0]}</Badge>{r.card_expires_at && <><br /><small>{dt(r.card_expires_at)} tarihine kadar</small></>}</> : <Badge tone="ok">Etkin</Badge>, r.revoked_at ? '' : <>{r.role === 'PATIENT' && <IssueCard userId={r.user_id} again={r.access !== 'NONE'} reload={reload} onCard={showCard} />}<Disclosure title="Kaldır"><Text label="Neden" value={reason} onChange={setReason} /><Button variant="destructive" disabled={!reason.trim() || revoke.busy} onClick={async () => { if (await revoke.run(`/admin/roles/${r.id}/revoke`, { reason })) setReason('') }}>Rolü kaldır ve oturumları kapat</Button></Disclosure></>])} />
        <Disclosure title="Rol ver"><Choice legend="Rol" value={role} onChange={setRole} options={[['CLINICIAN', 'Doktor'], ['ADMIN', 'Yönetici']]} /><div className="two"><Text label="Kullanıcı adı" value={g.subject} onChange={(v) => setG({ ...g, subject: v })} /><Text label="Görünen ad" value={g.displayName} onChange={(v) => setG({ ...g, displayName: v })} /></div>
          <Pick label="Merkez" value={g.siteId} onChange={(v) => setG({ ...g, siteId: v })} options={o.sites.map((s: any) => [s.id, s.name] as const)} />{grant.error && <Notice tone="stop">{grant.error}</Notice>}
          <Button variant="outline" disabled={!role || !g.subject.trim() || !g.displayName.trim() || !g.siteId || grant.busy} onClick={() => grant.run('/admin/roles', { subject: g.subject, displayName: g.displayName, role, siteId: g.siteId })}>Rolü ver</Button></Disclosure>
      </Panel>
      <Panel title="Hekim yetkileri">{cred.error && <Notice tone="stop">{cred.error}</Notice>}<p>Yetkisi geçerli olmayan doktor yeni klinik imza atamaz.</p><Text label="Yeni geçerlilik sonu" type="date" value={until} onChange={setUntil} />
        <Table empty="Doktor yok." head={['Doktor', 'Durum', 'Geçerlilik sonu', '']} rows={doctors.map((d: any) => { const c = o.credentials.find((x: any) => x.user_id === d.user_id); const save = (status: string) => cred.run('/admin/credentials', { userId: d.user_id, status, validUntil: new Date(until || c?.valid_until || Date.now()).toISOString() }); return [d.name, c ? <Badge tone={c.status === 'VERIFIED' ? 'ok' : 'stop'}>{CRED[c.status]}</Badge> : <Badge>Kayıt yok</Badge>, day(c?.valid_until), <div className="row"><Button variant="outline" size="sm" disabled={!until || cred.busy} onClick={() => save('VERIFIED')}>Doğrula</Button>{c?.status === 'VERIFIED' && <Button variant="outline" size="sm" className="text-destructive" disabled={cred.busy} onClick={() => save('SUSPENDED')}>Askıya al</Button>}</div>] })} /></Panel>
    </>
  )
}
function Release() {
  const { data: o, error, reload } = useData('/admin/overview'), a = useAction(reload), [b, setB] = useState('')
  if (!o) return error ? <Notice tone="stop">{error}</Notice> : <Empty>Yükleniyor…</Empty>
  return (
    <><div className="head"><h1>Yapılandırma ve yayın</h1></div>{a.error && <Notice tone="stop">{a.error}</Notice>}
      <Panel title="Ortam"><Facts items={[['Ortam', o.environment], ['Veri kümesi', o.datasetId]]} /></Panel>
      <Panel title="Yayın engelleri" aside={o.releaseBlockers.length}><ul>{o.releaseBlockers.map((x: string) => <li key={x}>{blocker(x)}</li>)}</ul></Panel>
      <Panel title="Özellikler"><Table empty="" head={['Özellik', 'Kapsam', 'Açıklama', 'Durum', '']} rows={o.features.map((f: any) => { const locked = !['CORE', 'CONDITIONAL'].includes(f.scope_class); return [f.code, SCOPE[f.scope_class], f.note, <Badge tone={f.enabled ? 'ok' : 'neutral'}>{f.enabled ? 'Açık' : 'Kapalı'}</Badge>, locked ? 'Kilitli' : <Button variant="outline" size="sm" disabled={a.busy} onClick={() => a.run('/admin/feature-config', { code: f.code, enabled: !f.enabled })}>{f.enabled ? 'Kapat' : 'Aç'}</Button>] })} /></Panel>
      <Panel title="Sürüm adayları"><Table empty="Kayıtlı sürüm adayı yok." head={['Derleme', 'Şema', 'İçerik özeti', 'Durum', 'Zaman']} rows={o.releases.map((r: any) => [r.build_id, r.schema_version, r.content_manifest_sha.slice(0, 12), r.status === 'BLOCKED' ? <Badge tone="stop">Engelli</Badge> : r.status, dt(r.created_at)])} /><Text label="Derleme kimliği" value={b} onChange={setB} /><Button variant="outline" disabled={!b.trim() || a.busy} onClick={() => a.run('/admin/releases', { buildId: b })}>Sürüm adayı kaydet</Button></Panel></>
  )
}
function Audit() {
  const { data, error } = useData<any[]>('/admin/audit'), R: Record<string, any> = { ACCEPTED: ['Kabul', 'ok'], DENIED: ['Reddedildi', 'stop'], CONFLICT: ['Çakışma', 'warn'], REJECTED: ['Geçersiz', 'warn'], READ: ['Görüntüleme', 'neutral'] }
  return <><div className="head"><div><h1>Denetim kaydı</h1><p>Son 200 olay. Klinik ayrıntı içermez.</p></div></div>{error && <Notice tone="stop">{error}</Notice>}<Table empty={data ? 'Kayıt yok.' : 'Yükleniyor…'} head={['Zaman', 'Kişi', 'İşlem', 'Sonuç']} rows={(data ?? []).map((e) => [dt(e.at), <>{e.actor ?? 'Hasta hesabı'}<br /><small>{ROLE[e.role] ?? '—'}</small></>, <>{e.action}{e.reason && <><br /><small>{e.reason}</small></>}</>, <Badge tone={R[e.result][1]}>{R[e.result][0]}</Badge>])} /></>
}
function App() { const h = useHash(); return h === 'icerik' ? <Content blocker={blocker} /> : h === 'yayin' ? <Release /> : h === 'denetim' ? <Audit /> : <Organization /> }
createRoot(document.getElementById('root')!).render(<Shell surface="Yönetim" role="ADMIN" nav={[['kurum', 'Kurum'], ['icerik', 'İçerik'], ['yayin', 'Yayın'], ['denetim', 'Denetim']]}><App /></Shell>)
