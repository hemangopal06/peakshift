# Data and evaluation report

[Protocol fixed before fitting](protocol.md) · [Model metrics](../web/data/metrics.json) · [Decision benchmark](benchmark.json) · [Source ledger](../web/data/manifest.json)

## Evidence and limitations

The [EIA-930 release notes and methodology](https://www.eia.gov/electricity/930-content/about.html) describe regional forecasts and demand, reporting delays and adjustments. The public day-ahead series can become available during the operating day. Files can also be revised. This experiment gives every predictive policy the same archived forecast curve. The UTC day may span different local operating dates. No claim of historical midnight availability is justified.

The [U.S. Department of Energy’s demand flexibility overview](https://www.energy.gov/cmei/femp/federal-demand-flexibility) and [Google’s demand response pilot](https://cloud.google.com/blog/products/infrastructure/using-demand-response-to-reduce-data-center-power-consumption) motivate shifting flexible work. The four-highest-hours outcome is a research proxy. It differs from tariff windows, marginal emissions, scarcity prices, interconnection limits and real demand-response event instructions.

### Data contract

Eight EIA-930 half-year balance files cover 2022–25. Keep MISO, PJM, ERCO and CISO. Interpret UTC hour-ending timestamps as the preceding hourly interval, prefer adjusted demand and fall back to raw demand. A valid region-day needs 24 unique starts and both demand values between 1 and 250,000 MW. Duplicate keys stop the build. Missing values invalidate the day. The cohort contains 5,818 days, with 26 excluded. Of the retained hours, 119 have adjusted values that differ from raw or fill a raw gap.

| Stage | Hours | Region-days | Purpose |
|---|---:|---:|---|
| 2022–23 | 69,888 | 2,912 | Fit classifier, rank frequencies and lag diagnostic |
| 2024 | 34,920 | 1,455 | Fit isotonic regression only |
| 2025 | 34,824 | 1,451 | Score probabilities and compare jobs |

Only four hours per day are labeled positive. Earlier hours break ties. Forecast-only features, in export order, are descending zero-based rank, difference from the fourth-highest forecast, previous and next ramps, UTC hour, month, Monday-zero weekday, region index, forecast MW and daily spread. Differences, ramps and spread are scaled by 1,000 divided by the fourth-highest forecast and rounded. The unavailable neighbor at either edge equals the current value. This requires a full forecast vector before scoring.

### Probability quality

A 120-round histogram gradient boosting classifier uses binary log loss, learning rate 0.07, at most 15 leaves per tree, minimum leaf size 70, L2 penalty 2 and no random early-stopping split. A monotone piecewise-linear isotonic map fits held-aside 2024 outcomes and clips beyond its endpoints. See [scikit-learn’s calibration guide](https://scikit-learn.org/stable/modules/calibration.html). Brier loss averages `(p − y)²` across hours. Lower is better. It reflects discrimination and calibration together.

| Predictor | Test Brier |
|---|---:|
| Constant 4/24 | 0.13888889 |
| Training frequency by forecast rank | 0.06741866 |
| Timing-adjusted rank frequency, exploratory | 0.05406873 |
| Raw boosted classifier | 0.05126508 |
| Calibrated classifier | 0.05114261 |

Calibration helped little overall and worsened MISO and ERCO. In the 90–100% bin, mean prediction was 96.6% against 93.0% observed. CISO’s loss was 0.08495 compared with MISO’s 0.03397. December reached 0.09812 versus 0.02527 in August. These slices motivate further diagnosis. They do not establish why performance changed.

## From probability to decision

Every policy uses the same feasible schedules. Immediate start ignores the forecast. Minimum forecast optimizes summed forecast MW. Hindsight minimizes observed overlap directly. Two extra heuristics use training rank frequency or a binary forecast-top-four flag. The primary 16-hour results for these heuristics were 540 and 1,046 collisions. Binary flags tie many low-risk hours and the solver breaks ties early. Total scheduled time was 23,216 hours per policy for this job.

| 16-hour job | Region-days | Peakshift | Min forecast | Immediate | Hindsight |
|---|---:|---:|---:|---:|---:|
| MISO | 365 | 16 | 17 | 621 | 0 |
| PJM | 363 | 38 | 106 | 594 | 0 |
| ERCO | 362 | 36 | 47 | 405 | 0 |
| CISO | 361 | 339 | 370 | 1,023 | 1 |

Peakshift won 125 days, tied 1,312 and lost 14 against minimum forecast. Differences below are Peakshift minus comparator in collision hours per job. Negative favors Peakshift.

| Job | vs. min forecast, mean [95% interval] | vs. timing adjusted, mean [95% interval] |
|---|---:|---:|
| 16-hour | −0.07650 [−0.09682, −0.05785] | −0.00414 [−0.01721, +0.00894] |
| Morning | −0.00827 [−0.01384, −0.00344] | +0.00138 [0, +0.00345] |
| Evening | −0.06134 [−0.07959, −0.04258] | +0.02550 [+0.00968, +0.04124] |

**Timing diagnostic.** After reviewing the initial results, test lags from −2 to +2 on training observations only. For each grid, minimize mean absolute percentage error of forecast at hour t against observed demand at t + lag, with t from 02 through 21. Both PJM and CISO favored +1. Move their forecast one slot later, repeat the first value at the left edge, and keep MISO and ERCO unchanged. Refit the exploratory rank frequencies on shifted training data. The offset is an empirical pattern. It does not prove a timestamp defect. The choice to try this check followed inspection of 2025, so a new prospective holdout is required.

Against this adjusted strategy the primary job won 43 days, tied 1,373 and lost 35. The deployable choice for a pilot would be to run the simple timing baseline alongside the model in shadow mode. Prioritize validating arrival times, seasonality and failure costs before selecting either.

**Uncertainty.** For 5,000 draws, seed 42, sample circular seven-calendar-day blocks with replacement until 365 days are collected. Include all available regions on each sampled date. Divide summed within-job differences by sampled region-day count. Report percentile endpoints. Blocking retains local dependence and groups simultaneous regional shocks. One year limits seasonal inference and dependence beyond a week can remain. The intervals do not include retraining uncertainty, lag selection, data revisions or correction for multiple comparisons.

**Runtime.** The saved run on Node 26.13.1 and an Intel Core Ultra 9 285H timed 10,000 sequential MISO model predictions plus four-policy plans after 1,000 warm-ups. Median was 0.340 ms, p95 0.552 ms and p99 0.879 ms. This excludes the exploratory timing policy, HTTP, file loading, UI and training. Re-run `node scripts/benchmark.mjs --check`. It checks the decision results and prints fresh machine-dependent timings.

## What would change the conclusion?

Acquire immutable forecast vintages with actual arrival timestamps and compare policies prospectively. Add checkpoint cost, queue contention, job-dependent power traces and location-specific pricing. Estimate effects only after accounting for how moved work changes the grid and other jobs. Keep a negative case in the demo and a later year untouched until the decision rules are frozen.
