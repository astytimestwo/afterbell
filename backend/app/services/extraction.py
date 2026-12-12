"""Turn a free-text report into structured fields.

Two modes behind one function:
- rules: keyword lists in English, Hindi and Odia (data/lexicon.json). Always available.
- llm: one call through the Prune gateway, validated by pydantic, with one retry.
  Falls back to rules on any failure.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache

from app.core.config import DATA_DIR
from app.core.geo import locate_in_text, normalise_district
from app.models.schemas import ExtractedFields

# Letters include Devanagari and Odia with their vowel signs, which \w would split on.
_LETTERS = "A-Za-z\u00C0-\u024F\u0900-\u0963\u0970-\u097F\u0B00-\u0B65\u0B70-\u0B7F"
_TOKEN = re.compile(rf"\d+|[{_LETTERS}]+(?:['’-][{_LETTERS}]+)*|[.;,!?\u0964\u0965]")
_AGE_RANGE = re.compile(r"(?:aged?|ages?|age group|years?)?\s*(\d{1,2})\s*(?:to|-|–|and)\s*(\d{1,2})\s*(?:years?|yrs?|year-olds?)", re.IGNORECASE)
_AGE_RANGE_CUED = re.compile(r"(?:aged?|ages?|age group)\s*(?:of\s*)?(\d{1,2})\s*(?:to|-|–|and)\s*(\d{1,2})", re.IGNORECASE)
_ONSET = (
    (re.compile(r"\blast night\b|\bkal raat\b|\bgata rati\b", re.IGNORECASE), "last night"),
    (re.compile(r"\byesterday\b|\bkal\b|\bgatakali\b", re.IGNORECASE), "yesterday"),
    (re.compile(r"\bthis morning\b|\btoday morning\b|\baaj subah\b|\baji sakale\b", re.IGNORECASE), "this morning"),
    (re.compile(r"\b(?:since|for|past|last)\s+(\d{1,2}|two|three|four|five|six|seven)\s+days?\b", re.IGNORECASE), "days"),
    (re.compile(r"\b(\d{1,2})\s+hours?\s+ago\b", re.IGNORECASE), "hours"),
    (re.compile(r"\btoday\b|\baaj\b|\baji\b", re.IGNORECASE), "today"),
)
_NOT_A_HEADCOUNT = {"am", "pm", "hrs", "hours", "hour", "days", "day", "years", "year", "yrs", "km", "december", "dec", "ambulance", "helpline", "number", "minutes", "min"}
_FILLER_AFTER_NUMBER = {"more", "other", "others", "similar", "young", "adult", "male", "female", "school", "local", "of", "the", "them", "such", "new", "sick", "ill"}


def _compile_term(term: str) -> re.Pattern[str]:
    wildcard = term.endswith("*")
    core = term[:-1] if wildcard else term
    if core.isascii():
        body = re.escape(core).replace(r"\ ", r"[\s-]+")
        tail = r"\w*" if wildcard else ""
        return re.compile(rf"(?<![A-Za-z0-9]){body}{tail}(?![A-Za-z0-9])", re.IGNORECASE)
    # Indic scripts: combining vowel signs make word boundaries unreliable, so match anywhere.
    return re.compile(re.escape(core))


@dataclass(frozen=True)
class Lexicon:
    symptoms: tuple[tuple[str, str, tuple[re.Pattern[str], ...]], ...]
    symptom_labels: dict[str, str]
    exposure: tuple[tuple[str, tuple[re.Pattern[str], ...]], ...]
    setting: tuple[tuple[str, tuple[re.Pattern[str], ...]], ...]
    reporter: tuple[tuple[str, tuple[re.Pattern[str], ...]], ...]
    numbers: dict[str, int]
    person_nouns: frozenset[str]
    ill_terms: frozenset[str]
    death_terms: tuple[re.Pattern[str], ...]
    death_words: frozenset[str]
    syndromes: tuple[tuple[str, str, frozenset[str]], ...]
    syndrome_labels: dict[str, str]


def _ordered(section: dict) -> list[tuple[str, list[str]]]:
    order = section.get("_order") or [k for k in section if not k.startswith("_")]
    return [(key, section[key]) for key in order]


@lru_cache(maxsize=1)
def lexicon() -> Lexicon:
    raw = json.loads((DATA_DIR / "lexicon.json").read_text(encoding="utf-8"))
    symptoms = tuple(
        (key, spec["label"], tuple(_compile_term(t) for t in spec["terms"])) for key, spec in raw["symptoms"].items()
    )
    syndromes = tuple(
        (key, raw["syndromes"][key]["label"], frozenset(raw["syndromes"][key]["any"]))
        for key in raw["syndromes"]["_order"]
    )
    death_terms = raw["death_terms"]
    return Lexicon(
        symptoms=symptoms,
        symptom_labels={key: label for key, label, _ in symptoms},
        exposure=tuple((k, tuple(_compile_term(t) for t in terms)) for k, terms in _ordered(raw["exposure"])),
        setting=tuple((k, tuple(_compile_term(t) for t in terms)) for k, terms in _ordered(raw["setting"])),
        reporter=tuple((k, tuple(_compile_term(t) for t in terms)) for k, terms in _ordered(raw["reporter"])),
        numbers={k.lower(): int(v) for k, v in raw["numbers"].items()},
        person_nouns=frozenset(n.lower() for n in raw["person_nouns"]),
        ill_terms=frozenset(t.lower() for t in raw["ill_terms"]),
        death_terms=tuple(_compile_term(t) for t in death_terms),
        death_words=frozenset(t.lower() for t in death_terms if " " not in t),
        syndromes=syndromes,
        syndrome_labels={key: label for key, label, _ in syndromes},
    )


def symptom_label(key: str) -> str:
    return lexicon().symptom_labels.get(key, key.replace("_", " ").capitalize())


def syndrome_of(symptoms: list[str]) -> str | None:
    """The broad illness pattern used by the community-cluster rule."""
    present = set(symptoms)
    for key, _label, members in lexicon().syndromes:
        if present & members:
            return key
    return None


def syndrome_label(key: str | None) -> str:
    if not key:
        return "Not classified"
    return lexicon().syndrome_labels.get(key, key.replace("_", " ").capitalize())


def _first_match(groups: tuple[tuple[str, tuple[re.Pattern[str], ...]], ...], text: str) -> str | None:
    for key, patterns in groups:
        if any(p.search(text) for p in patterns):
            return key
    return None


def _number_value(token: str, lex: Lexicon) -> int | None:
    if token.isdigit():
        value = int(token)
        return value if value <= 100000 else None
    return lex.numbers.get(token)


def _counts(text: str, lex: Lexicon) -> tuple[int | None, int | None]:
    """Read "four men ... vomiting", "six patients, one death", "7 people have died"."""
    tokens = [t.lower() for t in _TOKEN.findall(text)]
    ill: list[int] = []
    deaths: list[int] = []
    stops = {".", ";", "!", "?", "\u0964", "\u0965"}
    count = len(tokens)
    for i, token in enumerate(tokens):
        value = _number_value(token, lex)
        if value is None:
            continue
        nxt = tokens[i + 1] if i + 1 < count else ""
        if token in ("a", "an") and nxt not in lex.person_nouns:
            continue
        if token in ("do", "das", "jane", "naa", "sata", "atha", "chha", "char") and nxt not in lex.person_nouns:
            continue  # these transliterated number words are also ordinary words
        # Years, times, ages and ambulance numbers ("108 ambulance") are not head counts.
        if token.isdigit() and (nxt in _NOT_A_HEADCOUNT or value > 20000):
            continue
        noun_at: int | None = None
        is_death = False
        j = i + 1
        while j < count and j <= i + 4:
            word = tokens[j]
            if word in stops or _number_value(word, lex) is not None and word not in ("a", "an", "do", "das"):
                break
            if word in lex.death_words:
                is_death = True
                break
            if word in lex.person_nouns:
                noun_at = j
                break
            if word in lex.ill_terms and j == i + 1:
                noun_at = j
                break
            if word == ",":
                break
            j += 1
        if is_death:
            deaths.append(value)
            continue
        if noun_at is None:
            if nxt in ("more", "others") and i + 2 < count:
                ill.append(value)
            continue
        k = noun_at + 1
        while k < count and k <= noun_at + 6:
            word = tokens[k]
            if word in stops or (_number_value(word, lex) is not None and word not in ("a", "an", "do", "das")):
                break
            if word in lex.death_words:
                is_death = True
                break
            k += 1
        (deaths if is_death else ill).append(value)

    # "death of two children": a death word followed closely by a number.
    for i, token in enumerate(tokens):
        if token in lex.death_words:
            for j in range(i + 1, min(i + 3, count)):
                value = _number_value(tokens[j], lex)
                if value is not None and tokens[j] not in ("a", "an") and value in ill and value not in deaths:
                    ill.remove(value)
                    deaths.append(value)
                    break

    number_ill = max(ill) if ill else None
    number_dead = sum(deaths) if deaths else None
    if number_dead is None and any(p.search(text) for p in lex.death_terms):
        number_dead = 1  # a death is mentioned without a readable count
    return number_ill, number_dead


def _onset(text: str) -> str | None:
    for pattern, label in _ONSET:
        match = pattern.search(text)
        if match:
            if label == "days":
                return f"{match.group(1)} days ago"
            if label == "hours":
                return f"{match.group(1)} hours ago"
            return label
    return None


def _age_group(text: str) -> str | None:
    match = _AGE_RANGE.search(text) or _AGE_RANGE_CUED.search(text)
    if match:
        low, high = int(match.group(1)), int(match.group(2))
        if low < high <= 110:
            return f"{low}-{high}"
    lowered = text.lower()
    if re.search(r"\b(children|child|students?|boys?|girls?|kids|pupils|boarders|bachche|pila)\b", lowered):
        return "children"
    if re.search(r"\b(men|women|adults?|labourers?|workers?|elderly)\b", lowered):
        return "adults"
    return None


def rule_extract(
    text: str,
    *,
    source: str | None = None,
    hazard_hint: str | None = None,
    count: int | None = None,
    district: str | None = None,
    block: str | None = None,
) -> ExtractedFields:
    """Keyword-based reading of a report. Deterministic and offline."""
    lex = lexicon()
    symptoms = [key for key, _label, patterns in lex.symptoms if any(p.search(text) for p in patterns)]

    exposure = _first_match(lex.exposure, text) or "none_known"
    if hazard_hint == "snakebite":
        exposure = "animal_bite"
    elif hazard_hint == "methanol":
        exposure = "liquor"
    if exposure == "animal_bite" and "bite_mark" not in symptoms and re.search(r"\b(bit|bite|bitten|kata|kamud\w*)\b", text, re.IGNORECASE):
        symptoms.append("bite_mark")
    if exposure != "animal_bite" and "bite_mark" in symptoms and not re.search(r"snake|saanp|sapa|सांप|ସାପ|dog|scorpion", text, re.IGNORECASE):
        symptoms.remove("bite_mark")

    setting = _first_match(lex.setting, text) or "unknown"
    reporter = source if source and source != "unknown" else (_first_match(lex.reporter, text) or "unknown")
    number_ill, deaths = _counts(text, lex)
    if count is not None and number_ill is None:
        number_ill = count
    if exposure == "animal_bite" and number_ill is None:
        number_ill = 1

    located = locate_in_text(text)
    final_district = normalise_district(district) or located.district
    final_block = block or located.block

    return ExtractedFields(
        reporter_type=reporter,  # type: ignore[arg-type]
        place_text=located.matched_text,
        district=final_district,
        block=final_block,
        number_ill=number_ill,
        deaths=deaths,
        symptoms=symptoms,
        exposure=exposure,  # type: ignore[arg-type]
        onset_text=_onset(text),
        setting=setting,  # type: ignore[arg-type]
        age_group=_age_group(text),
    )
