"""Standard alert out: CAP 1.2 XML for Afterbell's drafted alerts, and a validator.

Every file Afterbell writes has status `Exercise`, a note saying it is prototype output, a
sender on the reserved `.invalid` domain, and "EXERCISE" at the start of each headline.
Nothing is ever sent anywhere: the file is for preview and download only.

The XML is built with `xml.etree.ElementTree`, so every piece of text is escaped. Parsing
(in `validate_cap`) uses `defusedxml` with DTDs forbidden.
"""

from __future__ import annotations

import math
import re
import xml.etree.ElementTree as ET
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from defusedxml import DefusedXmlException
from defusedxml import ElementTree as SafeET

from app.core.timeutil import to_ist

CAP_NS = "urn:oasis:names:tc:emergency:cap:1.2"
XMLDSIG_NS = "http://www.w3.org/2000/09/xmldsig#"
SENDER = "afterbell-prototype@afterbell.invalid"
SENDER_NAME = "Afterbell prototype (exercise, not an authority)"
EXERCISE_NOTE = (
    "EXERCISE ONLY. Prototype output from Afterbell, a hackathon project. Not an official alert. "
    "Not sent to any alerting channel. Do not act on it."
)
EXERCISE_PREFIX = {"en": "EXERCISE: ", "hi": "अभ्यास: ", "or": "ଅଭ୍ୟାସ: "}
LANGUAGE_ORDER = ("en", "hi", "or")

ET.register_namespace("cap", CAP_NS)

# CAP 1.2 enumerations (OASIS CAP v1.2, section 3.2).
STATUS = ("Actual", "Exercise", "System", "Test", "Draft")
MSG_TYPE = ("Alert", "Update", "Cancel", "Ack", "Error")
SCOPE = ("Public", "Restricted", "Private")
CATEGORY = ("Geo", "Met", "Safety", "Security", "Rescue", "Fire", "Health", "Env", "Transport", "Infra", "CBRNE", "Other")
RESPONSE_TYPE = ("Shelter", "Evacuate", "Prepare", "Execute", "Avoid", "Monitor", "Assess", "AllClear", "None")
URGENCY = ("Immediate", "Expected", "Future", "Past", "Unknown")
SEVERITY = ("Extreme", "Severe", "Moderate", "Minor", "Unknown")
CERTAINTY = ("Observed", "Likely", "Possible", "Unlikely", "Unknown")

# Child elements in schema order: (name, minimum, maximum or None for unbounded).
_ALERT_CHILDREN = (
    ("identifier", 1, 1),
    ("sender", 1, 1),
    ("sent", 1, 1),
    ("status", 1, 1),
    ("msgType", 1, 1),
    ("source", 0, 1),
    ("scope", 1, 1),
    ("restriction", 0, 1),
    ("addresses", 0, 1),
    ("code", 0, None),
    ("note", 0, 1),
    ("references", 0, 1),
    ("incidents", 0, 1),
    ("info", 0, None),
)
_INFO_CHILDREN = (
    ("language", 0, 1),
    ("category", 1, None),
    ("event", 1, 1),
    ("responseType", 0, None),
    ("urgency", 1, 1),
    ("severity", 1, 1),
    ("certainty", 1, 1),
    ("audience", 0, 1),
    ("eventCode", 0, None),
    ("effective", 0, 1),
    ("onset", 0, 1),
    ("expires", 0, 1),
    ("senderName", 0, 1),
    ("headline", 0, 1),
    ("description", 0, 1),
    ("instruction", 0, 1),
    ("web", 0, 1),
    ("contact", 0, 1),
    ("parameter", 0, None),
    ("resource", 0, None),
    ("area", 0, None),
)
_AREA_CHILDREN = (
    ("areaDesc", 1, 1),
    ("polygon", 0, None),
    ("circle", 0, None),
    ("geocode", 0, None),
    ("altitude", 0, 1),
    ("ceiling", 0, 1),
)
_PAIR_CHILDREN = (("valueName", 1, 1), ("value", 1, 1))
_RESOURCE_CHILDREN = (
    ("resourceDesc", 1, 1),
    ("mimeType", 1, 1),
    ("size", 0, 1),
    ("uri", 0, 1),
    ("derefUri", 0, 1),
    ("digest", 0, 1),
)

_CAP_TIME = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$")
_RESTRICTED_CHARS = re.compile(r"[\s,<&]")
_LANGUAGE_TAG = re.compile(r"^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$")
_ID_UNSAFE = re.compile(r"[^A-Za-z0-9._-]+")
# Characters XML 1.0 does not allow at all. ElementTree escapes markup but not these.
_XML_ILLEGAL = re.compile(r"[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]")


@dataclass(frozen=True)
class InfoText:
    """One language block. `lang` is Afterbell's key (en, hi, or); `language` the CAP code."""

    lang: str
    language: str
    headline: str
    description: str
    instruction: str


def cap_identifier(incident_id: str, alert_id: str) -> str:
    """`AFTERBELL-EXERCISE-<incident>-<alert>`, with no spaces, commas, `<` or `&`."""
    raw = f"AFTERBELL-EXERCISE-{incident_id}-{alert_id}"
    return _ID_UNSAFE.sub("-", raw)[:200]


