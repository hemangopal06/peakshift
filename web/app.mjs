import './icons.mjs'
import { plan, schedule, timedPlan } from './engine.mjs'
import { predict } from './model.mjs'
import { blocks, calendar, checkDay, feedURL, instant, liveDay, tomorrow, zone } from './live.mjs'
import { draw, resetInspection } from './chart.mjs'
import { reveal } from './motion.mjs'
import { report, replay, cancelReplay, table } from './reports.mjs'
const $ = (id) => document.getElementById(id)
const hours = Array.from({ length: 24 }, (_, i) => i)
const time = (i) => String(i).padStart(2, '0') + ':00'
const presets = [
  { hours: 16, release: 0, deadline: 24, maxBlocks: 2 },
  { hours: 8, release: 0, deadline: 12, maxBlocks: 1 },
  { hours: 5, release: 16, deadline: 24, maxBlocks: 2 },
]
const pages = {
  live: [
    'Plan tomorrow',
    'Find a lower-risk time to run your job using hourly grid demand forecasts.',
  ],
  planner: [
    'Workload planner',
    'Schedule a batch job around the grid’s four highest-demand hours.',
  ],
  backtest: [
    'Policy backtest',
    'Replay the current job across four grids and compare scheduling policies.',
  ],
  model: ['Model report', 'Explore hourly peak predictions on the 2025 holdout.'],
}
const settings = ['hours', 'release', 'deadline', 'blocks']
const sets = {}
let timing
let model,
  job = { ...presets[0] },
  custom = null,
  view = 'load',
  page = 'planner',
  day,
  result
function intervals(list) {
  return blocks(list).map(({ start, end }) => time(start) + '–' + time(end))
}
const options = (values, format) =>
  values.map((t) => `<option value="${t}">${format(t)}</option>`).join('')
function sync() {
  $('release').innerHTML = options(hours, time)
  $('deadline').innerHTML = options(
    hours.slice(job.release).map((t) => t + 1),
    time,
  )
  $('blocks').innerHTML = options(
    hours.slice(0, job.hours).map((t) => t + 1),
    (t) =>
      t === 1 ? '1 · Continuous' : t + ' · Up to ' + (t - 1) + (t === 2 ? ' pause' : ' pauses'),
  )
  const span = job.deadline - job.release
  $('hours').max = span
  $('limit').textContent = span + ' h'
  $('duration').value = job.hours + ' h'
  $('hint').textContent =
    job.maxBlocks === 1
      ? 'The job runs without interruption.'
      : 'The job can pause between blocks. Restarts take no extra time.'
  for (const key of settings) $(key).value = key === 'blocks' ? job.maxBlocks : job[key]
  const found = presets.findIndex((p) => Object.keys(p).every((k) => job[k] === p[k]))
  $('profile').value = found < 0 ? 3 : found
}
function save(name, rows) {
  const cols = Object.keys(rows[0])
  const csv = [cols.join(','), ...rows.map((r) => cols.map((k) => r[k]).join(','))].join('\r\n')
  download(name + '.csv', csv, 'text/csv')
}
function download(name, contents, type) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([contents], { type }))
  a.download = 'peakshift-' + name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
