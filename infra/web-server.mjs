/** Serves one built web app and proxies /api to the private API, so the browser session stays same-origin. No clinical logic here. */
import { createReadStream, statSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { extname, join, normalize } from 'node:path'

const root = process.env.WEB_ROOT, api = process.env.API_INTERNAL_URL
if (!root || !api) { console.error('WEB_ROOT and API_INTERNAL_URL are required'); process.exit(1) }
const target = new URL(api)
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }
const headers = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=31536000',
}
const file = (p) => { try { return statSync(p).isFile() } catch { return false } }
createServer((req, res) => {
  const path = (() => { try { return decodeURIComponent(new URL(req.url, 'http://x').pathname) } catch { return null } })()
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
  if (path === null) return res.writeHead(400).end()
  if (path === '/health/live') return res.end('ok')
  if (path.startsWith('/api/')) {
    const up = request({ hostname: target.hostname, port: target.port || 80, method: req.method, path: req.url, headers: { ...req.headers, host: target.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' }); res.end('{"error":"UPSTREAM_UNAVAILABLE"}') })
    return req.pipe(up)
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
  const wanted = join(root, normalize(path)), found = wanted.startsWith(join(root, '/')) && file(wanted) ? wanted : join(root, 'index.html')
  res.writeHead(200, { 'content-type': types[extname(found)] ?? 'application/octet-stream', 'cache-control': found.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
  createReadStream(found).pipe(res)
}).listen(Number(process.env.PORT ?? 8080))
