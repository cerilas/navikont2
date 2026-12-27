/** Writes the OpenAPI document and the patient app's typed command file from the single command registry. `--check` fails when either is stale. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { API_PREFIX, commands, diaryDetail, queries, type CommandDef } from './index.ts'

type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; anyOf?: Schema[]; items?: Schema; enum?: string[] }
const schemaOf = (t: z.ZodType) => { const { $schema: _, ...s } = z.toJSONSchema(t, { io: 'input' }) as Record<string, unknown>; return s as Schema }
const oaPath = (p: string) => API_PREFIX + p.replace(/:(\w+)/g, '{$1}')
const params = (p: string) => [...p.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1]!, in: 'path', required: true, schema: { type: 'string' } }))
const errors = Object.fromEntries(Object.entries({ 401: 'Not authenticated', 403: 'Role or permission denied', 404: 'Not found or outside scope', 409: 'State or version conflict', 422: 'Invalid input' }).map(([k, description]) => [k, { description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }]))
const paths: Record<string, Record<string, unknown>> = {}
for (const q of queries) paths[oaPath(q.path)] = { ...paths[oaPath(q.path)], get: { summary: q.summary, 'x-roles': q.roles, parameters: params(q.path), responses: { 200: { description: 'OK' }, ...errors } } }
for (const [name, d] of Object.entries(commands) as [string, CommandDef][]) paths[oaPath(d.path)] = { ...paths[oaPath(d.path)], post: {
  operationId: name, summary: d.summary, 'x-roles': d.roles, 'x-requires-valid-credential': !!d.signs,
  parameters: [...params(d.path), { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8 } }],
  requestBody: { required: true, content: { 'application/json': { schema: schemaOf(d.body) } } }, responses: { 200: { description: 'Accepted and recorded' }, ...errors } } }
/** Sign-in endpoints are not governed commands: there is no actor yet, so they carry no role and no idempotency key. */
const text = { type: 'string' }, access = {
  '/auth/session': ['Sign in with the own password, or outside production with the synthetic code', { subject: text, code: text }, { role: text, client: { enum: ['web', 'mobile'] } }],
  '/auth/invite/challenge': ['Send a one-time code to the phone recorded for this clinic card', { code: text }, { channel: { enum: ['WHATSAPP', 'SMS'], default: 'WHATSAPP' } }],
  '/auth/invite/complete': ['Use the card and the phone code to set a password and sign in', { code: text, challengeId: text, otp: text, password: { type: 'string', minLength: 8, maxLength: 128 } }, {}],
} as const
for (const [p, [summary, required, optional]] of Object.entries(access)) paths[oaPath(p)] = { post: { summary, security: [], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { ...required, ...optional }, required: Object.keys(required) } } } }, responses: { 200: { description: 'OK' }, ...errors, 503: { description: 'Closed in production until OD-07 is decided' } } } }
const openapi = { openapi: '3.1.0', info: { title: 'Navikont V2 API', version: '0.1.0', description: 'Generated from packages/contracts. Do not edit.' }, paths,
  components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' }, session: { type: 'apiKey', in: 'cookie', name: 'navikont_session' } }, schemas: { Error: { type: 'object', required: ['error'], properties: { error: { type: 'string' }, details: {} } } } }, security: [{ bearer: [] }, { session: [] }] }

/* ---------- Dart ---------- */
const dartType = (s: Schema): string => {
  const real = s.anyOf?.find((x) => x.type !== 'null')
  if (real) return dartType(real)
  const type = Array.isArray(s.type) ? s.type.find((x) => x !== 'null') : s.type
  return type === 'string' || s.enum ? 'String' : type === 'integer' ? 'int' : type === 'boolean' ? 'bool' : type === 'array' ? `List<${dartType(s.items ?? {})}>` : 'Map<String, dynamic>'
}
const fields = (s: Schema) => Object.entries(s.properties ?? {}).map(([k, v]) => ({ k, type: dartType(v), req: !!s.required?.includes(k) }))
const sig = (f: ReturnType<typeof fields>) => f.map((x) => (x.req ? `required ${x.type} ${x.k}` : `${x.type}? ${x.k}`))
const map = (f: ReturnType<typeof fields>) => `{${f.map((x) => `'${x.k}': ${x.req ? '' : '?'}${x.k}`).join(', ')}}`
const E = '/episodes/:episodeId'
const dart = [
  '// Generated from packages/contracts by `pnpm openapi`. Do not edit.', '// ignore_for_file: lines_longer_than_80_chars', '',
  '/// One governed patient command; the path is relative to the current episode.', 'class Command {', '  const Command(this.name, this.path, this.body);', '  final String name;', '  final String path;', '  final Map<String, dynamic> body;', '}', '',
  'abstract final class Cmd {',
  ...(Object.entries(commands) as [string, CommandDef][]).filter(([, d]) => d.roles.includes('PATIENT')).map(([name, d]) => {
    const path = d.path.replace(E, ''), ids = [...path.matchAll(/:(\w+)/g)].map((m) => `required String ${m[1]}`), f = fields(schemaOf(d.body)), args = [...ids, ...sig(f)]
    return `  static Command ${name}(${args.length ? `{${args.join(', ')}}` : ''}) => Command('${name}', '${path.replace(/:(\w+)/g, '$$$1')}', ${f.length ? map(f) : 'const {}'});`
  }), '}', '',
  `Map<String, dynamic> diaryDetail({${sig(fields(schemaOf(diaryDetail))).join(', ')}}) => ${map(fields(schemaOf(diaryDetail)))};`, '',
].join('\n')

const root = join(import.meta.dirname, '../../..'), check = process.argv.includes('--check')
for (const [file, text] of [['docs/api/openapi.json', `${JSON.stringify(openapi, null, 2)}\n`], ['apps/patient-mobile/lib/data/commands.g.dart', dart]] as const) {
  const path = join(root, file)
  if (check) { if (!existsSync(path) || readFileSync(path, 'utf8') !== text) { console.error(`STALE: ${file}`); process.exitCode = 1 } }
  else { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); console.log(`${file} (${text.length} bytes)`) }
}
