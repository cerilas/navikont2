import { insert, many, one, schemaVersion, type Tx } from '@navikont/db'
import { createHash } from 'node:crypto'
import { ApiError, conflict, forbidden, type Handler } from './engine.ts'
import { validPodcast } from './podcasts.ts'

const notFound = () => new ApiError(404, 'NOT_FOUND')

export const createSite: Handler<'createSite'> = async (c, b) => ({ id: (await insert(c.tx, 'sites', { tenant_id: c.actor.tenantId, name: b.name })).id })

export const grantRole: Handler<'grantRole'> = async (c, b) => {
  if (b.siteId && !(await one(c.tx, 'SELECT 1 FROM sites WHERE id=$1', [b.siteId]))) throw notFound()
  const u = (await one(c.tx, 'SELECT id FROM users WHERE subject=$1', [b.subject])) ?? (await insert(c.tx, 'users', { subject: b.subject, display_name: b.displayName }))
  if (u.id === c.actor.userId) throw forbidden('CANNOT_CHANGE_OWN_ROLE')
  const r = await insert(c.tx, 'role_assignments', { tenant_id: c.actor.tenantId, user_id: u.id, site_id: b.siteId ?? null, role: b.role, effective_at: c.now, granted_by: c.actor.userId })
  if (b.role === 'PATIENT') {
    // technical onboarding only: no episode, no eligibility, no clinical state
    if (!b.siteId || !b.recordRef) throw new ApiError(422, 'SITE_AND_RECORD_REF_REQUIRED')
    if (!(await one(c.tx, 'SELECT 1 FROM patient_profiles WHERE user_id=$1', [u.id]))) await insert(c.tx, 'patient_profiles', { tenant_id: c.actor.tenantId, site_id: b.siteId, user_id: u.id, record_ref: b.recordRef, display_name: b.displayName })
  }
  return { id: r.id, userId: u.id }
}
export const revokeRole: Handler<'revokeRole'> = async (c, b) => {
  const r = await one(c.tx, 'SELECT * FROM role_assignments WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [c.params.roleId, c.actor.tenantId])
  if (!r) throw notFound()
  if (r.user_id === c.actor.userId) throw forbidden('CANNOT_CHANGE_OWN_ROLE')
  if (r.revoked_at) throw conflict('ROLE_ALREADY_REVOKED')
  await c.tx.query('UPDATE role_assignments SET revoked_at=$2, revoke_reason=$3 WHERE id=$1', [r.id, c.now, b.reason])
  await c.tx.query('UPDATE sessions SET revoked_at=$4 WHERE user_id=$1 AND tenant_id=$2 AND role=$3 AND revoked_at IS NULL', [r.user_id, r.tenant_id, r.role, c.now])
  return { id: r.id }
}
export const setCredential: Handler<'setCredential'> = async (c, b) => {
  if (b.userId === c.actor.userId) throw forbidden('CANNOT_CHANGE_OWN_CREDENTIAL')
  if (!(await one(c.tx, `SELECT 1 FROM role_assignments WHERE user_id=$1 AND tenant_id=$2 AND role='CLINICIAN' AND revoked_at IS NULL`, [b.userId, c.actor.tenantId]))) throw notFound()
  const { n } = await one(c.tx, 'SELECT coalesce(max(version),0)::int AS n FROM clinician_credentials WHERE user_id=$1', [b.userId])
  return { id: (await insert(c.tx, 'clinician_credentials', { tenant_id: c.actor.tenantId, user_id: b.userId, version: n + 1, status: b.status, valid_until: b.validUntil, recorded_by: c.actor.userId, recorded_at: c.now })).id }
}
export const approveContent: Handler<'approveContent'> = async (c, b) => {
  const v = await one(c.tx, 'SELECT * FROM content_versions WHERE id=$1 FOR UPDATE', [c.params.contentId])
  if (!v) throw notFound()
  if (v.status !== 'DRAFT') throw conflict('CONTENT_NOT_DRAFT')
  if (v.blockers.length) throw conflict('CONTENT_BLOCKED', v.blockers)
  if (v.podcast && !validPodcast(v.podcast)) throw conflict('CONTENT_BLOCKED')
  if ((v.podcast || b.expectedSha256) && b.expectedSha256 !== v.sha256) throw conflict('CONTENT_VERSION_CHANGED')
  await c.tx.query(`UPDATE content_versions SET status='APPROVED', approved_by=$2, approved_at=$3 WHERE id=$1`, [v.id, c.actor.userId, c.now])
  return { id: v.id, status: 'APPROVED' }
}
export const publishContent: Handler<'publishContent'> = async (c, b) => {
  const v = await one(c.tx, 'SELECT * FROM content_versions WHERE id=$1 FOR UPDATE', [c.params.contentId])
  if (!v) throw notFound()
  const env = (await one(c.tx, 'SELECT app_env FROM deployment_marker')).app_env
  if (b.environment !== env || v.environment !== env) throw conflict('WRONG_ENVIRONMENT')
  if (v.status !== 'APPROVED') throw conflict('CONTENT_NOT_APPROVED')
  await c.tx.query(`UPDATE content_versions SET status='SUPERSEDED' WHERE content_key=$1 AND status='PUBLISHED'`, [v.content_key])
  await c.tx.query(`UPDATE content_versions SET status='PUBLISHED', published_at=$2 WHERE id=$1`, [v.id, c.now])
  return { id: v.id, status: 'PUBLISHED' }
}
export const setFeature: Handler<'setFeature'> = async (c, b) => {
  const f = await one(c.tx, 'SELECT * FROM feature_configs WHERE code=$1 FOR UPDATE', [b.code])
  if (!f) throw notFound()
  if (b.enabled && !['CORE', 'CONDITIONAL'].includes(f.scope_class)) throw forbidden('FEATURE_OUT_OF_SCOPE')
  await c.tx.query('UPDATE feature_configs SET enabled=$2, updated_by=$3, updated_at=$4 WHERE code=$1', [b.code, b.enabled, c.actor.userId, c.now])
  return { code: b.code, enabled: b.enabled }
}
export async function releaseBlockers(tx: Tx): Promise<string[]> {
  const out: string[] = []
  const add = (cond: unknown, code: string) => { if (cond) out.push(code) }
  add(!(await one(tx, `SELECT 1 FROM safety_protocol_versions WHERE status='APPROVED' LIMIT 1`)), 'NO_APPROVED_SAFETY_PROTOCOL')
  add(await one(tx, `SELECT 1 FROM content_versions WHERE jsonb_array_length(blockers) > 0 AND status <> 'SUPERSEDED' LIMIT 1`), 'CONTENT_AWAITING_CLINICAL_APPROVAL')
  add(await one(tx, `SELECT 1 FROM understanding_items WHERE answer_key_status <> 'SOURCE' LIMIT 1`), 'UNCONFIRMED_ANSWER_KEYS')
  add(!(await one(tx, `SELECT 1 FROM program_versions WHERE status='PUBLISHED' LIMIT 1`)), 'NO_PUBLISHED_PROGRAM_VERSION')
  add(true, 'HUMAN_RELEASE_APPROVAL_REQUIRED')
  return out
}
export const recordRelease: Handler<'recordRelease'> = async (c, b) => {
  const rows = await many(c.tx, `SELECT content_key, version, sha256 FROM content_versions WHERE status='PUBLISHED' ORDER BY content_key`)
  const env = (await one(c.tx, 'SELECT app_env FROM deployment_marker')).app_env
  const blockers = await releaseBlockers(c.tx)
  const r = await insert(c.tx, 'release_manifests', { tenant_id: c.actor.tenantId, build_id: b.buildId, schema_version: schemaVersion(), content_manifest_sha: createHash('sha256').update(JSON.stringify(rows)).digest('hex'), environment: env, status: 'BLOCKED', blockers, created_at: c.now })
  return { id: r.id, status: r.status, blockers }
}
