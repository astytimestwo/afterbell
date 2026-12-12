"""Parser test on the week 35 / 2026 NCDC report (backend/tests/fixtures).

Skipped when pdfplumber is not installed (see backend/requirements-scripts.txt).
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

pytest.importorskip("pdfplumber")

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "tests" / "fixtures" / "ncdc_week35_2026.pdf"
URL = "https://ncdc.mohfw.gov.in/uploads/weekly_outbreaks/2026/week35_1793611737.pdf"


def _load_module():
    spec = importlib.util.spec_from_file_location("ingest_ncdc", ROOT / "scripts" / "ingest_ncdc.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


ing = _load_module()


@pytest.fixture(scope="module")
def parsed() -> dict:
    res = ing.parse_pdf(str(FIXTURE), 2026, 35, URL)
    vocab = ing.build_vocab(res["records"])
    rows = [ing.finalize(raw, vocab, URL, 2026, 35) for raw in res["records"]]
    return {"res": res, "rows": {r["outbreak_id"]: r for r in rows}}


# id: (state, district, disease as printed, cases, deaths, start, report, page, words in the narrative)
EXPECTED = {
    "OD/ANG/2026/35/1434": ("Odisha", "Angul", "Scrub Typhus", 46, 0, "2026-08-29", "2026-08-29", 10, ["15-44 years"]),
    "OD/KEO/2026/35/1435": ("Odisha", "Keonjhar", "Acute Diarrhoeal Disease", 47, 0, "2026-08-24", "2026-08-24", 10, ["2 feasts", "tent house"]),
    "OD/KHO/2026/35/1436": ("Odisha", "Khordha", "Hepatitis A", 16, 0, "2026-08-26", "2026-08-26", 11, ["fever and abdominal pain"]),
    "OD/SON/2026/35/1437": ("Odisha", "Sonepur", "Hepatitis A & E", 12, 0, "2026-08-28", "2026-08-28", 11, ["yellowing of eyes", "5-14 years"]),
    "AP/SRI/2026/35/1417": ("Andhra Pradesh", "Sri Sathya Sai", "Suspected Food Poisoning", 19, 0, "2026-08-25", "2026-08-27", 3, ["school hostel", "11-19 years"]),
    "RJ/KOT/2026/35/1438": ("Rajasthan", "Kota", "Suspected Food Poisoning", 35, 0, "2026-08-24", "2026-08-25", 12, ["mid-day meal"]),
    "JH/GAR/2026/35/1426": ("Jharkhand", "Garhwa", "Fever", 8, 2, "2026-08-24", "2026-08-24", 7, ["same family"]),
    "MH/JAL/2026/35/1430": ("Maharashtra", "Jalgaon", "Dengue", 17, 0, "2026-08-22", "2026-08-27", 8, ["body ache", "12-72 years"]),
}


def test_row_count_and_no_drops(parsed):
    assert len(parsed["rows"]) == 31
    assert parsed["res"]["drops"] == {}
    assert parsed["res"]["fallback_pages"] == []


@pytest.mark.parametrize("oid", sorted(EXPECTED))
def test_expected_rows(parsed, oid):
    state, district, disease, cases, deaths, start, report, page, phrases = EXPECTED[oid]
    row = parsed["rows"][oid]
    assert row["state_code"] == oid[:2]
    assert (row["state"], row["district"], row["disease"]) == (state, district, disease)
    assert (row["cases"], row["deaths"]) == (cases, deaths)
    assert (row["start_date"], row["report_date"]) == (start, report)
    assert row["status"] == "Under Surveillance"
    assert row["page"] == page
    assert row["late_report"] is False
    assert (row["year"], row["week"], row["source_url"]) == (2026, 35, URL)
    for phrase in phrases:
        assert phrase in row["narrative"]


def test_row_continued_across_pages(parsed):
    # AS/JOR starts on page 3 and its narrative ends on page 4.
    row = parsed["rows"]["AS/JOR/2026/35/1419"]
    assert row["page"] == 3
    assert row["narrative"].endswith("hygiene and sanitation.")
    assert "Hepatitis A (IgM ELISA)" in row["narrative"]


def test_wrapped_cells_are_joined(parsed):
    rows = parsed["rows"]
    assert rows["WB/NAD/2026/35/1446"]["disease"] == "Acute Gastroenteritis"  # "Gastroente / ritis"
    assert rows["WB/NAD/2026/35/1446"]["status"] == "Under Control"
    assert rows["KL/MAL/2026/35/1427"]["district"] == "Malappuram"  # "Malappura / m"
    assert rows["MP/DAT/2026/35/1428"]["state"] == "Madhya Pradesh"


def test_late_report_section(parsed):
    row = parsed["rows"]["AR/TIR/2026/35/1447"]
    assert row["late_report"] is True
    assert row["start_date"] == "2026-08-18"  # printed as "18-08- / 2026"
    assert row["report_date"] is None  # the late section has no reporting-date column
    assert row["page"] == 15
    late = [r for r in parsed["rows"].values() if r["late_report"]]
    assert len(late) == 1


def test_helpers():
    assert ing.parse_date("03-01-24") == "2024-01-03"
    assert ing.parse_date("30-12-2023") == "2023-12-30"
    assert ing.parse_date("31-02-2026") is None
    assert ing.parse_date("NA") is None
    assert ing.parse_int("1,234") == 1234
    assert ing.parse_int("1 (Clade I)") == 1
    assert ing.parse_int("12 cases") is None
    assert ing.join_lines(["Under\nSurveillance"], set()) == "Under Surveillance"
    assert ing.join_lines(["Sub-\nDistrict Patana"], None) == "Sub-District Patana"
    assert ing.join_lines(["Ranaghat -\nI"], None) == "Ranaghat - I"
    assert ing.ID_RE.fullmatch("OR/KHU/2026/12/345")
