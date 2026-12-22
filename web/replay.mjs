import { plan, timedPlan } from './engine.mjs'
self.onmessage = ({ data: { job, sets, timing } }) => {
  const results = []
  for (const [region, days] of Object.entries(sets)) {
    for (const [date, day] of Object.entries(days)) {
      const schedules = plan(day, job)
      const row = { region, date }
      row.timed = timedPlan(day.forecast, timing[region].lag, job).filter((t) =>
        schedules.peaks.includes(t),
      ).length
      for (const k of ['risk', 'forecast', 'earliest', 'oracle']) {
        row[k] = schedules[k].filter((t) => schedules.peaks.includes(t)).length
      }
      results.push(row)
    }
  }
  self.postMessage(results)
}
