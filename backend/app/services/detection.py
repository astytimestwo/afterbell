"""Detection rules. Rule-based and explainable.

Each check returns a Detection whose `flag` is shown on the incident page under
"Why was this flagged?" with the rule text and the numbers that met it.
Thresholds live in data/thresholds.json.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache

from app.core.config import DATA_DIR
from app.models.schemas import EXPOSURE_LABELS, ExtractedFields
from app.services.extraction import symptom_label, syndrome_label

_SNAKE = re.compile(r"snake|cobra|krait|viper|saanp|saamp|sapa\b|सांप|ସାପ", re.IGNORECASE)


@lru_cache(maxsize=1)
def thresholds() -> dict:
    return json.loads((DATA_DIR / "thresholds.json").read_text(encoding="utf-8"))


@dataclass(frozen=True)
class Detection:
    hazard: str  # methanol, snakebite, cluster, hostel_outbreak
    rule_id: str
    severity: str
    flag: dict


def _flag(rule_id: str, matched: list[str], facts: list[dict]) -> dict:
    rule = thresholds()[rule_id]
    return {
        "rule_id": rule_id,
        "label": rule["label"],
        "rule_text": rule["rule_text"],
        "basis": "Rule-based",
        "matched": matched,
        "facts": facts,
    }


def check_methanol(fields: ExtractedFields) -> Detection | None:
    rule = thresholds()["methanol"]
    if fields.exposure != "liquor":
        return None
    danger = [s for s in fields.symptoms if s in rule["danger_symptoms"]]
    ill = fields.number_ill or 0
    deaths = fields.deaths or 0
    matched: list[str] = []
    if danger:
        matched.append("Liquor exposure with " + ", ".join(symptom_label(s).lower() for s in danger))
    if ill >= rule["min_ill"]:
        matched.append(f"Liquor exposure with {ill} people ill (threshold {rule['min_ill']})")
    if deaths >= rule["min_deaths"]:
        matched.append(f"Liquor exposure with {deaths} death{'s' if deaths != 1 else ''}")
    if not matched:
        return None
    facts = [
        {"label": "Exposure", "value": EXPOSURE_LABELS["liquor"]},
        {"label": "Danger symptoms", "value": ", ".join(symptom_label(s) for s in danger) or "None reported"},
        {"label": "People ill", "value": str(ill) if fields.number_ill is not None else "Not stated"},
        {"label": "Deaths", "value": str(deaths) if fields.deaths is not None else "None reported"},
    ]
    return Detection("methanol", "methanol", rule["severity"], _flag("methanol", matched, facts))


def check_snakebite(fields: ExtractedFields, text: str, hazard_hint: str | None) -> Detection | None:
    if hazard_hint != "snakebite" and not (fields.exposure == "animal_bite" and _SNAKE.search(text)):
        return None
    rule = thresholds()["snakebite"]
    facts = [
        {"label": "Exposure", "value": "Snakebite"},
        {"label": "People bitten", "value": str(fields.number_ill or 1)},
    ]
    return Detection("snakebite", "snakebite", rule["severity"], _flag("snakebite", ["A snakebite was reported"], facts))


def check_hostel(sick: int, present: int, previous_counts: list[int]) -> Detection | None:
    """`previous_counts` are the sick counts for up to seven earlier days, oldest first."""
    rule = thresholds()["hostel_cluster"]
    if sick < rule["min_sick"]:
        return None
    window = previous_counts[-rule["baseline_days"] :]
    average = sum(window) / len(window) if window else None
    share = sick / present if present > 0 else None
    matched: list[str] = []
    if average is not None and sick >= rule["baseline_multiplier"] * average:
        matched.append(
            f"{sick} sick today is at least double the average of {average:.1f} over the {len(window)} earlier day{'s' if len(window) != 1 else ''} on record"
        )
    if share is not None and share >= rule["resident_share"]:
        matched.append(f"{sick} sick is {share:.0%} of the {present} residents present (threshold {rule['resident_share']:.0%})")
    if not matched:
        return None
    facts = [
        {"label": "Sick today", "value": str(sick)},
        {"label": "Residents present", "value": str(present)},
        {
            "label": f"Average over the previous {len(window)} day{'s' if len(window) != 1 else ''}",
            "value": f"{average:.1f}" if average is not None else "No earlier reports",
        },
        {"label": "Share of residents", "value": f"{share:.0%}" if share is not None else "Not known"},
    ]
    return Detection("hostel_outbreak", "hostel_cluster", rule["severity"], _flag("hostel_cluster", matched, facts))


def check_cluster(people: int, reports: int, syndrome: str, area: str) -> Detection | None:
    rule = thresholds()["general_cluster"]
    if people < rule["min_people"]:
        return None
    label = syndrome_label(syndrome)
    matched = [f"{people} people with {label.lower()} in {area} within {rule['window_hours']} hours (threshold {rule['min_people']})"]
    facts = [
        {"label": "Syndrome", "value": label},
        {"label": "People ill", "value": str(people)},
        {"label": "Reports", "value": str(reports)},
        {"label": "Area", "value": area},
    ]
    return Detection("cluster", "general_cluster", rule["severity"], _flag("general_cluster", matched, facts))
