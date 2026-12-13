"""The Simulia replay.

Two tracks side by side: what happened (real events, each with its source) and what
Afterbell would have shown (invented reports run through the real pipeline on the
scenario's own clock). It runs in a private in-memory database with the LLM off, so
it needs no network and no keys, and it never touches live data.

Be exact about the claim: the replay shows that the antidote gap and the recall list
would have been visible within minutes of the first reports. It does not claim the
antidote would have arrived sooner or that lives would have been saved.
"""

from __future__ import annotations

import json
import threading
from datetime import datetime

from sqlmodel import Session, select

from app.core.config import DATA_DIR
from app.core.db import memory_engine
from app.core.timeutil import IST, format_ist, iso_z, to_naive_utc
from app.models.schemas import SignalIn
from app.models.tables import ExposedPerson, Incident, Task
from app.services import incidents, pipeline
from app.services.extraction import symptom_label
from app.services.seed import seed_reference

_cache: dict[str, dict] = {}
_lock = threading.Lock()


def _ist(text: str) -> datetime:
    return to_naive_utc(datetime.fromisoformat(text).replace(tzinfo=IST))


def scenario(scenario_id: str = "simulia") -> dict:
    return json.loads((DATA_DIR / f"scenario_{scenario_id}.json").read_text(encoding="utf-8"))


def _apply(session: Session, step: dict, incident: Incident | None, now: datetime, caps: dict[str, str]) -> tuple[Incident | None, dict]:
    """Run one simulated step. Returns the incident and what to show for the step."""
    kind = step["kind"]
    actor = step.get("actor", "Operator")
    info: dict = {}

    if kind == "signal":
        spec = step["signal"]
        result = pipeline.ingest_signal(
            session,
            SignalIn(text=spec["text"], source=spec.get("source", "unknown"), channel=spec.get("channel", "text")),
            now=now,
            submitted_by="replay",
            use_llm=False,
        )
        if result.incident_id:
            incident = session.exec(select(Incident).where(Incident.public_id == result.incident_id)).first()
        fields = result.extracted
        info = {
            "text": spec["text"],
            "source_label": incidents.SOURCE_LABELS.get(spec.get("source", "unknown"), "Report"),
            "read": {
                "place": ", ".join(p for p in (f"{result.block} block" if result.block else None, result.district) if p),
                "number_ill": fields.number_ill,
                "deaths": fields.deaths,
                "exposure": fields.exposure,
                "symptoms": [symptom_label(s) for s in fields.symptoms],
            },
            "rule": result.rule["label"] if result.rule else None,
            "matched": result.rule["matched"] if result.rule else [],
            "incident_created": result.incident_created,
            "joined": bool(result.incident_id and not result.incident_created),
            "extraction_mode": result.extraction_mode,
        }
        return incident, info

    if incident is None:
        return incident, info

    def complete(task_key: str) -> None:
        task = session.exec(select(Task).where(Task.incident_id == incident.id, Task.key == task_key)).first()
        if task is not None:
            incidents.set_task(session, incident, task, done=True, actor=f"{actor} (simulated)", now=now)

    if kind == "task":
        complete(step["task_key"])
    elif kind == "recall":
        incidents.add_recall_people(session, incident, int(step["count"]), step.get("village", ""), now)
        if step.get("task_key"):
            complete(step["task_key"])
        info = {"added": int(step["count"])}
    elif kind == "recall_status":
        people = session.exec(
            select(ExposedPerson)
            .where(ExposedPerson.incident_id == incident.id, ExposedPerson.contact_status == "not_contacted")
            .order_by(ExposedPerson.id)
        ).all()
        cursor = 0
        for status, count in step.get("updates", {}).items():
            for person in people[cursor : cursor + int(count)]:
                person.contact_status = status
                person.updated_at = now
                session.add(person)
            cursor += int(count)
        incidents.add_event(session, incident, "note", now, f"{actor} (simulated)", step["title"] + ".")
    elif kind == "alert_draft":
        try:
            from app.services import alerts
        except ImportError:
            info = {"skipped": "The alert composer is not installed in this build."}
        else:
            alert = alerts.draft_alert(session, incident, now=now, actor=f"{actor} (simulated)")
            session.flush()
            caps[alert.public_id] = alert.cap_xml
    return incident, info


def _build(scenario_id: str) -> dict:
    data = scenario(scenario_id)
    steps = sorted(data["simulated_track"], key=lambda s: s["at_ist"])
    frames: list[dict] = []
    caps: dict[str, str] = {}
    engine = memory_engine()
    with Session(engine) as session:
        seed_reference(session, _ist(steps[0]["at_ist"]))
        incident: Incident | None = None
        for index, step in enumerate(steps):
            now = _ist(step["at_ist"])
            incident, info = _apply(session, step, incident, now, caps)
            session.commit()
            if incident is not None:
                session.refresh(incident)
            frames.append(
                {
                    "index": index,
                    "at": iso_z(now),
                    "when": format_ist(now),
                    "kind": step["kind"],
                    "title": step["title"],
                    "actor": step.get("actor"),
                    "info": info,
                    "incident": incidents.detail(session, incident, now) if incident is not None else None,
                    "is_simulated": True,
                }
            )
    engine.dispose()

    real = [
        {
            "key": event["key"],
            "at": iso_z(_ist(event["sort_ist"])),
            "when": event["when"],
            "time_known": bool(event.get("time_known")),
            "text": event["text"],
            "sources": event["sources"],
            "highlight": event.get("highlight"),
            "is_simulated": False,
        }
        for event in sorted(data["real_track"], key=lambda e: e["sort_ist"])
    ]

    gap_frame = next((f for f in frames if f["incident"] and f["incident"]["readiness"]["gap"]), None)
    alert_frame = next((f for f in frames if f["incident"] and f["incident"]["alerts"]), None)
    last = frames[-1]["incident"] if frames else None
    antidote = next((e for e in real if e["highlight"] == "antidote"), None)
    first_official = next((e for e in real if e["key"] == "seven-deaths"), None)
    return {
        "id": data["id"],
        "title": data["title"],
        "subtitle": data["subtitle"],
        "claim": data["claim"],
        "simulated_note": data["simulated_note"],
        "death_count_note": data["death_count_note"],
        "real_track": real,
        "frames": frames,
        "cap_by_alert": caps,
        "milestones": {
            "first_report_at": frames[0]["at"] if frames else None,
            "gap_visible_at": gap_frame["at"] if gap_frame else None,
            "alert_drafted_at": alert_frame["at"] if alert_frame else None,
            "recall_total": last["recall"]["total"] if last else 0,
            "simulation_ends_at": frames[-1]["at"] if frames else None,
            "real_antidote_arrival": antidote,
            "real_first_official_report": first_official,
        },
        "runs_offline": True,
        "extraction_mode": "rules",
    }


def get_replay(scenario_id: str = "simulia") -> dict:
    """Built once per process and cached: the scenario is a fixed file."""
    with _lock:
        if scenario_id not in _cache:
            _cache[scenario_id] = _build(scenario_id)
        return _cache[scenario_id]


def reset() -> None:
    with _lock:
        _cache.clear()
