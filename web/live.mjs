import { predict } from './model.mjs'

export const feedURL =
  'https://raw.githubusercontent.com/hemangopal06/peakshift/forecast-data/latest.json'
export const zone = 'America/Chicago'
const hour = 3600000
const civil = new Intl.DateTimeFormat('en-US', {
  timeZone: zone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
})

function local(ms) {
  const { year, month, day, hour } = Object.fromEntries(
    civil.formatToParts(ms).map((p) => [p.type, p.value]),
  )
  return { date: `${year}-${month}-${day}`, hour: Number(hour) }
}
function offsetDate(date, n) {
  return new Date(Date.parse(date + 'T00:00Z') + n * 24 * hour).toISOString().slice(0, 10)
}
export const tomorrow = (now = Date.now()) => offsetDate(local(now).date, 1)

function parseUTC(s) {
  const ms = Date.parse(s)
  if (!Number.isFinite(ms) || new Date(ms).toISOString().replace('.000Z', 'Z') !== s)
    throw Error('Invalid forecast timestamp.')
  return ms
}

export function checkDay(feed, region, now = Date.now()) {
  const data = feed?.regions?.[region]
  if (feed?.version !== 1 || !['MISO', 'ERCO'].includes(region) || !data)
    throw Error('No forecast available for this grid.')
  const { checkedAt, source } = data
  const age = now - parseUTC(checkedAt)
  const stale = 'Forecast is out of date. Try again after the next hourly refresh.'
  if (age < -5 * 60000 || age > 6 * hour) throw Error(stale)
  if (region === 'MISO') {
    const todayEST = new Date(now - 5 * hour).toISOString().slice(0, 10)
    if (![todayEST, offsetDate(todayEST, -1)].includes(source)) throw Error(stale)
  } else {
    const delay = parseUTC(checkedAt) - parseUTC(source)
    if (delay < -5 * 60000 || delay > 2 * hour || now - parseUTC(source) > 6 * hour)
      throw Error(stale)
  }
  const date = tomorrow(now)
  const d = data.days?.[date]
  if (!d) throw Error('The operator feed does not cover tomorrow yet.')
  const start = parseUTC(d.startUTC)
  if (start % hour || local(start).date !== date || local(start).hour !== 0)
    throw Error('Forecast start does not match Central midnight.')
  const next = local(start + 24 * hour)
  if (next.date !== offsetDate(date, 1) || next.hour !== 0)
    throw Error('Tomorrow has a daylight saving change. Planning requires a 24-hour day.')
  if (
    !Array.isArray(d.forecast) ||
    d.forecast.length !== 24 ||
    Array.from(d.forecast).some((v) => !Number.isInteger(v) || v < 1 || v > 250000)
  )
    throw Error('Incomplete or invalid hourly forecast.')
  return { region, date, checkedAt, source, start, forecast: d.forecast, zoneLabel: 'CT' }
}

export function liveDay(feed, region, model, now) {
  const day = checkDay(feed, region, now)
  day.risk = predict(model, region, day.date, day.forecast)
  return day
}

export function blocks(list) {
  const result = []
  for (const t of list) {
    const last = result.at(-1)
    if (last?.end === t) last.end++
    else result.push({ start: t, end: t + 1 })
  }
  return result
}

export const instant = (day, t) => new Date(day.start + t * hour).toISOString()
const stamp = (s) => s.replace(/[-:]/g, '').slice(0, 15) + 'Z'
export function calendar(day, hours, now = Date.now()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Peakshift//Job planner//EN']
  const parts = blocks(hours)
  parts.forEach(({ start, end }, i) => {
    const from = stamp(instant(day, start))
    lines.push(
      'BEGIN:VEVENT',
      `UID:${day.region}-${from}-${end}@hemangopal06.github.io`,
      'DTSTAMP:' + stamp(new Date(now).toISOString()),
      'DTSTART:' + from,
      'DTEND:' + stamp(instant(day, end)),
      `SUMMARY:Peakshift job - ${day.region} (${i + 1}/${parts.length})`,
      'DESCRIPTION:Planned run only. Start or resume your job manually.',
      'END:VEVENT',
    )
  })
  return [...lines, 'END:VCALENDAR', ''].join('\r\n')
}
