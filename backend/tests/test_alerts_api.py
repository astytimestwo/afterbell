"""The alert composer through the API: drafting, approval, the CAP download and the public preview."""

from __future__ import annotations

import json
import re

from app.services import alerts, cap
from conftest import API_KEY


def _post(client, sample, **kwargs) -> dict:
    body = {k: sample[k] for k in ("text", "source", "channel", "hazard_hint") if k in sample}
    response = client.post("/api/v1/signals", json=body, **kwargs)
    assert response.status_code == 200, response.text
    return response.json()


def _clock(detail: dict) -> dict:
    return {c["stage"]: c for c in detail["clock"]}


def test_drafting_needs_operator_sign_in(client, samples):
    incident_id = _post(client, samples["simulia-1"], headers={"X-API-Key": API_KEY})["incident_id"]
    assert client.post(f"/api/v1/incidents/{incident_id}/alerts", json={}).status_code == 401
    # A partner API key is not an operator sign-in.
    assert client.post(f"/api/v1/incidents/{incident_id}/alerts", json={}, headers={"X-API-Key": API_KEY}).status_code == 401
    # Signed in, but without the custom request header: refused as well.
    assert client.post("/api/v1/auth/login", json={"passcode": "test-passcode"}).status_code == 200
    assert client.post(f"/api/v1/incidents/{incident_id}/alerts", json={}).status_code == 403
    assert client.post("/api/v1/alerts/ALT-00000000/approve").status_code == 403


def test_draft_download_and_approve(operator, samples):
    incident_id = _post(operator, samples["simulia-1"])["incident_id"]
    response = operator.post(f"/api/v1/incidents/{incident_id}/alerts", json={})
    assert response.status_code == 200, response.text
    detail = response.json()

    assert len(detail["alerts"]) == 1
    alert = detail["alerts"][0]
    assert alert["status"] == "draft" and alert["template_id"] == "methanol_recall"
    texts = alert["texts"]
    assert texts["en"]["review"] == "source_text" and texts["en"]["review_label"] == "Source text"
    for lang in ("hi", "or"):
        assert texts[lang]["review"] == "needs_review"
        assert texts[lang]["review_label"] == "Machine-translated, needs review"
    # The area is "<block> block" when the gazetteer knows the block, else the place, else the district.
    area = f"{detail['block']} block" if detail["block"] else (detail["place"] or detail["district"])
    assert detail["district"] == "Balasore"
    assert texts["en"]["headline"] == f"EXERCISE: Suspected poisonous liquor in {area}. If you drank it, go to hospital now"
    assert f"{area}, Balasore district" in texts["en"]["description"]
    assert not re.search(r"\{(area|district|since)\}", json.dumps(texts, ensure_ascii=False))  # all filled
    assert _clock(detail)["alert_drafted"]["at"] is not None
    assert next(t for t in detail["tasks"] if t["key"] == "draft_alert")["status"] == "done"

    download = operator.get(f"/api/v1/alerts/{alert['id']}/cap.xml")
    assert download.status_code == 200
    assert download.headers["content-type"] == "application/xml; charset=utf-8"
    assert download.headers["content-disposition"] == f'attachment; filename="afterbell-exercise-{alert["id"]}.xml"'
    assert download.headers["x-content-type-options"] == "nosniff"
    assert cap.validate_cap(download.content) == []
    assert b"<cap:status>Exercise</cap:status>" in download.content
    assert f"AFTERBELL-EXERCISE-{incident_id}-{alert['id']}".encode() in download.content
    assert f"<cap:areaDesc>{alerts.area_desc(area, 'Balasore')}</cap:areaDesc>".encode() in download.content

    approved = operator.post(f"/api/v1/alerts/{alert['id']}/approve")
    assert approved.status_code == 200, approved.text
    approved_detail = approved.json()
    assert _clock(approved_detail)["alert_approved"]["at"] is not None
    assert approved_detail["alerts"][0]["status"] == "approved" and approved_detail["alerts"][0]["approved_at"]
    # Approving again changes nothing.
    assert operator.post(f"/api/v1/alerts/{alert['id']}/approve").status_code == 200

    one = operator.get(f"/api/v1/alerts/{alert['id']}").json()
    assert one["status"] == "approved" and one["sent"] is False and one["is_simulated"] is True
    assert one["validation"] == [] and "<cap:status>Exercise</cap:status>" in one["cap_xml"]


def test_second_draft_and_template_choice(operator, samples):
    incident_id = _post(operator, samples["simulia-1"])["incident_id"]
    operator.post(f"/api/v1/incidents/{incident_id}/alerts", json={})
    detail = operator.post(f"/api/v1/incidents/{incident_id}/alerts", json={"template_id": "snakebite"}).json()
    assert [a["template_id"] for a in detail["alerts"]] == ["methanol_recall", "snakebite"]
    assert sum(1 for e in detail["timeline"] if e["stage"] == "alert_drafted") == 1
    assert any("Another alert draft" in e["note"] for e in detail["timeline"] if e["stage"] == "note")

    assert operator.post(f"/api/v1/incidents/{incident_id}/alerts", json={"template_id": "nope"}).status_code == 422
    assert operator.post(f"/api/v1/incidents/{incident_id}/alerts", json={"surprise": 1}).status_code == 422
    assert operator.post("/api/v1/incidents/INC-missing/alerts", json={}).status_code == 404
    assert operator.post("/api/v1/alerts/ALT-missing/approve").status_code == 404

    closed = operator.post(f"/api/v1/incidents/{incident_id}/close", json={"confirmed_cause": "toxic_exposure"})
    assert closed.status_code == 200
    assert operator.post(f"/api/v1/incidents/{incident_id}/alerts", json={}).status_code == 409


def test_public_template_preview_works_signed_out(client):
    templates = client.get("/api/v1/alert-templates").json()["templates"]
    assert {t["id"] for t in templates} == {"methanol_recall", "hostel_outbreak", "snakebite"}
    methanol = next(t for t in templates if t["id"] == "methanol_recall")
    assert methanol["texts"]["or"]["review"] == "needs_review" and "{area}" in methanol["texts"]["en"]["headline"]

    response = client.get("/api/v1/alert-templates/methanol_recall/preview")
    assert response.status_code == 200
    body = response.json()
    assert body["is_simulated"] is True and body["sample"]["is_simulated"] is True
    assert body["validation"] == []
    assert "<cap:status>Exercise</cap:status>" in body["cap_xml"]
    assert body["texts"]["en"]["headline"].startswith("EXERCISE: Suspected poisonous liquor in Simulia block")
    assert "since 2 December" in body["texts"]["en"]["instruction"]
    assert "Balasore district" in body["texts"]["en"]["description"]

    assert client.get("/api/v1/alert-templates/nope/preview").status_code == 404
    assert client.get("/api/v1/alerts/ALT-00000000").status_code == 404
    assert client.get("/api/v1/alerts/ALT-00000000/cap.xml").status_code == 404
