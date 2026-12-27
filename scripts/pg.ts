import EmbeddedPostgres from 'embedded-postgres'
import { existsSync } from 'node:fs'
/** Real PostgreSQL 17 binaries for local work and integration tests; no Docker needed. */
export async function startPg(databaseDir: string, port: number, persistent: boolean) {
  const server = new EmbeddedPostgres({ databaseDir, port, user: 'owner', password: 'local-only', persistent, onLog: () => {}, onError: () => {}, initdbFlags: ['--encoding=UTF8', '--locale=C'] })
  if (!existsSync(`${databaseDir}/PG_VERSION`)) await server.initialise()
  await server.start()
  const admin = `postgres://owner:local-only@127.0.0.1:${port}`
  return { server, admin, url: (db: string) => `${admin}/${db}` }
}
