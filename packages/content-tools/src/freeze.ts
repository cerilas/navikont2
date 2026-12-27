/**
 * Deterministic, read-only source parser (spec 0.3 + 5).
 * Reads the frozen November workbook and writes the mapping/registry JSON files.
 * It never publishes anything: every content row leaves here with an explicit, conservative publication decision.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'

const root = join(import.meta.dirname, '../../..')
const spec = join(root, 'docs/spec')
const XLSX = 'NAVIKONT_M1-M8_Yazilimci_Teslimi.xlsx'
const EXPECTED_XLSX = '2897ee771dede39e9abc9e6a7580d2fbf7b98b82b853f39a101507fa8f9357df'
const EXPECTED_ZIP = '7df0e3740d005f87d577c9390a858df00520a68987ab593c15874967f283d256'
const DEV = 'Navikont_Developer_Implementation_FINAL_DEV01_DEV07_EERM_FINAL_v1.0.xlsx'
const EXPECTED_DEV = '8eb299961d1cffdf49fb2d582082e6c409170bddc142f6cfa6dde610ab78e5b3'

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const src = (f: string) => join(spec, 'source', f)
const out = (f: string, o: unknown) => writeFileSync(join(spec, f), JSON.stringify(o, null, 1) + '\n')

const xlsxSha = sha(readFileSync(src(XLSX)))
if (xlsxSha !== EXPECTED_XLSX) throw new Error(`Primary workbook checksum mismatch: ${xlsxSha}`)

const devSha = existsSync(src(DEV)) ? sha(readFileSync(src(DEV))) : null
if (devSha && devSha !== EXPECTED_DEV) throw new Error(`DEV workbook checksum mismatch: ${devSha}`)

const wb = new ExcelJS.Workbook()
await wb.xlsx.readFile(src(XLSX))

const text = (v: ExcelJS.CellValue): string | null => {
  if (v === null || v === undefined) return null
  if (typeof v === 'object' && 'richText' in v) return v.richText.map((r) => r.text).join('')
  if (typeof v === 'object' && 'text' in v) return String((v as { text: unknown }).text)
  if (typeof v === 'object' && 'result' in v) return String((v as { result: unknown }).result)
  return String(v)
}
const table = (name: string) => {
  const ws = wb.getWorksheet(name)
  if (!ws) throw new Error(`Missing sheet ${name}`)
  const rows: { row: number; c: (string | null)[] }[] = []
  for (let r = 5; r <= ws.rowCount; r++) {
    const c = Array.from({ length: ws.columnCount }, (_, i) => text(ws.getRow(r).getCell(i + 1).value))
    if (c.some((x) => x !== null && x !== '')) rows.push({ row: r, c })
  }
  return rows
}

/* requirements.json: 33 M + 7 DR */
const mSheet = 'M1-M8 Uygulama'
const m = table(mSheet).map(({ row, c }) => ({
  id: c[0], module: c[1], focus: c[2], screen: c[3], requirement: c[4], acceptance: c[5], basis: c[6], source: { sheet: mSheet, row },
}))
const dr = table('Doktor Kontrolleri').map(({ row, c }) => ({
  id: c[0], screen: c[1], trigger: c[2], shown: c[3], doctorAction: c[4], systemResult: c[5], links: c[6], source: { sheet: 'Doktor Kontrolleri', row },
}))
out('requirements.json', { sourceSha256: xlsxSha, patient: m, doctor: dr })

/* acceptance.json: 41 KT. sourceStatus stays "Bekliyor"; run results live in docs/evidence. */
const kt = table('Kabul Testleri').map(({ row, c }) => ({
  id: c[0], requirement: c[1], scenario: c[2], expected: c[3], sourceStatus: c[4], source: { sheet: 'Kabul Testleri', row },
}))
out('acceptance.json', { sourceSha256: xlsxSha, tests: kt })

