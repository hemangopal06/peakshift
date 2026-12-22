import './icons.mjs'
import { plan, schedule, timedPlan } from './engine.mjs'
import { predict } from './model.mjs'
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
  return list
    .filter((t) => !list.includes(t - 1))
    .map((t) => {
      let end = t + 1
      while (list.includes(end)) end++
      return time(t) + '–' + time(end)
    })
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
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  a.download = 'peakshift-' + name + '.csv'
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
  if (page !== 'planner' || !day) return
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
  paint()
  const chosen = result.risk,
    n = count(chosen)
  $('badge').className = n ? 'pill caution' : 'pill'
  $('badge').textContent = custom ? 'Forecast only' : n ? n + ' h at peak' : 'No peak overlap'
  const metric = (label, value) =>
    `<div><span class="small">${label}</span><span class="metric">${value}</span></div>`
  $('summary').innerHTML =
    metric('Run windows · UTC', intervals(chosen).join(' · ')) +
    metric('Risk score', expected(chosen).toFixed(2)) +
    metric('Finish time', time(chosen.at(-1) + 1) + ' <small>UTC</small>')
  if (custom)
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
function render() {
  sync()
  if (page === 'planner') planner()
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
  for (const key of Object.keys(pages)) $(key).hidden = key !== page
  for (const a of document.querySelectorAll('nav a')) {
    if (a.dataset.page === page) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }
  for (const key of ['filters', 'export', 'custom', 'compare']) $(key).hidden = page !== 'planner'
  $('settings').hidden = page === 'model'
  $('settings').querySelector('hr').hidden = page !== 'planner'
  $('notice').textContent = ''
  $('title').textContent = pages[page][0]
  $('subtitle').textContent = pages[page][1]
  document.title = 'Peakshift · ' + pages[page][0]
  render()
  window.scrollTo(0, 0)
  reveal($('workspace'))
}
function setup() {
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
  $('export').onclick = () =>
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
async function fetchData(file) {
  const res = await fetch(new URL('data/' + file + '.json', import.meta.url))
  if (!res.ok) throw Error('Data unavailable')
  return res.json()
}
try {
  const [ensemble, metrics] = await Promise.all([fetchData('model'), fetchData('metrics')])
  model = ensemble
  timing = metrics.timing
  const arrays = await Promise.all(model.regions.map(fetchData))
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
