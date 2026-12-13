"""Alert composer: a public alert drafted in English, Hindi and Odia, with a CAP 1.2 file.

Drafted and previewed only, never sent. Approval is an operator's sign-off on the draft
and sends nothing either. The CAP file always has status Exercise. Hindi and Odia texts
were machine-drafted and stay marked "needs review" until a speaker checks them.
"""

from __future__ import annotations

import json
import re
from datetime import date, datetime
from functools import lru_cache

from sqlmodel import Session, select

from app.core.config import DATA_DIR
from app.core.timeutil import iso_z, ist_date
from app.models.tables import AlertOut, Incident, Task
from app.services import cap, incidents

REVIEW_LABELS = {
    "source_text": "Source text",
    "needs_review": "Machine-translated, needs review",
    "reviewed": "Reviewed",
}
_PLACEHOLDER = re.compile(r"\{(area|district|since)\}")
_MONTHS = (
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)  # fmt: skip
UNKNOWN_DISTRICT = "[district not known]"
UNKNOWN_AREA = "[area not known]"


@lru_cache(maxsize=1)
def templates() -> dict:
    """The template file: `languages` and `templates`. Texts are read as written there."""
    raw = json.loads((DATA_DIR / "alert_templates.json").read_text(encoding="utf-8"))
    return {"languages": raw["languages"], "templates": raw["templates"]}


def template_for(hazard: str) -> str | None:
    """The id of the template whose `hazards` list contains the incident's hazard."""
    for template_id, template in templates()["templates"].items():
        if hazard in template.get("hazards", []):
            return template_id
    return None


def since_text(day: date, lang: str) -> str:
    """'3 December' in English. Hindi and Odia get the plain date in digits, 3.12.2026."""
    if lang == "en":
        return f"{day.day} {_MONTHS[day.month - 1]}"
    return f"{day.day}.{day.month}.{day.year}"


def _review(value: str | None) -> str:
    return value if value in REVIEW_LABELS else "needs_review"


def _fill(text: str, values: dict[str, str]) -> str:
    return _PLACEHOLDER.sub(lambda match: values[match.group(1)], text)


def render_texts(template_id: str, *, area: str, district: str, since: date | str) -> dict:
    """{lang: {language, cap_code, headline, description, instruction, review, review_label}}.

    Headlines carry the exercise prefix ("EXERCISE: ", "अभ्यास: ", "ଅଭ୍ୟାସ: ") here as well
    as in the CAP file, so a copied text still says what it is.
    """
    data = templates()
    template = data["templates"][template_id]
    texts: dict[str, dict] = {}
    for lang in cap.LANGUAGE_ORDER:
        source = template["texts"].get(lang)
        if not source:
            continue
        values = {
            "area": area,
            "district": district,
            "since": since if isinstance(since, str) else since_text(since, lang),
        }
        review = _review(source.get("review"))
        texts[lang] = {
            "language": data["languages"][lang]["name"],
            "cap_code": data["languages"][lang]["cap_code"],
            "headline": cap.exercise_headline(lang, _fill(source["headline"], values)),
            "description": _fill(source["description"], values),
            "instruction": _fill(source["instruction"], values),
            "review": review,
            "review_label": REVIEW_LABELS[review],
            "reviewed_by": source.get("reviewed_by"),
        }
    return texts


def area_text(incident: Incident) -> tuple[str, str]:
    """(area, district) for the placeholders: "<block> block", else the place, else the district."""
    district = incident.district or UNKNOWN_DISTRICT
    if incident.block:
        area = f"{incident.block} block"
    elif incident.place:
        area = incident.place
    else:
        area = incident.district or UNKNOWN_AREA
    return area, district


def area_desc(area: str, district: str | None) -> str:
    """CAP areaDesc, for example "Simulia block, Balasore district, Odisha"."""
    parts = []
    if area and area != district:
        parts.append(area)
    if district and district != UNKNOWN_DISTRICT:
        parts.append(f"{district} district")
    parts.append("Odisha")
    return ", ".join(parts)


def _infos(texts: dict) -> list[cap.InfoText]:
    languages = templates()["languages"]
    return [
        cap.InfoText(
            lang=lang,
            language=languages[lang]["cap_code"],
            headline=texts[lang]["headline"],
            description=texts[lang]["description"],
            instruction=texts[lang]["instruction"],
        )
        for lang in cap.LANGUAGE_ORDER
        if lang in texts
    ]


def _cap_for(incident: Incident, alert_id: str, template_id: str, texts: dict, now: datetime) -> str:
    template = templates()["templates"][template_id]
    area, district = area_text(incident)
    return cap.build_cap(
        incident_id=incident.public_id,
        alert_id=alert_id,
        now=now,
        template=template,
        infos=_infos(texts),
        area_desc=area_desc(area, district),
        lat=incident.lat,
        lon=incident.lon,
        radius_km=template.get("radius_km"),
    )


