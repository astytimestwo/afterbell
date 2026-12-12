"""Turn a national outbreak report row into a training example without leaking the answer.

The narratives usually state the diagnosis ("samples tested positive for hepatitis A").
A model trained on that text would only learn to read the diagnosis. The real task is
suggesting a cause from what is known before lab results. So, for every row:

1. sentences about lab results are dropped;
2. disease names are removed from what is left;
3. the same rule-based reader used for live reports pulls out symptoms, setting,
   exposure and age group;
4. the model input is the structured feature text built from those fields plus the
   month. It never contains free text.

Live signals go through steps 3 and 4 too, so training and serving match.
"""

from __future__ import annotations

import re
from datetime import date
from functools import lru_cache

from app.ml.features import build_feature_text
from app.ml.labels import cause_group_for, cause_groups
from app.services.extraction import rule_extract

_SENTENCE = re.compile(r"(?<=[.;!?])\s+|\s*\n\s*")


@lru_cache(maxsize=1)
def _strip_pattern() -> re.Pattern[str]:
    terms = sorted(cause_groups().get("strip_terms", []), key=len, reverse=True)
    if not terms:
        return re.compile(r"(?!x)x")
    return re.compile(r"\b(?:" + "|".join(re.escape(t) for t in terms) + r")\w*", re.IGNORECASE)


def remove_lab_sentences(text: str) -> str:
    cues = [c.lower() for c in cause_groups().get("lab_sentence_cues", [])]
    kept = []
    for sentence in _SENTENCE.split(text or ""):
        lowered = f" {sentence.lower()} "
        if sentence.strip() and not any(cue in lowered for cue in cues):
            kept.append(sentence.strip())
    return " ".join(kept)


def remove_disease_names(text: str) -> str:
    return re.sub(r"\s{2,}", " ", _strip_pattern().sub(" ", text)).strip()


def clean_narrative(text: str) -> str:
    """What a field officer could have written before any lab result came back."""
    return remove_disease_names(remove_lab_sentences(text))


def example_from_row(row: dict) -> dict | None:
    """One labelled example from a parsed outbreak row, or None when it has no usable date."""
    start = row.get("start_date") or row.get("report_date")
    if not start:
        return None
    month = date.fromisoformat(start).month
    fields = rule_extract(clean_narrative(row.get("narrative") or ""))
    return {
        "id": row["outbreak_id"],
        "text": build_feature_text(fields.symptoms, fields.setting, fields.exposure, fields.age_group, month),
        "label": cause_group_for(row.get("disease") or ""),
        "year": int(row["year"]),
        "week": int(row["week"]),
        "state_code": row.get("state_code"),
        "has_symptoms": bool(fields.symptoms),
    }
