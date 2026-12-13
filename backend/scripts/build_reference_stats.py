"""Build backend/app/data/reference_stats.json from the source tables in backend/app/data/reference/.

Every figure here was read from the source named beside it (re-opened on 13 December 2026).
District names are normalised through the app's own alias table. Run from the repo root:
    backend/.venv/Scripts/python.exe backend/scripts/build_reference_stats.py
"""

import csv
import json
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app.core.geo import gazetteer, normalise_district  # noqa: E402

REF = ROOT / "app" / "data" / "reference"
OUT = ROOT / "app" / "data" / "reference_stats.json"
OUTBREAKS = ROOT / "app" / "data" / "ncdc" / "outbreaks.jsonl"

NCRB_PDF = {
    2018: "https://www.ncrb.gov.in/uploads/nationalcrimerecordsbureau/post/1695990724ADSI-2018-FULL-REPORT-20180.pdf",
    2019: "https://www.ncrb.mha.gov.in/uploads/2022/July/11/custom/adsi/adsi-full-report-2019.pdf",
    2020: "https://www.ncrb.mha.gov.in/uploads/nationalcrimerecordsbureau/post/1695990327ADSI2020FullReport.pdf",
    2021: "https://www.ncrb.mha.gov.in/uploads/nationalcrimerecordsbureau/post/1695989645ADSI2021FullReport.pdf",
    2022: "https://www.ncrb.mha.gov.in/uploads/files/AccidentalDeathsSuicidesinIndia2022v2.pdf",
    2023: "https://www.ncrb.mha.gov.in/uploads/files/1ADSIPublication-2023.pdf",
    2024: "https://www.ncrb.mha.gov.in/uploads/files/1ADSIPublication-2024.pdf",
}
# NCRB, Accidental Deaths & Suicides in India: deaths due to consumption of illicit/spurious liquor
# (Table 1.9 in 2018-19, Table 1.10 from 2020) and Odisha's snakebite deaths.
NCRB_ROWS = [
    # year, all-India liquor cases, all-India liquor deaths, Odisha liquor deaths, Odisha snakebite deaths
    (2018, 1346, 1365, 6, 973),
    (2019, 1141, 1296, 0, 1047),
    (2020, 931, 947, 18, 1105),
    (2021, 708, 782, 12, 1019),
    (2022, 507, 617, 11, 1052),
    (2023, 456, 522, 0, 1127),
    (2024, 385, 421, 0, 1029),
]


def by_district(rows, name_key, value_fn):
    out, missed = {}, []
    for row in rows:
        name = normalise_district(row[name_key].strip())
        if name is None:
            missed.append(row[name_key])
            continue
        out[name] = value_fn(row)
    if missed or len(out) != 30:
        raise SystemExit(f"district names not matched: {missed}, matched {len(out)} of 30")
    return dict(sorted(out.items()))