const count = (list) => list.filter((t) => result.peaks.includes(t)).length
const expected = (list) => list.reduce((sum, t) => sum + day.risk[t], 0)
function comparison() {
  const policies = [
    ['risk', 'Peakshift'],
    ['forecast', 'Minimum forecast'],
    ['timed', 'Timing adjusted'],
    ['earliest', 'Immediate start'],
    ['oracle', 'Hindsight optimum'],
  ]
  const rows = policies
    .map(([key, name]) => {
      const chosen = result[key]
      const strip = hours
        .map(
          (t) =>
            `<i data-hour="${t}" title="${time(t)} UTC · ${chosen.includes(t) ? 'Run' : 'Idle'}${result.peaks.includes(t) ? ' · Peak' : ''}" class="${chosen.includes(t) ? (result.peaks.includes(t) ? 'hit' : 'on') : ''}"></i>`,
        )
        .join('')
      return `<tr class="${key === 'risk' ? 'highlight' : ''}"><td>${name}</td><td><div class="strip">${strip}</div></td><td>${intervals(chosen).join(' · ')}</td><td>${expected(chosen).toFixed(2)}</td><td>${count(chosen)} h</td></tr>`
    })
    .join('')
  $('compare').innerHTML =
    `<div class="row"><h2>Policy comparison</h2><a class="link" href="#backtest">Replay full year →</a></div><p>Orange marks actual peak collisions. The risk score adds hourly probabilities for scheduled hours. These estimates may sum to more than four. Only hindsight uses actuals to plan. The timing check shifts PJM and CISO forecasts one hour later.</p>` +
    table(
      [
        'Policy',
        '24-hour schedule <span id="comparedHour"></span>',
        'Run windows (UTC)',
        'Risk score',
        'Actual overlap',
      ],
      rows,
    )
}
function paint() {
  if (!['planner', 'live'].includes(page) || !day) return
  $('load').setAttribute('aria-pressed', view === 'load')
  $('risk').setAttribute('aria-pressed', view === 'risk')
  draw(day, result.risk, result.peaks, view, job)
}
function planner() {
  const region = $('region').value,
    available = sets[region],
    dates = Object.keys(available)
  let date = $('date').value
  $('notice').textContent = ''
  if (!available[date]) {
    date = dates.find((d) => d >= date) ?? dates.at(-1)
    $('date').value = date
    $('notice').textContent = 'That date has no complete replay. Showing ' + date + ' instead.'
  }
  $('prev').disabled = date === dates[0]
  $('next').disabled = date === dates.at(-1)
  $('region').disabled = Boolean(custom)
  $('datebox').hidden = Boolean(custom)
  $('custom').lastChild.textContent = custom ? ' Return to replay' : ' Use my forecast'
  $('compare').hidden = Boolean(custom)
  if (custom) {
    day = custom
    result = { risk: schedule(custom.risk, job), peaks: [] }
    $('notice').textContent =
      'Custom forecast · ' +
      day.date +
      ' · ' +
      region +
      ' · Actual outcomes unavailable. Predictions outside historical conditions may be unreliable.'
  } else {
    day = available[date]
    result = plan(day, job)
    result.timed = timedPlan(day.forecast, timing[region].lag, job)
    comparison()
  }
  $('source').textContent = custom ? 'Local forecast · ' + day.date : 'Historical replay · EIA-930'
  recommend()
}
function recommend() {
  paint()
  const label = day.zoneLabel ?? 'UTC'
  const chosen = result.risk,
    n = count(chosen)
  $('badge').className = n ? 'pill caution' : 'pill'
  $('badge').textContent = !day.actual ? 'Forecast only' : n ? n + ' h at peak' : 'No peak overlap'
  const metric = (label, value) =>
    `<div><span class="small">${label}</span><span class="metric">${value}</span></div>`
  $('summary').innerHTML =
    metric('Run windows · ' + label, intervals(chosen).join(' · ')) +
    metric('Risk score', expected(chosen).toFixed(2)) +
    metric('Finish time', time(chosen.at(-1) + 1) + ' <small>' + label + '</small>')
  if (page === 'live') {
    $('insight').textContent =
      'The score adds estimated risks of running during the four busiest hours. It does not predict electricity prices. Calendar events are reminders only. Start your job separately.'
  } else if (custom)
    $('insight').textContent =
      'The score adds predicted peak probabilities for the chosen hours. Separate estimates may sum to more than four.'
  else {
    const delta = count(result.earliest) - n
    $('insight').textContent =
      delta === 0
        ? 'Immediate start had the same peak overlap. Compare the other policies below.'
        : `This plan had ${Math.abs(delta)} ${Math.abs(delta) === 1 ? 'hour' : 'hours'} ${delta > 0 ? 'less' : 'more'} peak overlap than starting immediately.`
  }
}
let feed,
  localModel,
  request,
  lastPull = 0
const ct = (value, options) =>
  new Date(value).toLocaleString('en-US', { timeZone: zone, ...options })