/* content-mapping.json: every source row, with disposition */
const CLINICIAN_ONLY = /HF-TASK-(09|10|11)\b/
const DEV_NOTE_IN_COPY = /G[EÜ]L[İI]ŞT[İI]R[İI]C[İI]|yazılımcı|M1-OPT-0|kart[ıi]n[ıi] \d+\. ve \d+\. gün|DB alan|step id|module_id/i
const OLD_TERMS = /\bOAB\b|klinisyen/i
const moduleOf = (s: string) => /^M(\d)\b/.exec(s)?.[1] ?? /^Modül (\d)/.exec(s)?.[1] ?? null

const content = table('Kaynak Ekran Metinleri').map(({ row, c }) => {
  const [id, key, module, day, newDay, screen, field, original, revised, note, , dbField] = c
  const place = newDay ?? ''
  const flags: string[] = []
  if (original && !revised) flags.push('INTENTIONAL_CLEAR')
  if (revised && DEV_NOTE_IN_COPY.test(revised)) flags.push('DEVELOPER_NOTE_IN_PATIENT_COPY')
  if (revised && OLD_TERMS.test(revised)) flags.push('LANGUAGE_REVIEW')
  if (revised && /\[[A-ZÇĞİÖŞÜ_]{6,}\]|\{\{.+?\}\}/.test(revised)) flags.push('DYNAMIC_BINDING')

  let disposition: string
  if (CLINICIAN_ONLY.test(module ?? '')) disposition = 'move_to_clinician'
  else if (/Hasta gün\/sırasına atanmaz|kullanılabilirlik\/anlama test oturumunda/.test(place)) disposition = 'retire_from_patient_schedule'
  else if (/Modül tanımı \/ üst bilgi/.test(place)) disposition = 'metadata_only'
  else if (/kopyası aynı ekranın uygun dalıyla birleştirilir/.test(place)) disposition = 'merge_duplicate'
  else if (/sayaç atamasını kaldır|sayaç/.test(place) && /kaldır/i.test(place)) disposition = 'retire_legacy_timer'
  else if (!original && !revised) disposition = 'empty_source_field'
  else if (original && !revised) disposition = 'clear'
  else if (original === revised) disposition = 'preserve'
  else disposition = 'change'

  const never = ['move_to_clinician', 'retire_from_patient_schedule', 'metadata_only', 'retire_legacy_timer', 'empty_source_field', 'clear']
  const publication = never.includes(disposition)
    ? 'not_patient_content'
    : flags.includes('DEVELOPER_NOTE_IN_PATIENT_COPY')
      ? 'blocked_developer_note'
      : 'draft_pending_clinical_and_language_approval'
  return {
    sourceRow: Number(id), rowKey: key, sheetRow: row, module, moduleNo: moduleOf(module ?? ''), day, placement: newDay, screen, field, dbField,
    original, revised, note, disposition, publication, flags,
  }
})
out('content-mapping.json', { sourceSha256: xlsxSha, rows: content })

/* legacy assignments: identity mapping only, never a task list */
const legacy = table('Eski Atamalar').map(({ row, c }) => ({
  sheetRow: row, program: c[0], day: c[1], order: c[2], mandatory: c[3], module: c[4], title: c[5], button: c[6], screenCode: c[7],
  stepId: c[8], moduleId: c[9], versionId: c[10], delayMinutes: c[11],
  target: { moduleNo: moduleOf(c[4] ?? '') ?? moduleOf(c[7] ?? ''), runtimeAssignment: 'none', rule: 'condition_driven_by_domain_engine' },
}))
out('legacy-assignment-mapping.json', { sourceSha256: xlsxSha, rows: legacy })

/* understanding items: exact objects from source; nothing composed by hand */
type Item = {
  id: string; module: number; text: string; options: string[]; correct: number | null; explanation: string; critical: boolean
  answerKeyStatus: 'SOURCE' | 'DERIVED_UNCONFIRMED'; source: string
}
const items: Item[] = []
const byRow = new Map(content.map((r) => [r.sourceRow, r]))

