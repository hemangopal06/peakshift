import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { createServer } from '../server.mjs'
import { plan } from '../web/engine.mjs'

const server = createServer()
let base
before(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
})
after(async () => {
  await new Promise((resolve) => server.close(resolve))
})

const job = { release: 1, deadline: 6, hours: 2, maxBlocks: 1 }
const day = {
  risk: [0, 0.5, 0.2, 0.1, 0.5, 0.6, ...Array(18).fill(0)],
  forecast: Array.from({ length: 24 }, (_, i) => 100 - i),
  actual: Array.from({ length: 24 }, (_, i) => i + 5),
}
function post(path, payload) {
  return fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  })
}

// Exercise raw paths and chunked requests without fetch normalizing the URL.
function raw(path, chunks) {
  return new Promise((resolve, reject) => {
    const req = request(
      base,
      {
        path,
        method: chunks ? 'POST' : 'GET',
        headers: chunks ? { 'Content-Type': 'application/json' } : {},
      },
      (res) => {
        res.resume()
        res.once('end', () => resolve(res.statusCode))
      },
    )
    req.once('error', reject)
    for (const chunk of chunks ?? []) req.write(chunk)
    req.end()
  })
}

test('health check and static files return the expected headers', async () => {
  const health = await fetch(base + '/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await health.json(), { status: 'ok' })
  const asset = await fetch(base + '/engine.mjs?v=1')
  assert.equal(asset.status, 200)
  assert.match(asset.headers.get('content-type'), /javascript/)
  assert.match(asset.headers.get('content-security-policy'), /script-src 'self'/)
  assert.equal(asset.headers.get('x-content-type-options'), 'nosniff')
  assert.match(await asset.text(), /export function optimize/)
  const head = await fetch(base + '/engine.mjs', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-length'), asset.headers.get('content-length'))
  assert.equal(await head.text(), '')
})

test('forward schedule needs only probabilities and the job', async () => {
  const response = await post('/api/schedule', { risk: day.risk, job })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { hours: [2, 3] })
})

test('predict reproduces a bundled day from the forecast without observed loads', async () => {
  const response = await fetch(base + '/data/CISO.json')
  assert.equal(response.status, 200)
  const date = '2025-01-01'
  const { forecast, risk } = (await response.json())[date]
  const evening = { release: 16, deadline: 24, hours: 5, maxBlocks: 2 }
  const result = await post('/api/predict', { region: 'CISO', date, forecast, job: evening })
  assert.equal(result.status, 200)
  const predicted = await result.json()
  assert.deepEqual(predicted.hours, [17, 18, 20, 21, 22])
  assert.equal(predicted.risk.length, 24)
  predicted.risk.forEach((value, i) => assert.ok(Math.abs(value - risk[i]) <= 1e-6))
  const replay = await post('/api/schedule', { risk: predicted.risk, job: evening })
  assert.deepEqual((await replay.json()).hours, predicted.hours)
})

test('predict rejects invalid region, dates, MW and job inputs', async () => {
  const valid = { region: 'MISO', date: '2025-01-01', forecast: day.forecast, job }
  for (const bad of [
    { region: 'OTHER' },
    { region: null },
    { date: '2025-02-29' },
    { date: ['2025-01-01'] },
    { forecast: [] },
    { forecast: Array(24).fill(2.5) },
    { forecast: Array(24).fill(0) },
    { forecast: Array(24).fill(250001) },
    { job: { ...job, release: 5 } },
  ]) {
    const response = await post('/api/predict', { ...valid, ...bad })
    assert.equal(response.status, 400)
    assert.ok((await response.json()).error)
  }
})

test('replay matches the engine used in the browser', async () => {
  const response = await post('/api/plan', { day, job })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), plan(day, job))
})

test('malformed or infeasible payloads return useful 400 errors', async () => {
  for (const data of [
    null,
    [],
    {},
    { job },
    { day, job: { ...job, hours: 6 } },
    { day: { ...day, actual: [] }, job },
    { day: { ...day, risk: Array(24).fill(-1) }, job },
  ]) {
    const response = await post('/api/plan', data)
    assert.equal(response.status, 400)
    assert.ok((await response.json()).error)
  }
  assert.equal((await post('/api/schedule', { risk: Array(24).fill(2), job })).status, 400)
  assert.equal(await raw('/api/plan', ['{']), 400)
  assert.equal(await raw('/api/plan', [Buffer.from([0xfe])]), 400)
})

test('rejects unsupported types and oversized bodies with or without content length', async () => {
  const text = await fetch(base + '/api/plan', { method: 'POST', body: '{}' })
  assert.equal(text.status, 415)
  const large = await post('/api/schedule', { junk: 'a'.repeat(16384) })
  assert.equal(large.status, 413)
  assert.equal(await raw('/api/plan', [' '.repeat(16384), '{}']), 413)
  assert.equal((await fetch(base + '/api/health')).status, 200)
})

test('reports unsupported methods and unknown routes', async () => {
  const response = await fetch(base + '/api/plan')
  assert.equal(response.status, 405)
  assert.equal(response.headers.get('allow'), 'POST')
  assert.equal((await post('/api/health', {})).status, 405)
  assert.equal((await post('/engine.mjs', {})).status, 405)
  assert.equal((await fetch(base + '/api/unknown')).status, 404)
})

test('serves only public files and rejects invalid path encodings', async () => {
  for (const path of [
    '/../server.mjs',
    '/%2e%2e/server.mjs',
    '/..%5Cserver.mjs',
    '/%2e%2e%2fserver.mjs',
    '//../server.mjs',
    '/.git/config',
    '/missing.json',
    '/server.mjs',
    '/engine.mjs%00.js',
    '/C:/server.mjs',
  ]) {
    assert.equal(await raw(path), 404, path)
  }
  assert.equal(await raw('/%zz'), 400)
})

test('optional request logs include only status and duration', async (t) => {
  const lines = []
  const logged = createServer({ logRequests: true, log: (line) => lines.push(JSON.parse(line)) })
  logged.listen(0, '127.0.0.1')
  await once(logged, 'listening')
  t.after(() => new Promise((resolve) => logged.close(resolve)))
  const url = 'http://127.0.0.1:' + logged.address().port
  await fetch(url + '/api/health?private=ignored')
  await fetch(url + '/api/plan', { method: 'POST', body: 'private' })
  assert.deepEqual(
    lines.map((line) => line.status),
    [200, 415],
  )
  for (const line of lines) {
    assert.deepEqual(Object.keys(line).sort(), ['elapsedMs', 'status'])
    assert.ok(Number.isFinite(line.elapsedMs) && line.elapsedMs >= 0)
  }
})
