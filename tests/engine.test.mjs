import test from 'node:test'
import assert from 'node:assert/strict'
import { optimize, plan, schedule, evaluate } from '../web/engine.mjs'

const series = (value = 0) => Array(24).fill(value)
const job = Object.freeze({ release: 0, deadline: 10, hours: 2, maxBlocks: 2 })
const day = Object.freeze({
  risk: Object.freeze([0.5, 0.4, 0.3, 0.3, 0.5, 0.5, 0, 0, ...Array(16).fill(0.5)]),
  forecast: Object.freeze([10, 1, 20, 30, 2, ...Array(19).fill(50)]),
  actual: Object.freeze([0, 90, 0, 0, 60, 0, 0, 70, 0, 85, ...Array(14).fill(0)]),
})

// Independent reference implementation. Visit every subset of the required
// size in lexical order, then count the contiguous blocks in the finished set.
function bruteForce(costs, { release, deadline, hours, maxBlocks }) {
  const candidate = []
  let winner
  let best = Infinity
  function visit(start) {
    if (candidate.length === hours) {
      let blocks = 1
      for (let i = 1; i < hours; i++) {
        if (candidate[i] !== candidate[i - 1] + 1) blocks++
      }
      if (blocks > maxBlocks) return
      const cost = candidate.reduce((sum, hour) => sum + costs[hour], 0)
      if (cost < best) {
        best = cost
        winner = candidate.slice()
      }
      return
    }
    const last = deadline - (hours - candidate.length)
    for (let t = start; t <= last; t++) {
      candidate.push(t)
      visit(t + 1)
      candidate.pop()
    }
  }
  visit(release)
  return winner
}

test('exhaustive search agrees on short windows, including ties and surplus blocks', () => {
  let seed = 48271
  for (let trial = 0; trial < 6; trial++) {
    const costs = Array.from({ length: 24 }, () => {
      seed = (seed * 48271) % 2147483647
      return (seed % 7) - 3
    })
    for (let width = 1; width <= 10; width++) {
      const release = (trial * 7 + width) % (25 - width)
      for (let hours = 1; hours <= width; hours++) {
        for (let maxBlocks = 1; maxBlocks <= hours + 1; maxBlocks++) {
          const request = { release, deadline: release + width, hours, maxBlocks }
          assert.deepEqual(
            optimize(costs, request),
            bruteForce(costs, request),
            JSON.stringify({ costs, request }),
          )
        }
      }
    }
  }
})

test('full-day search agrees with enumeration for six-hour and twenty-hour jobs', () => {
  const costs = Array.from({ length: 24 }, (_, i) => (i * 19 + 5) % 11)
  for (const hours of [6, 20]) {
    for (const maxBlocks of [1, 2, 4, 24]) {
      const request = { ...job, deadline: 24, hours, maxBlocks }
      assert.deepEqual(optimize(costs, request), bruteForce(costs, request))
    }
  }
})

test('equal sums choose the lexicographically earliest schedule, including decimals', () => {
  const oneBlock = { ...job, deadline: 5, maxBlocks: 1 }
  const costs = [0.1, 0.2, 1, 0.3, 0, ...Array(19).fill(0)]
  assert.deepEqual(optimize(costs, oneBlock), [0, 1])
  costs[3] = 0.29999999999999993
  assert.deepEqual(optimize(costs, oneBlock), [3, 4])
  costs.splice(0, 5, 1e-7, 2e-7, 1e200, 3e-7, 0)
  assert.deepEqual(optimize(costs, oneBlock), [0, 1])
  assert.deepEqual(optimize(series(4), { ...job, release: 4, hours: 3 }), [4, 5, 6])
})

test('blocks can cross cheap runs, cannot cross a deadline and may end at hour 24', () => {
  const costs = series(10)
  for (const i of [0, 18, 19, 22, 23]) costs[i] = 0
  const request = { release: 17, deadline: 24, hours: 4, maxBlocks: 2 }
  assert.deepEqual(optimize(costs, request), [18, 19, 22, 23])
  assert.deepEqual(optimize(costs, { ...request, maxBlocks: 1 }), [17, 18, 19, 20])
  assert.deepEqual(optimize(costs, { ...request, deadline: 22 }), [17, 18, 19, 20])
  assert.deepEqual(optimize(costs, { ...request, release: 23, hours: 1 }), [23])
  assert.deepEqual(
    optimize(costs, { ...request, release: 0, hours: 24 }),
    costs.map((_, i) => i),
  )
})

test('policy schedules are independent, sorted and leave frozen inputs unchanged', () => {
  const result = plan(day, job)
  assert.deepEqual(result, {
    risk: [6, 7],
    forecast: [1, 4],
    earliest: [0, 1],
    oracle: [0, 2],
    peaks: [1, 4, 7, 9],
  })
  const flat = plan({ ...day, actual: series(20) }, job)
  assert.deepEqual(flat.peaks, [0, 1, 2, 3])
  assert.deepEqual(flat.oracle, [4, 5])
  for (const name of ['risk', 'forecast', 'earliest']) {
    assert.deepEqual(result[name], flat[name])
  }
  assert.deepEqual(schedule(day.risk, job), result.risk)
})

test('evaluate totals realized overlaps and counts each day separately', () => {
  assert.deepEqual(evaluate([day, day], job), {
    count: 2,
    risk: 2,
    forecast: 4,
    earliest: 2,
    oracle: 0,
  })
  assert.deepEqual(evaluate([], job), { count: 0, risk: 0, forecast: 0, earliest: 0, oracle: 0 })
  const fixed = { ...job, release: 1, deadline: 3 }
  assert.deepEqual(evaluate([day], fixed), {
    count: 1,
    risk: 1,
    forecast: 1,
    earliest: 1,
    oracle: 1,
  })
})

test('invalid jobs fail before planning, even with an empty evaluation set', () => {
  for (const invalid of [
    null,
    [],
    {},
    ...[
      { release: -1 },
      { release: 24 },
      { release: 1.5 },
      { deadline: 25 },
      { deadline: 0 },
      { release: 9 },
      { hours: '2' },
      { hours: 0 },
      { hours: 11 },
      { maxBlocks: 0 },
      { maxBlocks: 25 },
      { maxBlocks: 1.1 },
      { maxBlocks: NaN },
    ].map((patch) => ({ ...job, ...patch })),
  ]) {
    assert.throws(() => evaluate([], invalid), /job/)
    assert.throws(() => optimize(series(), invalid), /job/)
  }
})

test('rejects missing observations, invalid probabilities and non-numeric values', () => {
  for (const bad of [
    null,
    {},
    Array(24),
    series().slice(1),
    [...series(), 0],
    ...[NaN, Infinity, '0', null, false].map((value) => series(value)),
  ]) {
    assert.throws(() => optimize(bad, job), /costs/)
    assert.throws(() => plan({ ...day, forecast: bad }, job), /forecast/)
  }
  assert.throws(() => plan({ ...day, actual: series(-1) }, job), /actual/)
  assert.throws(() => schedule(series(1.01), job), /risk/)
  assert.throws(() => plan({ ...day, risk: series(-0.1) }, job), /risk/)
  assert.throws(() => evaluate([day, null], job), /risk/)
  assert.throws(() => evaluate(day, job), /days/)
})
