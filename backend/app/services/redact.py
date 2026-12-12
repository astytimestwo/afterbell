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
# Ten digits starting 6 to 9, written together or in groups (98765 43210, 987-654-3210),
# with an optional +91, 91 or 0 in front. At most three separators, so a run of separate
# small numbers is not mistaken for a phone number.
_MOBILE = re.compile(r"(?<![\d+])(?:\+?91[\s-]?|0)?[6-9]\d(?:[\s-]?\d){8}(?!\d)")
_MOBILE_PLUS = re.compile(r"\+91[\s-]?[6-9]\d(?:[\s-]?\d){8}(?!\d)")
# Devanagari and Odia digits are read as ordinary digits when looking for numbers.
_INDIC_DIGITS = str.maketrans("०१२३४५६७८९୦୧୨୩୪୫୬୭୮୯", "01234567890123456789")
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

    def digits(pattern: re.Pattern[str], kind: str, value: str, max_separators: int | None = None) -> str:
        """Mask number matches. Matching runs on a copy with Indic digits mapped to ASCII;
        the copy has the same length, so the spans apply to the original text."""
        probe = value.translate(_INDIC_DIGITS)
        pieces: list[str] = []
        last = 0
        for match in pattern.finditer(probe):
            if max_separators is not None and sum(1 for ch in match.group(0) if ch in " -\t") > max_separators:
                continue
            pieces.append(value[last : match.start()])
            pieces.append(f"[{kind}]")
            counts[kind] = counts.get(kind, 0) + 1
            last = match.end()
        pieces.append(value[last:])
        return "".join(pieces)

    out = _EMAIL.sub(plain("email"), text)
    out = digits(_ID_NUMBER, "id number", out)
    out = digits(_MOBILE_PLUS, "phone", out, max_separators=4)
    out = digits(_MOBILE, "phone", out, max_separators=4)
    out = digits(_LANDLINE, "phone", out)
    out = _TITLED_NAME.sub(keep_cue("name"), out)
    out = _CUED_NAME.sub(keep_cue("name"), out)
    return Redaction(text=out, items=[{"kind": kind, "count": count} for kind, count in sorted(counts.items())])
