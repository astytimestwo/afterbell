"""Checks on the committed NCDC weekly outbreak dataset.

These read backend/app/data/ncdc/outbreaks.jsonl only: no network, no PDF
library. The expected rows come from the week 35 report of 2026
(https://ncdc.mohfw.gov.in/uploads/weekly_outbreaks/2026/week35_1793611737.pdf).
"""

from __future__ import annotations

import datetime as dt
import json
import re
from pathlib import Path

import pytest

DATA = Path(__file__).resolve().parents[1] / "app" / "data" / "ncdc" / "outbreaks.jsonl"

KEYS = {
    "outbreak_id",
    "state_code",
    "state",
    "district",
    "disease",
    "cases",
    "deaths",
    "start_date",
    "report_date",
    "status",
    "narrative",
    "year",
    "week",
    "late_report",
    "source_url",
    "page",
}

WELL_FORMED_ID = re.compile(r"[A-Z]{2}/[A-Z0-9]{2,6}/20\d\d/\d{1,2}/\d{1,6}")

# id, state, district, accepted disease wordings (lower case), cases, deaths, start date
FIXTURE_ROWS = [
    ("OD/ANG/2026/35/1434", "Odisha", "Angul", {"scrub typhus"}, 46, 0, "2026-08-29"),
    ("OD/KEO/2026/35/1435", "Odisha", "Keonjhar", {"acute diarrhoeal disease"}, 47, 0, "2026-08-24"),
    ("OD/KHO/2026/35/1436", "Odisha", "Khordha", {"hepatitis a"}, 16, 0, "2026-08-26"),
    ("OD/SON/2026/35/1437", "Odisha", "Sonepur", {"hepatitis a and e", "hepatitis a & e"}, 12, 0, "2026-08-28"),
    ("AP/SRI/2026/35/1417", "Andhra Pradesh", "Sri Sathya Sai", {"suspected food poisoning"}, 19, 0, "2026-08-25"),
    ("RJ/KOT/2026/35/1438", "Rajasthan", "Kota", {"suspected food poisoning"}, 35, 0, "2026-08-24"),
    ("JH/GAR/2026/35/1426", "Jharkhand", "Garhwa", {"fever"}, 8, 2, "2026-08-24"),
    ("MH/JAL/2026/35/1430", "Maharashtra", "Jalgaon", {"dengue"}, 17, 0, "2026-08-22"),
]


@pytest.fixture(scope="module")
def rows() -> list[dict]:
    with open(DATA, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def test_dataset_is_not_empty(rows):
    assert len(rows) > 1000


@pytest.mark.parametrize("expected", FIXTURE_ROWS, ids=[r[0] for r in FIXTURE_ROWS])
def test_fixture_row_present(rows, expected):
    oid, state, district, diseases, cases, deaths, start = expected
    by_id = {r["outbreak_id"]: r for r in rows}
    assert oid in by_id
    row = by_id[oid]
    assert row["state"] == state
    assert row["district"] == district
    assert row["disease"].lower() in diseases
    assert row["cases"] == cases
    assert row["deaths"] == deaths
    assert row["start_date"] == start
    assert row["year"] == 2026 and row["week"] == 35
    assert row["source_url"].endswith("/2026/week35_1793611737.pdf")


def test_every_row_has_exact_keys(rows):
    for row in rows:
        assert set(row) == KEYS, row.get("outbreak_id")


def test_ids_are_unique(rows):
    ids = [r["outbreak_id"] for r in rows]
    assert len(ids) == len(set(ids))


def test_dates_are_iso_or_null(rows):
    for row in rows:
        for key in ("start_date", "report_date"):
            value = row[key]
            if value is not None:
                assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", value), (row["outbreak_id"], key, value)
                dt.date.fromisoformat(value)


def test_value_types(rows):
    for row in rows:
        oid = row["outbreak_id"]
        assert oid and not re.search(r"\s", oid), oid
        if WELL_FORMED_ID.fullmatch(oid):
            assert row["state_code"] == oid[:2]
            parts = oid.split("/")
            assert (row["year"], row["week"]) == (int(parts[2]), int(parts[3]))
        else:  # printed with a typo; kept as printed
            assert row["state_code"] is None or re.fullmatch(r"[A-Z]{2}", row["state_code"])
        assert isinstance(row["disease"], str) and row["disease"], oid
        for key in ("cases", "deaths"):
            assert row[key] is None or (isinstance(row[key], int) and row[key] >= 0), (oid, key)
        assert isinstance(row["year"], int) and isinstance(row["week"], int)
        assert isinstance(row["late_report"], bool)
        assert isinstance(row["page"], int) and row["page"] >= 1
        assert row["source_url"].startswith("https://ncdc.mohfw.gov.in/uploads/weekly_outbreaks/")


def test_rows_sorted_by_year_week_serial(rows):
    def serial(oid: str) -> int:
        tail = re.search(r"(\d+)\D*$", oid)
        return int(tail.group(1)) if tail else 0

    keys = [(r["year"], r["week"], serial(r["outbreak_id"]), r["outbreak_id"]) for r in rows]
    assert keys == sorted(keys)


def test_most_ids_are_well_formed(rows):
    malformed = [r["outbreak_id"] for r in rows if not WELL_FORMED_ID.fullmatch(r["outbreak_id"])]
    assert len(malformed) < 0.01 * len(rows), malformed[:20]
