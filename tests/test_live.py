import json
from datetime import UTC, datetime
from pathlib import Path

import pandas as pd
import pytest
from threadpoolctl import threadpool_limits

from pipeline import live
from pipeline.build import train_rows
from pipeline.live_model import local_days

NOW = datetime(2026, 12, 22, 20, tzinfo=UTC)


def miso():
    return "\n".join(
        [
            "Look Ahead Report",
            "Publish Date: 12/22/2026,",
            "",
            "Hourend_EST,Region,12/23/2026 MTLF (GW),12/23/2026 Capacity on Outage (GW),12/24/2026 MTLF (GW)",
            "Hour 01,North,3,1,3",
            *(
                f"Hour   {h:02d},MISO,{60 + h}.25,2.50,{70 + h}.50"
                for h in range(1, 25)
            ),
        ]
    )


def test_miso_fixed_est_rollover_to_central():
    values = live.parse_miso(miso(), NOW.date())
    day = live.package(values, "2026-12-22", NOW)["days"]["2026-12-23"]
    assert day["startUTC"] == "2026-12-23T06:00:00Z"
    assert day["forecast"] == [62250 + i * 1000 for i in range(23)] + [71500]
    with pytest.raises(ValueError, match="Incomplete"):
        live.package(dict(list(values.items())[:20]), "2026-12-22", NOW)
    with pytest.raises(ValueError, match="Duplicate"):
        live.parse_miso(miso() + "\nHour 01,MISO,40,1,41", NOW.date())


def test_ercot_epoch_is_hour_end():
    row = {
        "epoch": 1798009200000,
        "timestamp": "2026-12-23 01:00:00-0600",
        "forecastedDemand": 46617,
    }
    report = {"forecast": [row], "lastUpdated": "2026-12-22 13:45:00-0600"}
    updated, data = live.parse_ercot(json.dumps(report), NOW)
    assert updated == "2026-12-22T19:45:00Z"
    assert data == {datetime(2026, 12, 23, 6, tzinfo=UTC): 46617}
    with pytest.raises(ValueError, match="Stale"):
        live.parse_ercot(json.dumps(report), NOW + 3 * live.HOUR)
    row["forecastedDemand"] = -1
    with pytest.raises(ValueError, match="Invalid"):
        live.parse_ercot(json.dumps(report), NOW)


def test_partial_outage_keeps_original_timestamp(tmp_path, monkeypatch):
    path = tmp_path / "latest.json"
    path.write_text(
        json.dumps({"version": 1, "regions": {"ERCO": {"checkedAt": "old"}}})
    )
    monkeypatch.setattr(live, "read", lambda url: miso())
    assert live.refresh(path, NOW)
    regions = json.loads(path.read_text())["regions"]
    assert regions["ERCO"] == {"checkedAt": "old"}
    assert regions["MISO"]["checkedAt"] == live.iso(NOW)


def test_local_day_model_matches_saved_predictions():
    rows = local_days(pd.read_csv("snapshot/hourly.csv.gz"))
    assert not rows.day.isin(["2025-03-09", "2025-11-02"]).any()
    with threadpool_limits(limits=1):
        trained = train_rows(rows)
    assert trained["metrics"]["all"]["hours"] == 34512
    assert trained["metrics"]["all"]["risk"] == pytest.approx(0.0479024, abs=1e-6)
    saved = json.loads(Path("web/data/live-model.json").read_text())
    for field in ("x", "y", "bias"):
        assert trained["model"][field] == pytest.approx(saved[field], abs=1e-6)
    assert trained["model"]["regions"] == saved["regions"]
    for actual, reference in zip(
        trained["model"]["trees"], saved["trees"], strict=True
    ):
        for a, b in zip(actual, reference, strict=True):
            assert a == pytest.approx(b, abs=1e-6)
