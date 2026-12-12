"""The learning loop: confirmed outcomes queued for the next training run.

When an operator closes an incident with a confirmed cause, one labelled example is
appended to a file. Nothing retrains by itself: the team exports the file and trains
again by hand.
"""

from __future__ import annotations

import json
from datetime import datetime

from sqlmodel import Session, select

from app.core.config import VAR_DIR
from app.core.timeutil import iso_z, to_ist
from app.ml.features import build_feature_text
from app.models.tables import Incident, Signal

FEEDBACK_FILE = VAR_DIR / "feedback.jsonl"


def record_outcome(session: Session, incident: Incident, now: datetime) -> dict | None:
    if not incident.confirmed_cause:
        return None
    signals = session.exec(select(Signal).where(Signal.incident_id == incident.id)).all()
    symptoms: list[str] = []
    setting, exposure, ages = "unknown", "none_known", None
    for signal in signals:
        extracted = signal.extracted or {}
        for symptom in extracted.get("symptoms", []):
            if symptom not in symptoms:
                symptoms.append(symptom)
        if extracted.get("setting", "unknown") != "unknown":
            setting = extracted["setting"]
        if extracted.get("exposure", "none_known") != "none_known":
            exposure = extracted["exposure"]
        ages = extracted.get("age_group") or ages
    example = {
        "incident_id": incident.public_id,
        "closed_at": iso_z(now),
        "text": build_feature_text(symptoms, setting, exposure, ages, to_ist(incident.first_signal_at).month),
        "label": incident.confirmed_cause,
        "suggested": (incident.likely_cause or {}).get("group"),
        "suggested_by": (incident.likely_cause or {}).get("source"),
        "is_simulated": incident.is_simulated,
    }
    VAR_DIR.mkdir(parents=True, exist_ok=True)
    with FEEDBACK_FILE.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(example, ensure_ascii=False) + "\n")
    return example


def queued_count() -> int:
    if not FEEDBACK_FILE.exists():
        return 0
    with FEEDBACK_FILE.open(encoding="utf-8") as handle:
        return sum(1 for line in handle if line.strip())
