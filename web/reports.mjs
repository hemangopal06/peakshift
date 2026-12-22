import { reveal, stopReveals } from './motion.mjs'
const $ = (id) => document.getElementById(id)
const nf = (n) => n.toLocaleString('en-US')
const five = (v) => v.toFixed(5)
const pct = (v) => (v * 100).toFixed(1) + '%'
const stats = (items) =>
  `<div class="stats">${items.map(([n, t]) => `<div><b>${n}</b><span>${t}</span></div>`).join('')}</div>`
export const table = (headers, body) =>
  `<div class="scroll"><table><thead><tr>${headers.map((h) => '<th>' + h + '</th>').join('')}</tr></thead><tbody>${body}</tbody></table></div>`
const tr = (cells, bold = false) =>
  `<tr class="${bold ? 'highlight' : ''}">${cells.map((c) => '<td>' + c + '</td>').join('')}</tr>`
let worker
let scope = 'all',
  outcome = 'loss'
export function cancelReplay() {
  worker?.terminate()
}
export function replay(job, sets, open, save, timing) {
  cancelReplay()
  const box = $('backtest')
  stopReveals(box)
  box.innerHTML = '<div class="panel" role="status">Replaying all eligible days…</div>'
  worker = new Worker(new URL('replay.mjs', import.meta.url), { type: 'module' })
  worker.onerror = () => {
    box.textContent = 'Replay failed. Reload the page and try again.'
  }
  worker.onmessage = ({ data }) => {
    worker.terminate()
    box.innerHTML = `<div class="stack"><div class="panel">
      <div class="row"><h2>Replay results</h2><select aria-label="Replay region" id="scope" style="width:auto"><option value="all">All regions</option>${Object.keys(
        sets,
      )
        .map((k) => '<option>' + k + '</option>')
        .join('')}</select></div>
      <p>Each eligible 2025 region-day runs the same job once. A collision is one scheduled hour in the four highest hours of actual demand.</p>
      <div id="results"></div></div>
      <div class="panel"><div class="row"><h2>Inspect a decision</h2><button id="download" class="link">Export all days</button></div>
      <p>Compare Peakshift with minimizing forecast demand. Select a date to open it in the planner.</p>
      <label for="outcome">Show cases where Peakshift</label><select id="outcome"><option value="loss">Had more collisions</option><option value="win">Had fewer collisions</option><option value="tie">Tied the baseline</option></select>
      <div id="cases"></div></div></div>`
    $('scope').value = scope
    $('outcome').value = outcome
    function update() {
      scope = $('scope').value
      const rows = data.filter((d) => $('scope').value === 'all' || d.region === $('scope').value)
      const sum = (k) => rows.reduce((v, row) => v + row[k], 0)
      const risk = sum('risk'),
        forecast = sum('forecast')
      const policies = [
        ['Peakshift', risk],
        ['Minimum forecast', forecast],
        ['Timing adjusted', sum('timed')],
        ['Immediate start', sum('earliest')],
        ['Hindsight optimum', sum('oracle')],
      ]
      const max = Math.max(1, ...policies.map((p) => p[1]))
      const outcomes = { win: [], loss: [], tie: [] }
      rows.forEach((d) =>
        outcomes[d.risk === d.forecast ? 'tie' : d.risk < d.forecast ? 'win' : 'loss'].push(d),
      )
      $('results').innerHTML =
        '<hr>' +
        stats([
          [nf(rows.length), 'Region-days'],
          [nf(risk), 'Peakshift collisions'],
          [(risk - forecast > 0 ? '+' : '') + nf(risk - forecast), 'vs. minimum forecast'],
        ]) +
        table(
          ['Policy', 'Peak hours', 'Total', 'Per job'],
          policies
            .map(([name, n], i) =>
              tr(
                [
                  name,
                  `<div class="bars"><i class="bar" style="width:${(n / max) * 100}%"></i></div>`,
                  nf(n),
                  (n / rows.length).toFixed(3),
                ],
                !i,
              ),
            )
            .join(''),
        ) +
        `<p>Peakshift won on <b>${nf(outcomes.win.length)}</b> region-days, tied on <b>${nf(outcomes.tie.length)}</b> and lost on <b>${nf(outcomes.loss.length)}</b>. Only hindsight uses actual demand to plan.</p><p>The exploratory timing baseline moves PJM and CISO forecasts one hour later based on 2022–23 errors. MISO and ERCO stay unchanged.</p>`
      function cases() {
        outcome = $('outcome').value
        const list = outcomes[$('outcome').value]
        let start = 0
        const show = () => {
          $('cases').innerHTML = !list.length
            ? '<p>No matching days for these settings.</p>'
            : table(
                ['Date (UTC)', 'Grid', 'Peakshift', 'Forecast'],
                list
                  .slice(start, start + 8)
                  .map((d) =>
                    tr([
                      `<button class="link" data-region="${d.region}" data-date="${d.date}">${d.date}</button>`,
                      d.region,
                      d.risk,
                      d.forecast,
                    ]),
                  )
                  .join(''),
              ) +
              `<div class="row"><button class="link" id="older" ${start ? '' : 'disabled'}>Previous</button><span class="small">${start + 1}–${Math.min(start + 8, list.length)} of ${list.length}</span><button class="link" id="newer" ${start + 8 >= list.length ? 'disabled' : ''}>Next</button></div>`
          if (list.length) {
            $('older').onclick = () => {
              start -= 8
              show()
            }
            $('newer').onclick = () => {
              start += 8
              show()
            }
            document
              .querySelectorAll('[data-date]')
              .forEach((b) => (b.onclick = () => open(b.dataset.region, b.dataset.date)))
          }
        }
        show()
      }
      $('outcome').onchange = cases
      cases()
      $('download').onclick = () =>
        save(
          'backtest',
          rows.map((row) => ({ ...row, ...job })),
        )
    }
    $('scope').onchange = update
    update()
    reveal(box)
  }
  worker.postMessage({ job, sets, timing })
}

