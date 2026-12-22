# Live scheduling

[Open Live](https://hemangopal06.github.io/peakshift/#live) and choose the grid that supplies the computer running the job. MISO covers multiple time zones. Both options display **America/Chicago**, regardless of the browser clock zone. The device clock still needs to be accurate. Other grids remain available for UTC replay and custom input.

## Reading a plan

All windows include the start and exclude the end. 24:00 means the following midnight. Select a single block for a command that cannot checkpoint. More blocks allow pauses and assume zero restart overhead. The 16-hour preset is an example. The chart shows demand in GW. Peak risk estimates whether each hour will be one of the day's four busiest, and the score sums estimates for scheduled hours. A low score does not guarantee a lower bill or zero overlap.

Calendar export writes one event per contiguous block with explicit UTC start and end instants. Calendar apps can display these in your own time zone. The CSV contains all 24 hours with local hour, UTC start, forecast MW, probability, job constraints, source metadata and a 0/1 run flag. Both downloads are snapshots. Recheck the plan before starting. Remove obsolete events if you import a revised plan. Peakshift never dispatches commands.

## Forecast flow

```mermaid
flowchart LR
    M[MISO Look Ahead CSV] --> P[Hourly Python collector]
    E[ERCOT supply and demand JSON] --> P
    P --> V[Check publication and interval starts]
    V --> D[Central civil days by grid]
    D --> G[forecast-data branch]
    G --> B[Browser freshness and date checks]
    H[Frozen EIA archive] --> L[Local-day model]
    L --> I[Peak inference]
    B --> I
    I --> S[Constrained optimizer]
    S --> C[Calendar or CSV]
```

- [MISO Look Ahead by Region guide](https://docs.misoenergy.org/marketreports/Look%20Ahead%20by%20Region_Look%20Ahead%20Report%20Readers%20Guide.pdf) and [example daily report](https://docs.misoenergy.org/marketreports/20261222_sr_la_rg.csv). The importer reads the system MISO row and the MTLF columns, converts GW to MW, and subtracts one hour from hour ending in fixed EST (UTC−05). A winter Central day crosses report columns. Yesterday's publication is accepted while today's is unavailable. The site displays the publication date.
- [ERCOT supply and demand](https://www.ercot.com/gridmktinfo/dashboards/supplyanddemand) and [dashboard JSON](https://www.ercot.com/api/1/services/read/dashboards/supply-demand.json). The collector checks the offset timestamp against the epoch and takes the hour before it. It uses forecasted demand in MW. The dashboard update is distinct from a forecast issue time.

The [workflow](../.github/workflows/forecasts.yml) is scheduled for minute 17 each hour. Its push and manual triggers also support verification and recovery. It writes the next three complete dates when available to [latest.json](https://raw.githubusercontent.com/hemangopal06/peakshift/forecast-data/latest.json). Only the public operator data goes to this branch. The user’s job stays in the browser. GitHub receives a normal file request when Live opens, every 15 minutes while visible, and on Refresh. Refresh rereads the published file. Queueing and CDN caching may delay updates.

## Failure handling and maintenance

Each region keeps its original timestamp if collection fails. The workflow flags failures after publishing any healthy region. The client checks timestamps before export and periodically while visible. Checks older than six hours, invalid MW, missing coverage and misaligned midnight block a plan. ERCOT dashboard updates must be within two hours at collection and six hours at use. Spring and fall time changes can produce 23 or 25 hours. The planner declines those days to avoid assigning a nonexistent or ambiguous slot. There is no automatic substitution of a replay date.

1. Check [workflow history](https://github.com/hemangopal06/peakshift/actions/workflows/forecasts.yml) for delayed or disabled runs and compare the selected region's `checkedAt` with `source`. Rerun with **Run workflow** on main or `gh workflow run forecasts.yml --ref main`.
2. Run `python -m pipeline.live latest.json` in a scratch checkout to inspect the current operator response. Use Python 3.14 with time zone data installed. The script writes the supplied file and exits nonzero on partial failure. Inspect units, timestamps and column names before changing a parser. Run `python -m pytest -q`, `node --test` and `python tests/browser.py`. The deterministic browser suite uses a fixture and advances the clock to test refresh.
3. Forks need a branch named `forecast-data` seeded with a validated `latest.json`. Update the repository guard, the URL in `web/live.mjs` and the matching CSP in `server.mjs`. Restrict write access and review workflow changes. No operator API keys are needed.

## Evaluation boundary

`python -m pipeline.live_model` rebuilds the local model from `snapshot/hourly.csv.gz`. The code converts each interval to the configured regional clock, excludes incomplete or repeated hours and rebuilds daily ranks and labels. It reuses the historical feature definitions, 2022–23 training, 2024 calibration and 2025 holdout. On 34,512 historical local-day hours across four regions, the calibrated Brier score was 0.0479024. The rank baseline was 0.06456627. The live feeds have different publication times and can change. These historical results do not establish accuracy on future operator snapshots. A prospective evaluation would freeze a decision time and score each issued plan against later observations.
