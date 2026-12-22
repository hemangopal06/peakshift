import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { predict } from '../web/model.mjs'
import { plan } from '../web/engine.mjs'
const data = (name) =>
  JSON.parse(readFileSync(new URL('../web/data/' + name + '.json', import.meta.url)))
const model = data('model')
test('portable model agrees with Python and reproduces held-out Brier score', () => {
  let n = 0,
    error = 0
  for (const region of model.regions) {
    for (const [date, day] of Object.entries(data(region))) {
      assert.match(date, /^2025-/)
      const risk = predict(model, region, date, day.forecast)
      assert.deepEqual(risk, day.risk, region + ' ' + date)
      const { peaks } = plan(day, { release: 0, deadline: 24, hours: 24, maxBlocks: 1 })
      risk.forEach((p, i) => {
        error += (p - Number(peaks.includes(i))) ** 2
        n++
      })
    }
  }
  assert.equal(n, 34824)
  assert.equal(+(error / n).toFixed(8), data('metrics').all.risk)
})
test('malformed dates, regions and loads fail before inference', () => {
  const input = Array(24).fill(70000)
  for (const [r, d, x] of [
    ['other', '2025-01-01', input],
    ['MISO', '2025-02-29', input],
    ['MISO', '2025-02-28', input.slice(1)],
    ['MISO', '2025-02-28', input.with(0, NaN)],
  ])
    assert.throws(() => predict(model, r, d, x))
})
