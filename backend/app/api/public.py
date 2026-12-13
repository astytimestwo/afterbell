"""Public, read-only endpoints. No sign-in needed."""

from __future__ import annotations

import json
from datetime import timedelta
from functools import lru_cache
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlmodel import Session, func, select

from app.core.config import DATA_DIR, get_settings
from app.core.db import get_session
from app.core.geo import gazetteer, in_odisha_bounds
from app.core.security import rate_limit
from app.core.timeutil import iso_z, ist_date, to_ist, utcnow
from app.ml import registry
from app.models.schemas import NearestResponse, SignalIn, SignalResult
from app.models.tables import STOCK_ITEMS, AiAudit, Hostel, HostelReport, Incident, Meta, OutbreakHistory, Signal
from app.services import incidents, llm, pipeline, readiness
from app.services.detection import thresholds
from app.services.extraction import lexicon

router = APIRouter(prefix="/api/v1")
SessionDep = Annotated[Session, Depends(get_session)]


@lru_cache(maxsize=1)
def _boundaries() -> str:
    return (DATA_DIR / "odisha_districts.geojson").read_text(encoding="utf-8")


@lru_cache(maxsize=1)
def _samples() -> dict:
    return json.loads((DATA_DIR / "samples.json").read_text(encoding="utf-8"))


@router.get("/health", tags=["system"])
def health() -> dict:
    return {"status": "ok", "time": iso_z(utcnow())}


@router.get("/meta", tags=["system"], summary="Which mode each part is running in")
def meta(session: SessionDep) -> dict:
    settings = get_settings()
    feed = session.get(Meta, "sachet")
    model = registry.status()
    return {
        "app": "Afterbell",
        "prototype": True,
        "notice": "Prototype, not an official alert system",
        "now": iso_z(utcnow()),
        "modes": {
            "extraction": {
                "mode": "llm" if llm.enabled() else "rules",
                "label": "LLM through the Prune gateway" if llm.enabled() else "Rule-based mode",
                "model": settings.llm_model if llm.enabled() else None,
            },
            "cause_model": {
                "backend": model["backend"],
                "available": model["available"],
                "label": {"baseline": "Baseline model", "adaption": "Adaption model"}.get(
                    model["backend"] or "", "No model loaded"
                ),
            },
            "voice": {
                "odia_audio": False,
                "gnani": bool(settings.gnani_api_key),
                "label": "Hindi and English voice through Gnani" if settings.gnani_api_key else "Voice is off",
                "note": "Gnani does not support Odia. Odia alerts are shown as text.",
            },
            "official_feed": (feed.value if feed else {"state": "off", "label": "Feed not fetched yet"}),
            "operator_login": bool(settings.operator_passcode),
            "partner_intake": bool(settings.api_keys),
        },
        "places_data": gazetteer().places_file_present,
    }


@router.get("/districts/boundaries", tags=["map"], summary="Odisha district boundaries (GeoJSON)")
def boundaries() -> Response:
    return Response(
        _boundaries(), media_type="application/geo+json", headers={"Cache-Control": "public, max-age=86400"}
    )


@router.get("/districts/summary", tags=["map"], summary="Open incidents and readiness per district")
def district_summary(session: SessionDep) -> dict:
    now = utcnow()
    board = readiness.board(session, now)
    open_incidents = session.exec(select(Incident).where(Incident.status == "open")).all()
    # Real outbreak history per district, for the history shading on the map.
    month = to_ist(now).month
    month_counts = readiness.history_month_counts(session)
    population = readiness.reference()["population"]["by_district"]
    history_totals = dict(session.exec(select(OutbreakHistory.district, func.count()).group_by(OutbreakHistory.district)).all())
    by_district: dict[str, dict] = {}
    for row in board["districts"]:
        by_district[row["district"]] = {
            "district": row["district"],
            "lat": row["lat"],
            "lon": row["lon"],
            "open_incidents": 0,
            "worst_severity": None,
            "incident_ids": [],
            "readiness": {key: {"score": cell["score"], "band": cell["band"]} for key, cell in row["hazards"].items()},
            "history": {"outbreaks": history_totals.get(row["district"], 0), "this_month": month_counts.get((row["district"], month), 0)},
            # Census 2011 population (real), so outbreak counts can be read per 100,000 people.
            "population": population.get(row["district"]),
        }
    for incident in open_incidents:
        entry = by_district.get(incident.district or "")
        if entry is None:
            continue
        entry["open_incidents"] += 1
        entry["incident_ids"].append(incident.public_id)
        current = entry["worst_severity"]
        if current is None or incidents.SEVERITY_ORDER[incident.severity] > incidents.SEVERITY_ORDER[current]:
            entry["worst_severity"] = incident.severity
    # Statewide units of each hazard's key item, for the one-line stock figure on the command view.
    first_row = board["districts"][0]["hazards"] if board["districts"] else {}
    key_stock = {}
    for key, cell in first_row.items():
        item = next((i for i in cell["items"] if i["role"] == "key"), None)
        if item is not None:
            key_stock[key] = {"item": item["item"], "label": item["label"], "units_statewide": item["units_statewide"], "is_simulated": True}
    return {
        "districts": list(by_district.values()),
        "hazards": board["hazards"],
        "key_stock": key_stock,
        # How fast Odisha's outbreaks reached the national reports (real), for the outbreaks figure on the command view.
        "reporting_speed": {k: v for k, v in readiness.reference()["reporting_speed"]["odisha"].items() if k in ("with_both_dates", "same_day", "within_2_days")},
        "attribution": "District boundaries: DataMeet India community, Census 2011 districts, CC BY 2.5 IN",
        "is_simulated": True,
        "history_source": "NCDC weekly outbreak reports, 2024 to 2026 (real)",
        "note": "Incidents and stock are simulated. Boundaries, facility locations and outbreak history are real.",
    }


