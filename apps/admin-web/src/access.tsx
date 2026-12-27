import { useState } from 'react'
import { encode } from 'uqr'
import { Button, Disclosure, Notice, Panel, Pick, Text, dt, useAction } from '@navikont/web-ui'

export interface Card { code?: string; subject: string; expiresAt: string }
/** Same rule as the server: Turkish mobile numbers only. */
const isMobile = (v: string) => /^(?:\+?90|0)?5\d{9}$/.test(v.replace(/[\s().-]/g, ''))
const PHONE_HINT = 'Doğrulama kodu bu numaraya gider. Numarayı hastayla birlikte kontrol edin.'

function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 4 })
  const d = data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('')
  return <svg role="img" aria-label="Giriş karekodu" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="size-48 shrink-0 rounded-md border bg-white"><path d={d} fill="#000" /></svg>
}

/** Shown once, right after issuing. The code lives only in this screen and on the printed card. */
export function AccessCard({ card, onClose }: { card: Card; onClose: () => void }) {
  if (!card.code) return <Notice tone="warn">Kart oluşturuldu, ancak kodu yeniden gösterilemez. Hastaya yeni bir kart verin. <Button variant="outline" size="sm" onClick={onClose}>Kapat</Button></Notice>
  return (
    <div className="access-card">
      <Panel title="Navikont giriş kartı">
        <div className="flex flex-wrap items-start gap-6">
          <Qr text={`NAVIKONT:${card.code}`} />
          <div className="min-w-0 flex-1 basis-64">
            <dl className="grid gap-3">
              <div><dt className="text-[13px] text-muted-foreground">Kart kodu</dt><dd className="font-mono text-2xl font-semibold tracking-wider">{card.code}</dd></div>
              <div><dt className="text-[13px] text-muted-foreground">Kullanıcı adı</dt><dd className="font-medium break-words">{card.subject}</dd></div>
              <div><dt className="text-[13px] text-muted-foreground">Son kullanım</dt><dd className="font-medium">{dt(card.expiresAt)}</dd></div>
            </dl>
            <ol className="mt-4 list-decimal space-y-1 pl-5">
              <li>Navikont uygulamasında “Giriş kartım var”a dokunun.</li>
              <li>Karekodu okutun veya kart kodunu yazın.</li>
              <li>Telefonunuza gelen 6 haneli kodu girin ve şifrenizi belirleyin.</li>
            </ol>
            <p className="mt-3 text-[13px] text-muted-foreground">Kart bir kez kullanılır. Kimseyle paylaşmayın.</p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-2 print:hidden"><Button onClick={() => print()}>Yazdır</Button><Button variant="outline" onClick={onClose}>Kapat</Button></div>
        <p className="mt-3 text-[13px] text-muted-foreground print:hidden">Kapattığınızda kod yeniden gösterilmez.</p>
      </Panel>
    </div>
  )
}

export function AddPatient({ sites, reload, onCard }: { sites: { id: string; name: string }[]; reload: () => unknown; onCard: (c: Card) => void }) {
  const blank = { subject: '', displayName: '', recordRef: '', phone: '', siteId: '' }
  const grant = useAction(), invite = useAction(reload), [f, setF] = useState(blank), [added, setAdded] = useState<{ subject: string; userId: string } | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v }), siteId = f.siteId || (sites.length === 1 ? sites[0]!.id : ''), subject = f.subject.trim().toLowerCase()
  const ready = subject && f.displayName.trim() && f.recordRef.trim() && siteId && isMobile(f.phone), busy = grant.busy || invite.busy
  const submit = async () => {
    // an account that was already added is not added again when only the card failed
    const user = added?.subject === subject ? added : await grant.run('/admin/roles', { subject, displayName: f.displayName, role: 'PATIENT', siteId, recordRef: f.recordRef })
    if (!user) return
    setAdded({ subject, userId: user.userId })
    const card = await invite.run(`/admin/patients/${user.userId}/invites`, { phone: f.phone })
    if (card) { onCard(card); setF(blank); setAdded(null) } else await reload()
  }
  return (
    <Panel title="Hasta ekle"><p>Hesabı açar ve hastaya vereceğiniz giriş kartını oluşturur. Programı doktor başlatır.</p>
      <div className="two"><Text label="Ad soyad" value={f.displayName} onChange={set('displayName')} /><Text label="Cep telefonu" type="tel" value={f.phone} onChange={set('phone')} hint={PHONE_HINT} /></div>
      <div className="two"><Text label="Hasta kullanıcı adı" value={f.subject} onChange={set('subject')} hint="Hasta uygulamaya bu adla girer." /><Text label="Hasta kayıt kimliği" value={f.recordRef} onChange={set('recordRef')} /></div>
      {sites.length > 1 && <Pick label="Hastanın merkezi" value={siteId} onChange={set('siteId')} options={sites.map((s) => [s.id, s.name] as const)} />}
      {(grant.error ?? invite.error) && <Notice tone="stop">{grant.error ?? invite.error}</Notice>}
      <Button disabled={!ready || busy} onClick={submit}>{busy ? 'Hazırlanıyor…' : 'Hastayı ekle ve kart oluştur'}</Button>
    </Panel>
  )
}

export function IssueCard({ userId, again, reload, onCard }: { userId: string; again: boolean; reload: () => unknown; onCard: (c: Card) => void }) {
  const a = useAction(reload), [phone, setPhone] = useState('')
  return (
    <Disclosure title={again ? 'Yeni giriş kartı' : 'Giriş kartı ver'}>
      {again && <p>Önceki kart geçersiz olur. Hasta yeni kartla şifresini yeniden belirler.</p>}
      <Text label="Cep telefonu" type="tel" value={phone} onChange={setPhone} hint={PHONE_HINT} />{a.error && <Notice tone="stop">{a.error}</Notice>}
      <Button variant="outline" disabled={!isMobile(phone) || a.busy} onClick={async () => { const c = await a.run(`/admin/patients/${userId}/invites`, { phone }); if (c) { setPhone(''); onCard(c) } }}>Kart oluştur</Button>
    </Disclosure>
  )
}
