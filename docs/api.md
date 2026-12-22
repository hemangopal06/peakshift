# Scheduling API

Run `node server.mjs` from the project root and open [the local app](http://127.0.0.1:8080/). The server uses Node's built-in modules. It serves the contents of `web/` and calculates schedules in memory. It does not save requests, fetch live demand or dispatch workloads.

The defaults are `HOST=127.0.0.1` and `PORT=8080`. Set either environment variable to change the listener. Port `0` lets the operating system choose a free port. The server prints its address on startup. Keep the loopback default for local use. The service has no authentication or TLS termination.

Request logging is disabled by default. Set `LOG_REQUESTS=1` to print one JSON line per completed response, such as `{"status":200,"elapsedMs":3.42}`. The fields are limited to the HTTP status and elapsed milliseconds. The server loads `web/data/model.json` once at startup. Restart it after replacing that file.

## Choose an endpoint

| Method and path | JSON request | Successful response |
| --- | --- | --- |
| `GET /api/health` | None | `{"status":"ok"}` |
| `POST /api/predict` | `{ "region": "...", "date": "...", "forecast": [...], "job": {...} }` | `{ "risk": [...], "hours": [...] }` |
| `POST /api/schedule` | `{ "risk": [...], "job": {...} }` | `{ "hours": [...] }` |
| `POST /api/plan` | `{ "day": {...}, "job": {...} }` | Five arrays named `risk`, `forecast`, `earliest`, `oracle` and `peaks` |

Use `/api/predict` to calculate probabilities and schedule a job directly from a forecast. Use `/api/schedule` when you already have hourly peak probabilities. Use `/api/plan` to replay a completed day and measure overlaps. All three accept a UTF-8 JSON object with `Content-Type: application/json` and a maximum body size of 16 KiB.

## Specify one job

Time is indexed by UTC hour. Hour `17` means the interval from 17:00 through 18:00, excluding 18:00. Each job must fit entirely within one 24-hour day.

| Field | Valid integers | Meaning |
| --- | --- | --- |
| `release` | 0–23 | First permitted hour |
| `deadline` | 1–24 | Exclusive end of the permitted window |
| `hours` | 1–24 | Exact runtime, at most `deadline - release` |
| `maxBlocks` | 1–24 | Maximum number of contiguous runs, including the first |

A job may use fewer blocks than the cap. Setting the cap to one requires continuous execution. Values above `hours` are allowed. The model assigns equal weight to each hour, with no restart delay, restart charge or competition between jobs.

## Supply hourly data

Every series must be an array of exactly 24 finite numbers in UTC order. For `/api/predict`, supply a `region` code from `CISO`, `ERCO`, `MISO` or `PJM`, a valid UTC calendar `date` in `YYYY-MM-DD` form and a `forecast` of 24 whole MW values from 1 through 250,000 inclusive. The response gives all 24 probabilities rounded to six decimal places and the selected hours. Prediction uses the full forecast, so provide the values available at the scheduling decision.

The `day` object for a replay contains all three series below. The `/api/schedule` endpoint accepts just the first series alongside the job.

| Series | Values |
| --- | --- |
| `risk` | Each hour's predicted probability of belonging to the four highest-demand hours, between 0 and 1 inclusive. The estimates need not sum to exactly four. |
| `forecast` | Nonnegative forecast demand in MW |
| `actual` | Nonnegative observed demand in MW |

## Replay an evening job

Open the app's browser console and run this example. The bundled archive supplies the California balancing authority's observations for January 1, 2025. A five-hour job may use at most two blocks between 16:00 and midnight UTC.

```js
const archive = await fetch('/data/CISO.json').then(response => response.json())
const day = archive['2025-01-01']
const job = { release: 16, deadline: 24, hours: 5, maxBlocks: 2 }

async function post(path, payload) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

const prediction = await post('/api/predict', {
  region: 'CISO', date: '2025-01-01', forecast: day.forecast, job
})
console.log(prediction.hours)
console.log(await post('/api/schedule', { risk: prediction.risk, job }))
console.log(await post('/api/plan', { day, job }))
```

The forecast and the supplied probabilities produce the same schedule, `[17,18,20,21,22]`. The replay returns the following arrays, all in chronological order.

```json
{
  "risk": [17, 18, 20, 21, 22],
  "forecast": [18, 19, 20, 21, 22],
  "earliest": [16, 17, 18, 19, 20],
  "oracle": [16, 17, 19, 20, 21],
  "peaks": [2, 3, 4, 18]
}
```

Here all three advance schedules overlap one realized peak at 18:00 UTC. Hindsight lets the oracle avoid it. The four peak hours come from the entire day, even if the job can only run in the evening. Equal observed loads favor earlier hours.

## Interpret the optimization

The `risk` policy minimizes the sum of the selected hourly probabilities. By linearity of expectation, that sum estimates the expected number of overlaps, even when adjacent hours are correlated. The `forecast` policy minimizes the sum of forecast demand over the same feasible schedules. The `earliest` policy starts immediately and runs continuously. Only `oracle` and `peaks` depend on observed demand. The oracle minimizes the count of realized overlaps and provides a hindsight lower bound.

The optimizer records the current hour, remaining runtime, remaining block starts and whether the previous hour ran. It compares running with idling whenever both are feasible. Running wins an equal-cost tie, yielding the lexicographically earliest list of hours. Costs use a common integer scale derived from the parsed numbers' decimal representations. A large-integer fallback protects equality for high-precision inputs. With window length *W*, runtime *H* and block cap *B*, memoization uses at most O(*WHB*) time and space. If the block cap cannot bind, sorting the available hours is sufficient.

## Use the engine directly

Import `web/engine.mjs` in Node or the browser. The module exports `schedule(risk, job)` and `optimize(costs, job)`, which each return the selected hour indices. The latter accepts any 24 finite costs, including negative values. The function `plan(day, job)` returns the replay response. The function `evaluate(days, job)` accepts an array of independent days and returns the number of days as `count` plus total realized overlap counts under each policy. Divide each total by `count` for the mean per day when the array is nonempty.

## Handle errors

Failures return a JSON object with an `error` string. For example, a runtime exceeding the permitted window returns HTTP 400 with `{"error":"job.hours must fit between release and the exclusive deadline"}`.

| HTTP status | Meaning |
| --- | --- |
| 400 | Malformed JSON, invalid input, infeasible job or invalid URL encoding |
| 404 | Unknown endpoint or unavailable file |
| 405 | Unsupported method. The `Allow` header lists valid methods. |
| 413 | Body larger than 16 KiB |
| 415 | Missing or unsupported content type |
| 500 | Unexpected server error |

Run `node --test tests/engine.test.mjs tests/api.test.mjs` to check the solver against exhaustive searches and exercise a temporary loopback server.
