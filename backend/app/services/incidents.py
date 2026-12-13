"""Incidents: opening, joining, the clock, tasks, the recall list and the page payload."""

from __future__ import annotations

import json
import secrets
from datetime import datetime, timedelta
from functools import lru_cache

from sqlmodel import Session, select

from app.core.config import DATA_DIR
from app.core.timeutil import format_ist, iso_z
from app.models.tables import (
    STAGE_LABELS,
    STAGES,
    AlertOut,
    ExposedPerson,
    Hostel,
    Incident,
    IncidentEvent,
    Signal,
    Task,
)
from app.services import readiness
from app.services.detection import Detection
from app.services.extraction import symptom_label

HAZARD_LABELS = {
    "methanol": "Suspected methanol poisoning",
    "hostel_outbreak": "Hostel outbreak",
    "cluster": "Community cluster",
    "snakebite": "Snakebite",
}
SOURCE_LABELS = {
    "health_worker": "Health worker",
    "hostel_warden": "Hostel warden",
    "hospital": "Hospital",
    "ambulance": "Ambulance log",
    "partner_app": "Partner app",
    "citizen": "Citizen",
    "unknown": "Unknown source",
}
SEVERITY_ORDER = {"low": 0, "moderate": 1, "high": 2, "critical": 3}
SEVERITY_LABELS = {"low": "Low", "moderate": "Moderate", "high": "High", "critical": "Critical"}
RULE_CAUSES = {
    "methanol": {
        "source": "rule",
        "label": "Methanol poisoning (suspected)",
        "group": "toxic_exposure",
        "detail": "Set by the methanol rule, not by the model. The national outbreak reports almost never include liquor poisoning, so no model can learn it from that data.",
    },
    "snakebite": {
        "source": "rule",
        "label": "Snakebite",
        "group": "snakebite",
        "detail": "Set by the snakebite rule, not by the model. The national outbreak reports do not cover snakebite.",
    },
}


@lru_cache(maxsize=1)
def playbooks() -> dict:
    raw = json.loads((DATA_DIR / "playbooks.json").read_text(encoding="utf-8"))
    return {key: value for key, value in raw.items() if not key.startswith("_")}


def new_id(prefix: str) -> str:
    return f"{prefix}-{secrets.token_hex(4)}"


def add_event(
    session: Session,
    incident: Incident,
    stage: str,
    at: datetime,
    actor: str,
    note: str = "",
) -> IncidentEvent | None:
    """Log a step. Each clock stage is logged once; notes can repeat."""
    if stage != "note":
        existing = session.exec(
            select(IncidentEvent).where(IncidentEvent.incident_id == incident.id, IncidentEvent.stage == stage)
        ).first()
        if existing is not None:
            return None
    event = IncidentEvent(
        incident_id=incident.id, stage=stage, at=at, actor=actor, note=note, is_simulated=incident.is_simulated
    )
    session.add(event)
    return event


def _create_tasks(session: Session, incident: Incident, panel: dict | None) -> None:
    book = playbooks()[incident.playbook_id]
    for index, spec in enumerate(book["tasks"]):
        title, detail = spec["title"], spec.get("detail", "")
        item = spec.get("readiness_item")
        if item and panel is not None:
            entry = next((i for i in panel["items"] if i["item"] == item), None)
            if entry is not None and entry["units_statewide"] == 0:
                title, detail = spec.get("gap_title", title), spec.get("gap_detail", detail)
            elif entry is not None and entry["nearest"]:
                near = entry["nearest"]
                km = f", {near['distance_km']:.0f} km" if near.get("distance_km") is not None else ""
                detail = f"Nearest stocked site: {near['facility']}{km} (simulated stock)."
        session.add(
            Task(
                incident_id=incident.id,
                key=spec["key"],
                title=title,
                detail=detail,
                owner_role=spec.get("owner_role", ""),
                due_at=incident.opened_at + timedelta(minutes=int(spec["due_minutes"])),
                stage=spec.get("stage"),
                sort=index,
            )
        )


