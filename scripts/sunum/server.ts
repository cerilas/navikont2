/** Local-only presenter. Nothing in this entry point is registered by the deployed API or web builds. */
import { createServer, type ServerResponse } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, extname } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'vite'
import { createPool } from '../../packages/db/src/index.ts'
import { startPg } from '../pg.ts'
import { newScenario, PresentationError } from './scenario.ts'

const origin = 'http://127.0.0.1:4100'
const adminOrigin = 'http://localhost:4100'
const root = mkdtempSync(join(tmpdir(), 'navikont-sunum-'))
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff',
}

// Different loopback host names isolate admin and doctor cookies in a single browser.
async function panels() {
  for (const name of ['admin', 'doctor']) {
    await build({ root: join(import.meta.dirname, `../../apps/${name}-web`), logLevel: 'error',
      build: { outDir: join(root, name), emptyOutDir: false } })
  }
}
function serve(res: ServerResponse, path: string, admin: boolean) {
  let file: string
  if (['/', '/sunum.css', '/sunum.js'].includes(path)) file = join(import.meta.dirname, path === '/' ? 'index.html' : path)
  else if (path === '/panel' || path === '/navikont.svg' || path === '/apple-touch-icon.png' || /^\/assets\/[\w.-]+$/.test(path)) {
    file = join(root, admin ? 'admin' : 'doctor', path === '/panel' ? 'index.html' : path)
  } else return res.writeHead(404).end()
  const mime = types[extname(file)]
  if (!mime || !statSync(file, { throwIfNoEntry: false })?.isFile()) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': mime }).end(readFileSync(file))
}
function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
}

async function main() {
  await panels()
  const pg = await startPg(join(root, 'pg'), 55464, false)
  const cluster = createPool(pg.url('postgres'), 1)
  const create = () => newScenario(cluster, pg.url, origin, adminOrigin)
  let scene: Awaited<ReturnType<typeof create>>
  let busy = false, writing = 0
  const server = createServer(async (req, res) => {
    const path = req.url ?? ''
    const host = `http://${req.headers.host}`
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    if (host !== origin && host !== adminOrigin) return res.writeHead(403).end()
    if (req.headers.origin && req.headers.origin !== host) return res.writeHead(403).end()
    try {
      if (path === '/api/v1/presentation/revision' && req.method === 'GET') return json(res, 200, { revision: scene.version() })
      if (path.startsWith('/api/') || path.startsWith('/health/')) {
        if (busy) return json(res, 409, { error: 'PRESENTATION_BUSY' })
        if (req.method === 'POST') {
          writing++
          res.once('close', () => {
            writing--
            if (res.writableFinished && res.statusCode < 300) {
              if (path === '/api/v1/auth/invite/complete') scene.clearMessage()
              scene.changed()
            }
          })
        }
        return scene.handle(req, res)
      }
      if (!path.startsWith('/sunum/')) return req.method === 'GET' ? serve(res, path, host === adminOrigin) : res.writeHead(405).end()
      if (host !== origin || req.headers['x-navikont'] !== 'sunum') return res.writeHead(403).end()
      if (busy) return json(res, 409, { error: 'İşlem sürüyor.' })
      if (req.method === 'GET' && path === '/sunum/state') return json(res, 200, await scene.status())
      if (req.method !== 'POST' || req.headers.origin !== origin) return res.writeHead(403).end()
      if (writing || req.headers['if-match'] !== scene.version()) return json(res, 409, { error: 'Durum değişti. Kontrol edip tekrar dene.' })
      busy = true
      try {
        await running
        if (path === '/sunum/reset') {
          const previous = scene
          scene = await create()
          await previous.close()
        } else {
          try { await scene.act(path.slice('/sunum/'.length)) } finally { scene.changed() }
        }
        return json(res, 200, await scene.status())
      } finally { busy = false }
    } catch (error) {
      if (!(error instanceof PresentationError)) console.error(error)
      return json(res, 409, { error: error instanceof PresentationError ? error.message : 'İşlem tamamlanamadı. Güncel aşamayı kontrol et.' })
    }
  })
  let worker: ReturnType<typeof setInterval> | undefined
  let running: Promise<unknown> | undefined
  let stopping = false
  async function stop() {
    if (stopping) return
    stopping = true
    clearInterval(worker)
    await new Promise<void>(resolve => server.close(() => resolve()))
    await running
    await scene?.close()
    await cluster.end()
    await pg.server.stop()
    rmSync(root, { recursive: true, force: true })
  }
  try {
    scene = await create()
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(4100, '127.0.0.1', resolve))
    worker = setInterval(() => {
      if (!busy && !running) running = scene.runWorker().catch(console.error).finally(() => { running = undefined })
    }, 5000)
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    console.log(`Navikont Sunum Modu · ${origin}/\nYalnız sentetik veri. Durdurunca prova sona erer. iOS: npm run sunum:ios`)
  } catch (error) {
    await stop()
    throw error
  }
}
await main()
