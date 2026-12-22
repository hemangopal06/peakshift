# Design and operations

## Boundary

Peakshift answers a narrow question for a researcher or batch-platform engineer. Given a 24-hour regional demand forecast and a job with known duration and interruption limits, which hours minimize estimated exposure to the four busiest hours? [Live](live.md) uses tomorrow in Central Time. Replay, custom input and the API use UTC. This is a simulation and planning tool. It has no facility sensors, access to a compute cluster, power-flow model or control connection.

### System architecture

```mermaid
flowchart LR
  subgraph Offline
    A[Eight EIA balance files] --> B[Python validation]
    B --> C[(SQLite loads)]
    D[Checksummed snapshot] --> C
    C --> E[Training and calibration]
    E --> F[JSON trees and knots]
    E --> G[2025 replay and reports]
  end
  subgraph Static browser
    H[Local forecast entry] --> I[Tree inference]
    I --> J[Exact planner]
    J --> K[Schedule and CSV]
    L[Replay worker] --> M[Comparison and loss explorer]
  end
  F --> I
  G --> L
  G --> J
  subgraph Optional API
    N[HTTP JSON] --> O[Node input checks]
    O --> P[Same inference and engine modules]
  end
  F --> P
```

The GitHub Pages build publishes only `web/`. Replay JSON includes observed demand because the user can evaluate historical choices. The custom input path sends no forecast request. The Node API serves integrations separately and stores no job state.

### Information flow

```mermaid
flowchart TD
  U[Forecast and calendar] --> X[10 features per hour]
  X --> C[120 trees and sigmoid]
  C --> D[Isotonic map and 6-place rounding]
  D --> R[24 risk scores]
  R --> S[Minimize score under constraints]
  U --> B[Minimize forecast demand]
  A[Actual demand] --> T[Four highest hours]
  T --> Y[Score selected hours]
  S --> Y
  B --> Y
  T --> O[Hindsight optimizer]
  O --> Y
  Y --> Z[Daily collisions and paired evaluation]
```

Actual values determine training labels, calibration labels, historical scores and the hindsight benchmark. They never enter the live forecast feature vector. Offline and browser code implement the same feature contract. Cross-runtime tests catch drift in clipping, rank ties, date handling and rounding.

## Why these components

| Decision | Reason | Cost and next alternative |
|---|---|---|
| pandas plus SQLite | Eight CSVs with changing column sets. Named-column projection, explicit types and SQL constraints make audit queries straightforward. | The loader reads each file into memory. At multi-year national scale, partition by region/month, ingest in chunks and query Parquet. |
| Pooled histogram gradient boosting | Nonlinear interactions between rank, ramp, region and calendar on a moderate tabular sample. | Tree splits are harder to inspect than a frequency table. Keep that comparison. Region IDs use a fixed ordinal encoding that can influence splits. |
| Separate isotonic calibration | Flexible monotone correction with 34,920 later rows. | Ties and extreme probabilities can increase. Recheck every slice before recalibrating. |
| A portable JSON model | Custom inputs stay local, and clients need no Python process. Arrays contain data only. | The exporter reads private scikit-learn fields. Pin dependencies and require full parity before upgrades. |
| Native JS modules, SVG and a worker | One optimizer for browser, CLI and API. A worker isolates full-year computation. No external CDN or runtime packages. | The browser loads four small historical datasets. For large deployments, paginate dates, cache by model version and move batch analytics to a queue. |
| Stateless Node HTTP | A small integration boundary without user accounts or persistent input storage. | Rate limits, TLS and authentication belong at an ingress before external exposure. No public compute API is deployed here. |

## How scheduling works

Use hour indices 0–23, release inclusive and deadline exclusive. Each slot consumes one unit of work. A block is a maximal consecutive run. Pauses are free. The objective is the sum of the selected hourly costs. For true conditional peak probabilities this sum equals the expected collision count by linearity, including when outcomes are correlated. The fitted probabilities are estimated separately and can sum to something other than four. Treat their sum as a comparative risk score.

Let `V(t, n, k, a)` be minimum remaining cost at hour t with n hours required, k unused starts and previous slot activity a. Zero work costs zero. Starting a run consumes one start, continuing consumes none. When admissible, compare

```text
run   = cost[t] + V(t+1, n-1, k-(1-a), 1)
idle  =           V(t+1, n,   k,       0)
```

Idling requires enough remaining time and at least one start for future work. The solver reaches only feasible suffixes. The two actions partition every feasible schedule and their suffixes obey the same constraints, so backward induction establishes optimality. Equal costs favor running now, which produces the lexicographically earliest solution. With W available slots, H runtime and K blocks, time and memo storage are O(W H K) for fixed precision. If K ≥ min(H, W−H+1), every subset fits and sorting suffices. Decimal weights are scaled to safe integers with a BigInt fallback.

**A useful counterexample.** With three required consecutive hours and costs [0, 1, 9, 2, 2, 2], the three cheapest individual slots violate contiguity. The consecutive sums are 10, 12, 13 and 6. The last interval wins. In the primary job, CISO on April 28 shows why even hindsight can hit a peak. The four nonpeak runs have 4, 10, 1 and 5 hours. The two longest contain only 15 of the required 16.

## What changed during review

1. A rigid top-four target does not make separately fitted probabilities sum to four. The interface now separates risk scores from observed hours.
2. Replaying the complete day can freeze interaction on slower devices. The worker can be terminated when a setting changes. Region and comparison filters persist across job changes.
3. The initial model comparison left open a timing artifact. A training-only lag search narrowed the apparent advantage. [Evaluation details](evaluation.md) include the unfavorable cases.
4. Original archives can change. The compact normalized snapshot and checksum let someone retrain while preserving the source URLs, checksums and exclusion ledger.

## Scaling and failure behavior

The Node process is stateless. Requests use one day and a 16 KiB body limit. The service checks content type, field ranges and UTF-8, validates resolved static paths, emits generic unexpected errors and sets CSP, referrer and MIME protections. Optional request logging emits status and duration only. These server headers do not configure GitHub Pages. Only trusted, versioned files belong in the static artifact. Monitor availability with `GET /api/health` and run a known forecast as a synthetic check for deeper health.

A future service should collect latency histograms, invalid payload counts and resource saturation. Track missing forecast hours, forecast vintage, lag stability, calibration by region, Brier loss, collisions and regret against both baselines. The current reports are offline. Current CI checks frozen outputs. There is no continuous telemetry or automatic model promotion.

For multiple jobs sharing capacity, independent per-job minima can collide. Use binary start/run variables, per-hour resource caps and a solver for the joint problem. Measure restart cost and failure risk before treating checkpointing as free. A schedule that materially changes load would also invalidate fixed-outcome replay.
