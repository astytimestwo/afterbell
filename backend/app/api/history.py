"""Outbreak history (real, from the national weekly reports) and the cause-model metrics."""

from __future__ import annotations

import json
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, func, select

from app.core.config import DATA_DIR
from app.core.db import get_session
from app.core.geo import gazetteer
from app.ml import registry
from app.ml.labels import group_label, group_order
from app.models.tables import OutbreakHistory
from app.services import readiness

router = APIRouter(prefix="/api/v1")
SessionDep = Annotated[Session, Depends(get_session)]

SOURCE = {
    "name": "National Centre for Disease Control, weekly outbreak reports (IDSP)",
    "url": "https://ncdc.mohfw.gov.in/includes/WeeklyOutbreaks.php",
}


def _ingest_report() -> dict:
    path = DATA_DIR / "ncdc" / "ingest_report.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


@router.get("/history", tags=["history"], summary="Odisha outbreak history from the national weekly reports (real)")
def history(
    session: SessionDep,
    year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
    limit: Annotated[int, Query(ge=1, le=1000)] = 400,
) -> dict:
    base = select(OutbreakHistory)
    if year is not None:
        base = base.where(OutbreakHistory.year == year)
    rows = session.exec(base.order_by(OutbreakHistory.year.desc(), OutbreakHistory.week.desc(), OutbreakHistory.outbreak_id)).all()  # type: ignore[attr-defined]

    cells: dict[tuple[str, int], dict] = {}
    by_group: dict[str, int] = {}
    for row in rows:
        by_group[row.cause_group] = by_group.get(row.cause_group, 0) + 1
        if row.month is None:
            continue
        cell = cells.setdefault((row.district, row.month), {"district": row.district, "month": row.month, "outbreaks": 0, "cases": 0, "deaths": 0})
        cell["outbreaks"] += 1
        cell["cases"] += row.cases or 0
        cell["deaths"] += row.deaths or 0

    years = [int(y) for y in session.exec(select(OutbreakHistory.year).distinct().order_by(OutbreakHistory.year)).all()]
    total = session.exec(select(func.count()).select_from(OutbreakHistory)).one()
    report = _ingest_report()
    return {
        "is_real": True,
        "source": SOURCE,
        "years": years,
        "year": year,
        "total_rows_all_years": total,
        "rows_shown": min(len(rows), limit),
        "rows_matching": len(rows),
        "districts": list(gazetteer().districts),
        "heatmap": sorted(cells.values(), key=lambda c: (c["district"], c["month"])),
        "max_outbreaks_in_a_cell": max((c["outbreaks"] for c in cells.values()), default=0),
        "by_group": [
            {"group": key, "label": group_label(key), "outbreaks": by_group[key]}
            for key in sorted(by_group, key=lambda k: (-by_group[k], group_order().index(k) if k in group_order() else 99))
        ],
        "rows": [
            {
                "outbreak_id": r.outbreak_id,
                "district": r.district,
                "district_as_reported": r.district_as_reported,
                "disease": r.disease,
                "cause_group": r.cause_group,
                "cause_group_label": group_label(r.cause_group),
                "cases": r.cases,
                "deaths": r.deaths,
                "start_date": r.start_date.isoformat() if r.start_date else None,
                "report_date": r.report_date.isoformat() if r.report_date else None,
                "status": r.status,
                "year": r.year,
                "week": r.week,
                "narrative": r.narrative,
                "source_url": r.source_url,
            }
            for r in rows[:limit]
        ],
        # All years, Odisha and India, from the same reports: days from start of outbreak to date of reporting.
        "reporting_speed": readiness.reference()["reporting_speed"],
        "ingest": {
            "generated_at": report.get("generated_at"),
            "note": "Parsed from the weekly PDF reports. Rows the parser could not read cleanly were left out; see docs/DATA.md.",
        },
    }


@router.get("/model/metrics", tags=["history"], summary="Measured results of the likely-cause model on held-out reports")
def model_metrics() -> dict:
    model = registry.get_model()
    status = registry.status()
    adaption_path = DATA_DIR / "ncdc" / "adaption_metrics.json"
    adaption = json.loads(adaption_path.read_text(encoding="utf-8")) if adaption_path.exists() else None
    return {
        "available": status["available"],
        "active_backend": status["backend"],
        "baseline": model.metrics() if model is not None and model.name == "baseline" else None,
        "adaption": adaption,
        "adaption_note": None
        if adaption
        else "No Adaption model has been evaluated yet. When the team trains one, it is scored on the same held-out file and shown beside the baseline.",
        "rules_note": "Methanol and snakebite are set by rules, not by this model: the national outbreak reports almost never contain them.",
    }