def cap_time(value: datetime) -> str:
    """CAP time: IST with an explicit +05:30 offset. CAP 1.2 does not allow the `Z` form."""
    return to_ist(value).replace(microsecond=0).isoformat()


def exercise_headline(lang: str, headline: str) -> str:
    prefix = EXERCISE_PREFIX.get(lang, EXERCISE_PREFIX["en"])
    headline = headline.strip()
    return headline if headline.startswith(prefix) else prefix + headline


def _xml_text(value: object) -> str:
    return _XML_ILLEGAL.sub("", str(value))


def _q(name: str) -> str:
    return f"{{{CAP_NS}}}{name}"


def _add(parent: ET.Element, name: str, text: object) -> ET.Element:
    element = ET.SubElement(parent, _q(name))
    element.text = _xml_text(text)
    return element


def _circle(lat: float | None, lon: float | None, radius_km: float | None) -> str | None:
    if lat is None or lon is None or not radius_km:
        return None
    if not all(math.isfinite(v) for v in (lat, lon, radius_km)) or radius_km <= 0:
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return None
    # CAP 1.2 circle: "lat,lon radius", WGS 84, radius in kilometres.
    return f"{lat:.4f},{lon:.4f} {radius_km:g}"


def build_cap(
    *,
    incident_id: str,
    alert_id: str,
    now: datetime,
    template: Mapping,
    infos: Sequence[InfoText],
    area_desc: str,
    lat: float | None = None,
    lon: float | None = None,
    radius_km: float | None = None,
) -> str:
    """A CAP 1.2 alert with status Exercise and one info block per language (en, hi, or).

    `now` is naive UTC. `template` gives event, category, urgency, severity, certainty,
    response_type and expires_hours. No geocodes are written: Afterbell has no official
    location codes and does not make them up.
    """
    expires = now + timedelta(hours=int(template.get("expires_hours", 24)))
    circle = _circle(lat, lon, radius_km)
    order = {lang: index for index, lang in enumerate(LANGUAGE_ORDER)}

    root = ET.Element(_q("alert"))
    _add(root, "identifier", cap_identifier(incident_id, alert_id))
    _add(root, "sender", SENDER)
    _add(root, "sent", cap_time(now))
    _add(root, "status", "Exercise")  # always: Afterbell never writes an Actual alert
    _add(root, "msgType", "Alert")
    _add(root, "scope", "Public")
    _add(root, "note", EXERCISE_NOTE)
    for text in sorted(infos, key=lambda t: order.get(t.lang, len(order))):
        info = ET.SubElement(root, _q("info"))
        # Standard language tags (en-IN, hi-IN, or-IN). SACHET's own feed uses the
        # non-standard codes HI and OD; Afterbell follows the CAP standard instead.
        _add(info, "language", text.language)
        _add(info, "category", template.get("category", "Health"))
        _add(info, "event", template["event"])
        _add(info, "responseType", template["response_type"])
        _add(info, "urgency", template["urgency"])
        _add(info, "severity", template["severity"])
        _add(info, "certainty", template["certainty"])
        _add(info, "effective", cap_time(now))
        _add(info, "expires", cap_time(expires))
        _add(info, "senderName", SENDER_NAME)
        _add(info, "headline", exercise_headline(text.lang, text.headline))
        _add(info, "description", text.description)
        _add(info, "instruction", text.instruction)
        parameter = ET.SubElement(info, _q("parameter"))
        _add(parameter, "valueName", "PrototypeExercise")
        _add(parameter, "value", "true")
        area = ET.SubElement(info, _q("area"))
        _add(area, "areaDesc", area_desc)
        if circle:
            _add(area, "circle", circle)
    ET.indent(root, space="  ")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(root, encoding="unicode") + "\n"


# ---- validation ---------------------------------------------------------------------


def _split(tag: str) -> tuple[str, str]:
    if tag.startswith("{"):
        namespace, _, local = tag[1:].partition("}")
        return namespace, local
    return "", tag


def _short(value: str | None) -> str:
    value = (value or "").strip()
    return value if len(value) <= 40 else value[:37] + "..."


def _check_children(element, spec, where: str, *, allow_signature: bool = False) -> list[str]:
    problems: list[str] = []
    position = {name: index for index, (name, _low, _high) in enumerate(spec)}
    counts: Counter[str] = Counter()
    last = -1
    for child in element:
        if not isinstance(child.tag, str):
            continue  # comments and processing instructions
        namespace, name = _split(child.tag)
        if allow_signature and namespace == XMLDSIG_NS:
            continue
        if namespace != CAP_NS:
            problems.append(f"{where}: <{_short(name)}> is not a CAP 1.2 element.")
            continue
        if name not in position:
            problems.append(f"{where}: <{_short(name)}> is not allowed here.")
            continue
        if position[name] < last:
            problems.append(f"{where}: <{name}> is out of order.")
        last = max(last, position[name])
        counts[name] += 1
    for name, low, high in spec:
        if counts[name] < low:
            problems.append(f"{where}: required <{name}> is missing.")
        if high is not None and counts[name] > high:
            problems.append(f"{where}: <{name}> appears more than once.")
    return problems


