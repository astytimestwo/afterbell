"""Local redaction of names and phone numbers.

Runs before any text is stored or sent to an LLM. It is pattern-based, so it
catches phone numbers reliably and names only where the wording gives them away
(a title, "name is", "son of"). The UI says so.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field

_EMAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
_ID_NUMBER = re.compile(r"(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)")
_MOBILE = re.compile(r"(?<![\d+])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)")
_MOBILE_PLUS = re.compile(r"\+91[\s-]?[6-9]\d{4}[\s-]?\d{5}(?!\d)")
_LANDLINE = re.compile(r"(?<!\d)0\d{2,4}[\s-]\d{6,8}(?!\d)")
_NAME_WORDS = r"((?:[A-Z][a-z]{1,20}\.?\s?){1,3})"
_TITLED_NAME = re.compile(r"\b(Mr|Mrs|Ms|Shri|Sri|Smt|Kumari|Dr|Late)\.?\s+" + _NAME_WORDS)
_CUED_NAME = re.compile(
    r"\b((?i:name is|patient name|s/o|d/o|w/o|c/o|son of|daughter of|wife of|husband of"
    r"|(?:man|woman|boy|girl|person|patient|child|student|worker|labourer) named)[:\s]+)" + _NAME_WORDS
)


@dataclass
class Redaction:
    text: str
    items: list[dict] = field(default_factory=list)

    @property
    def total(self) -> int:
        return sum(item["count"] for item in self.items)


def redact(text: str) -> Redaction:
    """Return the text with phone numbers, emails, id numbers and cued names masked."""
    counts: dict[str, int] = {}

    def plain(kind: str) -> Callable[[re.Match[str]], str]:
        def repl(_match: re.Match[str]) -> str:
            counts[kind] = counts.get(kind, 0) + 1
            return f"[{kind}]"

        return repl

    def keep_cue(kind: str) -> Callable[[re.Match[str]], str]:
        def repl(match: re.Match[str]) -> str:
            counts[kind] = counts.get(kind, 0) + 1
            tail = " " if match.group(2).endswith(" ") else ""
            return f"{match.group(1).rstrip()} [{kind}]{tail}"

        return repl

    out = _EMAIL.sub(plain("email"), text)
    out = _ID_NUMBER.sub(plain("id number"), out)
    out = _MOBILE_PLUS.sub(plain("phone"), out)
    out = _MOBILE.sub(plain("phone"), out)
    out = _LANDLINE.sub(plain("phone"), out)
    out = _TITLED_NAME.sub(keep_cue("name"), out)
    out = _CUED_NAME.sub(keep_cue("name"), out)
    return Redaction(text=out, items=[{"kind": kind, "count": count} for kind, count in sorted(counts.items())])
