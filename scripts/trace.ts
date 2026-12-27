/** Builds docs/traceability.csv and docs/evidence/kt-results.md from the frozen source and the last real test run. Results are read, never typed. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { schemaVersion } from '../packages/db/src/index.ts'

const root = join(import.meta.dirname, '..'), json = (p: string) => JSON.parse(readFileSync(join(root, p), 'utf8'))
const run = json('docs/evidence/vitest-run.json'), req = json('docs/spec/requirements.json'), kt = json('docs/spec/acceptance.json').tests as { id: string; requirement: string; scenario: string; expected: string; source: { sheet: string; row: number } }[]
const results = (run.testResults as any[]).flatMap((f) => f.assertionResults as { title: string; status: string }[])
const of = (id: string) => {
  const r = results.filter((x) => x.title.startsWith(`${id} `))
  return !r.length ? 'NOT_RUN' : r.some((x) => x.status !== 'passed') ? 'FAIL' : id === 'KT-DİL' ? 'PARTIAL' : 'PASS'
}
const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/\s*\n\s*/g, ' ')}"`
const reqs = [...req.patient.map((r: any) => ({ ...r, text: r.requirement, accept: r.acceptance, where: 'apps/patient-mobile; apps/api' })), ...req.doctor.map((r: any) => ({ ...r, text: r.doctorAction, accept: r.systemResult, where: 'apps/doctor-web; apps/api' }))]
const tested = (id: string) => kt.filter((t) => t.requirement === id || t.id === `KT-${id.replace(/^DR-0/, 'DR-')}`)
const lines = [['requirement', 'source_sheet', 'source_row', 'screen', 'requirement_text', 'acceptance_text', 'implementation', 'kt', 'automated_result'], ...reqs.map((r: any) => { const t = tested(r.id); return [r.id, r.source.sheet, r.source.row, r.screen, r.text, r.accept, r.where, t.map((x) => x.id).join(' '), t.map((x) => of(x.id)).join(' ') || 'NO_TEST'] })]
/* EERM keeps its own namespace: these rows are never added to the 33+7 requirements or the 41 KT. */
const eerm = json('docs/spec/eerm.json') as { source: string; tests: { id: string; catalog: string; title: string; action: string; pass: string }[]; humanTasks: { catalog: string; module: string; goal: string }[] }
for (const t of eerm.tests) lines.push([t.catalog, 'EERM Runtime Verification v1.0', t.id.replace('EERM-', 'TEST '), '', t.title, t.pass, 'apps/api', t.id, of(t.id)])
for (const h of eerm.humanTasks) lines.push([h.catalog, 'EERM HFE', '', '', `${h.module}: ${h.goal}`, 'Temsilî gerçek kullanıcı', '', '', 'NOT_RUN'])
writeFileSync(join(root, 'docs/traceability.csv'), `${lines.map((l) => l.map(cell).join(',')).join('\n')}\n`)

