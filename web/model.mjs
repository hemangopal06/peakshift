// Mirrors pipeline/build.py. Only calendar and forecast values cross this boundary.
export function predict(model, region, date, forecast) {
  const d = new Date(date + 'T00:00:00Z')
  if (model.version !== 1 || !model.regions.includes(region))
    throw new Error('Unknown model or region')
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(+d) ||
    d.toISOString().slice(0, 10) !== date
  )
    throw new Error('Enter a valid date')
  if (
    !Array.isArray(forecast) ||
    forecast.length !== 24 ||
    Array.from(forecast).some((v) => !Number.isInteger(v) || v < 1 || v > 250000)
  )
    throw new Error('Enter 24 whole MW values between 1 and 250,000.')
  const order = forecast.map((_, i) => i).sort((a, b) => forecast[b] - forecast[a] || a - b)
  const fourth = forecast[order[3]]
  const scale = (v) => Math.floor((v * 1000) / fourth + 0.5)
  const spread = scale(Math.max(...forecast) - Math.min(...forecast))
  return forecast.map((v, i) => {
    const inputs = [
      order.indexOf(i),
      scale(v - fourth),
      scale(v - (forecast[i - 1] ?? v)),
      scale((forecast[i + 1] ?? v) - v),
      i,
      d.getUTCMonth() + 1,
      (d.getUTCDay() + 6) % 7,
      model.regions.indexOf(region),
      v,
      spread,
    ]
    let score = model.bias
    for (const tree of model.trees) {
      let node = tree[0]
      while (node.length > 1) node = tree[inputs[node[0]] <= node[1] ? node[2] : node[3]]
      score += node[0]
    }
    const p = 1 / (1 + Math.exp(-score))
    const { x, y } = model
    const k = x.findIndex((v) => v >= p)
    const calibrated =
      k < 0
        ? y.at(-1)
        : k === 0
          ? y[0]
          : y[k - 1] + ((p - x[k - 1]) * (y[k] - y[k - 1])) / (x[k] - x[k - 1])
    return Math.round(calibrated * 1e6) / 1e6
  })
}
