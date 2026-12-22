// A day has exactly 24 indexed intervals. None of the exported functions mutate inputs.
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)
const POLICIES = ['risk', 'forecast', 'earliest', 'oracle']
const SAFE_WEIGHT = Math.floor(Number.MAX_SAFE_INTEGER / HOURS.length)

function checkJob(job) {
  if (!job || typeof job !== 'object' || Array.isArray(job)) {
    throw new TypeError('job must be an object')
  }
  for (const field of ['release', 'deadline', 'hours', 'maxBlocks']) {
    const low = field === 'release' ? 0 : 1
    const high = field === 'release' ? 23 : 24
    if (!Number.isInteger(job[field]) || job[field] < low || job[field] > high) {
      throw new RangeError(`job.${field} must be an integer from ${low} to ${high}`)
    }
  }
  if (job.deadline - job.release < job.hours) {
    throw new RangeError('job.hours must fit between release and the exclusive deadline')
  }
}

function checkSeries(series, name, min = -Infinity, max = Infinity) {
  if (!Array.isArray(series) || series.length !== 24) {
    throw new TypeError(`${name} must contain 24 hourly values`)
  }
  for (let i = 0; i < 24; i++) {
    const value = series[i]
    if (!Number.isFinite(value)) throw new TypeError(`${name}[${i}] must be a finite number`)
    if (value < min || value > max) {
      const range = max === Infinity ? 'nonnegative' : 'between 0 and 1'
      throw new RangeError(`${name}[${i}] must be ${range}`)
    }
  }
}

// Scale the canonical decimal strings to a common unit. This makes equal decimal
// sums tie exactly (including 0.1 + 0.2 and 0.3), without an arbitrary tolerance.
function weights(costs) {
  if (costs.every((x) => Number.isInteger(x) && Math.abs(x) <= SAFE_WEIGHT)) return costs
  let places = 0
  const parts = costs.map((value) => {
    const [mantissa, exponent = '0'] = String(value).split('e')
    const point = mantissa.indexOf('.')
    const decimals = (point < 0 ? 0 : mantissa.length - point - 1) - Number(exponent)
    places = Math.max(places, decimals)
    return [mantissa.replace('.', ''), decimals]
  })
  const scaled = parts.map(([digits, decimals]) => Number(digits) * 10 ** (places - decimals))
  if (scaled.every((x) => Math.abs(x) <= SAFE_WEIGHT)) return scaled
  return parts.map(([digits, decimals]) => BigInt(digits) * 10n ** BigInt(places - decimals))
}

function solve(costs, { release, deadline, hours, maxBlocks }) {
  const window = HOURS.slice(release, deadline)
  if (hours === window.length) return window
  // Each extra block needs a separating idle hour. If this cap never binds,
  // taking the cheapest hours individually is optimal.
  if (maxBlocks >= Math.min(hours, window.length - hours + 1)) {
    window.sort((a, b) => costs[a] - costs[b] || a - b)
    return window.slice(0, hours).sort((a, b) => a - b)
  }

  const cost = weights(costs)
  const zero = typeof cost[0] === 'bigint' ? 0n : 0
  const size = window.length * (hours + 1) * (maxBlocks + 1) * 2
  const memo = new Array(size)
  const runsNow = new Uint8Array(size)
  const index = (t, need, starts, active) =>
    (((t - release) * (hours + 1) + need) * (maxBlocks + 1) + starts) * 2 + active

  // Only visit feasible suffixes. Running now is always possible. Idling is
  // possible only if there is spare time and we can still start another block.
  function best(t, need, starts, active) {
    if (need === 0) return zero
    const key = index(t, need, starts, active)
    if (memo[key] !== undefined) return memo[key]
    const run = cost[t] + best(t + 1, need - 1, starts - (active ? 0 : 1), 1)
    const idle = starts > 0 && need < deadline - t ? best(t + 1, need, starts, 0) : Infinity
    // At the first difference in two optimal schedules, running wins the tie.
    if (run <= idle) runsNow[key] = 1
    memo[key] = runsNow[key] ? run : idle
    return memo[key]
  }

  best(release, hours, maxBlocks, 0)
  const selected = []
  let starts = maxBlocks
  let active = 0
  for (let t = release; selected.length < hours; t++) {
    const run = runsNow[index(t, hours - selected.length, starts, active)]
    if (run) {
      if (!active) starts--
      selected.push(t)
    }
    active = run
  }
  return selected
}

/** Minimize the sum of any 24 finite costs, with earliest hours breaking ties. */
export function optimize(costs, job) {
  checkJob(job)
  checkSeries(costs, 'costs')
  return solve(costs, job)
}

/** Exploratory comparator. Positive lag assigns an earlier forecast to each slot. */
export function timedPlan(forecast, lag, job) {
  checkSeries(forecast, 'forecast', 0)
  if (!Number.isInteger(lag) || Math.abs(lag) > 2) throw new RangeError('Invalid lag')
  return optimize(
    HOURS.map((t) => forecast[Math.max(0, Math.min(23, t - lag))]),
    job,
  )
}

/** Plan a future day using only per-hour peak probabilities. */
export function schedule(risk, job) {
  checkJob(job)
  checkSeries(risk, 'risk', 0, 1)
  return solve(risk, job)
}

function compareDay(day, job) {
  checkSeries(day?.risk, 'risk', 0, 1)
  checkSeries(day?.forecast, 'forecast', 0)
  checkSeries(day?.actual, 'actual', 0)
  const peaks = HOURS.slice()
    .sort((a, b) => day.actual[b] - day.actual[a] || a - b)
    .slice(0, 4)
    .sort((a, b) => a - b)
  const realized = HOURS.map((hour) => Number(peaks.includes(hour)))
  return {
    risk: solve(day.risk, job),
    forecast: solve(day.forecast, job),
    earliest: HOURS.slice(job.release, job.release + job.hours),
    oracle: solve(realized, job),
    peaks,
  }
}

/** Compare the three deployable schedules with a hindsight lower bound. */
export function plan(day, job) {
  checkJob(job)
  return compareDay(day, job)
}

/** Return total realized top-four overlaps, counting one independent job per day. */
export function evaluate(days, job) {
  checkJob(job)
  if (!Array.isArray(days)) throw new TypeError('days must be an array')
  const totals = { count: days.length, risk: 0, forecast: 0, earliest: 0, oracle: 0 }
  for (const day of days) {
    const schedules = compareDay(day, job)
    for (const policy of POLICIES) {
      for (const hour of schedules[policy]) {
        if (schedules.peaks.includes(hour)) totals[policy]++
      }
    }
  }
  return totals
}
