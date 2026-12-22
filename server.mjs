import { createServer as httpServer } from 'node:http'
import { realpathSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { plan, schedule } from './web/engine.mjs'
import { predict } from './web/model.mjs'

const ROOT = realpathSync(new URL('./web/', import.meta.url))
const MODEL = JSON.parse(await readFile(join(ROOT, 'data', 'model.json'), 'utf8'))
const MAX_BODY = 16 * 1024
const MIME = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.woff2', 'font/woff2'],
])
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "connect-src 'self' https://raw.githubusercontent.com/hemangopal06/peakshift/forecast-data/latest.json",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "base-uri 'none'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ')

function json(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': MIME.get('.json'),
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function fail(res, status, error) {
  json(res, status, { error })
}

function wrongMethod(res, allowed) {
  res.setHeader('Allow', allowed)
  fail(res, 405, 'Method not allowed')
}

async function calculate(req, res, route) {
  if (req.method !== 'POST') return wrongMethod(res, 'POST')
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return fail(res, 415, 'Send the request as application/json')
  }
  if (Number(req.headers['content-length']) > MAX_BODY) {
    res.setHeader('Connection', 'close')
    return fail(res, 413, 'Request exceeds 16 KiB')
  }
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > MAX_BODY) {
      res.setHeader('Connection', 'close')
      return fail(res, 413, 'Request exceeds 16 KiB')
    }
    chunks.push(chunk)
  }
  let input
  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    return fail(res, 400, 'Expected a UTF-8 JSON document')
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fail(res, 400, 'Expected a JSON object')
  }
  try {
    if (route === '/api/predict') {
      const { region, date, forecast, job } = input
      if (typeof region !== 'string' || typeof date !== 'string') {
        return fail(res, 400, 'region and date must be strings')
      }
      let risk
      try {
        risk = predict(MODEL, region, date, forecast)
      } catch (error) {
        // The shared predictor signals invalid model inputs with plain Error.
        if (error.constructor === Error) return fail(res, 400, error.message)
        throw error
      }
      return json(res, 200, { risk, hours: schedule(risk, job) })
    }
    if (route === '/api/schedule') {
      return json(res, 200, { hours: schedule(input.risk, input.job) })
    }
    json(res, 200, plan(input.day, input.job))
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return fail(res, 400, error.message)
    }
    throw error
  }
}

async function serve(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Content-Security-Policy', CSP)
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  let path
  try {
    path = decodeURIComponent(req.url.split('?')[0])
  } catch {
    return fail(res, 400, 'Invalid URL encoding')
  }
  const read = req.method === 'GET' || req.method === 'HEAD'
  if (path === '/api/health') {
    if (!read) return wrongMethod(res, 'GET, HEAD')
    return json(res, 200, { status: 'ok' })
  }
  if (['/api/plan', '/api/schedule', '/api/predict'].includes(path))
    return calculate(req, res, path)
  if (path.startsWith('/api/')) return fail(res, 404, 'Unknown endpoint')
  if (!read) return wrongMethod(res, 'GET, HEAD')
  if (path === '/') path = '/index.html'

  // Restrict both the URL and resolved target. This also excludes backslashes,
  // dot segments, Windows drive prefixes and links that point outside web/.
  const mime = MIME.get(extname(path).toLowerCase())
  if (!mime || !/^(?:\/[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]*)+$/.test(path)) {
    return fail(res, 404, 'File not found')
  }
  try {
    const file = await realpath(join(ROOT, path))
    const local = relative(ROOT, file)
    if (isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) {
      return fail(res, 404, 'File not found')
    }
    const info = await stat(file)
    if (!info.isFile()) return fail(res, 404, 'File not found')
    const body = req.method === 'HEAD' ? undefined : await readFile(file)
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': body?.length ?? info.size,
      'Cache-Control': 'no-cache',
    })
    res.end(body)
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'EACCES', 'EPERM', 'ELOOP'].includes(error.code)) {
      return fail(res, 404, 'File not found')
    }
    throw error
  }
}

export function createServer({
  logRequests = process.env.LOG_REQUESTS === '1',
  log = console.log,
} = {}) {
  return httpServer({ requestTimeout: 15000, headersTimeout: 10000 }, (req, res) => {
    if (logRequests) {
      const started = performance.now()
      res.once('finish', () => {
        log(
          JSON.stringify({
            status: res.statusCode,
            elapsedMs: Math.round((performance.now() - started) * 100) / 100,
          }),
        )
      })
    }
    serve(req, res).catch(() => {
      if (!res.headersSent && !res.destroyed) fail(res, 500, 'Internal server error')
      else res.destroy()
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const host = process.env.HOST || '127.0.0.1'
  const port = Number(process.env.PORT || 8080)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError('PORT must be an integer from 0 to 65535')
  }
  const server = createServer()
  server.listen(port, host, () => {
    const hostname = host.includes(':') ? '[' + host + ']' : host
    console.log('Peakshift listening at http://' + hostname + ':' + server.address().port + '/')
  })
}