@router.get("/incidents", tags=["incidents"])
def list_incidents(
    session: SessionDep, status: Literal["open", "closed", "all"] = "all", limit: Annotated[int, Query(ge=1, le=200)] = 100
) -> dict:
    now = utcnow()
    query = select(Incident)
    if status != "all":
        query = query.where(Incident.status == status)
    rows = session.exec(query.order_by(Incident.opened_at.desc()).limit(limit)).all()  # type: ignore[attr-defined]
    rows.sort(
        key=lambda i: (i.status != "open", -incidents.SEVERITY_ORDER.get(i.severity, 0), -i.opened_at.timestamp())
    )
    return {"incidents": [incidents.summary(i, now) for i in rows], "now": iso_z(now)}


@router.get("/incidents/{incident_id}", tags=["incidents"])
def get_incident(incident_id: str, session: SessionDep) -> dict:
    incident = session.exec(select(Incident).where(Incident.public_id == incident_id)).first()
    if incident is None:
        raise HTTPException(404, "Incident not found.")
    now = utcnow()
    payload = incidents.detail(session, incident, now)
    payload["now"] = iso_z(now)
    return payload


@router.get(
    "/incidents/{incident_id}/record.md",
    tags=["incidents"],
    summary="The incident's timed record as one Markdown document",
    response_class=Response,
)
def incident_record(incident_id: str, session: SessionDep) -> Response:
    """Who knew what, and when: the clock, tasks, reports and readiness in one file."""
    from app.services import record

    incident = session.exec(select(Incident).where(Incident.public_id == incident_id)).first()
    if incident is None:
        raise HTTPException(404, "Incident not found.")
    text = record.incident_record(incidents.detail(session, incident, utcnow()))
    safe_id = "".join(ch for ch in incident.public_id if ch.isalnum() or ch in "-_") or "incident"
    return Response(
        text,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="afterbell-record-{safe_id}.md"', "X-Content-Type-Options": "nosniff"},
    )


@router.post(
    "/signals/preview",
    tags=["hub"],
    response_model=SignalResult,
    summary="Dry run: read a report and say which rule would fire. Stores nothing.",
    dependencies=[Depends(rate_limit("preview", 30, 60))],
)
def preview_signal(payload: SignalIn, session: SessionDep) -> SignalResult:
    # Always the rule-based reader: a public endpoint must not spend LLM calls.
    return pipeline.ingest_signal(session, payload, now=utcnow(), submitted_by="preview", store=False, use_llm=False)


@router.get("/readiness", tags=["readiness"], summary="Readiness board: every district against every hazard")
def readiness_board(session: SessionDep) -> dict:
    return readiness.board(session, utcnow())


@router.get(
    "/readiness/nearest",
    tags=["hub"],
    response_model=NearestResponse,
    summary="Nearest facilities holding an item",
)
def readiness_nearest(
    session: SessionDep,
    item: Annotated[str, Query(description="One of: " + ", ".join(STOCK_ITEMS))],
    lat: Annotated[float, Query(ge=-90, le=90)],
    lon: Annotated[float, Query(ge=-180, le=180)],
    limit: Annotated[int, Query(ge=1, le=10)] = 3,
) -> NearestResponse:
    if item not in STOCK_ITEMS:
        raise HTTPException(422, "Unknown item. Use one of: " + ", ".join(STOCK_ITEMS))
    stocked = readiness.load_stock(session)
    also = ("ventilator_beds",) if item == "anti_venom" else ()
    routes = readiness.nearest_with_item(stocked, item, lat, lon, limit=limit, also=also)
    if not routes:
        note = f"No facility in Odisha shows {STOCK_ITEMS[item].lower()} stock (simulated)."
    elif not in_odisha_bounds(lat, lon):
        note = "The point is outside Odisha. Distances are straight-line. Stock figures are simulated."
    else:
        note = "Distances are straight-line. Stock figures are simulated; facility names and locations are real."
    return NearestResponse(item=item, item_label=STOCK_ITEMS[item], lat=lat, lon=lon, facilities=routes, note=note)


