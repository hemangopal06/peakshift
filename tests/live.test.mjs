import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { calendar, checkDay, liveDay, tomorrow } from '../web/live.mjs'
import { schedule } from '../web/engine.mjs'

const now = Date.parse('2026-12-22T20:33:00Z')
function sample() {
  const forecast = [
    69620, 68370, 67750, 67890, 68580, 71730, 74740, 77610, 79090, 79410, 79220, 78840, 78510,
    78360, 78340, 78990, 80900, 82840, 83130, 82530, 81390, 79310, 76730, 74590,
  ]
  const days = { '2026-12-23': { startUTC: '2026-12-23T06:00:00Z', forecast } }
  const checkedAt = '2026-12-22T20:33:00Z'
  return {
    version: 1,
    regions: {
      MISO: { checkedAt, source: '2026-12-22', days },
      ERCO: { checkedAt, source: '2026-12-22T20:30:00Z', days },
    },
  }
}

test('tomorrow follows Central midnight across both offsets and year boundary', () => {
  assert.equal(tomorrow(Date.parse('2027-01-01T05:59Z')), '2027-01-01')
  assert.equal(tomorrow(Date.parse('2027-01-01T06:00Z')), '2027-01-02')
  assert.equal(tomorrow(Date.parse('2026-07-01T05:00Z')), '2026-07-02')
})
test('decline spring and fall transition days even with 24 supplied values', () => {
  for (const [eve, date, offset] of [
    ['2026-03-07', '2026-03-08', '06'],
    ['2026-10-31', '2026-11-01', '05'],
  ]) {
    const feed = sample(),
      grid = feed.regions.MISO
    grid.source = eve
    grid.checkedAt = eve + 'T20:00:00Z'
    grid.days[date] = { startUTC: date + 'T' + offset + ':00:00Z', forecast: Array(24).fill(50000) }
    assert.throws(() => checkDay(feed, 'MISO', Date.parse(grid.checkedAt)), /daylight saving/)
  }
})
test('reject expired, future, incomplete, shifted or unsupported feeds independently', () => {
  const feed = sample()
  assert.throws(() => checkDay(feed, 'PJM', now), /No forecast/)
  assert.throws(() => checkDay(feed, 'MISO', now + 21600001), /out of date/)
  assert.throws(() => checkDay(feed, 'MISO', now - 300001), /out of date/)
  feed.regions.ERCO.source = '2026-12-22T14:00:00Z'
  assert.throws(() => checkDay(feed, 'ERCO', now), /out of date/)
  assert.equal(checkDay(feed, 'MISO', now).forecast.length, 24)
  const d = feed.regions.MISO.days['2026-12-23']
  d.forecast.pop()
  assert.throws(() => checkDay(feed, 'MISO', now), /Incomplete/)
  d.startUTC = '2026-12-23T05:00:00Z'
  assert.throws(() => checkDay(feed, 'MISO', now), /midnight/)
  delete feed.regions.MISO.days['2026-12-23']
  assert.throws(() => checkDay(feed, 'MISO', now), /cover tomorrow/)
})
test('real MISO report yields two UTC calendar events covering exactly 16 CT hours', () => {
  const model = JSON.parse(readFileSync(new URL('../web/data/live-model.json', import.meta.url)))
  const day = liveDay(sample(), 'MISO', model, now)
  const slots = schedule(day.risk, { hours: 16, release: 0, deadline: 24, maxBlocks: 2 })
  assert.deepEqual(slots, [...Array(15).keys(), 23])
  const ics = calendar(day, slots, now)
  assert.deepEqual(
    ics.split('\r\n').filter((s) => /^DT(START|END)/.test(s)),
    [
      'DTSTART:20261223T060000Z',
      'DTEND:20261223T210000Z',
      'DTSTART:20261224T050000Z',
      'DTEND:20261224T060000Z',
    ],
  )
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2)
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'))
})
