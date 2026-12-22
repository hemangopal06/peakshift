"""Train, calibrate, backtest and export a portable, data-only ensemble."""

import argparse
import json
import sqlite3
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.isotonic import IsotonicRegression
from threadpoolctl import threadpool_limits

from .ingest import REGIONS, ingest


def ranks(values):
    # Stable sort implements the earlier-hour tie break.
    return (-values).argsort(axis=1, kind="stable").argsort(axis=1)


def features(forecasts, dates, regions):
    order = ranks(forecasts)
    fourth = np.sort(forecasts, axis=1)[:, -4, None]
    prev = np.pad(forecasts, ((0, 0), (1, 0)), mode="edge")[:, :24]
    after = np.pad(forecasts, ((0, 0), (0, 1)), mode="edge")[:, 1:]

    # Round ratios before learning to prevent cross-runtime split ambiguity.
    def permille(diff):
        return np.floor(1000 * diff / fourth + 0.5)

    return np.column_stack(
        [
            v.ravel()
            for v in np.broadcast_arrays(
                order,
                permille(forecasts - fourth),
                permille(forecasts - prev),
                permille(after - forecasts),
                np.arange(24),
                np.array(dates.month)[:, None],
                np.array(dates.day_of_week)[:, None],
                np.array([REGIONS.index(r) for r in regions])[:, None],
                forecasts,
                permille(
                    forecasts.max(axis=1, keepdims=True)
                    - forecasts.min(axis=1, keepdims=True)
                ),
            )
        ]
    )


def export(model, iso):
    # Isolate access to scikit-learn internals here. Tests check every held-out score.
    trees = []
    for (predictor,) in model._predictors:
        nodes = []
        for n in predictor.nodes:
            if n["is_leaf"]:
                nodes.append([float(n["value"])])
            else:
                nodes.append(
                    [
                        int(n["feature_idx"]),
                        float(n["num_threshold"]),
                        int(n["left"]),
                        int(n["right"]),
                    ]
                )
        trees.append(nodes)
    return {
        "version": 1,
        "regions": REGIONS,
        "bias": model._baseline_prediction.item(),
        "trees": trees,
        "x": iso.X_thresholds_.tolist(),
        "y": iso.y_thresholds_.tolist(),
    }


def evaluate(y, scores, regions, dates):
    def report(mask):
        return {
            "hours": int(mask.sum()),
            **{
                k: round(float(np.mean((v[mask] - y[mask]) ** 2)), 8)
                for k, v in scores.items()
            },
        }

    p = scores["risk"]
    calibration = []
    for i in range(10):
        m = np.minimum((p * 10).astype(int), 9) == i
        if m.any():
            calibration.append(
                {
                    "bin": i,
                    "n": int(m.sum()),
                    "predicted": round(float(p[m].mean()), 6),
                    "observed": round(float(y[m].mean()), 6),
                }
            )
    return {
        "all": report(np.ones(len(y), dtype=bool)),
        "regions": {r: report(regions == r) for r in REGIONS},
        "months": {str(i): report(dates.month == i) for i in range(1, 13)},
        "calibration": calibration,
    }


def train(db):
    with sqlite3.connect(db) as conn:
        rows = pd.read_sql_query("SELECT * FROM loads ORDER BY region, day, hour", conn)
    return train_rows(rows)


def train_rows(rows):
    if not (rows.groupby(["region", "day"]).size() == 24).all():
        raise ValueError("Expected 24 rows per day")
    regions = rows.region.to_numpy()
    dates = pd.DatetimeIndex(rows.day)
    forecast = rows.forecast.to_numpy().reshape(-1, 24)
    actual = rows.actual.to_numpy().reshape(-1, 24)
    X = features(forecast, dates[::24], regions[::24])
    y = (ranks(actual) < 4).astype(int).ravel()
    fit, cal, test = dates.year <= 2023, dates.year == 2024, dates.year == 2025
    model = HistGradientBoostingClassifier(
        max_iter=120,
        max_leaf_nodes=15,
        learning_rate=0.07,
        l2_regularization=2,
        min_samples_leaf=70,
        early_stopping=False,
        random_state=42,
    )
    model.fit(X[fit], y[fit])
    iso = IsotonicRegression(out_of_bounds="clip")
    iso.fit(model.predict_proba(X[cal])[:, 1], y[cal])
    p = model.predict_proba(X[test])[:, 1]
    risk = iso.predict(p).round(6)
    rank = X[:, 0].astype(int)
    freq = np.bincount(rank[fit], weights=y[fit]) / np.bincount(rank[fit])
    scores = {
        "constant": np.full_like(p, 1 / 6),
        "rank": freq[rank[test]],
        "raw": p,
        "risk": risk,
    }
    metrics = evaluate(y[test], scores, regions[test], dates[test])
    metrics["rankProbability"] = freq.round(6).tolist()
    # Post-hoc diagnostic. Fit lags only on the two training years.
    metrics["timing"] = {}
    shifted = np.empty_like(forecast)
    for region in REGIONS:
        mask = fit[::24] & (regions[::24] == region)
        errors = {
            lag: float(
                np.mean(
                    np.abs(forecast[mask, 2:22] / actual[mask, 2 + lag : 22 + lag] - 1)
                )
            )
            for lag in range(-2, 3)
        }
        metrics["timing"][region] = {"lag": min(errors, key=errors.get), "mape": errors}
        region_mask = regions[::24] == region
        indices = np.clip(np.arange(24) - metrics["timing"][region]["lag"], 0, 23)
        shifted[region_mask] = forecast[region_mask][:, indices]
    adjusted_rank = ranks(shifted).ravel()
    adjusted_freq = np.bincount(adjusted_rank[fit], weights=y[fit]) / np.bincount(
        adjusted_rank[fit]
    )
    metrics["timingRankBrier"] = round(
        float(np.mean((adjusted_freq[adjusted_rank[test]] - y[test]) ** 2)), 8
    )
    metrics["splitHours"] = [int(mask.sum()) for mask in (fit, cal, test)]
    days = {r: {} for r in REGIONS}
    for j, i in enumerate(np.flatnonzero(test[::24])):
        days[regions[i * 24]][str(dates[i * 24].date())] = {
            "forecast": forecast[i].tolist(),
            "actual": actual[i].tolist(),
            "risk": risk[24 * j : 24 * j + 24].tolist(),
        }
    return {**days, "metrics": metrics, "model": export(model, iso)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--raw", type=Path, default=Path("raw"))
    parser.add_argument("--out", type=Path, default=Path("web/data"))
    parser.add_argument("--reuse-db", action="store_true")
    args = parser.parse_args()
    manifest = (
        json.loads((args.raw / "manifest.json").read_text())
        if args.reuse_db
        else ingest(args.raw)
    )
    with threadpool_limits(limits=1):
        data = train(args.raw / "grid.db")
    args.out.mkdir(parents=True, exist_ok=True)
    for key, obj in {**data, "manifest": manifest}.items():
        pretty = key in ("manifest", "metrics")
        (args.out / f"{key}.json").write_text(
            json.dumps(
                obj,
                allow_nan=False,
                indent=2 if pretty else None,
                separators=None if pretty else (",", ":"),
            )
            + "\n",
            encoding="utf-8",
        )
    print(json.dumps(data["metrics"]["all"]))


if __name__ == "__main__":
    main()
