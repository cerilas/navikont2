/**
 * Deterministic builder: turns the frozen source mapping into versioned content drafts.
 * Copy is verbatim. A row that is not safe to show (developer note, dynamic token, language review) is left out and reported as a blocker.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const spec = join(import.meta.dirname, '../../../docs/spec')
const list = (f: string) => { const j = JSON.parse(readFileSync(join(spec, f), 'utf8')); return (Array.isArray(j) ? j : Object.values(j).find(Array.isArray)) as any[] }
export interface MappingRow { sourceRow: number; sheetRow: number; module: string; moduleNo: string; field: string; dbField: string; original: string | null; revised: string | null; disposition: string; publication: string; flags: string[] }
export interface Block { type: 'heading' | 'text' | 'key' | 'check'; text: string; source: string }
export interface ContentDraft { key: string; module: number; title: string; blocks: Block[]; sourceRefs: string[]; blockers: string[]; sha256: string }

const SCREENS: { key: string; module: number; title: string; match: RegExp }[] = [
  { key: 'M1-D1', module: 1, title: 'Mesaneyi ve belirtileri anlamak', match: /^M1 Gün 1 — (?!Podcast)/ },
  { key: 'M1-D2', module: 1, title: 'Davranışsal tedaviyi anlayalım', match: /^M1 Gün 2 — (?!2D)/ },
  { key: 'M1-D3', module: 1, title: 'Tedavide kim, ne yapar?', match: /^M1 Gün 3 — (Hangi|Klinik ekibinizin|Navikont|Tedavide)/ },
  { key: 'M2-PREP', module: 2, title: 'Mesane günlüğüne hazırlık', match: /^M2 Gün [456] — (?!Teknik|Hatırlatıcı|Mini)/ },
  { key: 'M3-PLAN', module: 3, title: 'Kişisel başlangıç planınız', match: /^M3 Gün [78] — / },
  { key: 'M4-CORE', module: 4, title: 'Sıkışmayla baş etme becerileri', match: /^M4 Gün (9|10|11|12|13) — (Ani|Bu modülde|Sıkışma hissi|Bedeninizi|İlk adım|Dikkatinizi|Size uygun|Hissi|Kontrollü|Ne zaman|Şimdi)/ },
  { key: 'M4-PFM', module: 4, title: 'Size öğretilmiş kas becerisi', match: /^M4 Gün (10 — Size öğretilmiş|18 — PFM-URG-01)/ },
  { key: 'M4-ADJ_SIT', module: 4, title: 'Sabit yüzeye oturma', match: /ADJ-P1-01/ },
  { key: 'M4-ADJ_TOES', module: 4, title: 'Ayak parmaklarını kıvırma', match: /ADJ-P1-02/ },
  { key: 'M4-ADJ_HEEL', module: 4, title: 'Oturarak topuğu zemine bastırma', match: /ADJ-P1-03/ },
  { key: 'M4-ADJ_CROSS', module: 4, title: 'Oturarak bacak çaprazlama', match: /ADJ-P1-04/ },
]
/** Two core screens exist only in the module masters, not in the November sheet. Copied verbatim. */
const MASTER: { key: string; module: number; title: string; source: string; blocks: [Block['type'], string][] }[] = [
  {
    key: 'M1-D3-S08', module: 1, title: 'Devam etmeye hazır mısınız?', source: 'M1 Master §M1-D3-S08',
    blocks: [
      ['text', 'Aşağıdaki ifadeler kusursuz uygulama sözü değildir. Programın nasıl işlediğini anladığınızı doğrulamak içindir.'],
      ['check', 'Navikont’un tanı koymadığını ve planı kendi başına değiştirmediğini anladım.'],
      ['check', 'Tedavi planımın klinik ekibim tarafından oluşturulacağını ve değiştirileceğini anladım.'],
      ['check', 'Teknik, klinik ve acil yardım yollarının farklı olduğunu anladım.'],
      ['check', 'Yeni veya kaygı verici bir belirti olduğunda uygulamanın yanıtını beklememem gerektiğini anladım.'],
      ['check', 'Programa ara verirsem yeniden dönebileceğimi ve zorlanırsam yardım isteyebileceğimi anladım.'],
      ['check', 'Programın aktif katılım gerektirdiğini biliyorum ve yapabildiğim ölçüde verilen kayıt ve görevleri tamamlamayı kabul ediyorum.'],
    ],
  },
  {
    key: 'M3-D13', module: 3, title: 'Kişisel başlangıç planınızı incelediniz', source: 'M3 Master §M3-D13',
    blocks: [
      ['text', 'Planınızın kim tarafından ve hangi bilgilere dayanarak oluşturulduğunu, başlangıç işeme aralığınızı, başlangıç ve değerlendirme zamanlarını, neyi kendi başınıza değiştirmemeniz gerektiğini ve hangi durumda hangi yardım yolunu kullanacağınızı incelediniz. Bu, belirtilerinizin düzeldiği veya tedavinin başarılı olduğu anlamına gelmez. Bir sonraki modülde ani sıkışmayla baş etme becerilerini öğreneceksiniz.'],
      ['check', 'Planımı ve yardım yollarını inceledim'],
    ],
  },
]
const TOKEN = /\{\{.*?\}\}|\[[A-Z_]{4,}\]/
export const PATIENT_LANGUAGE = /\bOAB\b|OAB[’'`]|klinisyen/i

export type RuntimeRow = Pick<MappingRow, 'sheetRow' | 'module' | 'field' | 'revised' | 'disposition' | 'flags'>
export function contentRows(): RuntimeRow[] {
  return list(existsSync(join(spec, 'content-mapping.json')) ? 'content-mapping.json' : 'content-runtime.json')
}
export function buildContent(rows: RuntimeRow[] = contentRows()): ContentDraft[] {
  const finish = (key: string, module: number, title: string, blocks: Block[], blockers: string[]): ContentDraft => ({
    key, module, title, blocks, sourceRefs: blocks.map((b) => b.source), blockers, sha256: createHash('sha256').update(JSON.stringify({ key, title, blocks })).digest('hex'),
  })
  const fromSheet = SCREENS.map((s) => {
    const blocks: Block[] = [], blockers = ['CLINICAL_APPROVAL_PENDING']
    const seen = new Set<string>()
    for (const r of rows) {
      if (!s.match.test(r.module) || !['preserve', 'change'].includes(r.disposition) || !r.revised) continue
      const type = /^Başlık/.test(r.field) ? 'heading' : /^(İçerik metni|Yönerge)/.test(r.field) ? 'text' : null
      if (!type) continue
      if (TOKEN.test(r.revised)) continue // rendered by the live plan card, not by static content
      if (r.flags.includes('DEVELOPER_NOTE_IN_PATIENT_COPY')) { blockers.push(`DEVELOPER_NOTE:row ${r.sheetRow}`); continue }
      if (PATIENT_LANGUAGE.test(r.revised)) { blockers.push(`LANGUAGE_REVIEW:row ${r.sheetRow}`); continue }
      const text = r.revised.trim()
      if (seen.has(text)) continue
      seen.add(text)
      blocks.push({ type, text, source: `Kaynak Ekran Metinleri/${r.sheetRow}` })
    }
    // a heading with nothing under it carries no information
    const kept = blocks.filter((b, i) => b.type !== 'heading' || blocks[i + 1]?.type === 'text')
    return finish(s.key, s.module, s.title, kept, blockers)
  })
  const fromMaster = MASTER.map((m) => finish(m.key, m.module, m.title, m.blocks.map(([type, text]) => ({ type, text, source: m.source })), ['CLINICAL_APPROVAL_PENDING']))
  return [...fromSheet, ...fromMaster].sort((a, b) => a.key.localeCompare(b.key))
}
export interface SourceItem { id: string; module: number; text: string; options: string[]; correct: number; explanation: string; critical: boolean; answerKeyStatus: 'SOURCE' | 'DERIVED_UNCONFIRMED'; source: string }
export const understandingItems = () => list('understanding-items.json') as SourceItem[]