const checked = (s) => ct(s, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
function showDate() {
  $('liveDate').textContent =
    ct(tomorrow() + 'T12:00Z', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }) + ' · Central Time'
}
function unavailable(message) {
  day = result = null
  $('planner').hidden = true
  $('export').disabled = $('calendar').disabled = true
  $('notice').textContent = message
  $('freshness').textContent = request
    ? 'Checking operator forecasts…'
    : 'Forecast unavailable · Checks run hourly'
  resetInspection()
}
function showForecast() {
  showDate()
  const region = $('liveRegion').value
  const miso = region === 'MISO'
  $('footerSource').href = miso
    ? 'https://www.misoenergy.org/markets-and-operations/market-reports/'
    : 'https://www.ercot.com/gridmktinfo/dashboards/supplyanddemand'
  $('footerSource').textContent = miso ? 'MISO market reports ↗' : 'ERCOT supply & demand ↗'
  if (!feed)
    return unavailable(
      request ? '' : 'Cannot reach the forecast feed. Check your connection and refresh.',
    )
  try {
    day = liveDay(feed, region, localModel)
  } catch (error) {
    return unavailable(error.message)
  }
  $('notice').textContent = ''
  $('planner').hidden = false
  $('export').disabled = $('calendar').disabled = false
  $('source').textContent = (miso ? 'MISO' : 'ERCOT') + ' forecast'
  if (miso)
    $('footerSource').href =
      'https://docs.misoenergy.org/marketreports/' +
      day.source.replaceAll('-', '') +
      '_sr_la_rg.csv'
  $('footerSource').textContent = miso ? 'MISO Look Ahead (CSV) ↗' : 'ERCOT supply & demand ↗'
  const origin = miso
    ? 'MISO report ' + day.source
    : 'ERCOT dashboard ' + checked(day.source) + ' CT'
  $('freshness').textContent =
    origin + ' · Checked ' + checked(day.checkedAt) + ' CT · Hourly checks'
  planLive()
  reveal($('planner'))
}
function planLive() {
  if (!day) return
  result = { risk: schedule(day.risk, job), peaks: [] }
  recommend()
}
async function refresh() {
  if (page !== 'live' || request) return
  const controller = new AbortController()
  request = controller
  lastPull = Date.now()
  $('refresh').disabled = true
  $('refresh').textContent = 'Checking…'
  if (!day) showForecast()
  const timeout = setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch(feedURL + '?v=' + Math.floor(lastPull / 900000), {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    if (!response.ok) throw Error('Feed unavailable')
    const [payload, ensemble] = await Promise.all([
      response.json(),
      localModel ?? fetchData('live-model', controller.signal),
    ])
    if (request !== controller) return
    feed = payload
    localModel = ensemble
  } catch {
    if (request === controller) feed = null
  } finally {
    clearTimeout(timeout)
    if (request === controller) {
      request = null
      $('refresh').disabled = false
      $('refresh').textContent = 'Refresh'
      showForecast()
    }
  }
}
function currentForecast() {
  if (!day) return false
  try {
    if (checkDay(feed, $('liveRegion').value).date === day.date) return true
  } catch {
    // Hide the expired plan and retry below.
  }
  showForecast()
  refresh()
  return false
}
function checkLive() {
  if (page !== 'live' || document.hidden) return
  if (day) currentForecast()
  else showDate()
  if (Date.now() - lastPull >= 900000) refresh()
}
function exportLive(ics) {
  if (!currentForecast()) return
  const name = day.region + '-' + day.date
  if (ics) return download(name + '.ics', calendar(day, result.risk), 'text/calendar;charset=utf-8')
  save(
    name,
    hours.map((i) => ({
      date: day.date,
      region: day.region,
      mode: 'live',
      zone,
      local_hour: i,
      start_utc: instant(day, i),
      forecast_MW: day.forecast[i],
      risk: day.risk[i],
      run: Number(result.risk.includes(i)),
      ...job,
      source_date_or_update: day.source,
      checked_utc: day.checkedAt,
    })),
  )
}
function render() {
  sync()
  if (page === 'planner') planner()
  else if (page === 'live') planLive()
  else if (page === 'backtest')
    replay(
      job,
      sets,
      (region, date) => {
        $('region').value = region
        $('date').value = date
        custom = null
        location.hash = 'planner'
      },
      save,
      timing,
    )
}
function navigate() {
  const target = location.hash.slice(1)
  page = Object.hasOwn(pages, target) ? target : 'planner'
  cancelReplay()
  resetInspection()
  request?.abort()
  request = day = result = feed = null
  const live = page === 'live'
  for (const key of ['planner', 'model', 'backtest']) $(key).hidden = key !== page
  for (const a of document.querySelectorAll('nav a')) {
    if (a.dataset.page === page) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }
  for (const key of ['filters', 'custom', 'compare']) $(key).hidden = page !== 'planner'
  for (const key of ['liveFilters', 'liveInfo', 'calendar', 'settingsZone']) $(key).hidden = !live
  $('chartZone').textContent = live ? 'CT' : 'UTC'
  $('footerTime').textContent = live
    ? 'Peakshift · America/Chicago · 24:00 means next midnight'
    : 'Peakshift · Hourly intervals in UTC'
  $('footerSource').href = 'https://www.eia.gov/electricity/930-content/about.html'
  $('footerSource').textContent = 'Data from U.S. EIA-930 ↗'
  $('export').hidden = !live && page !== 'planner'
  $('export').disabled = live
  $('export').className = live ? 'secondary' : 'primary'
  $('export').lastChild.textContent = live ? ' Export CSV' : ' Export schedule'
  $('settings').hidden = page === 'model'
  $('settings').querySelector('hr').hidden = $('export').hidden
  $('notice').textContent = ''
  $('title').textContent = pages[page][0]
  $('subtitle').textContent = pages[page][1]
  document.title = 'Peakshift · ' + pages[page][0]
  if (live) refresh()
  render()
  window.scrollTo(0, 0)
  reveal($('workspace'))
}
function setup() {
  $('refresh').onclick = refresh
  $('liveRegion').onchange = showForecast
  $('calendar').onclick = () => exportLive(true)
  setInterval(checkLive, 30000)
  document.addEventListener('visibilitychange', checkLive)
  window.addEventListener('pageshow', checkLive)
  settings.forEach((key) => {
    const change = () => {
      job[key === 'blocks' ? 'maxBlocks' : key] = Number($(key).value)
      job.deadline = Math.max(job.release + 1, job.deadline)
      job.hours = Math.min(job.hours, job.deadline - job.release)
      job.maxBlocks = Math.min(job.maxBlocks, job.hours)
      render()
    }
    $(key)[key === 'hours' ? 'oninput' : 'onchange'] = change
  })
  $('reset').onclick = () => {
    job = { ...presets[0] }
    render()
  }
  $('profile').onchange = () => {
    job = { ...presets[+$('profile').value] }
    render()
  }
  $('region').onchange = planner
  $('date').onchange = () => {
    if ($('date').checkValidity() && $('date').value) planner()
  }
  $('date').onblur = () => {
    if (!$('date').value || !$('date').checkValidity()) planner()
  }
  for (const id of ['prev', 'next'])
    $(id).onclick = () => {
      const dates = Object.keys(sets[$('region').value])
      $('date').value = dates[dates.indexOf($('date').value) + (id === 'next' ? 1 : -1)]
      planner()
    }
  for (const id of ['load', 'risk'])
    $(id).onclick = () => {
      view = id
      paint()
    }
  $('export').onclick = () => {
    if (page === 'live') return exportLive(false)
    save(
      'schedule',
      hours.map((i) => ({
        date: custom ? day.date : $('date').value,
        region: $('region').value,
        mode: custom ? 'custom' : 'replay',
        utc_hour: i,
        forecast_MW: day.forecast[i],
        risk: day.risk[i],
        run: Number(result.risk.includes(i)),
        actual_MW: day.actual?.[i] ?? '',
        peak: custom ? '' : Number(result.peaks.includes(i)),
        ...job,
      })),
    )
  }
  $('custom').onclick = () => {
    if (custom) {
      custom = null
      planner()
      return
    }
    $('values').value = ''
    $('customDate').value = $('date').value
    $('entryError').textContent = ''
    $('regionName').textContent = $('region').value
    $('dialog').showModal()
  }
  $('example').onclick = () => {
    $('values').value = day.forecast.join(', ')
    $('customDate').value = $('date').value
  }
  $('close').onclick = () => $('dialog').close()
  $('entry').onsubmit = (e) => {
    e.preventDefault()
    const date = $('customDate').value
    const values = $('values').value.trim()
    try {
      if (!/^\d+(?:(?:\s*[,;]\s*|\s+)\d+)*$/.test(values))
        throw Error('Use whole numbers separated by commas or spaces.')
      const forecast = values.split(/[,;\s]+/).map(Number)
      custom = { date, forecast, risk: predict(model, $('region').value, date, forecast) }
      $('dialog').close()
      planner()
    } catch (error) {
      $('entryError').textContent = error.message
    }
  }
  window.onhashchange = navigate
  new ResizeObserver(paint).observe($('chart'))
}
async function fetchData(file, signal) {
  const res = await fetch(new URL('data/' + file + '.json', import.meta.url), { signal })
  if (!res.ok) throw Error('Data unavailable')
  return res.json()
}
try {
  const [ensemble, metrics] = await Promise.all([fetchData('model'), fetchData('metrics')])
  model = ensemble
  timing = metrics.timing
  const arrays = await Promise.all(model.regions.map((r) => fetchData(r)))
  model.regions.forEach((r, i) => {
    sets[r] = arrays[i]
  })
  $('status').hidden = true
  $('workspace').hidden = false
  $('model').className = 'wide'
  report(metrics)
  setup()
  navigate()
} catch (error) {
  $('status').hidden = false
  $('workspace').hidden = true
  $('status').textContent =
    'Could not load the planner. Check that the site is being served over HTTP and reload.'
  console.error(error)
}
