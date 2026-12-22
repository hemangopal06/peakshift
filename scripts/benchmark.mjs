import { readFileSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { cpus } from 'node:os'
import { plan, evaluate, optimize, timedPlan } from '../web/engine.mjs'
import { predict } from '../web/model.mjs'
const read = (file) =>
  JSON.parse(readFileSync(new URL('../web/data/' + file + '.json', import.meta.url)))
const model = read('model')
const { rankProbability, timing } = read('metrics')
const sets = model.regions.map((region) => ({ region, days: read(region) }))
const jobs = [
  { hours: 16, release: 0, deadline: 24, maxBlocks: 2 },
  { hours: 8, release: 0, deadline: 12, maxBlocks: 1 },
  { hours: 5, release: 16, deadline: 24, maxBlocks: 2 },
]
const rounded = (v) => +v.toFixed(6)
function paired(dates) {
  // Circular block bootstrap over calendar dates preserves same-date dependence.
  let state = 42
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296
  const samples = []
  for (let i = 0; i < 5000; i++) {
    let sum = 0,
      n = 0
    for (let t = 0; t < dates.length; t += 7) {
      const start = Math.floor(random() * dates.length)
      for (let j = 0; j < 7 && t + j < dates.length; j++) {
        const { delta, count } = dates[(start + j) % dates.length]
        sum += delta
        n += count
      }
    }
    samples.push(sum / n)
  }
  samples.sort((a, b) => a - b)
  return [rounded(samples[125]), rounded(samples[4874])]
}
const results = jobs.map((job) => {
  const dates = Array.from({ length: 365 }, () => ({ count: 0, delta: 0 }))
  const shifted = Array.from({ length: 365 }, () => ({ count: 0, delta: 0 }))
  const sensitivity = { total: 0, wins: 0, losses: 0, ties: 0 }
  const totals = { count: 0, risk: 0, earliest: 0, forecast: 0, oracle: 0 }
  const regions = {}
  let wins = 0,
    losses = 0,
    empiricalRank = 0,
    hardCutoff = 0
  for (const { region, days } of sets) {
    const regional = evaluate(Object.values(days), job)
    regions[region] = regional
    for (const key of Object.keys(totals)) totals[key] += regional[key]
    for (const [date, day] of Object.entries(days)) {
      const { risk, forecast } = evaluate([day], job)
      const { peaks } = plan(day, job)
      const order = day.forecast
        .map((_, i) => i)
        .sort((a, b) => day.forecast[b] - day.forecast[a] || a - b)
      const ranks = day.forecast.map((_, i) => order.indexOf(i))
      const overlap = (cost) => optimize(cost, job).filter((t) => peaks.includes(t)).length
      empiricalRank += overlap(ranks.map((rank) => rankProbability[rank]))
      hardCutoff += overlap(ranks.map((rank) => Number(rank < 4)))
      const bucket = dates[(Date.parse(date) - Date.UTC(2025, 0, 1)) / 86400000]
      const adjusted = timedPlan(day.forecast, timing[region].lag, job).filter((t) =>
        peaks.includes(t),
      ).length
      const second = shifted[(Date.parse(date) - Date.UTC(2025, 0, 1)) / 86400000]
      second.delta += risk - adjusted
      second.count++
      sensitivity.total += adjusted
      sensitivity[risk < adjusted ? 'wins' : risk > adjusted ? 'losses' : 'ties']++
      bucket.count++
      bucket.delta += risk - forecast
      wins += Number(risk < forecast)
      losses += Number(risk > forecast)
    }
  }
  sensitivity.interval95 = paired(shifted)
  sensitivity.differencePerDay = rounded((totals.risk - sensitivity.total) / totals.count)
  return {
    job,
    totals,
    regions,
    empiricalRank,
    hardCutoff,
    sensitivity,
    wins,
    losses,
    ties: totals.count - wins - losses,
    differencePerDay: rounded((totals.risk - totals.forecast) / totals.count),
    interval95: paired(dates),
  }
})
const replay = Object.entries(sets[0].days)
const timings = []
for (let i = 0; i < 11000; i++) {
  const [date, day] = replay[i % replay.length]
  const start = performance.now()
  const risk = predict(model, 'MISO', date, day.forecast)
  plan({ ...day, risk }, jobs[0])
  if (i >= 1000) timings.push(performance.now() - start)
}
timings.sort((a, b) => a - b)
const runtime = {
  node: process.version,
  cpu: cpus()[0].model.trim(),
  samples: timings.length,
  p50ms: rounded(timings[5000]),
  p95ms: rounded(timings[9500]),
  p99ms: rounded(timings[9900]),
}
console.log({ runtime })
console.table(
  results.map((r) => ({
    ...r.totals,
    wins: r.wins,
    losses: r.losses,
    diff: r.differencePerDay,
    interval: r.interval95.join(' to '),
  })),
)
if (process.argv.includes('--save'))
  writeFileSync(
    new URL('../docs/benchmark.json', import.meta.url),
    JSON.stringify({ results, runtime }, null, 2) + '\n',
  )
if (process.argv.includes('--check')) {
  const expected = JSON.parse(readFileSync(new URL('../docs/benchmark.json', import.meta.url)))
  if (JSON.stringify(expected.results) !== JSON.stringify(results))
    throw Error('Decision benchmark changed')
}
