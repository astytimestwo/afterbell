"""Write endpoints. Operators sign in with a passcode; partner apps send an API key.

Everything stored through these endpoints is marked simulated: this prototype takes
test reports only.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlmodel import Session, select

from app.core.config import get_settings
from app.core.db import get_session
from app.core.security import (
    Actor,
    clear_session,
    is_operator,
    issue_session,
    passcode_matches,
    rate_limit,
    require_operator,
    require_writer,
)
from app.core.timeutil import iso_z, utcnow
from app.models.schemas import (
    CloseIncidentIn,
    EventNoteIn,
    HostelReportIn,
    LoginIn,
    RecallAddIn,
    RecallUpdateIn,
    SignalIn,
    SignalResult,
    TaskUpdateIn,
)
from app.models.tables import ExposedPerson, Hostel, Incident, Task
from app.services import incidents, pipeline
from app.services.redact import redact

router = APIRouter(prefix="/api/v1")
SessionDep = Annotated[Session, Depends(get_session)]
OperatorDep = Annotated[Actor, Depends(require_operator)]
WriterDep = Annotated[Actor, Depends(require_writer)]
write_limit = Depends(rate_limit("write", 40, 60))


def _incident(session: Session, incident_id: str) -> Incident:
    incident = session.exec(select(Incident).where(Incident.public_id == incident_id)).first()
    if incident is None:
        raise HTTPException(404, "Incident not found.")
    return incident


def _detail(session: Session, incident: Incident) -> dict:
    now = utcnow()
    payload = incidents.detail(session, incident, now)
    payload["now"] = iso_z(now)
    return payload


@router.post("/auth/login", tags=["auth"], dependencies=[Depends(rate_limit("login", 5, 60))])
def login(payload: LoginIn, response: Response) -> dict:
    if not get_settings().operator_passcode:
        raise HTTPException(503, "Operator sign-in is not configured on this server.")
    if not passcode_matches(payload.passcode):
        raise HTTPException(401, "Wrong passcode.")
    issue_session(response)
    return {"operator": True}


@router.post("/auth/logout", tags=["auth"])
def logout(request: Request, response: Response) -> dict:
    clear_session(response, request)
    return {"operator": False}


@router.get("/auth/me", tags=["auth"])
def me(request: Request) -> dict:
    return {"operator": is_operator(request), "login_available": bool(get_settings().operator_passcode)}


@router.post(
    "/signals",
    tags=["hub"],
    response_model=SignalResult,
    summary="Send a report to the hub (API key or operator sign-in)",
    dependencies=[write_limit],
)
def post_signal(payload: SignalIn, session: SessionDep, actor: WriterDep) -> SignalResult:
    """Any app can send a report: free text, an optional hazard hint, coordinates and a count.

    The response gives the signal id, the incident it opened or joined, the rule that
    fired, and routing advice (for example the nearest facility with anti-venom).
    """
    if actor.kind == "partner" and payload.source == "unknown":
        payload = payload.model_copy(update={"source": "partner_app", "channel": "api"})
    result = pipeline.ingest_signal(session, payload, now=utcnow(), submitted_by=f"{actor.kind}:{actor.label}")
    session.commit()
    return result


@router.post("/incidents/{incident_id}/tasks/{task_id}", tags=["incidents"], dependencies=[write_limit])
def update_task(incident_id: str, task_id: int, payload: TaskUpdateIn, session: SessionDep, actor: OperatorDep) -> dict:
    incident = _incident(session, incident_id)
    task = session.get(Task, task_id)
    if task is None or task.incident_id != incident.id:
        raise HTTPException(404, "Task not found.")
    if incident.status != "open":
        raise HTTPException(409, "The incident is closed.")
    incidents.set_task(session, incident, task, done=payload.done, actor="Operator", now=utcnow())
    session.commit()
    return _detail(session, incident)


@router.post("/incidents/{incident_id}/notes", tags=["incidents"], dependencies=[write_limit])
def add_note(incident_id: str, payload: EventNoteIn, session: SessionDep, actor: OperatorDep) -> dict:
    incident = _incident(session, incident_id)
    incidents.add_event(session, incident, "note", utcnow(), "Operator", redact(payload.note).text)
    session.commit()
    return _detail(session, incident)


@router.post("/incidents/{incident_id}/close", tags=["incidents"], dependencies=[write_limit])
def close(incident_id: str, payload: CloseIncidentIn, session: SessionDep, actor: OperatorDep) -> dict:
    incident = _incident(session, incident_id)
    if incident.status != "open":
        raise HTTPException(409, "The incident is already closed.")
    now = utcnow()
    incidents.close_incident(
        session, incident, confirmed_cause=payload.confirmed_cause, note=redact(payload.note).text, actor="Operator", now=now
    )
    from app.services import feedback

    feedback.record_outcome(session, incident, now)
    session.commit()
    return _detail(session, incident)


@router.post("/incidents/{incident_id}/recall", tags=["incidents"], dependencies=[write_limit])
def add_recall(incident_id: str, payload: RecallAddIn, session: SessionDep, actor: OperatorDep) -> dict:
    """Adds synthetic people only. The prototype never stores a real person."""
    incident = _incident(session, incident_id)
    if incident.status != "open":
        raise HTTPException(409, "The incident is closed.")
    incidents.add_recall_people(session, incident, payload.count, redact(payload.village).text, utcnow())
    session.commit()
    return _detail(session, incident)


@router.post("/incidents/{incident_id}/recall/{person_id}", tags=["incidents"], dependencies=[write_limit])
def update_recall(incident_id: str, person_id: int, payload: RecallUpdateIn, session: SessionDep, actor: OperatorDep) -> dict:
    incident = _incident(session, incident_id)
    person = session.get(ExposedPerson, person_id)
    if person is None or person.incident_id != incident.id:
        raise HTTPException(404, "Recall entry not found.")
    person.contact_status = payload.contact_status
    if payload.feeling is not None:
        person.feeling = payload.feeling
    person.updated_at = utcnow()
    session.add(person)
    session.commit()
    return _detail(session, incident)


@router.post("/hostels/{key}/reports", tags=["hostels"], dependencies=[write_limit])
def post_hostel_report(key: str, payload: HostelReportIn, session: SessionDep, actor: WriterDep) -> dict:
    """Daily hostel count: residents present, number sick and symptoms. No names."""
    hostel = session.exec(select(Hostel).where(Hostel.key == key)).first()
    if hostel is None:
        raise HTTPException(404, "Hostel not found.")
    if payload.sick > payload.present:
        raise HTTPException(422, "The number sick cannot be more than the residents present.")
    result = pipeline.ingest_hostel_report(session, hostel, payload, now=utcnow(), submitted_by=f"{actor.kind}:{actor.label}")
    session.commit()
    return result


@router.get("/learning-loop/export", tags=["audit"], summary="Download the confirmed outcomes queued for the next training run (operator)")
def export_learning_loop(actor: OperatorDep) -> Response:
    """One labelled example per line, in the same feature-text form the model is trained on."""
    from app.services import feedback

    body = feedback.FEEDBACK_FILE.read_text(encoding="utf-8") if feedback.FEEDBACK_FILE.exists() else ""
    return Response(
        body,
        media_type="application/x-ndjson; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="afterbell-confirmed-outcomes.jsonl"', "X-Content-Type-Options": "nosniff"},
    )