def _texts(element, name: str) -> list[str]:
    return [(child.text or "").strip() for child in element.findall(_q(name))]


def _check_enum(element, name: str, allowed: tuple[str, ...], where: str) -> list[str]:
    return [
        f"{where}: <{name}> value '{_short(value)}' is not a CAP 1.2 value."
        for value in _texts(element, name)
        if value not in allowed
    ]


def _check_time(element, name: str, where: str) -> list[str]:
    problems = []
    for value in _texts(element, name):
        if not _CAP_TIME.match(value):
            problems.append(f"{where}: <{name}> '{_short(value)}' is not in the form YYYY-MM-DDThh:mm:ss+hh:mm.")
            continue
        try:
            datetime.fromisoformat(value)
        except ValueError:
            problems.append(f"{where}: <{name}> '{_short(value)}' is not a real date and time.")
    return problems


def validate_cap(xml: str | bytes) -> list[str]:
    """Problems found in a CAP 1.2 file, as plain sentences. An empty list means valid.

    Checks the structure (required elements, order, repeats), the CAP enumerations, the
    time format, the identifier and sender rules, and Afterbell's own rules: status must be
    Exercise and an Exercise alert must carry a note.
    """
    data = xml.encode("utf-8") if isinstance(xml, str) else xml
    try:
        root = SafeET.fromstring(data, forbid_dtd=True)
    except DefusedXmlException:
        return ["The file contains a DTD or entity declaration, which is not allowed."]
    except SafeET.ParseError:
        return ["The file is not well-formed XML."]
    namespace, name = _split(root.tag)
    if namespace != CAP_NS or name != "alert":
        return ["The root element is not a CAP 1.2 <alert>."]

    problems = _check_children(root, _ALERT_CHILDREN, "alert", allow_signature=True)
    for field in ("identifier", "sender"):
        for value in _texts(root, field):
            if not value:
                problems.append(f"alert: <{field}> is empty.")
            elif _RESTRICTED_CHARS.search(value):
                problems.append(f"alert: <{field}> must not contain spaces, commas, '<' or '&'.")
    problems += _check_time(root, "sent", "alert")
    problems += _check_enum(root, "status", STATUS, "alert")
    problems += _check_enum(root, "msgType", MSG_TYPE, "alert")
    problems += _check_enum(root, "scope", SCOPE, "alert")

    statuses = _texts(root, "status")
    if statuses and statuses[0] != "Exercise":
        problems.append("alert: <status> must be Exercise. Afterbell never writes a live alert.")
    if statuses and statuses[0] == "Exercise" and not any(_texts(root, "note")):
        problems.append("alert: an Exercise alert must carry a <note> saying so.")
    scopes = _texts(root, "scope")
    if scopes and scopes[0] == "Restricted" and not any(_texts(root, "restriction")):
        problems.append("alert: scope Restricted needs a <restriction>.")
    if scopes and scopes[0] == "Private" and not any(_texts(root, "addresses")):
        problems.append("alert: scope Private needs <addresses>.")

    infos = root.findall(_q("info"))
    if not infos:
        problems.append("alert: there is no <info> block.")
    for number, info in enumerate(infos, start=1):
        where = f"info {number}"
        problems += _check_children(info, _INFO_CHILDREN, where)
        for value in _texts(info, "language"):
            if not _LANGUAGE_TAG.match(value):
                problems.append(f"{where}: <language> '{_short(value)}' is not a language tag.")
        problems += _check_enum(info, "category", CATEGORY, where)
        problems += _check_enum(info, "responseType", RESPONSE_TYPE, where)
        problems += _check_enum(info, "urgency", URGENCY, where)
        problems += _check_enum(info, "severity", SEVERITY, where)
        problems += _check_enum(info, "certainty", CERTAINTY, where)
        if not any(_texts(info, "event")):
            problems.append(f"{where}: <event> is empty.")
        for field in ("effective", "onset", "expires"):
            problems += _check_time(info, field, where)
        for kind, spec in (("eventCode", _PAIR_CHILDREN), ("parameter", _PAIR_CHILDREN), ("resource", _RESOURCE_CHILDREN)):
            for index, child in enumerate(info.findall(_q(kind)), start=1):
                problems += _check_children(child, spec, f"{where}, {kind} {index}")
        for index, area in enumerate(info.findall(_q("area")), start=1):
            area_where = f"{where}, area {index}"
            problems += _check_children(area, _AREA_CHILDREN, area_where)
            if not any(_texts(area, "areaDesc")):
                problems.append(f"{area_where}: <areaDesc> is empty.")
            if area.find(_q("ceiling")) is not None and area.find(_q("altitude")) is None:
                problems.append(f"{area_where}: <ceiling> needs <altitude>.")
            for geocode_index, geocode in enumerate(area.findall(_q("geocode")), start=1):
                problems += _check_children(geocode, _PAIR_CHILDREN, f"{area_where}, geocode {geocode_index}")
    return problems
