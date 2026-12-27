/** Synthetic data only. No row here describes a real person, clinic or protocol. */
import { insert, withTenant, type Pool } from '@navikont/db'
import { buildContent, understandingItems } from '../../content-tools/src/content.ts'

export const FIXTURE = {
  doctor: 'dr.sentetik', doctor2: 'dr.ikinci', admin: 'yonetici', patientA: 'hasta.a', patientB: 'hasta.b', otherDoctor: 'dr.diger-kurum', otherPatient: 'hasta.diger-kurum',
} as const
const FEATURES = [
  ['CORE_PROGRAM', 'CORE', true, 'M1–M8 ana akışı'], ['M7_SUPPORTS', 'CONDITIONAL', true, 'Yalnız doktor atamasıyla'], ['DIARY_REMINDER', 'CONDITIONAL', true, 'Hasta tercihi, varsayılan kapalı'],
  ['M4_RESEARCH_ADJUNCTS', 'RESEARCH', false, 'Burun kökü, kulak memesi, canlandırma: M4 v1.1 ile hasta erişimi kapalı'], ['CONTINUE_PROGRAM', 'OUT_OF_SCOPE', false, 'DEV07 SCP-023: ilk pilot dışında'], ['EHR_EXPORT', 'OUT_OF_SCOPE', false, 'Ayrı onay gerekir'],
] as const

export async function seed(pool: Pool, now: Date) {
  const app = (await pool.query('SELECT app_env FROM deployment_marker')).rows[0]?.app_env
  if (!['local', 'test', 'staging'].includes(app)) throw new Error('Synthetic fixtures are refused outside local, test and staging')
  if ((await pool.query('SELECT 1 FROM organizations LIMIT 1')).rows[0]) throw new Error('Database already has data')

  await pool.query(`INSERT INTO program_versions (code, version, status) VALUES ('NAVIKONT_CORE', '2.0.0-sentetik', 'SYNTHETIC_TEST')`)
  for (const i of understandingItems()) await pool.query('INSERT INTO understanding_items (id, module, text, options, correct_index, explanation, critical, answer_key_status, source) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [i.id, i.module, i.text, JSON.stringify(i.options), i.correct, i.explanation, i.critical, i.answerKeyStatus, i.source])

  const user = async (subject: string, name: string) => (await pool.query('INSERT INTO users (subject, display_name) VALUES ($1,$2) RETURNING id', [subject, name])).rows[0].id as string
  const tenant = async (name: string) => {
    const id = (await pool.query('INSERT INTO organizations (name) VALUES ($1) RETURNING id', [name])).rows[0].id as string
    return withTenant(pool, id, async (tx) => {
      const site = await insert(tx, 'sites', { tenant_id: id, name: `${name} — Merkez` })
      const proto = await insert(tx, 'safety_protocol_versions', { tenant_id: id, code: 'SENTETIK-PROTOKOL', version: '0.1-test', status: 'SYNTHETIC_TEST', routing_text: null })
      for (let n = 1; n <= 3; n++) await insert(tx, 'safety_item_definitions', { tenant_id: id, protocol_version_id: proto.id, position: n, text: `Sentetik test maddesi ${n} (klinik içerik değildir)`, source_ref: 'TEST' })
      for (const c of buildContent()) await insert(tx, 'content_versions', { tenant_id: id, content_key: c.key, version: 1, module: c.module, title: c.title, blocks: c.blocks, source_refs: c.sourceRefs, sha256: c.sha256, status: 'PUBLISHED', environment: app, published_at: now, blockers: c.blockers })
      for (const [code, scope_class, enabled, note] of FEATURES) await insert(tx, 'feature_configs', { tenant_id: id, code, scope_class, enabled, note })
      return { id, siteId: site.id as string, protocolId: proto.id as string }
    })
  }
  const role = (t: { id: string; siteId: string }, userId: string, r: string) => pool.query('INSERT INTO role_assignments (tenant_id, user_id, site_id, role, effective_at) VALUES ($1,$2,$3,$4,$5)', [t.id, userId, t.siteId, r, new Date(now.getTime() - 1000)])
  const credential = (t: { id: string }, userId: string) => withTenant(pool, t.id, (tx) => insert(tx, 'clinician_credentials', { tenant_id: t.id, user_id: userId, version: 1, status: 'VERIFIED', valid_until: new Date(now.getTime() + 2 * 365 * 86_400_000), recorded_at: now }))
  const patient = (t: { id: string; siteId: string }, userId: string, ref: string, name: string, year: number) => withTenant(pool, t.id, (tx) => insert(tx, 'patient_profiles', { tenant_id: t.id, site_id: t.siteId, user_id: userId, record_ref: ref, display_name: name, birth_year: year }))

  const t1 = await tenant('Sentetik Klinik A'), t2 = await tenant('Sentetik Klinik B')
  const doctor = await user(FIXTURE.doctor, 'Dr. Sentetik Hekim'), doctor2 = await user(FIXTURE.doctor2, 'Dr. İkinci Hekim'), admin = await user(FIXTURE.admin, 'Sentetik Yönetici')
  const a = await user(FIXTURE.patientA, 'Sentetik Hasta A'), b = await user(FIXTURE.patientB, 'Sentetik Hasta B'), od = await user(FIXTURE.otherDoctor, 'Dr. Diğer Kurum'), op = await user(FIXTURE.otherPatient, 'Sentetik Hasta C')
  await role(t1, doctor, 'CLINICIAN'); await role(t1, doctor2, 'CLINICIAN'); await role(t1, admin, 'ADMIN'); await role(t1, a, 'PATIENT'); await role(t1, b, 'PATIENT'); await role(t2, od, 'CLINICIAN'); await role(t2, op, 'PATIENT')
  await credential(t1, doctor); await credential(t1, doctor2); await credential(t2, od)
  const pa = await patient(t1, a, 'SENTETIK-001', 'Sentetik Hasta A', 1970), pb = await patient(t1, b, 'SENTETIK-002', 'Sentetik Hasta B', 1965), pc = await patient(t2, op, 'SENTETIK-003', 'Sentetik Hasta C', 1960)
  return { tenant: t1, otherTenant: t2, users: { doctor, doctor2, admin, a, b, od, op }, patients: { a: pa.id as string, b: pb.id as string, c: pc.id as string } }
}
export type Seeded = Awaited<ReturnType<typeof seed>>