// M2-D07: numbered list inside the note of row 521 (final question set, 8 items)
const m2 = byRow.get(521)!.note!
const m2Text = [byRow.get(521)!.revised!, byRow.get(523)!.revised!]
const m2Expl = [byRow.get(522)!.revised!, byRow.get(524)!.revised!]
m2.split(/\n(?=\d — )/).filter((b) => /^\d — /.test(b)).forEach((b, i) => {
  const options = [...b.matchAll(/^[A-D]\. (.+)$/gm)].map((x) => x[1]!.trim())
  const correct = Number(/correctOptionIndex=(\d)/.exec(b)![1])
  // developer sentences the source explicitly excludes from patient copy
  const strip = (s: string) =>
    s.replace(/ ?Bu açıklama H491.+$/, '').replace(/ ?Yardım bağlantısı teknik desteği değil.+$/, '').replace(/ ?Bu son cümle.+$/, '').trim()
  items.push({
    id: `M2-D07-Q${i + 1}`, module: 2,
    text: m2Text[i] ?? /Soru: (.+)/.exec(b)![1]!.trim(),
    options, correct,
    explanation: m2Expl[i] ?? strip(/Açıklama: (.+)/.exec(b)![1]!),
    // Pack M2-D07 critical list names source Q1,Q3,Q4,Q6,Q7,Q8; in the final numbering that is 1,2,4,6,7,8
    critical: [1, 2, 4, 6, 7, 8].includes(i + 1),
    answerKeyStatus: 'SOURCE', source: `Kaynak Ekran Metinleri/521-524 #${i + 1}`,
  })
})

// M4 Q01–Q08: JSON target objects inside notes
const M4_CRITICAL: Record<string, boolean> = { Q02: true, Q04: true, Q06: true, Q07: true, Q08: true } // Q04 only when PFM is enabled
for (const r of [668, 707, 746, 785, 818, 862, 900, 933]) {
  const note = byRow.get(r)!.note!
  const q = JSON.parse(note.slice(note.indexOf('{'), note.lastIndexOf('}') + 1)) as {
    id: string; text: string; options: string[]; explanation: string; correctOptionIndex: number
  }
  const no = q.id.slice(-3)
  items.push({
    id: `M4-${no}`, module: 4, text: q.text, options: q.options, correct: q.correctOptionIndex, explanation: q.explanation,
    critical: M4_CRITICAL[no] ?? false, answerKeyStatus: 'SOURCE', source: `Kaynak Ekran Metinleri/${r} (${q.id})`,
  })
}