def _hostel_payload(session: Session, hostel: Hostel, days: int = 14) -> dict:
    today = ist_date(utcnow())
    reports = session.exec(
        select(HostelReport)
        .where(HostelReport.hostel_id == hostel.id, HostelReport.report_date >= today - timedelta(days=days - 1))
        .order_by(HostelReport.report_date)
    ).all()
    incident = session.exec(
        select(Incident).where(Incident.hostel_id == hostel.id).order_by(Incident.opened_at.desc())  # type: ignore[attr-defined]
    ).first()
    latest = reports[-1] if reports else None
    scenario = json.loads((DATA_DIR / "scenario_hostel.json").read_text(encoding="utf-8"))
    return {
        "key": hostel.key,
        "name": hostel.name,
        "district": hostel.district,
        "block": hostel.block,
        "residents": hostel.residents,
        "is_simulated": hostel.is_simulated,
        "reports": [
            {
                "date": r.report_date.isoformat(),
                "present": r.present,
                "sick": r.sick,
                "symptoms": r.symptoms,
                "flagged": r.flagged,
                "flag_reason": r.flag_reason,
                "is_simulated": r.is_simulated,
            }
            for r in reports
        ],
        "latest": {"date": latest.report_date.isoformat(), "sick": latest.sick, "flagged": latest.flagged, "flag_reason": latest.flag_reason}
        if latest
        else None,
        "rule": thresholds()["hostel_cluster"],
        "district_hostels": _district_hostels(hostel.district),
        "incident_id": incident.public_id if incident else None,
        "incident_status": incident.status if incident else None,
        "real_history": scenario["real_history"] if hostel.key == scenario["hostel"]["key"] else None,
    }


@router.get("/hostels", tags=["hostels"])
def list_hostels(session: SessionDep) -> dict:
    hostels = session.exec(select(Hostel).order_by(Hostel.name)).all()
    return {"hostels": [_hostel_payload(session, h) for h in hostels]}


@router.get("/hostels/{key}", tags=["hostels"])
def get_hostel(key: str, session: SessionDep) -> dict:
    hostel = session.exec(select(Hostel).where(Hostel.key == key)).first()
    if hostel is None:
        raise HTTPException(404, "Hostel not found.")
    return _hostel_payload(session, hostel)


def _district_hostels(district: str | None) -> dict | None:
    """The real count of ST and SC hostels in the hostel's district, for context beside the simulated one."""
    data = readiness.reference()["hostels"]
    row = data["by_district"].get(district or "")
    if row is None:
        return None
    return {**row, "district": district, "label": data["label"], "url": data["url"], "note": data["note"], "is_simulated": False}


@router.get("/reference", tags=["system"], summary="Real reference figures: NCRB deaths, essential medicines, dialysis centres, Census, hostels")
def reference_stats() -> dict:
    return {key: value for key, value in readiness.reference().items() if not key.startswith("_")}


@lru_cache(maxsize=1)
def _sources() -> dict:
    data = json.loads((DATA_DIR / "sources.json").read_text(encoding="utf-8"))
    return {key: value for key, value in data.items() if not key.startswith("_")}


@router.get("/sources", tags=["system"], summary="What is real, what is simulated, every source, and the limits")
def sources() -> dict:
    return _sources()


@router.get("/samples", tags=["intake"], summary="Sample reports for the intake screen (all simulated)")
def samples() -> dict:
    lex = lexicon()
    return {
        "samples": _samples()["samples"],
        "symptoms": [{"key": key, "label": label} for key, label, _patterns in lex.symptoms],
        "is_simulated": True,
    }


@router.get("/learning-loop", tags=["audit"], summary="Confirmed outcomes queued for the next training run")
def learning_loop() -> dict:
    from app.services import feedback

    count = feedback.queued_count()
    return {
        "queued": count,
        "label": f"{count} confirmed outcome{'' if count == 1 else 's'} queued for the next training run",
        "note": "When an operator closes an incident with a confirmed cause, one labelled example is added to a file. "
        "Nothing retrains by itself: the team exports the file and trains again by hand.",
    }


@router.get("/audit", tags=["audit"], summary="Every AI call, with what the gateway reported")
def audit(session: SessionDep, limit: Annotated[int, Query(ge=1, le=500)] = 200) -> dict:
    rows = session.exec(select(AiAudit).order_by(AiAudit.at.desc(), AiAudit.id.desc()).limit(limit)).all()  # type: ignore[attr-defined,union-attr]
    total = session.exec(select(func.count()).select_from(AiAudit)).one()
    signals_by_mode = dict(session.exec(select(Signal.extraction_mode, func.count()).group_by(Signal.extraction_mode)).all())
    return {
        "total_calls": total,
        "signals_by_extraction_mode": signals_by_mode,
        "llm_enabled": llm.enabled(),
        "calls": [
            {
                "id": r.id,
                "at": iso_z(r.at),
                "purpose": r.purpose,
                "backend": r.backend,
                "model_requested": r.model_requested,
                "model_answered": r.model_answered,
                "input_hash": r.input_hash,
                "local_redactions": r.local_redactions,
                "cache_hit": r.cache_hit,
                "gateway_fields_masked": r.gateway_fields_masked,
                "receipt_signature": r.receipt_signature,
                "receipt_signing_key_id": r.receipt_signing_key_id,
                "ok": r.ok,
                "error": r.error,
                "latency_ms": r.latency_ms,
                "signal_id": r.signal_public_id,
            }
            for r in rows
        ],
    }
