import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Eye, Search, X } from 'lucide-react'
import { Badge, Button, Empty, Notice, Table, useAction, useData, useMe } from '@navikont/web-ui'
import './content.css'

const states = { DRAFT: 'Taslak', APPROVED: 'Onaylandı', PUBLISHED: 'Yayında', SUPERSEDED: 'Eski sürüm' }
type Version = {
  id: string; content_key: string; title: string; module: number; version: number
  status: keyof typeof states; sha256: string; blockers: string[]
  podcast?: { title: string; captions: string[]; sha256: string; duration: number } | null
  blocks: { type: string; text: string; source: string }[]
}
type Labels = { blocker: (code: string) => string }
const normalize = (s: string) => s.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD').replace(/\p{M}/gu, '')

function Status({ item }: { item: Version }) {
  const test = item.status === 'PUBLISHED' && item.blockers.length > 0
  return <Badge tone={test ? 'info' : item.status === 'PUBLISHED' ? 'ok' : 'neutral'}>{states[item.status]}{test && ' (test)'}</Badge>
}

function Metadata({ item }: { item: Version }) {
  return <small className="block tabular-nums">{item.content_key} · Sürüm {item.version} · {item.blocks.length} bölüm{item.podcast && ' · Podcast'}</small>
}

function Preview({ item, blocker, dismiss }: Labels & { item: Version; dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className="version-preview" aria-labelledby="version-title" onClose={dismiss}
      onClick={(e) => { if (e.target === e.currentTarget) ref.current?.close() }}>
      <div className="flex h-full flex-col">
        <div className="flex items-start justify-between gap-4 border-b px-5 py-5 sm:px-7">
          <div className="min-w-0">
            <Status item={item} />
            <h2 id="version-title" className="my-1 text-xl tracking-tight">{item.title}</h2>
            <Metadata item={item} />
          </div>
          <Button variant="ghost" size="icon" aria-label="Önizlemeyi kapat" onClick={() => ref.current?.close()}><X /></Button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 py-5 sm:px-7" tabIndex={0} aria-label="İçerik önizlemesi" role="region">
          {item.blockers.length > 0 && <div className="mb-6 rounded-lg border border-warn-line bg-warn-bg px-4 py-3">
            <h3 className="text-warn">Yayın engelleri ({item.blockers.length})</h3>
            <ul>{item.blockers.map((code) => <li key={code}>{blocker(code)}</li>)}</ul>
          </div>}
          {item.podcast && <details className="mb-5 rounded-lg border p-4">
            <summary className="cursor-pointer font-medium">Podcast · {item.podcast.title} ({Math.round(item.podcast.duration / 1000)} sn)</summary>
            {item.podcast.captions.map((caption, i) => <p key={i} className="my-2 leading-6">{caption}</p>)}
            <small>Kayıt SHA-256 · <code className="break-all">{item.podcast.sha256}</code></small>
          </details>}
          <h3>Önizleme</h3>
          {item.blocks.map((block, i) => (
            <div key={i} className="border-b py-3">
              <p className={`mt-0 leading-6 whitespace-pre-wrap ${block.type === 'heading' ? 'font-semibold' : ''}`}>{block.text}</p>
              <small>{block.source}</small>
            </div>
          ))}
          <small className="mt-5 block">SHA-256 · <code className="break-all">{item.sha256}</code></small>
        </div>
      </div>
    </dialog>
  )
}

export function Content({ blocker }: Labels) {
  const { data, error, reload } = useData<Version[]>('/admin/content')
  const action = useAction(reload), me = useMe()
  const [search, setSearch] = useState(''), [module, setModule] = useState(''), [issue, setIssue] = useState('')
  const [selected, select] = useState<Version | null>(null)
  const all = data ?? [], query = normalize(search.trim())
  const modules = [...new Set(all.map((v) => v.module))].sort((a, b) => a - b)
  const matches = all.filter((v) =>
    (!module || String(v.module) === module) &&
    (!issue || (issue === 'none' ? !v.blockers.length : v.blockers.some((b) => b.split(':')[0] === issue))) &&
    normalize(`${v.title} ${v.content_key} ${v.sha256}`).includes(query))
  const clear = () => { setSearch(''); setModule(''); setIssue('') }
  return (
    <>
      <div className="head"><div><h1>İçerik sürümleri</h1><p>Metinler kaynak dosyadan aktarılır ve burada düzenlenemez.</p></div></div>
      {(error || action.error) && <Notice tone="stop">{error ?? action.error}</Notice>}
      {!data && !error && <Empty>Yükleniyor…</Empty>}
      {data && <>
        <div className="version-filters">
          <label className="relative col-span-full sm:col-auto">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input type="search" aria-label="İçerik ara" placeholder="Başlık veya kod ara" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label className="relative">
            <select aria-label="Modül" value={module} onChange={(e) => setModule(e.target.value)}>
              <option value="">Tüm modüller</option>
              {modules.map((n) => <option key={n} value={n}>Modül {n}</option>)}
            </select>
            <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2" />
          </label>
          <label className="relative">
            <select aria-label="Yayın engeli" value={issue} onChange={(e) => setIssue(e.target.value)}>
              <option value="">Tüm engeller</option>
              <option value="CLINICAL_APPROVAL_PENDING">Klinik onay</option>
              <option value="LANGUAGE_REVIEW">Dil kararı</option>
              <option value="DEVELOPER_NOTE">Geliştirici notu</option>
              <option value="none">Engel yok</option>
            </select>
            <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2" />
          </label>
          <div className="col-span-full flex items-center gap-3 sm:col-auto sm:ml-auto">
            {(search || module || issue) && <Button variant="ghost" size="sm" onClick={clear}>Temizle</Button>}
            <small role="status" className="tabular-nums">{matches.length === all.length ? all.length : `${matches.length} / ${all.length}`} sürüm</small>
          </div>
        </div>
        <div className="version-list">
          <Table head={['İçerik', 'Durum', 'Yayın engelleri', '']} empty={all.length ? 'Filtrelere uygun içerik bulunamadı.' : 'İçerik yok.'}
            rows={matches.map((v) => [
              <><strong className="mb-0.5 block font-medium">{v.title}</strong><Metadata item={v} /></>,
              <Status item={v} />,
              v.blockers.length ? <button type="button" className="version-issues" aria-haspopup="dialog" onClick={() => select(v)}>
                <span>{blocker(v.blockers[0]!)}</span>
                {v.blockers.length > 1 && <span className="rounded bg-warn-bg px-1.5 text-xs font-medium text-warn">+{v.blockers.length - 1}</span>}
              </button> : <small>Yok</small>,
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button variant="outline" size="sm" aria-haspopup="dialog" aria-label={`${v.title}, sürüm ${v.version} önizle`} onClick={() => select(v)}><Eye />Önizle</Button>
                {v.status === 'DRAFT' && <Button variant="outline" size="sm" disabled={v.blockers.length > 0 || action.busy} onClick={() => action.run(`/admin/content-versions/${v.id}/approve`, { note: 'Panel onayı', ...(v.podcast && { expectedSha256: v.sha256 }) })}>Onayla</Button>}
                {v.status === 'APPROVED' && <Button size="sm" disabled={v.blockers.length > 0 || action.busy || !me.environment} onClick={() => action.run(`/admin/content-versions/${v.id}/publish`, { environment: me.environment })}>Yayımla</Button>}
              </div>,
            ])} />
        </div>
      </>}
      {selected && <Preview item={selected} blocker={blocker} dismiss={() => select(null)} />}
    </>
  )
}