const count = (s: string) => kt.filter((t) => of(t.id) === s).length
writeFileSync(join(root, 'docs/evidence/kt-results.md'), `# KT sonuçları

- Çalıştırma: ${new Date(run.startTime).toISOString()}
- Ortam: geçici yerel PostgreSQL 17, kısıtlı çalışma zamanı girişi, gerçek API; sentetik veri. Şema: ${schemaVersion()}. Commit yok (depo henüz oluşturulmadı).
- Kapsam: API ve klinik motor düzeyi. İnsan kabulü, cihaz üstü kabul, seslendirme ve altyazı kontrolü bu sonuçlara dahil değildir.
- Özet: ${count('PASS')} PASS, ${count('PARTIAL')} PARTIAL, ${count('FAIL')} FAIL, ${count('NOT_RUN')} NOT_RUN.
- KT-DİL kısmidir: yalnız yayımlanan ekran metinleri denetlendi. Dört bilgi kontrolü maddesi ve altı metin satırı dil onayı bekliyor; seslendirme ve altyazı dosyaları teslim edilmedi.

| KT | Gereksinim | Beklenen (kaynak metni) | Sonuç |
|---|---|---|---|
${kt.map((t) => `| ${t.id} | ${t.requirement} | ${t.expected.replace(/\|/g, '/').replace(/\n/g, ' ')} | ${of(t.id)} |`).join('\n')}
`)
const quiet = new Set(['CONTENT_EXPOSED', 'UNDERSTANDING_ANSWERED', 'SIMULATION_RECORDED', 'PARTICIPATION_PREFERENCE_RECORDED'])
const list = (a: unknown[]) => a.join(' → ') || '—'
const proof = (r: any) => {
  const e = r.meta?.evidence
  if (!e) return `- **${r.title}:** ${r.status}; kanıt kaydı yok`
  return `- **${r.title}:** ${r.status}
  - Dosya: ${e.episode?.state ?? '—'}${e.episode?.closure_code ? ` / ${e.episode.closure_code}` : ''}; planlar: ${e.plans.map((p: any) => `v${p.version} ${p.state}`).join(', ') || '—'}
  - Kararlar: ${list(e.decisions.map((d: any) => `${d.plan_decision ?? d.code} (${d.status})`))}
  - Destekler: ${e.orders.map((o: any) => `${o.component} v${o.version} ${o.mode} ${o.state}`).join(', ') || '—'}
  - Olaylar: ${list(e.events.filter((x: string) => !quiet.has(x)))}
  - Reddedilen işlemler: ${e.refused.join('; ') || '—'}`
}
const eermCount = (s: string) => eerm.tests.filter((t) => of(t.id) === s).length
writeFileSync(join(root, 'docs/evidence/eerm-results.md'), `# EERM çalışma zamanı testleri

- Çalıştırma: ${new Date(run.startTime).toISOString()}. Build: yerel çalışma kopyası, şema ${schemaVersion()}; commit yok (depo henüz oluşturulmadı).
- Yapan: otomatik test (\`apps/api/test/eerm.test.ts\`). İnsan test uzmanı çalıştırmadı.
- Hesaplar: sentetik \`hasta.b\`, \`dr.sentetik\`, \`yonetici\`. Her test boş bir PostgreSQL 17 veritabanıyla ve yeni kayıtlı hastayla başlar.
- Özet: ${eermCount('PASS')} PASS, ${eermCount('FAIL')} FAIL, ${eermCount('NOT_RUN')} NOT_RUN (16 test).
- Kapsam: sunucu, veritabanı ve hasta görünümü verisi. Kılavuzun istediği ekran görüntüleri her adım için alınmadı.
- Bu sonuç klinik onay, sürüm veya pilot onayı değildir. DEV-05/06/07 kapıları ve altı HFE görevi (${eerm.humanTasks.map((h) => h.catalog).join(', ')}) çalıştırılmadı; HFE gerçek temsilî kullanıcı ister.

${eerm.tests.map((t) => `## ${t.catalog} / ${t.id.replace('EERM-', 'TEST ')} — ${of(t.id)}

${t.title}

- **Yapılacak (kılavuz):** ${t.action}
- **Beklenen (kılavuz):** ${t.pass}
${results.filter((r) => r.title.startsWith(`${t.id} `)).map(proof).join('\n')}
`).join('\n')}`)
console.log(`EERM PASS ${eermCount('PASS')} FAIL ${eermCount('FAIL')} NOT_RUN ${eermCount('NOT_RUN')}`)
console.log(`requirements ${reqs.length}, without test ${reqs.filter((r: any) => !tested(r.id).length).map((r: any) => r.id).join(' ') || 'none'}; PASS ${count('PASS')} PARTIAL ${count('PARTIAL')} FAIL ${count('FAIL')} NOT_RUN ${count('NOT_RUN')}`)