export function report(m) {
  const summary = ([k, v]) => tr([k, nf(v.hours), five(v.rank), five(v.raw), five(v.risk)])
  const headers = ['Region', 'Hours', 'Rank baseline', 'Raw model', 'Calibrated']
  $('model').innerHTML = `<div class="stack">
  ${stats([
    [nf(m.splitHours[0]), 'Training hours · 2022–23'],
    [nf(m.splitHours[1]), 'Calibration hours · 2024'],
    [nf(m.splitHours[2]), 'Test hours · 2025'],
  ])}
  <div class="panel"><h2>How reliable are the predictions?</h2>
  <p>The model estimates each hour’s chance of ranking among the top four in its UTC day. Brier loss averages the squared difference between the predicted probability and the outcome. Lower is better. Predicting 4/24 at every hour gives ${five(m.all.constant)}.</p>
  ${table(headers, Object.entries(m.regions).map(summary).join('') + summary(['All regions', m.all]))}
  <p>The rank baseline learns a historical peak frequency for each predicted demand rank. A follow-up test shifted PJM and CISO forecasts one hour later and refit the rank baseline. Its loss was ${five(m.timingRankBrier)}. Gradient boosting also considers forecast gaps, ramps, time and region. Isotonic calibration improved aggregate loss slightly but raised loss in MISO and ERCO.</p></div>
  <div class="panel"><h2>Probability calibration</h2><p>When the model predicts a peak, how often does one occur? The last bin includes 100%. Even very confident predictions can be wrong.</p>
  ${table(['Probability bin', 'Hours', 'Mean prediction', 'Observed', 'Observed − predicted'], m.calibration.map((b) => tr([b.bin * 10 + '–' + (b.bin + 1) * 10 + '%', nf(b.n), pct(b.predicted), pct(b.observed), ((b.observed - b.predicted) * 100).toFixed(1) + ' pp'])).join(''))}</div>
  <div class="panel"><h2>Monthly performance</h2>
  ${table(
    ['Month', ...headers.slice(1)],
    Object.entries(m.months)
      .map(([k, v]) =>
        summary([
          new Date(Date.UTC(2025, k - 1, 1)).toLocaleString('en-US', {
            month: 'long',
            timeZone: 'UTC',
          }),
          v,
        ]),
      )
      .join(''),
  )}
  <p>December had the largest error. Forecasts may be revised and publication can lag. Actuals use EIA-adjusted demand where available. This is a retrospective replay. Demand peaks alone cannot measure emissions or cost savings.</p>
  <p><a href="data/manifest.json">Data provenance</a> &nbsp; · &nbsp; <a href="data/metrics.json">Metrics JSON</a> &nbsp; · &nbsp; <a href="https://github.com/hemangopal06/peakshift">Source and evaluation protocol</a></p></div></div>`
}
