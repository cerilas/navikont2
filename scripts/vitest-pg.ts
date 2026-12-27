import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { TestProject } from 'vitest/node'
import { startPg } from './pg.ts'

declare module 'vitest' { export interface ProvidedContext { pgAdmin: string } }

/** One throwaway PostgreSQL server per run. Set TEST_PG_ADMIN_URL to use an existing server (CI service container). */
export default async function setup(project: TestProject) {
  if (process.env.TEST_PG_ADMIN_URL) { project.provide('pgAdmin', process.env.TEST_PG_ADMIN_URL); return }
  const dir = mkdtempSync(join(tmpdir(), 'navikont-pg-'))
  const pg = await startPg(join(dir, 'data'), 55433, false)
  project.provide('pgAdmin', pg.admin)
  return async () => { await pg.server.stop(); rmSync(dir, { recursive: true, force: true }) }
}
