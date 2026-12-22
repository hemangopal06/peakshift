# Reproduce, maintain and deploy

Run commands from the repository root. The shortest path to a working system is `node server.mjs` followed by [the local planner](http://127.0.0.1:8080/). Serving the directory over HTTP is required for modules, data and workers. The Node path uses only built-ins. No database or secrets are needed at inference time.

## Test matrix

| Check | Command | What it establishes |
|---|---|---|
| Runtime | `node --test` | HTTP contracts, live freshness, calendar intervals, numeric edge cases, 1,658 exhaustive-search comparisons and all 34,824 replay scores |
| Decision replay | `node scripts/benchmark.mjs --check` | Reconstructs policy totals, paired intervals and both exploratory heuristics across three jobs |
| Data and fitting | `python -m pytest -q` | Operator parsing, partial outages, invalid or repeated hours, stable ties, feature boundaries, both model builds and snapshot reconciliation |
| Browser | `python tests/browser.py` | Runs a temporary local server. Checks result, controls, both exports, custom forecast and validation, date gaps, backtest, loss inspection, model report and four widths |
| Formatting | `ruff check pipeline tests` | Python static checks |
| Deployed smoke test | `python tests/browser.py --url https://hemangopal06.github.io/peakshift/` | Exercises the real static deployment without uploading inputs |

Use the [Python setup](../README.md#retrain-and-check-the-browser) first. The browser test accepts `--channel chrome` for installed Chrome or uses Playwright’s Chromium by default. Add `--capture` to regenerate README images locally. Test data and captured examples are public grid measurements. Recheck screenshots after changes. `--save` on the benchmark replaces the reference, so review results before committing changes. Timings are machine-specific and excluded from comparisons.

## Replication paths

1. **Frozen inputs.** `python -m pipeline.snapshot restore` checks `snapshot/hourly.csv.gz` against `snapshot/source.json` and rebuilds `raw/grid.db` and `raw/manifest.json`. Then `python -m pipeline.build --reuse-db` fits from that database. Output is written to `web/data` by default. Choose `--out raw/candidate` to keep the current app unchanged while investigating.
2. **Fresh archive retrieval.** `python -m pipeline.build --raw raw/recheck --out raw/recheck/candidate` requests the eight EIA files when absent and caches them. Use a fresh directory for fresh downloads. Compare source hashes and excluded dates with the ledger before interpreting changes. The 2022–25 files total about 354 MB. Allow extra space for intermediates.
3. **New release.** Preserve the prior commit. Review changed data and protocol before running `python -m pipeline.snapshot freeze --raw raw/recheck --snapshot raw/candidate-snapshot`. Review the snapshot, model, metrics and per-grid JSON as a unit. Never mix model versions. Rebuild and verify in a separate checkout first. Training and snapshot creation assume a single writer. Do not run them against actively served files.
4. **New years.** This is a versioned experiment. Adding a year requires extending the file list, date checks, split masks, calendar length in the bootstrap, UI date limits, labels and fixture expectations. Add tests for leap years and preserve a later unseen test set. Do not quietly overwrite the 2025 comparison.

### Example data checks

```sql
SELECT region, substr(day, 1, 4) AS yr, count(*) AS hours,
       count(DISTINCT day) AS days, sum(changed) AS adjusted_hours
FROM loads GROUP BY region, yr ORDER BY region, yr;

SELECT region, day FROM loads GROUP BY region, day
HAVING count(*) != 24 OR min(hour) != 0 OR max(hour) != 23;
```

The second query should return no rows. Exclusions occur before insertion, so use the manifest to identify absent days.

## Release and rollback

For the independent hourly forecast workflow and freshness limits, see [Live operations](live.md). The browser checks intercept the external feed with a controlled fixture. Check the date and the published source separately after deploying.

**Static site.** The included [GitHub Actions workflow](../.github/workflows/verify.yml) runs on pull requests and pushes to main. The upstream main branch publishes only after verification succeeds. A fork must change both repository guards to its own owner/name and enable GitHub Actions as the Pages source. No API runs on Pages. The web assets use relative paths for subdirectory hosting. Other static hosts must serve .mjs as JavaScript and .json as JSON. [GitHub’s Pages guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) explains the deployment environment and permissions.

**Container and API.** The image contains the server and public assets only. Run locally with a loopback mapping.

```sh
docker build -t peakshift-local:1.0 .
docker run --rm --read-only --cap-drop=ALL --security-opt=no-new-privileges -p 127.0.0.1:8080:8080 peakshift-local:1.0
```

Check [health](http://127.0.0.1:8080/api/health) and execute the [forecast example](api.md). Set `LOG_REQUESTS=1` only if duration and status logs are needed. For internet-facing API use, place it behind managed HTTPS, authentication, request quotas and connection limits. Use immutable image references for a controlled release. The Dockerfile follows Node 26 Alpine by tag, so future rebuilds can pull a newer patch. The original release used a local non-root, read-only container. No external API service is operated by this repository.

**Rollback.** Revert the faulty change in a new commit and rerun CI. For a container deployment, redeploy the previous validated digest. A data refresh must restore the matching tree ensemble, calibration, timing metadata, replay data and report together. Restart the Node process after replacing the model.

## Verification record and remaining gaps

- Verified in Windows Chrome and on the public Pages deployment. The browser test passed at 375, 768, 1,024 and 1,440 pixels. Linux CI also ran Chromium. Safari, Firefox, assistive-technology testing and high-concurrency service behavior remain unverified.
- Python 3.14 and Node 26 were used. A fresh Python environment reproduced the holdout scores. No external inference library is required by the browser.
- A point-in-time `pip-audit` check of named Python pins reported no known advisories on December 22, 2026. It used `--no-deps`, so it does not cover every transitive dependency, OS package or container layer. Recheck resolved environments on each release.
- Review covered timestamp alignment, label boundaries, raw input checksums, model/browser parity, infeasible jobs, HTTP input limits, static file boundaries and privacy. This was a code and correctness review, not a third-party security certification.

If browser loading fails, check HTTP status and MIME for `web/data/model.json` and the modules. If forecasts change, compare SQL counts and forecast units, then rank order, feature order, exported thresholds and the isotonic map. If only results change, check the job, UTC date, tie break and baseline before modifying the reference.
