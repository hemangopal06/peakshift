"""Train a second ensemble with features and peak labels on local civil days."""

import json
from pathlib import Path

import pandas as pd
from threadpoolctl import threadpool_limits

from .build import train_rows

ZONES = {
    "MISO": "America/Chicago",
    "ERCO": "America/Chicago",
    "PJM": "America/New_York",
    "CISO": "America/Los_Angeles",
}


def local_days(rows):
    parts = []
    for region, zone in ZONES.items():
        part = rows.loc[rows.region == region].copy()
        starts = pd.to_datetime(part.day, utc=True) + pd.to_timedelta(
            part.hour, unit="h"
        )
        clock = starts.dt.tz_convert(zone)
        part["hour"] = clock.dt.hour
        part["day"] = clock.dt.strftime("%Y-%m-%d")
        groups = part.groupby("day").hour
        parts.append(
            part[(groups.transform("size") == 24) & (groups.transform("nunique") == 24)]
        )
    return pd.concat(parts).sort_values(["region", "day", "hour"])


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        data = train_rows(local_days(pd.read_csv("snapshot/hourly.csv.gz")))
    Path("web/data/live-model.json").write_text(
        json.dumps(data["model"], allow_nan=False, separators=(",", ":")) + "\n"
    )
    print(data["metrics"]["all"])
    print(data["metrics"]["regions"])
