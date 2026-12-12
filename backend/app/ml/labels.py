"""Map a reported disease name to one of about ten cause groups (data/cause_groups.json)."""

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
        return {"groups": {}, "order": []}
    return json.loads(path.read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _patterns() -> tuple[tuple[str, re.Pattern[str]], ...]:
    data = cause_groups()
    out = []
    for key in data.get("order", []):
        terms = data["groups"][key].get("match", [])
        if terms:
            out.append((key, re.compile("|".join(re.escape(t.lower()) for t in terms))))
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
