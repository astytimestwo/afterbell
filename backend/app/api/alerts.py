"""Official alerts in (SACHET, real) and the alert composer out (drafts, never sent).

Reads are public. Drafting and approving need operator sign-in and are rate-limited.
"""

from __future__ import annotations

import re
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Response
from sqlmodel import Session, select

from app.core.db import get_session
from app.core.geo import district_point, find_block
from app.core.security import Actor, rate_limit, require_operator
from app.core.timeutil import iso_z, utcnow
from app.models.schemas import AlertDraftIn
from app.models.tables import AlertOut, Incident
from app.services import alerts, cap, incidents, sachet

router = APIRouter(prefix="/api/v1")
SessionDep = Annotated[Session, Depends(get_session)]
OperatorDep = Annotated[Actor, Depends(require_operator)]
write_limit = Depends(rate_limit("write", 40, 60))
IdPath = Annotated[str, Path(min_length=1, max_length=40)]

# Sample values for the public template preview (simulated, marked as such).
SAMPLE_AREA = "Simulia block"
SAMPLE_DISTRICT = "Balasore"
SAMPLE_SINCE = date(2026, 12, 2)


def _incident(session: Session, incident_id: str) -> Incident:
    incident = session.exec(select(Incident).where(Incident.public_id == incident_id)).first()
    if incident is None:
        raise HTTPException(404, "Incident not found.")
    return incident


def _alert(session: Session, alert_id: str) -> tuple[AlertOut, Incident]:
    alert = session.exec(select(AlertOut).where(AlertOut.public_id == alert_id)).first()
    incident = session.get(Incident, alert.incident_id) if alert is not None else None
    if alert is None or incident is None:
        raise HTTPException(404, "Alert not found.")
    return alert, incident


def _detail(session: Session, incident: Incident) -> dict:
    now = utcnow()
    payload = incidents.detail(session, incident, now)
    payload["now"] = iso_z(now)
    return payload


@router.get("/official-alerts", tags=["official alerts"], summary="Official alerts from SACHET (real data), Odisha first")
def official_alerts(session: SessionDep) -> dict:
    """Alerts from SACHET, India's national alert feed, cached on the server.

    `state` is `live` when the last poll worked, `cached` when it failed and stored alerts
    are shown, and `off` when polling is disabled or has never worked.
    """
    return sachet.public_payload(session, utcnow())


@router.get("/alert-templates", tags=["alerts"], summary="The public-alert templates and their review status")
def alert_templates() -> dict:
    data = alerts.templates()
    return {
        "templates": [alerts.template_payload(template_id) for template_id in data["templates"]],
        "review_labels": alerts.REVIEW_LABELS,
        "note": "English is the source text. Hindi and Odia are machine-drafted and marked for review "
        "until a speaker checks them. Alerts are drafted and previewed only, never sent.",
    }


@router.get(
    "/alert-templates/{template_id}/preview",
    tags=["alerts"],
    summary="A template rendered with sample values, with its CAP file (status Exercise)",
)
def preview_template(template_id: IdPath) -> dict:
    if template_id not in alerts.templates()["templates"]:
        raise HTTPException(404, "Template not found.")
    block = find_block("Simulia", SAMPLE_DISTRICT)
    lat, lon = (block.lat, block.lon) if block else district_point(SAMPLE_DISTRICT)
    payload = alerts.preview(
        template_id,
        area=SAMPLE_AREA,
        district=SAMPLE_DISTRICT,
        since=SAMPLE_SINCE,
        lat=lat,
        lon=lon,
        now=utcnow(),
    )
    payload["validation"] = cap.validate_cap(payload["cap_xml"])
    payload["sample"] = {
        "area": SAMPLE_AREA,
        "district": SAMPLE_DISTRICT,
        "since": alerts.since_text(SAMPLE_SINCE, "en"),
        "is_simulated": True,
    }
    payload["note"] = "Sample values, not a real incident. Exercise only; nothing is sent."
    return payload


@router.post(
    "/incidents/{incident_id}/alerts",
    tags=["alerts"],
    summary="Draft the public alert for an incident (operator). Never sent.",
    dependencies=[write_limit],
)
def draft_alert(
    incident_id: IdPath, session: SessionDep, actor: OperatorDep, payload: AlertDraftIn | None = None
) -> dict:
    incident = _incident(session, incident_id)
    if incident.status != "open":
        raise HTTPException(409, "The incident is closed.")
    template_id = payload.template_id if payload else None
    if template_id is not None and template_id not in alerts.templates()["templates"]:
        raise HTTPException(422, "Unknown alert template.")
    try:
        alerts.draft_alert(session, incident, now=utcnow(), actor="Operator", template_id=template_id)
    except LookupError:
        raise HTTPException(409, "No alert template fits this incident. Choose one.") from None
    session.commit()
    return _detail(session, incident)


@router.post(
    "/alerts/{alert_id}/approve",
    tags=["alerts"],
    summary="Operator sign-off on a drafted alert. Sends nothing.",
    dependencies=[write_limit],
)
def approve_alert(alert_id: IdPath, session: SessionDep, actor: OperatorDep) -> dict:
    alert, incident = _alert(session, alert_id)
    if incident.status != "open":
        raise HTTPException(409, "The incident is closed.")
    alerts.approve_alert(session, alert, incident, now=utcnow(), actor="Operator")
    session.commit()
    return _detail(session, incident)


@router.get("/alerts/{alert_id}", tags=["alerts"], summary="A drafted alert with its texts and CAP file")
def get_alert(alert_id: IdPath, session: SessionDep) -> dict:
    alert, incident = _alert(session, alert_id)
    return alerts.alert_payload(alert, incident)


@router.get(
    "/alerts/{alert_id}/cap.xml",
    tags=["alerts"],
    summary="Download the CAP 1.2 file (status Exercise)",
    response_class=Response,
)
def get_alert_cap(alert_id: IdPath, session: SessionDep) -> Response:
    alert, _incident_row = _alert(session, alert_id)
    safe_id = re.sub(r"[^A-Za-z0-9_-]", "", alert.public_id) or "alert"
    return Response(
        content=alert.cap_xml.encode("utf-8"),
        media_type="application/xml; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="afterbell-exercise-{safe_id}.xml"',
            "X-Content-Type-Options": "nosniff",
        },
    )