def draft_alert(
    session: Session,
    incident: Incident,
    *,
    now: datetime,
    actor: str = "Operator",
    template_id: str | None = None,
) -> AlertOut:
    """Draft an alert for the incident and log it on the clock. Raises LookupError for an unknown template."""
    chosen = template_id or template_for(incident.hazard)
    if chosen is None or chosen not in templates()["templates"]:
        raise LookupError("No alert template fits this incident.")
    area, district = area_text(incident)
    texts = render_texts(chosen, area=area, district=district, since=ist_date(incident.first_signal_at))
    alert_id = incidents.new_id("ALT")
    alert = AlertOut(
        public_id=alert_id,
        incident_id=incident.id,  # type: ignore[arg-type]
        template_id=chosen,
        status="draft",
        texts=texts,
        cap_xml=_cap_for(incident, alert_id, chosen, texts, now),
        created_at=now,
        created_by=actor,
        is_simulated=True,
    )
    session.add(alert)
    title = templates()["templates"][chosen]["title"]
    logged = incidents.add_event(
        session, incident, "alert_drafted", now, actor,
        f"Alert drafted ({title}) in English, Hindi and Odia. Exercise only; nothing was sent.",
    )  # fmt: skip
    if logged is None:
        incidents.add_event(
            session, incident, "note", now, actor,
            f"Another alert draft made ({title}). Exercise only; nothing was sent.",
        )  # fmt: skip
    session.flush()
    task = session.exec(
        select(Task).where(Task.incident_id == incident.id, Task.key == "draft_alert", Task.status != "done")
    ).first()
    if task is not None:
        incidents.set_task(session, incident, task, done=True, actor=actor, now=now)
    session.flush()
    return alert


def approve_alert(session: Session, alert: AlertOut, incident: Incident, *, now: datetime, actor: str) -> AlertOut:
    """Operator sign-off on a draft. The CAP file is rebuilt, still status Exercise. Nothing is sent."""
    if alert.status == "approved":
        return alert
    alert.status = "approved"
    alert.approved_at = now
    alert.cap_xml = _cap_for(incident, alert.public_id, alert.template_id, alert.texts, now)
    session.add(alert)
    logged = incidents.add_event(
        session, incident, "alert_approved", now, actor,
        "Alert approved by the operator for the exercise. Nothing was sent.",
    )  # fmt: skip
    if logged is None:
        incidents.add_event(session, incident, "note", now, actor, "Another alert draft approved. Nothing was sent.")
    session.flush()
    return alert


def preview(
    template_id: str,
    *,
    area: str,
    district: str,
    since: date | str,
    lat: float | None,
    lon: float | None,
    now: datetime,
) -> dict:
    """Rendered texts and CAP XML for a template with the given values. Stores nothing."""
    template = templates()["templates"][template_id]
    texts = render_texts(template_id, area=area, district=district, since=since)
    xml = cap.build_cap(
        incident_id="PREVIEW",
        alert_id=template_id,
        now=now,
        template=template,
        infos=_infos(texts),
        area_desc=area_desc(area, district),
        lat=lat,
        lon=lon,
        radius_km=template.get("radius_km"),
    )
    return {
        "template_id": template_id,
        "title": template["title"],
        "texts": texts,
        "cap_xml": xml,
        "is_simulated": True,
    }


def template_payload(template_id: str) -> dict:
    """A template as stored, with placeholders, plus its review status per language."""
    data = templates()
    template = data["templates"][template_id]
    return {
        "id": template_id,
        "title": template["title"],
        "hazards": template.get("hazards", []),
        "event": template["event"],
        "category": template.get("category", "Health"),
        "urgency": template["urgency"],
        "severity": template["severity"],
        "certainty": template["certainty"],
        "response_type": template["response_type"],
        "expires_hours": template.get("expires_hours"),
        "radius_km": template.get("radius_km"),
        "texts": {
            lang: {
                "language": data["languages"][lang]["name"],
                "cap_code": data["languages"][lang]["cap_code"],
                "headline": source["headline"],
                "description": source["description"],
                "instruction": source["instruction"],
                "review": _review(source.get("review")),
                "review_label": REVIEW_LABELS[_review(source.get("review"))],
                "reviewed_by": source.get("reviewed_by"),
            }
            for lang in cap.LANGUAGE_ORDER
            if (source := template["texts"].get(lang))
        },
    }


def alert_payload(alert: AlertOut, incident: Incident) -> dict:
    template = templates()["templates"].get(alert.template_id, {})
    return {
        "id": alert.public_id,
        "incident_id": incident.public_id,
        "incident_title": incident.title,
        "template_id": alert.template_id,
        "template_title": template.get("title", alert.template_id),
        "status": alert.status,
        "status_label": "Approved (operator sign-off, not sent)" if alert.status == "approved" else "Draft",
        "created_at": iso_z(alert.created_at),
        "created_by": alert.created_by,
        "approved_at": iso_z(alert.approved_at) if alert.approved_at else None,
        "texts": alert.texts,
        "cap_status": "Exercise",
        "cap_xml": alert.cap_xml,
        "cap_url": f"/api/v1/alerts/{alert.public_id}/cap.xml",
        "validation": cap.validate_cap(alert.cap_xml),
        "sent": False,
        "is_simulated": alert.is_simulated,
        "note": "Drafted and previewed only. Afterbell never sends alerts; the CAP file has status Exercise.",
    }
