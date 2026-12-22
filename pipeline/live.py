"""Collect operator demand forecasts. Run hourly, independently of model builds."""

import argparse
import csv
import io
import json
import re
import sys
import urllib.request
from datetime import UTC, datetime, timedelta, timezone
from http.client import HTTPException
from pathlib import Path
from zoneinfo import ZoneInfo

CT = ZoneInfo("America/Chicago")
EST = timezone(timedelta(hours=-5))  # MISO uses fixed EST year-round.
HOUR = timedelta(hours=1)
DAY = timedelta(days=1)
ERCOT = "https://www.ercot.com/api/1/services/read/dashboards/supply-demand.json"
MISO = "https://docs.misoenergy.org/marketreports/{}_sr_la_rg.csv"
FEED_ERRORS = (
    OSError,
    HTTPException,
    csv.Error,
    ValueError,
    TypeError,
    LookupError,
    StopIteration,
    OverflowError,
)


def read(url):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Peakshift/1.0 (+https://github.com/hemangopal06/peakshift)"
        },
    )
    with urllib.request.urlopen(req, timeout=25) as response:
        body = response.read(2_000_001)
    if len(body) > 2_000_000:
        raise ValueError("Oversized report")
    return body.decode("utf-8-sig")


def iso(t):
    return t.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def insert(series, start, mw):
    if start.minute or start.second or start.microsecond or start in series:
        raise ValueError("Duplicate or misaligned hour")
    if type(mw) is not int or not 1 <= mw <= 250000:
        raise ValueError("Invalid MW")
    series[start] = mw


def parse_miso(text, publication):
    rows = csv.reader(io.StringIO(text))
    next(rows)
    if next(rows)[0].strip() != f"Publish Date: {publication:%m/%d/%Y}":
        raise ValueError("Wrong MISO publication date")
    header = next(r for r in rows if r[:2] == ["Hourend_EST", "Region"])
    columns = {
        i: datetime.strptime(h.split()[0], "%m/%d/%Y").replace(tzinfo=EST)
        for i, h in enumerate(header)
        if h.strip().endswith("MTLF (GW)")
    }
    series = {}
    for row in rows:
        if len(row) < 2 or row[1].strip() != "MISO":
            continue
        m = re.fullmatch(r"Hour\s+(\d+)", row[0].strip())
        if not m:
            continue
        he = int(m[1])
        if not 1 <= he <= 24:
            raise ValueError("Invalid hour ending")
        for i, midnight in columns.items():
            insert(series, midnight + (he - 1) * HOUR, round(float(row[i]) * 1000))
    return series


def parse_ercot(text, now):
    report = json.loads(text)
    updated = datetime.strptime(report["lastUpdated"], "%Y-%m-%d %H:%M:%S%z")
    if not -timedelta(minutes=5) <= now - updated <= 2 * HOUR:
        raise ValueError("Stale ERCOT dashboard")
    series = {}
    for row in report["forecast"]:
        end = datetime.fromtimestamp(row["epoch"] / 1000, UTC)
        if end != datetime.strptime(row["timestamp"], "%Y-%m-%d %H:%M:%S%z"):
            raise ValueError("Inconsistent ERCOT timestamp")
        insert(series, end - HOUR, row["forecastedDemand"])
    return iso(updated), series


def package(series, source, now):
    # Keep extra complete days to bridge midnight between scheduled refreshes.
    days = {}
    tomorrow = now.astimezone(CT).date() + DAY
    for offset in range(3):
        date = tomorrow + offset * DAY
        start = datetime.combine(date, datetime.min.time(), CT).astimezone(UTC)
        end = (start.astimezone(CT) + DAY).astimezone(UTC)
        values = [series.get(start + i * HOUR) for i in range((end - start) // HOUR)]
        if None not in values:
            days[date.isoformat()] = {"startUTC": iso(start), "forecast": values}
    if tomorrow.isoformat() not in days:
        raise ValueError("Incomplete coverage for tomorrow")
    return {"checkedAt": iso(now), "source": source, "days": days}


def collect(region, now):
    if region == "ERCO":
        source, series = parse_ercot(read(ERCOT), now)
        return package(series, source, now)
    today = now.astimezone(EST).date()
    for date in (today, today - DAY):
        try:
            data = read(MISO.format(date.strftime("%Y%m%d")))
            return package(parse_miso(data, date), date.isoformat(), now)
        except FEED_ERRORS as error:
            if date != today:
                raise
            print(f"MISO {date} unavailable ({error}), checking prior publication")


def refresh(path, now):
    data = (
        json.loads(path.read_text()) if path.exists() else {"version": 1, "regions": {}}
    )
    regions = data["regions"]
    failed = False
    for region in ("MISO", "ERCO"):
        try:
            feed = collect(region, now)
            if feed["source"] < regions.get(region, {}).get("source", ""):
                raise ValueError("Refusing older report")
            regions[region] = feed
            print(region, feed["source"], sorted(feed["days"]))
        except FEED_ERRORS as error:
            print(f"{region} refresh failed: {error!r}", file=sys.stderr)
            failed = True  # Retain prior values and original checkedAt for this feed.
    if regions:
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n")
        tmp.replace(path)
    return failed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    sys.exit(int(refresh(parser.parse_args().path, datetime.now(UTC))))