// M1-D3 and M3-TB come from the locked module documents.
const docx = async (f: string) => {
  const { default: JSZip } = (await import('jszip')) as unknown as { default: { loadAsync(b: Buffer): Promise<{ file(n: string): { async(t: 'string'): Promise<string> } }> } }
  const xml = await (await JSZip.loadAsync(readFileSync(src(f)))).file('word/document.xml').async('string')
  return xml
    .replace(/<\/w:p>/g, '\n').replace(/<w:br[^>]*>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .split('\n').map((s) => s.trim()).filter(Boolean)
}
const M1 = 'Navikont_Modul_1_TAM_DIJITAL_URETIM_CALISMA_PAKETI_v1.1.docx'
const M3 = 'NAVIKONT_Modul_3_FINAL_LOCKED_v1.0.docx'
const M4 = 'NAVIKONT_Modul_4_FINAL_LOCKED_v1.0.docx'

const l1 = await docx(M1)
// The "Doğru cevap" cell is EMPTY in the source. These indices are derived from the source feedback text and stay blocked (OD-02).
const M1_DERIVED = [2, 2, 3, 0, 2, 2, 2]
for (let q = 1; q <= 7; q++) {
  const i = l1.findIndex((x) => x.startsWith(`M1-D3-Q0${q} —`))
  const seg = l1.slice(i, i + 40)
  const after = (label: string) => seg[seg.indexOf(label) + 1]!
  const oi = seg.indexOf('Seçenekler')
  const ci = seg.indexOf('Doğru cevap')
  if (seg[ci + 1] !== 'Doğru yanıt geri bildirimi') throw new Error('M1 answer key is no longer blank: re-review OD-02')
  items.push({
    id: `M1-D3-Q0${q}`, module: 1, text: after('Soru'),
    options: seg.slice(oi + 1, ci).map((o) => o.replace(/^[A-D]\. /, '')),
    correct: M1_DERIVED[q - 1]!, explanation: `${after('Doğru yanıt geri bildirimi')} ${after('Yanlış yanıt geri bildirimi')}`,
    critical: true, answerKeyStatus: 'DERIVED_UNCONFIRMED', source: `${M1} §5.9`,
  })
}
const l3 = await docx(M3)
const M3_NONCRITICAL = new Set(['TB07']) // Ek B.1: beklenti sorusu blok oluşturmaz
for (const tb of ['TB01', 'TB02', 'TB03', 'TB04', 'TB05', 'TB06A', 'TB06B', 'TB06C', 'TB07', 'TB08']) {
  const i = l3.findIndex((x) => x.startsWith(`M3-${tb} —`))
  const seg = l3.slice(i + 1, i + 10)
  const end = seg.findIndex((x) => x.startsWith('Doğru yanıt:'))
  const key = /Doğru yanıt: ([A-E])\.? ?(.*)/.exec(seg[end]!)!
  items.push({
    id: `M3-${tb}`, module: 3, text: seg[0]!, options: seg.slice(1, end).map((o) => o.replace(/^[A-E]\. /, '')),
    correct: key[1]!.charCodeAt(0) - 65, explanation: key[2] || seg[1 + key[1]!.charCodeAt(0) - 65]!.replace(/^[A-E]\. /, ''),
    critical: !M3_NONCRITICAL.has(tb), answerKeyStatus: 'SOURCE', source: `${M3} Ek B`,
  })
}
out('understanding-items.json', items)

/* M4 simulation nodes, exact */
const l4 = await docx(M4)
const sim = Array.from({ length: 13 }, (_, n) => {
  const code = `SIM-A${String(n).padStart(2, '0')}`
  const i = l4.findIndex((x) => x.startsWith(`${code} —`))
  const seg = l4.slice(i, i + 30)
  const after = (label: string) => seg[seg.indexOf(label) + 1]!
  return {
    code, title: seg[0]!.split(' — ')[1], prompt: after('Hasta promptu').replace(/[“”]/g, ''),
    options: after('Seçenekler').split(' | ').map((s) => s.replace(/[“”]/g, '')), rule: after('Beklenen seçim/kural'),
    feedback: after('Doğru geri bildirim').replace(/[“”]/g, ''), critical: after('Kritik mi?'),
  }
})
out('simulation.json', { source: M4, nodes: sim })

/* manifest */
out('source-manifest.json', {
  files: [
    { name: XLSX, sha256: xlsxSha, expected: EXPECTED_XLSX, status: 'VERIFIED' },
    ...[M1, M3, M4].map((f) => ({ name: f, sha256: sha(readFileSync(src(f))), expected: null, status: 'LOCAL_COPY_NOT_IN_SPEC_MANIFEST' })),
    { name: 'Navikont_Ozgur_Hoca_Dosyalar_2026-12-26.zip', sha256: null, expected: EXPECTED_ZIP, status: existsSync(src('Navikont_Ozgur_Hoca_Dosyalar_2026-12-26.zip')) ? 'PRESENT_UNVERIFIED' : 'DELIVERED_UNPACKED_HASH_NOT_VERIFIABLE' },
    { name: DEV, sha256: devSha, expected: EXPECTED_DEV, status: devSha ? 'VERIFIED' : 'MISSING' },
  ],
})

const count = (f: (r: (typeof content)[number]) => boolean) => content.filter(f).length
console.log({
  M: m.length, DR: dr.length, KT: kt.length, content: content.length, legacy: legacy.length, items: items.length, sim: sim.length,
  notes: count((r) => !!r.note), changed: count((r) => !!r.revised && r.original !== r.revised), cleared: count((r) => !!r.original && !r.revised),
  devNoteInCopy: content.filter((r) => r.flags.includes('DEVELOPER_NOTE_IN_PATIENT_COPY')).map((r) => r.sourceRow),
  dispositions: Object.fromEntries([...new Set(content.map((r) => r.disposition))].map((d) => [d, count((r) => r.disposition === d)])),
})
