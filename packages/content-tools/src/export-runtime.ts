import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildContent, type MappingRow } from './content.ts'

// Only export rows used by the previews, language blockers and mobile copy checks.
const spec = join(import.meta.dirname, '../../../docs/spec')
const full: { sourceSha256: string; rows: MappingRow[] } =
  JSON.parse(readFileSync(join(spec, 'content-mapping.json'), 'utf8'))
const screens = buildContent(full.rows)
const needed = new Set([543, 1187, 1269, 1284, 1289, 1310, 3291, 3293])
for (const screen of screens) {
  for (const ref of [...screen.sourceRefs, ...screen.blockers]) {
    const match = /^(?:Kaynak Ekran Metinleri\/|LANGUAGE_REVIEW:row )(\d+)$/.exec(ref)
    if (match) needed.add(Number(match[1]))
  }
}
const rows = full.rows.filter(r => needed.has(r.sheetRow)).map(({ sheetRow, module, field, revised, disposition, flags }) => {
  assert(!flags.includes('DEVELOPER_NOTE_IN_PATIENT_COPY'))
  return { sheetRow, module, field, revised, disposition, flags }
})
assert.equal(rows.length, needed.size)
assert.deepEqual(buildContent(rows), screens)
writeFileSync(join(spec, 'content-runtime.json'), JSON.stringify({ sourceSha256: full.sourceSha256, rows }, null, 1) + '\n')
console.log(`${rows.length} runtime rows; ${screens.length} identical previews`)
