import json
import sqlite3
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from threadpoolctl import threadpool_limits

from pipeline.build import features, ranks, train
from pipeline.ingest import COLUMNS, clean, complete_days
from pipeline.snapshot import restore


def sample():
    return pd.DataFrame(
        [
            [
                "MISO",
                f"01/02/2025 {i % 12 or 12}:00:00 {'AM' if i < 12 else 'PM'}",
                "50,000",
                51000,
                None,
            ]
            for i in range(24)
        ],
        columns=COLUMNS,
    )


def test_utc_end_to_start_adjustment():
    frame = sample()
    frame.loc[0, COLUMNS[-1]] = 50500
    data = clean(frame)
    assert str(data.ts.iloc[0]) == "2025-01-01 23:00:00+00:00"
    assert data.forecast.iloc[0] == 50000
    assert data.actual.tolist() == [50500] + [51000] * 23
    assert data.changed.sum() == 1
    assert complete_days(data).empty


@pytest.mark.parametrize("fault", ["0", None, "bad", "250001"])
def test_invalid_hour_excludes_entire_day(fault):
    raw = sample()
    raw.loc[0, COLUMNS[1]] = "01/03/2025 12:00:00 AM"
    assert len(complete_days(clean(raw))) == 24
    raw.loc[7, COLUMNS[2]] = fault
    assert complete_days(clean(raw)).empty


def test_reject_duplicates_and_irregular_clock():
    raw = sample()
    with pytest.raises(ValueError, match="Duplicate"):
        complete_days(clean(pd.concat([raw, raw])))
    raw.loc[2, COLUMNS[1]] = "01/02/2025 2:05:00 PM"
    with pytest.raises(ValueError, match="boundaries"):
        clean(raw)


def test_stable_ties_and_nonwrapping_ramps():
    f = np.array([[20, 20, 20, 20] + [10] * 20])
    assert list(ranks(f)[0]) == list(range(24))
    x = features(f, pd.DatetimeIndex(["2025-01-01"]), ["MISO"])
    assert x.shape == (24, 10)
    assert x[0, 2] == 0 and x[-1, 3] == 0
    assert x[3, 3] == -500 and x[4, 2] == -500
    assert x[4, 1] == -500


def test_snapshot_and_retraining(tmp_path):
    restore(tmp_path, Path("snapshot"))
    db = tmp_path / "grid.db"
    with sqlite3.connect(db) as conn:
        assert conn.execute("SELECT COUNT(*) FROM loads").fetchone()[0] == 139632
    with threadpool_limits(limits=1):
        rebuilt = train(db)
    assert rebuilt["metrics"]["splitHours"] == [69888, 34920, 34824]
    reference = json.loads(Path("web/data/metrics.json").read_text())
    assert (
        rebuilt["metrics"]["timingRankBrier"]
        == reference["timingRankBrier"]
        == 0.05406873
    )
    for region, lag in (("PJM", 1), ("CISO", 1), ("ERCO", 0), ("MISO", 0)):
        assert rebuilt["metrics"]["timing"][region]["lag"] == lag
        assert reference["timing"][region]["lag"] == lag
    assert rebuilt["metrics"]["all"]["risk"] == pytest.approx(
        reference["all"]["risk"], abs=1e-6
    )
    for region in rebuilt["model"]["regions"]:
        expected = json.loads(Path(f"web/data/{region}.json").read_text())
        assert set(expected) == set(rebuilt[region])
        for date, day in expected.items():
            assert day["actual"] == rebuilt[region][date]["actual"]
            assert day["forecast"] == rebuilt[region][date]["forecast"]
            assert np.allclose(
                day["risk"], rebuilt[region][date]["risk"], rtol=0, atol=1e-6
            )
