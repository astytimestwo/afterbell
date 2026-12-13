"""Standard alert out: the CAP 1.2 builder and validator."""

from __future__ import annotations

import re
from datetime import date, datetime
from pathlib import Path

import pytest
from defusedxml import ElementTree as SafeET

from app.services import alerts, cap

NOW = datetime(2026, 12, 12, 12, 30)  # naive UTC: 18:00 IST
NS = {"cap": cap.CAP_NS}
XSD = Path(__file__).parent / "fixtures" / "CAP-v1.2.xsd"
HINDI_PREFIX = "अभ्यास: "
ODIA_PREFIX = "ଅଭ୍ୟାସ: "


def build(template_id: str = "methanol_recall", area: str = "Simulia block", district: str = "Balasore") -> str:
    return alerts.preview(
        template_id, area=area, district=district, since=date(2026, 12, 2), lat=21.4, lon=86.9, now=NOW
    )["cap_xml"]


def test_generated_alert_is_a_valid_exercise():
    xml = build()
    assert xml.startswith('<?xml version="1.0" encoding="UTF-8"?>\n<cap:alert xmlns:cap="urn:oasis:names:tc:emergency:cap:1.2">')
    assert cap.validate_cap(xml) == []

    root = SafeET.fromstring(xml.encode("utf-8"))
    assert root.findtext("cap:identifier", namespaces=NS) == "AFTERBELL-EXERCISE-PREVIEW-methanol_recall"
    assert root.findtext("cap:sender", namespaces=NS) == "afterbell-prototype@afterbell.invalid"
    assert root.findtext("cap:sender", namespaces=NS).endswith(".invalid")
    assert root.findtext("cap:sent", namespaces=NS) == "2026-12-12T18:00:00+05:30"
    assert root.findtext("cap:status", namespaces=NS) == "Exercise"
    assert root.findtext("cap:msgType", namespaces=NS) == "Alert"
    assert root.findtext("cap:scope", namespaces=NS) == "Public"
    assert root.findtext("cap:note", namespaces=NS) == (
        "EXERCISE ONLY. Prototype output from Afterbell, a hackathon project. Not an official alert. "
        "Not sent to any alerting channel. Do not act on it."
    )

    infos = root.findall("cap:info", NS)
    assert [i.findtext("cap:language", namespaces=NS) for i in infos] == ["en-IN", "hi-IN", "or-IN"]
    for info, prefix in zip(infos, ("EXERCISE: ", HINDI_PREFIX, ODIA_PREFIX), strict=True):
        assert info.findtext("cap:headline", namespaces=NS).startswith(prefix)
        assert info.findtext("cap:category", namespaces=NS) == "Health"
        assert info.findtext("cap:event", namespaces=NS) == "Suspected methanol poisoning from liquor"
        assert info.findtext("cap:responseType", namespaces=NS) == "Execute"
        assert info.findtext("cap:effective", namespaces=NS) == "2026-12-12T18:00:00+05:30"
        assert info.findtext("cap:expires", namespaces=NS) == "2026-12-14T18:00:00+05:30"  # 48 hours
        assert info.findtext("cap:senderName", namespaces=NS) == "Afterbell prototype (exercise, not an authority)"
        assert info.findtext("cap:parameter/cap:valueName", namespaces=NS) == "PrototypeExercise"
        assert info.findtext("cap:parameter/cap:value", namespaces=NS) == "true"
        assert info.findtext("cap:area/cap:areaDesc", namespaces=NS) == "Simulia block, Balasore district, Odisha"
        assert info.findtext("cap:area/cap:circle", namespaces=NS) == "21.4000,86.9000 25"
        assert info.find("cap:area/cap:geocode", NS) is None  # no made-up location codes
    assert "2 December" in infos[0].findtext("cap:instruction", namespaces=NS)
    assert "2.12.2026" in infos[1].findtext("cap:instruction", namespaces=NS)


def test_every_template_builds_a_valid_file():
    for template_id in alerts.templates()["templates"]:
        assert cap.validate_cap(build(template_id)) == [], template_id


def test_hostile_text_is_escaped():
    area = '<script>alert("x")</script> & Co\x00\x0b'
    xml = build(area=area, district="Balasore & <b>")
    assert "<script>" not in xml and "<b>" not in xml
    assert "&lt;script&gt;" in xml and "&amp; Co" in xml
    assert cap.validate_cap(xml) == []
    root = SafeET.fromstring(xml.encode("utf-8"))
    assert root.findtext("cap:info/cap:area/cap:areaDesc", namespaces=NS) == (
        '<script>alert("x")</script> & Co, Balasore & <b> district, Odisha'
    )


def test_identifier_never_carries_restricted_characters():
    identifier = cap.cap_identifier("INC 12,<a>&", "ALT-1")
    assert identifier.startswith("AFTERBELL-EXERCISE-") and not re.search(r"[\s,<&]", identifier)


def test_headline_prefix_is_added_once():
    assert cap.exercise_headline("en", "Snakebite") == "EXERCISE: Snakebite"
    assert cap.exercise_headline("en", "EXERCISE: Snakebite") == "EXERCISE: Snakebite"
    assert cap.exercise_headline("or", "ସାପ") == ODIA_PREFIX + "ସାପ"


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        (lambda x: x.replace("<cap:status>Exercise</cap:status>", "<cap:status>Actual</cap:status>"), "must be Exercise"),
        (lambda x: re.sub(r"\s*<cap:urgency>[^<]*</cap:urgency>", "", x, count=1), "required <urgency> is missing"),
        (lambda x: re.sub(r"\s*<cap:sender>[^<]*</cap:sender>", "", x), "required <sender> is missing"),
        (lambda x: x.replace("+05:30</cap:sent>", "Z</cap:sent>"), "<sent> '2026-12-12T18:00:00Z' is not in the form"),
        (lambda x: x.replace("<cap:sent>2026-12-12", "<cap:sent>2026-13-45"), "is not a real date"),
        (lambda x: x.replace("<cap:urgency>Immediate</cap:urgency>", "<cap:urgency>Soon</cap:urgency>", 1), "'Soon' is not a CAP 1.2 value"),
        (lambda x: re.sub(r"\s*<cap:note>[^<]*</cap:note>", "", x), "must carry a <note>"),
        (lambda x: x.replace("AFTERBELL-EXERCISE-PREVIEW", "AFTERBELL EXERCISE, PREVIEW"), "must not contain spaces"),
        (lambda x: re.sub(r"(<cap:category>Health</cap:category>)(\s*)(<cap:event>[^<]*</cap:event>)", r"\3\2\1", x, count=1), "out of order"),
        (lambda x: x.replace("<cap:alert ", '<!DOCTYPE cap:alert [<!ENTITY a "a">]>\n<cap:alert ', 1), "DTD"),
        (lambda x: x[:200], "not well-formed"),
    ],
)
def test_validator_reports_problems(change, expected):
    problems = cap.validate_cap(change(build()))
    assert any(expected in p for p in problems), problems


def test_generated_alerts_pass_the_oasis_schema():
    xmlschema = pytest.importorskip("xmlschema")
    schema = xmlschema.XMLSchema(str(XSD))
    for template_id in alerts.templates()["templates"]:
        schema.validate(build(template_id))
    # The schema itself catches a bad value, so the check above is not vacuous.
    assert not schema.is_valid(build().replace("<cap:status>Exercise</cap:status>", "<cap:status>Live</cap:status>"))
