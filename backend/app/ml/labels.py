"""Map a reported disease name to one of ten cause groups (data/cause_groups.json)."""

from __future__ import annotations

import json
import re
from functools import lru_cache

from app.core.config import DATA_DIR

OTHER = "other_unknown_fever"


@lru_cache(maxsize=1)
def cause_groups() -> dict:
    path = DATA_DIR / "cause_groups.json"
    if not path.exists():
        return {"groups": {}, "order": [], "strip_terms": [], "lab_sentence_cues": []}
    return json.loads(path.read_text(encoding="utf-8"))


def _term_pattern(term: str) -> str:
    # Short codes (ADD, AES, HFMD) must match as whole words; longer terms may be a word's start.
    escaped = re.escape(term.lower())
    return rf"\b{escaped}\b" if len(term) <= 4 else rf"\b{escaped}"


@lru_cache(maxsize=1)
def _patterns() -> tuple[tuple[str, re.Pattern[str]], ...]:
    data = cause_groups()
    out = []
    for key in data.get("order", []):
        terms = data["groups"][key].get("match", [])
        if terms:
            out.append((key, re.compile("|".join(_term_pattern(t) for t in terms))))
    return tuple(out)


def cause_group_for(disease: str) -> str:
    """First group whose match terms appear in the disease name. Order matters."""
    name = re.sub(r"\s+", " ", (disease or "").lower()).strip()
    for key, pattern in _patterns():
        if pattern.search(name):
            return key
    return OTHER


def group_label(key: str) -> str:
    group = cause_groups().get("groups", {}).get(key)
    return group["label"] if group else key.replace("_", " ").capitalize()


def group_order() -> list[str]:
    return list(cause_groups().get("order", []))
