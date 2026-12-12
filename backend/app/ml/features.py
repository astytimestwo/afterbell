"""One feature text for training rows and live signals, so training and serving match.

The text holds only what is known before lab results: symptoms, setting, exposure,
age group and month. It never holds a disease name.
"""

from __future__ import annotations

MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")


def build_feature_text(
    symptoms: list[str],
    setting: str | None,
    exposure: str | None,
    age_group: str | None,
    month: int | None,
) -> str:
    parts = [
        "symptoms: " + (", ".join(sorted(s.replace("_", " ") for s in symptoms)) or "not stated"),
        "setting: " + (setting or "unknown").replace("_", " "),
        "exposure: " + (exposure or "none_known").replace("_", " "),
        "ages: " + (age_group or "not stated"),
        "month: " + (MONTHS[month - 1] if month and 1 <= month <= 12 else "not stated"),
    ]
    return "; ".join(parts)
