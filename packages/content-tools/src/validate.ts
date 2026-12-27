/** Checks that the frozen source, the generated content, the patient app copy and the acceptance tests still agree. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildContent, contentRows, understandingItems } from './content.ts'

const root = join(import.meta.dirname, '../../..'), read = (p: string) => readFileSync(join(root, p), 'utf8'), json = (p: string) => JSON.parse(read(p))
const problems: string[] = [], notes: string[] = []
const check = (ok: boolean, text: string) => { if (!ok) problems.push(text) }

for (const f of json('docs/spec/source-manifest.json').files) {
  const p = join(root, 'docs/spec/source', f.name)
  if (!f.expected) continue
  // originals are not committed; the recorded hash still has to match the specification
  if (existsSync(p)) check(createHash('sha256').update(readFileSync(p)).digest('hex') === f.expected, `source hash differs: ${f.name}`)
  else if (!f.sha256) notes.push(`source hash not verifiable (${f.status}): ${f.name}`)
  else { check(f.sha256 === f.expected, `recorded hash differs: ${f.name}`); notes.push(`source file not present, recorded hash used: ${f.name}`) }
}
const req = json('docs/spec/requirements.json'), tests = json('docs/spec/acceptance.json').tests as { id: string }[], rows = contentRows()
const runtime = json('docs/spec/content-runtime.json')
check(runtime.sourceSha256 === req.sourceSha256, 'runtime content belongs to another source')
check(req.patient.length === 33 && req.doctor.length === 7, 'expected 33 patient and 7 doctor requirements')
check(tests.length === 41, 'expected 41 acceptance scenarios')
check(new Set(rows.map((r) => r.sheetRow)).size === rows.length, 'duplicate source rows in mapping')
const suite = read('apps/api/test/acceptance.test.ts')
for (const t of tests) check(new RegExp(`['\`]${t.id}[ :]`).test(suite), `no test for ${t.id}`)
const content = buildContent()
check(JSON.stringify(content) === JSON.stringify(buildContent(runtime.rows)), 'runtime content differs from source')
check(JSON.stringify(content) === JSON.stringify(buildContent()), 'content build is not deterministic')
for (const c of content) { check(c.blocks.length > 0, `empty content: ${c.key}`); check(!/\{\{.*?\}\}/.test(JSON.stringify(c.blocks)), `unresolved token: ${c.key}`) }
for (const i of understandingItems()) check(i.correct >= 0 && i.correct < i.options.length, `bad answer key: ${i.id}`)

// patient app constants must stay verbatim
const flat = (s: string) => s.replace(/\\n/g, ' ').replace(/['’‘]/g, "'").replace(/\s+/g, ' ').trim(), dart = flat(read('apps/patient-mobile/lib/copy.dart'))
for (const n of [543, 1187, 1269, 1284, 1289, 1310, 3291]) check(dart.includes(flat(rows.find((r) => r.sheetRow === n)?.revised ?? '\u0000')), `patient app copy differs from source row ${n}`)
for (const n of [3293]) for (const part of (rows.find((r) => r.sheetRow === n)?.revised ?? '\u0000').split(/\{\{.*?\}\}/)) check(dart.includes(flat(part)), `patient app copy differs from source row ${n}`)
for (const r of runtime.rows) check(rows.find(s => s.sheetRow === r.sheetRow)?.revised === r.revised, `runtime text differs: ${r.sheetRow}`)

const language = content.flatMap((c) => c.blockers.filter((b) => b.startsWith('LANGUAGE_REVIEW')).map((b) => `${c.key} ${b.split(':')[1]}`))
notes.push(`content versions: ${content.length}, all waiting for clinical approval`, `rows held back for language review: ${language.length} (${language.join(', ')})`, `answer keys not in source: ${understandingItems().filter((i) => i.answerKeyStatus !== 'SOURCE').map((i) => i.id).join(', ')}`)
for (const n of notes) console.log(`NOTE  ${n}`)
for (const p of problems) console.error(`FAIL  ${p}`)
console.log(problems.length ? `${problems.length} problem(s)` : 'Source validation passed')
if (problems.length) process.exitCode = 1