def open_incident(
    session: Session,
    *,
    detection: Detection,
    title: str,
    now: datetime,
    first_signal_at: datetime,
    first_actor: str,
    district: str | None,
    block: str | None,
    place: str | None,
    lat: float | None,
    lon: float | None,
    likely_cause: dict | None,
    hostel_id: int | None = None,
    is_simulated: bool = True,
) -> Incident:
    playbook_id = detection.hazard if detection.hazard in playbooks() else "cluster"
    incident = Incident(
        public_id=new_id("INC"),
        hazard=detection.hazard,
        title=title,
        severity=detection.severity,
        district=district,
        block=block,
        place=place,
        lat=lat,
        lon=lon,
        first_signal_at=first_signal_at,
        opened_at=now,
        playbook_id=playbook_id,
        flag=detection.flag,
        likely_cause=likely_cause or RULE_CAUSES.get(detection.hazard) or {"source": "none", "label": "Not yet suggested", "detail": "No cause suggestion is available for this incident."},
        hostel_id=hostel_id,
        is_simulated=is_simulated,
    )
    session.add(incident)
    session.flush()

    add_event(session, incident, "first_signal", first_signal_at, first_actor, "First report received.")
    add_event(session, incident, "incident_opened", now, "Afterbell", f"Opened by rule: {detection.flag['label']}.")
    cause = incident.likely_cause
    if cause.get("source") == "rule":
        add_event(session, incident, "cause_suspected", now, "Afterbell rule", f"{cause['label']}. Rule-based.")
    elif cause.get("source") == "model":
        add_event(
            session,
            incident,
            "cause_suspected",
            now,
            "Cause model",
            f"Model suggests {cause['label'].lower()} ({cause['probability']:.0%}). A suggestion, not a diagnosis.",
        )

    stocked = readiness.load_stock(session)
    panel = readiness.panel(stocked, readiness.hazard_key_for(incident.hazard), lat, lon, district, now)
    _create_tasks(session, incident, panel)
    if panel["gap"] and incident.hazard == "methanol":
        add_event(
            session,
            incident,
            "note",
            now,
            "Afterbell",
            "Readiness check: no facility in Odisha shows antidote stock (simulated stock). Out-of-state request task created.",
        )
    session.flush()
    return incident


def refresh_totals(session: Session, incident: Incident) -> None:
    signals = session.exec(select(Signal).where(Signal.incident_id == incident.id).order_by(Signal.received_at)).all()
    if incident.hazard == "hostel_outbreak":
        latest = signals[-1] if signals else None
        incident.total_ill = (latest.number_ill or 0) if latest else 0
    else:
        incident.total_ill = sum(s.number_ill or 0 for s in signals)
    incident.total_deaths = sum(s.deaths or 0 for s in signals)
    if incident.hazard == "methanol" and signals:
        blocks = sorted({s.block for s in signals if s.block})
        flag = dict(incident.flag)
        flag["joined"] = [
            f"{format_ist(s.received_at, with_date=False)} · {SOURCE_LABELS.get(s.source, s.source)} · "
            f"{s.block or s.district or 'place not stated'}: {s.number_ill if s.number_ill is not None else 'count not stated'} ill"
            + (f", {s.deaths} dead" if s.deaths else "")
            for s in signals
        ]
        flag["totals"] = [
            {"label": "Reports joined", "value": str(len(signals))},
            {"label": "People ill, all reports", "value": str(incident.total_ill)},
            {"label": "Deaths, all reports", "value": str(incident.total_deaths)},
            {"label": "Blocks", "value": ", ".join(blocks) or "Not stated"},
        ]
        incident.flag = flag
    session.add(incident)


def attach_signal(session: Session, incident: Incident, signal: Signal, now: datetime, *, announce: bool = True) -> None:
    signal.incident_id = incident.id
    session.add(signal)
    session.flush()
    refresh_totals(session, incident)
    if announce:
        ill = f"{signal.number_ill} ill" if signal.number_ill is not None else "count not stated"
        dead = f", {signal.deaths} dead" if signal.deaths else ""
        add_event(
            session,
            incident,
            "note",
            now,
            f"{SOURCE_LABELS.get(signal.source, signal.source)} report",
            f"Report joined this incident: {signal.block or signal.district or 'place not stated'}, {ill}{dead}.",
        )


