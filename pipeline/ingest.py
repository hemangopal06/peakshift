"""EIA-930 extraction and data quality checks."""

from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
import urllib.request
from pathlib import Path

import pandas as pd

BASE = "https://www.eia.gov/electricity/gridmonitor/sixMonthFiles/"
REGIONS = ["MISO", "PJM", "ERCO", "CISO"]
FILES = [
    f"EIA930_BALANCE_{year}_{half}.csv"
    for year in range(2022, 2026)
    for half in ("Jan_Jun", "Jul_Dec")
]
COLUMNS = [
    "Balancing Authority",
    "UTC Time at End of Hour",
    "Demand Forecast (MW)",
    "Demand (MW)",
    "Demand (MW) (Adjusted)",
]


def download(path: Path):
    tmp = path.with_suffix(".part")
    with (
        urllib.request.urlopen(BASE + path.name, timeout=90) as source,
        tmp.open("wb") as target,
    ):
        shutil.copyfileobj(source, target)
    tmp.replace(path)


def clean(raw):
    data = raw[raw["Balancing Authority"].isin(REGIONS)][COLUMNS].copy()
    data.columns = ["region", "ts", "forecast", "raw", "adjusted"]
    data["ts"] = pd.to_datetime(
        data.ts, format="%m/%d/%Y %I:%M:%S %p", utc=True
    ) - pd.Timedelta(hours=1)
    if not data.ts.dt.floor("h").equals(data.ts):
        raise ValueError("Expected hour boundaries")
    for field in ("forecast", "raw", "adjusted"):
        data[field] = pd.to_numeric(
            data[field].astype(str).str.replace(",", "", regex=False), errors="coerce"
        )
    data["actual"] = data.adjusted.fillna(data.raw)
    data["changed"] = (data.actual != data.raw).astype(int)
    return data[["region", "ts", "forecast", "actual", "changed"]]


def complete_days(data):
    data = (
        data[data.ts.dt.year.between(2022, 2025)].sort_values(["region", "ts"]).copy()
    )
    if data.duplicated(["region", "ts"]).any():
        raise ValueError("Duplicate region/timestamp")
    data["day"] = data.ts.dt.strftime("%Y-%m-%d")
    data["hour"] = data.ts.dt.hour
    data["valid"] = data.forecast.between(1, 250000) & data.actual.between(1, 250000)
    ok = data.groupby(["region", "day"]).valid.transform("sum") == 24
    return data[ok].drop(columns=["ts", "valid"])


def ingest(folder: Path):
    folder.mkdir(exist_ok=True, parents=True)
    meta, tables = [], []
    for name in FILES:
        path = folder / name
        if not path.exists():
            download(path)
        with path.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        raw = pd.read_csv(path, usecols=COLUMNS, dtype=str, encoding="latin1")
        data = clean(raw)
        tables.append(data)
        meta.append(
            {"file": name, "sha256": digest, "rows": len(raw), "selected": len(data)}
        )
    valid = complete_days(pd.concat(tables, ignore_index=True))
    expected = pd.MultiIndex.from_product(
        [REGIONS, pd.date_range("2022-01-01", "2025-12-31").strftime("%Y-%m-%d")]
    )
    excluded = expected.difference(
        pd.MultiIndex.from_frame(valid[["region", "day"]])
    ).to_list()
    if len(excluded) > 100:
        raise ValueError(
            f"Too many missing days ({len(excluded)}). Inspect raw schema and availability"
        )
    report = {
        "base": BASE,
        "sources": meta,
        "hours": len(valid),
        "adjusted_changes": int(valid.changed.sum()),
        "excluded": excluded,
    }
    store_database(folder, valid, report)
    return report


def store_database(folder, valid, report):
    temp = folder / "grid.tmp"
    temp.unlink(missing_ok=True)
    with sqlite3.connect(temp) as db:
        db.execute("""CREATE TABLE loads (
        region TEXT NOT NULL, day TEXT NOT NULL, hour INTEGER NOT NULL CHECK(hour BETWEEN 0 AND 23),
        forecast REAL NOT NULL CHECK(forecast>0), actual REAL NOT NULL CHECK(actual>0),
        changed INTEGER NOT NULL, PRIMARY KEY(region,day,hour)) WITHOUT ROWID""")
        valid.to_sql("loads", db, if_exists="append", index=False, chunksize=5000)
    db.close()
    temp.replace(folder / "grid.db")
    (folder / "manifest.json").write_text(json.dumps(report, indent=2) + "\n")
    return report
