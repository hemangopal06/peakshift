const $ = (id) => document.getElementById(id)
const tick = (t) => String(t).padStart(2, '0')
const percent = (v) => (v * 100).toFixed(1) + '%'
let pinned = null
let previousDay, previousView

function highlightColumn(hour) {
  const label = $('comparedHour')
  if (!label) return
  const labelText = hour === null ? '' : tick(hour) + ':00'
  if (label.textContent === labelText) return
  label.textContent = labelText
  const table = $('compare')
  table.querySelectorAll('.inspected').forEach((el) => el.classList.remove('inspected'))
  if (hour !== null) {
    table.querySelectorAll(`[data-hour="${hour}"]`).forEach((el) => el.classList.add('inspected'))
  }
}

export function resetInspection() {
  pinned = null
  previousDay = undefined
  highlightColumn(null)
}

export function draw(day, schedule, peaks, view, job) {
  const chart = $('chart'),
    tooltip = $('tooltip')
  const risk = view === 'risk'
  const values = risk
    ? day.risk.map((x) => 100 * x)
    : (day.actual ?? day.forecast).map((x) => x / 1000)
  const overlay = risk || !day.actual ? [] : day.forecast.map((x) => x / 1000)
  const w = chart.clientWidth,
    h = chart.clientHeight
  if (!w) return
  if (previousDay !== day) pinned = null
  // Redrawing for a resize or a runtime slider drag must not replay the entrance.
  const sweep = previousDay !== day || previousView !== view || !chart.closest('.arrived')
  previousDay = day
  previousView = view
  const left = w < 500 ? 35 : 44,
    width = w - left - 10,
    bottom = h - 60
  const all = [...values, ...overlay]
  const low = Math.min(...all),
    high = Math.max(...all)
  const step = risk
    ? 25
    : Math.max(1, Math.ceil((high - low) / 3.6), Math.ceil((Math.ceil(high) - Math.floor(low)) / 4))
  const min = risk
    ? 0
    : Math.max(0, Math.ceil(high) - 4 * step, Math.floor((low + high) / 2 - 2 * step))
  const y = (v) => bottom - ((v - min) / (4 * step)) * (bottom - 18)
  const x = (t) => left + (width * t) / 24
  const dx = width / 24
  const line = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i + 0.5)} ${y(v)}`).join(' ')
  const text = (a, b, s, anchor = 'middle') =>
    `<text x="${a}" y="${b}" fill="#b4ceca" text-anchor="${anchor}" font-size="11.5">${s}</text>`
  let svg = `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#c1fb8b" stop-opacity=".31"/><stop offset="1" stop-color="#c1fb8b" stop-opacity=".01"/></linearGradient></defs>`
  for (let i = 0; i <= 4; i++) {
    const v = min + i * step
    svg +=
      `<path d="M${left} ${y(v)}h${width}" stroke="#cde9dc" stroke-opacity=".16" stroke-dasharray="3 4"/>` +
      text(left - 9, y(v) + 4, v + (risk ? '%' : ''), 'end')
  }
  for (let i = 0; i <= 24; i += w < 470 ? 6 : 3) svg += text(x(i), h - 5, tick(i))
  for (let t = 0; t < 24; t++) {
    const active = schedule.includes(t)
    const color = active ? '#66dbb4' : t < job.release || t >= job.deadline ? '#253e3c' : '#426561'
    svg += `<rect class="hour-slot" x="${x(t) + 1}" y="${bottom + 15}" width="${Math.max(1, dx - 2)}" height="15" fill="${color}" rx="2"/>`
    if (peaks.includes(t))
      svg += `<rect x="${x(t) + 1}" y="10" width="${dx - 2}" height="${bottom - 10}" fill="#ffc497" opacity=".09" rx="3"/>`
  }
  svg += `<g class="${sweep ? 'sweep' : ''}"><path d="${line(values)} L${x(23.5)} ${bottom} H${x(0.5)} Z" fill="url(#area)"/>`
  if (overlay.length)
    svg += `<path d="${line(overlay)}" fill="none" stroke="#90c9cb" stroke-width="1.9" stroke-dasharray="5 5"/>`
  svg += `<path d="${line(values)}" fill="none" stroke="#c2fa8b" stroke-linejoin="round" stroke-width="2.6"/>`
  values.forEach((v, t) => {
    const on = peaks.includes(t)
    svg += `<circle cx="${x(t + 0.5)}" cy="${y(v)}" r="${on ? 4.8 : 2.3}" fill="${on ? '#ffb783' : '#c2fa8b'}" stroke="${on ? '#183733' : 'none'}" stroke-width="1.5"/>`
  })
  chart.innerHTML =
    svg +
    `</g><g id="cursor" visibility="hidden">
      <rect x="${-dx / 2}" y="6" width="${dx}" height="${bottom + 29}" rx="5" fill="#d0fff1" opacity=".10"/>
      <path d="M0 10V${bottom + 32}" stroke="#f7f7f7" stroke-opacity=".7" stroke-dasharray="4 3"/>
      <g id="point"><circle r="11" fill="#e7ffdd" opacity=".28"/><circle r="5" stroke="#fff" stroke-width="2"/></g>
    </g></svg>`
  $('chartName').innerHTML = risk ? 'Peak risk <span>%</span>' : 'Grid demand <span>GW</span>'
  $('legend').innerHTML =
    `<span><i class="swatch"></i>${risk ? 'Predicted risk' : day.actual ? 'Actual' : 'Forecast'}</span>` +
    (overlay.length ? '<span><i class="dashed"></i>Forecast</span>' : '') +
    (day.actual ? '<span><i class="dot"></i>Actual peak</span>' : '') +
    '<span><i class="tile"></i>Scheduled</span>'
  const cursor = $('cursor')
  const point = $('point')
  const slots = chart.querySelectorAll('.hour-slot')
  let hour = pinned ?? 0
  function pinLabel() {
    $('chartHint').hidden = pinned !== null
    $('chartHint').textContent = matchMedia('(pointer: coarse)').matches
      ? 'Tap to pin'
      : 'Click to pin an hour'
    $('unpin').hidden = pinned === null
    if (pinned !== null) {
      $('unpin').textContent = `${tick(pinned)}:00 pinned ×`
      $('unpin').setAttribute('aria-label', `Unpin ${tick(pinned)}:00 ${day.zoneLabel ?? 'UTC'}`)
    }
  }
  const hide = () => {
    if (pinned !== null) return
    tooltip.hidden = true
    cursor.setAttribute('visibility', 'hidden')
    slots[hour].classList.remove('selected')
    highlightColumn(null)
  }
  function show(i) {
    // Do not mask the point being inspected while the line draws in.
    chart.querySelector('.sweep')?.classList.remove('sweep')
    slots[hour].classList.remove('selected')
    hour = Math.min(23, Math.max(0, i))
    slots[hour].classList.add('selected')
    cursor.setAttribute('visibility', 'visible')
    cursor.style.transform = `translateX(${x(hour + 0.5)}px)`
    point.style.transform = `translateY(${y(values[hour])}px)`
    point.setAttribute('fill', peaks.includes(hour) ? '#ef935c' : '#359678')
    highlightColumn(hour)
    tooltip.innerHTML =
      `<b>${tick(hour)}:00 ${day.zoneLabel ?? 'UTC'} · ${schedule.includes(hour) ? 'Run' : 'Idle'}</b>Risk &nbsp; ${percent(day.risk[hour])}<br>Forecast &nbsp; ${day.forecast[hour].toLocaleString('en-US')} MW` +
      (day.actual ? `<br>Actual &nbsp; ${day.actual[hour].toLocaleString('en-US')} MW` : '')
    tooltip.hidden = false
    tooltip.style.top = chart.offsetTop + 12 + 'px'
    tooltip.style.left =
      Math.max(
        5,
        Math.min(
          chart.offsetLeft + w - tooltip.offsetWidth,
          chart.offsetLeft + x(hour + 0.5) + (hour > 11 ? -tooltip.offsetWidth - 12 : 12),
        ),
      ) + 'px'
  }
  const hit = (e) =>
    Math.max(
      0,
      Math.min(23, Math.floor((e.clientX - chart.getBoundingClientRect().left - left) / dx)),
    )
  function togglePin(i) {
    pinned = pinned === i ? null : i
    pinLabel()
    if (pinned === null) hide()
    else show(pinned)
  }
  pinLabel()
  if (pinned !== null || document.activeElement === chart) show(hour)
  else hide()
  $('unpin').onclick = () => {
    chart.focus({ preventScroll: true })
    togglePin(pinned)
  }
  chart.onpointermove = (e) => {
    if (pinned !== null || e.pointerType === 'touch') return
    const i = hit(e)
    if (i !== hour || tooltip.hidden) show(i)
  }
  chart.onclick = (e) => togglePin(hit(e))
  chart.onpointerleave = chart.onblur = hide
  chart.onfocus = () => show(hour)
  chart.onkeydown = (e) => {
    if (e.key === 'Escape') {
      pinned = null
      pinLabel()
      hide()
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (!e.repeat) togglePin(hour)
    }
    if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
      e.preventDefault()
      show(hour + (e.key === 'ArrowRight' ? 1 : -1))
      if (pinned !== null) {
        pinned = hour
        pinLabel()
      }
    }
  }
  $('compare').onpointerover = (e) => {
    const slot = e.target.closest('[data-hour]')
    if (pinned === null && slot && e.pointerType !== 'touch') show(Number(slot.dataset.hour))
  }
  $('compare').onpointerout = (e) => {
    if (e.target.closest('[data-hour]') && !e.relatedTarget?.closest?.('[data-hour]')) hide()
  }
}