def set_task(session: Session, incident: Incident, task: Task, *, done: bool, actor: str, now: datetime) -> None:
    if done and task.status != "done":
        task.status, task.done_at, task.done_by = "done", now, actor
        if task.stage:
            add_event(session, incident, task.stage, now, actor, f"Task completed: {task.title}.")
        else:
            add_event(session, incident, "note", now, actor, f"Task completed: {task.title}.")
    elif not done and task.status == "done":
        task.status, task.done_at, task.done_by = "todo", None, None
        add_event(session, incident, "note", now, actor, f"Task reopened: {task.title}.")
    session.add(task)


def close_incident(session: Session, incident: Incident, *, confirmed_cause: str, note: str, actor: str, now: datetime) -> None:
    incident.status = "closed"
    incident.closed_at = now
    incident.confirmed_cause = confirmed_cause
    session.add(incident)
    add_event(session, incident, "closed", now, actor, f"Closed. Confirmed cause: {confirmed_cause}." + (f" {note}" if note else ""))


def add_recall_people(session: Session, incident: Incident, count: int, village: str, now: datetime) -> list[ExposedPerson]:
    """Add synthetic people to the recall list. Names and numbers are obviously fake."""
    existing = len(session.exec(select(ExposedPerson.id).where(ExposedPerson.incident_id == incident.id)).all())
    people = []
    for offset in range(1, count + 1):
        number = existing + offset
        person = ExposedPerson(
            incident_id=incident.id,
            label=f"Test Person {number:02d}",
            phone=f"00000-{number:05d}",
            village=village or (incident.block or incident.district or ""),
            added_at=now,
            is_simulated=True,
        )
        session.add(person)
        people.append(person)
    add_event(session, incident, "note", now, "Recall desk", f"{count} people added to the recall list (synthetic entries).")
    return people


# ---- payloads -------------------------------------------------------------------------


def _signal_payload(signal: Signal) -> dict:
    extracted = dict(signal.extracted or {})
    return {
        "id": signal.public_id,
        "source": signal.source,
        "source_label": SOURCE_LABELS.get(signal.source, signal.source),
        "channel": signal.channel,
        "received_at": iso_z(signal.received_at),
        "text": signal.raw_text,
        "extracted": extracted,
        "symptom_labels": [symptom_label(s) for s in extracted.get("symptoms", [])],
        "extraction_mode": signal.extraction_mode,
        "redactions": signal.redactions,
        "district": signal.district,
        "block": signal.block,
        "number_ill": signal.number_ill,
        "deaths": signal.deaths,
        "is_simulated": signal.is_simulated,
    }