def reporting_lag(rows: list[dict]) -> dict:
    """Days from 'date of start of outbreak' to 'date of reporting', over rows where both dates read cleanly."""
    lags = []
    for row in rows:
        try:
            days = (date.fromisoformat(row["report_date"]) - date.fromisoformat(row["start_date"])).days
        except (TypeError, ValueError):
            continue
        if days >= 0:
            lags.append(days)
    lags.sort()
    n = len(lags)
    return {
        "outbreaks": len(rows),
        "with_both_dates": n,
        "same_day": sum(1 for d in lags if d == 0),
        "within_1_day": sum(1 for d in lags if d <= 1),
        "within_2_days": sum(1 for d in lags if d <= 2),
        "over_7_days": sum(1 for d in lags if d > 7),
        "median_days": (lags[(n - 1) // 2] + lags[n // 2]) / 2 if n else None,
    }


def main() -> None:
    gazetteer()
    census = [r for r in csv.DictReader(open(REF / "census2011_A1_odisha_districts.csv", encoding="utf-8")) if r["level"] == "DISTRICT"]
    population = by_district(census, "name_as_written", lambda r: int(r["persons"]))
    assert sum(population.values()) == 41974218

    snake = [r for r in csv.DictReader(open(REF / "odisha_assembly_snakebite_deaths_fy2023_25.csv", encoding="utf-8")) if r["district_as_written"] != "Total"]
    snakebite = by_district(snake, "district_as_written", lambda r: {"fy2023_24": int(r["fy2023_24_deaths"]), "fy2024_25": int(r["fy2024_25_deaths"])})
    assert sum(v["fy2023_24"] for v in snakebite.values()) == 1150

    hostel_rows = list(csv.DictReader(open(REF / "stsc_annual_activity_report_2025_26_district_hostels.csv", encoding="utf-8")))
    hostels = by_district(
        hostel_rows,
        "district_as_written",
        lambda r: {
            "hostels": int(r["hostels_attached_to_SSD_schools"]) + int(r["hostels_attached_to_SME_schools"]),
            "boarders": int(r["boarders_in_SSD_schools"]) + int(r["boarders_in_SME_school_hostels"]),
        },
    )

    outbreaks = [json.loads(line) for line in OUTBREAKS.read_text(encoding="utf-8").splitlines() if line.strip()]
    odisha_speed = reporting_lag([r for r in outbreaks if r["state"] == "Odisha"])
    india_speed = reporting_lag(outbreaks)
    assert odisha_speed["outbreaks"] == 521 and india_speed["outbreaks"] == 6821

    data = {
        "_note": "Real reference figures, each read from the source linked beside it and re-opened on 13 December 2026. Built by backend/scripts/build_reference_stats.py from backend/app/data/reference/.",
        "checked_on": "2026-12-13",
        "ncrb": {
            "title": "Accidental Deaths & Suicides in India (NCRB)",
            "note": "Deaths due to consumption of illicit/spurious liquor (Table 1.9 in 2018 and 2019, Table 1.10 from 2020) and deaths by snakebite. NCRB publishes each year's figures the following year, so December 2026 is in no edition yet.",
            "years": [
                {"year": y, "india_liquor_cases": c, "india_liquor_deaths": d, "odisha_liquor_deaths": o, "odisha_snakebite_deaths": s, "url": NCRB_PDF[y]}
                for y, c, d, o, s in NCRB_ROWS
            ],
        },
        "fomepizole": {
            "nlem": {
                "text": "Fomepizole is not on India's National List of Essential Medicines 2022. Its antidotes section (section 4) lists no fomepizole and no ethanol; anti-snake venom is listed.",
                "label": "National List of Essential Medicines 2022 (CDSCO)",
                "url": "https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadConsumer/nlem2022.pdf",
            },
            "approval": {
                "text": "India's drug regulator approved fomepizole injection on 14 March 2016, \"as an antidote for Ethylene glycol or Methanol\".",
                "label": "CDSCO, list of new drugs approved from 1 January 2016",
                "url": "https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2018/UploadApprovalNewDrugs/3_LIST%20OF%20NEW%20DRUG%20APPROVED%20FROM%2001-01-2016.pdf",
            },
        },
        "dialysis": {
            "text": "Under the Pradhan Mantri National Dialysis Programme, Odisha had 68 dialysis centres in 2025-26, up from 33 in 2021-22, and all 30 districts had a functional one.",
            "by_year": {"2021-22": 33, "2022-23": 36, "2023-24": 58, "2024-25": 67, "2025-26": 68},
            "label": "Lok Sabha unstarred question 924, 24 July 2026",
            "url": "https://sansad.in/getFile/lsapps/loksabhaquestions/annex/188/AU924_Svwb7E.pdf?source=lsapps",
        },
        "population": {
            "label": "Census of India 2011, table A-01",
            "url": "https://censusindia.gov.in/nada/index.php/catalog/42526",
            "state_total": 41974218,
            "by_district": population,
        },
        "snakebite_by_district": {
            "label": "Odisha Assembly written reply, Annexure-A, as published by Ommcom News, 13 March 2025",
            "url": "https://ommcomnews.com/odisha-news/1859-snakebite-deaths-in-odisha-in-two-years-minister/",
            "note": "Deaths for which ex-gratia was claimed, by financial year; 2024-25 was part of the year when answered. Transcribed from the published image of the Annexure; each column adds up to its printed total. Counted differently from NCRB.",
            "totals": {"fy2023_24": 1150, "fy2024_25": 709},
            "by_district": snakebite,
        },
        "reporting_speed": {
            "label": "National Centre for Disease Control, weekly outbreak reports (IDSP), week 1 of 2024 to week 38 of 2026",
            "url": "https://ncdc.mohfw.gov.in/includes/WeeklyOutbreaks.php",
            "note": "Days from each report's 'date of start of outbreak' to its 'date of reporting', counted over the rows where the parser read both dates. India includes Odisha.",
            "odisha": odisha_speed,
            "india": india_speed,
        },
        "hostels": {
            "label": "ST & SC Development Department, Odisha, Annual Activity Report 2025-26",
            "url": "https://stsc.odisha.gov.in/sites/default/files/2026-02/Annual%20Activity%20Report%202025-26_0.pdf",
            "note": "Hostels at the department's own schools and at School & Mass Education schools, for ST and SC students only. The district table adds up to 5,863 hostels; the report's own text gives 5,967.",
            "totals": {"hostels": sum(v["hostels"] for v in hostels.values()), "boarders": sum(v["boarders"] for v in hostels.values())},
            "by_district": hostels,
        },
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("wrote", OUT, "hostels", data["hostels"]["totals"], "reporting", odisha_speed, india_speed)


if __name__ == "__main__":
    main()
