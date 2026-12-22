"""Freeze a normalized database or recreate it from the compact release copy."""

import argparse
import gzip
import hashlib
import json
import sqlite3
from pathlib import Path

import pandas as pd

from .ingest import REGIONS, store_database


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def freeze(folder: Path, snapshot: Path):
    manifest = json.loads((folder / "manifest.json").read_text())
    with sqlite3.connect(folder / "grid.db") as db:
        df = pd.read_sql_query(
            "SELECT region, day, hour, forecast, actual, changed FROM loads ORDER BY region,day,hour",
            db,
        )
    if len(df) != manifest["hours"]:
        raise ValueError("Inconsistent database and source manifest")
    snapshot.mkdir(exist_ok=True, parents=True)
    target = snapshot / "hourly.csv.gz"
    with gzip.GzipFile(filename=str(target), mode="wb", mtime=0) as stream:
        stream.write(df.to_csv(index=False, lineterminator="\n").encode())
    (snapshot / "source.json").write_text(
        json.dumps({"sha256": sha(target), "manifest": manifest}, indent=2) + "\n"
    )


def restore(folder: Path, snapshot: Path):
    source = json.loads((snapshot / "source.json").read_text())
    target = snapshot / "hourly.csv.gz"
    if sha(target) != source["sha256"]:
        raise ValueError("Release snapshot checksum mismatch")
    frame = pd.read_csv(target)
    if set(frame.region) != set(REGIONS) or len(frame) != source["manifest"]["hours"]:
        raise ValueError("Unexpected snapshot shape")
    folder.mkdir(exist_ok=True, parents=True)
    store_database(folder, frame, source["manifest"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["freeze", "restore"])
    parser.add_argument("--raw", type=Path, default=Path("raw"))
    parser.add_argument("--snapshot", type=Path, default=Path("snapshot"))
    args = parser.parse_args()
    (restore if args.command == "restore" else freeze)(args.raw, args.snapshot)