def summary(incident: Incident, now: datetime) -> dict:
    end = incident.closed_at or now
    return {
        "id": incident.public_id,
        "hazard": incident.hazard,
        "hazard_label": HAZARD_LABELS.get(incident.hazard, incident.hazard),
        "title": incident.title,
        "status": incident.status,
        "severity": incident.severity,
        "severity_label": SEVERITY_LABELS.get(incident.severity, incident.severity),
        "district": incident.district,
        "block": incident.block,
        "place": incident.place,
        "lat": incident.lat,
        "lon": incident.lon,
        "first_signal_at": iso_z(incident.first_signal_at),
        "opened_at": iso_z(incident.opened_at),
        "closed_at": iso_z(incident.closed_at) if incident.closed_at else None,
        "elapsed_minutes": max(0, int((end - incident.first_signal_at).total_seconds() // 60)),
        "total_ill": incident.total_ill,
        "total_deaths": incident.total_deaths,
        "likely_cause": incident.likely_cause,
        "confirmed_cause": incident.confirmed_cause,
        "is_simulated": incident.is_simulated,
    }


def detail(session: Session, incident: Incident, now: datetime) -> dict:
    """Everything the incident page shows. The replay uses the same payload."""
    payload = summary(incident, now)
    book = playbooks()[incident.playbook_id]
    events = session.exec(
        select(IncidentEvent).where(IncidentEvent.incident_id == incident.id).order_by(IncidentEvent.at, IncidentEvent.id)
    ).all()
    tasks = session.exec(select(Task).where(Task.incident_id == incident.id).order_by(Task.sort)).all()
    signals = session.exec(select(Signal).where(Signal.incident_id == incident.id).order_by(Signal.received_at)).all()
    people = session.exec(
        select(ExposedPerson).where(ExposedPerson.incident_id == incident.id).order_by(ExposedPerson.id)
    ).all()
    alerts = session.exec(select(AlertOut).where(AlertOut.incident_id == incident.id).order_by(AlertOut.created_at)).all()

    reached = {e.stage: e for e in events if e.stage != "note"}
    clock = []
    for stage in STAGES:
        event = reached.get(stage)
        clock.append(
            {
                "stage": stage,
                "label": STAGE_LABELS[stage],
                "at": iso_z(event.at) if event else None,
                "minutes_from_first_signal": (
                    max(0, int((event.at - incident.first_signal_at).total_seconds() // 60)) if event else None
                ),
                "actor": event.actor if event else None,
                "note": event.note if event else None,
            }
        )

    stocked = readiness.load_stock(session)
    hazard_key = readiness.hazard_key_for(incident.hazard)
    counts = readiness.history_month_counts(session) if hazard_key == "outbreak" else None
    panel = readiness.panel(stocked, hazard_key, incident.lat, incident.lon, incident.district, now, counts)
    routing = readiness.routing_for(stocked, incident.hazard, incident.lat, incident.lon)

    by_status: dict[str, int] = {}
    for person in people:
        by_status[person.contact_status] = by_status.get(person.contact_status, 0) + 1

    hostel = session.get(Hostel, incident.hostel_id) if incident.hostel_id else None

    payload.update(
        {
            "flag": incident.flag,
            "playbook": {
                "id": book["id"],
                "title": book["title"],
                "summary": book["summary"],
                "clinician_note": book["clinician_note"],
                "sources": book.get("sources", []),
            },
            "tasks": [
                {
                    "id": t.id,
                    "key": t.key,
                    "title": t.title,
                    "detail": t.detail,
                    "owner_role": t.owner_role,
                    "due_at": iso_z(t.due_at),
                    "status": t.status,
                    "done_at": iso_z(t.done_at) if t.done_at else None,
                    "done_by": t.done_by,
                    "overdue": t.status != "done" and t.due_at < now and incident.status == "open",
                    "stage": t.stage,
                }
                for t in tasks
            ],
            "clock": clock,
            "timeline": [
                {
                    "stage": e.stage,
                    "label": STAGE_LABELS.get(e.stage, "Note"),
                    "at": iso_z(e.at),
                    "actor": e.actor,
                    "note": e.note,
                    "is_simulated": e.is_simulated,
                }
                for e in events
            ],
            "signals": [_signal_payload(s) for s in signals],
            "readiness": panel,
            "routing": routing.model_dump() if routing else None,
            "recall": {
                "applies": incident.hazard == "methanol",
                "total": len(people),
                "by_status": by_status,
                "people": [
                    {
                        "id": p.id,
                        "label": p.label,
                        "phone": p.phone,
                        "village": p.village,
                        "contact_status": p.contact_status,
                        "feeling": p.feeling,
                        "added_at": iso_z(p.added_at),
                        "is_simulated": True,
                    }
                    for p in people
                ],
                "note": "Synthetic people with obviously fake names and numbers. No real person is listed.",
            },
            "alerts": [
                {
                    "id": a.public_id,
                    "status": a.status,
                    "template_id": a.template_id,
                    "created_at": iso_z(a.created_at),
                    "approved_at": iso_z(a.approved_at) if a.approved_at else None,
                    "texts": a.texts,
                }
                for a in alerts
            ],
            "hostel": {"key": hostel.key, "name": hostel.name, "residents": hostel.residents} if hostel else None,
        }
    )
    return payload
