# Peakshift

**When should a flexible computing job run?** Choose its runtime, deadline and restart limit. Peakshift estimates the risk that each hour falls in the grid’s four highest-demand hours, finds the lowest-scoring feasible schedule and compares it with real outcomes.

[Open the interactive planner](https://hemangopal06.github.io/peakshift/) · [Replay 2025](https://hemangopal06.github.io/peakshift/#backtest) · [Inspect the model](https://hemangopal06.github.io/peakshift/#model) · [API](docs/api.md) · [Evaluation plan](docs/protocol.md)

## Plan a job for tomorrow

[**Open Live mode**](https://hemangopal06.github.io/peakshift/#live) and choose Midwest (MISO) or Texas (ERCOT). Confirm the date and last check, then set a runtime, earliest start and deadline in **Central Time**. Choose **1 · Continuous** if the job cannot pause. Import **Save calendar (.ics)** into your calendar or export hourly CSV. A calendar file records planned times. You still need to start or schedule the process yourself.

![Live forecast from MISO showing a December 23, 2026 plan in Central Time](docs/live.png)

The [hourly feed](docs/live.md) uses regional electricity demand. Cost, emissions, facility load and operator alerts are outside the objective. Live predictions use a separate local-day model. Results below cover historical UTC replay only.

[Watch the 52-second walkthrough](https://github.com/hemangopal06/peakshift/releases/download/v1.0.0/Peakshift-demo.mp4) · [System and data-flow diagrams](docs/architecture.md) · [Evaluation report](docs/evaluation.md) · [Deployment and maintenance](docs/operations.md)

## The result that changed the interpretation

In a replay of **1,451 region-days**, a 16-hour job scheduled using peak probabilities overlapped **429** peak hours. Minimizing the operator’s forecast demand produced **540**. That looks like a 20.6% reduction. A follow-up timing check brought the simple comparator down to **435**. The difference between 429 and 435 is inconclusive. The simpler adjusted policy had fewer collisions for both shorter jobs.

| One job per eligible day | Immediate start | Min forecast | Timing adjusted¹ | Peakshift | Hindsight lower bound |
|---|---:|---:|---:|---:|---:|
| 16 hours, two blocks, 00–24 UTC | 2,643 | 540 | 435 | **429** | 1 |
| 8 hours, continuous, 00–12 UTC | 1,938 | 363 | **349** | 351 | 346 |
| 5 hours, two blocks, 16–24 UTC | 1,164 | 917 | **791** | 828 | 530 |

¹ Exploratory comparison added after the first evaluation. A lag selected on 2022–23 data moves the forecast one hour later in PJM and CISO. No shift was selected in MISO or ERCO. The primary difference against that comparator was −0.0041 hour per job, with a paired 95% block bootstrap interval of −0.0172 to +0.0089. [Recorded results](docs/benchmark.json) include wins, losses, ties and uncertainty.

These are simulated overlaps with each region’s four busiest UTC hours. An archived forecast can be revised or released too late for a real scheduling decision. The replay cannot establish savings in money, energy, emissions or physical grid demand.

## Try it in a minute

![Peakshift planner showing two run windows around the MISO morning peak](docs/planner.png)

1. Open the [planner](https://hemangopal06.github.io/peakshift/). On January 15, 2025 in MISO, two run windows skip all four peak hours. Hover to inspect the chart. Click or tap an hour to pin it. Switch to **Peak risk**, then scroll down to see that hour across all five schedules. With the chart focused, use the arrow keys to move, Enter to pin and Escape to clear. Animations respect the system’s reduced-motion setting.
2. Open **Backtest**. Pick a loss on March 28 in MISO. The model chose 18:00 over 12:00 and hit a peak. Try the evening preset and check how the baselines change.
3. Select **Use my forecast** in the planner. Paste 24 comma-separated regional forecasts in whole MW or load the example. The browser computes locally and exports hourly CSV. It never submits or dispatches a job.

![Backtest showing policy totals and inspectable failure cases](docs/backtest.png)

## Run locally

Node 26 is the tested runtime. The UI and HTTP service need no package install, cloud account or API key.

```sh
git clone https://github.com/hemangopal06/peakshift.git
cd peakshift
node server.mjs
```

Visit [localhost](http://127.0.0.1:8080/). GitHub Pages hosts the static UI only. The [JSON API](docs/api.md) runs on the Node server.

```sh
node --test
node scripts/benchmark.mjs --check
```

## Retrain and check the browser

Use a fresh Python 3.14 virtual environment. Activate it with `.venv\Scripts\Activate.ps1` in PowerShell or `source .venv/bin/activate` on Unix after creation.

```sh
python -m venv .venv
# Activate the environment here.
python -m pip install -r requirements-dev.txt
python -m pipeline.snapshot restore
python -m pipeline.build --reuse-db
python -m pipeline.live_model
python -m pytest -q
node --test
node scripts/benchmark.mjs --check
python -m playwright install chromium
python tests/browser.py
```

The compact snapshot contains 139,632 validated hours, including the training period. Python tests retrain, and JavaScript tests compare every published holdout probability against the portable model. On a system with Chrome installed, `python tests/browser.py --channel chrome` skips the Chromium download.

## Inside the system

- [Data pipeline](pipeline/ingest.py) converts EIA hour-ending timestamps to UTC interval starts, enforces unique region-hours in SQLite and rejects incomplete days.
- [Training](pipeline/build.py) fits histogram gradient boosting, calibrates on a separate year and exports tree nodes and interpolation knots as JSON. [Runtime inference](web/model.mjs) needs only the region, date and 24 forecast values.
- [Optimizer](web/engine.mjs) uses dynamic programming with exact decimal cost comparisons and deterministic ties. The [worker](web/replay.mjs) keeps full-year comparisons off the UI thread.
- [Model metrics](web/data/metrics.json), [source manifest](web/data/manifest.json), [mobile view](docs/mobile.png) and [automated checks](.github/workflows/verify.yml) make the claims inspectable.

## Data and credits

Source: [U.S. Energy Information Administration, Form EIA-930](https://www.eia.gov/electricity/930-content/about.html), 2022–2025 balance files retrieved December 22, 2026. [Reuse policy](https://www.eia.gov/about/copyrights_reuse.php). Derived data and analysis are independent. Local Manrope and IBM Plex Sans files carry their own licenses under `web/fonts`.

This is an AI-assisted portfolio project. The benchmark uses real historical data and hypothetical jobs. No utility or customer deployment is implied.
