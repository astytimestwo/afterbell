"""The Prune gateway path, exercised against a fake gateway (no network, no key)."""

import json

import httpx
import pytest

from conftest import OPERATOR_HEADERS

GOOD = {
    "reporter_type": "health_worker",
    "place_text": "Simulia block",
    "district": "Balasore",
    "block": "Simulia",
    "number_ill": 4,
    "deaths": None,
    "symptoms": ["vomiting", "visual_disturbance", "made_up_symptom"],
    "exposure": "liquor",
    "onset_text": "last night",
    "setting": "village",
    "age_group": "adults",
}


def gateway_reply(content: str, cache_hit: bool = False) -> dict:
    return {
        "id": "chatcmpl-test",
        "object": "chat.completion",
        "created": 1797000000,
        "model": "small-routed-model",
        "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": content}}],
        "usage": {"prompt_tokens": 100, "completion_tokens": 40, "total_tokens": 140},
        "prune_metadata": {
            "cache_hit": cache_hit,
            "original_model": "big-requested-model",
            "route_applied": True,
            "routed_model": "small-routed-model",
            "pii_shield": {"active": True, "fields_masked": ["phone"]},
            "receipt_signature": "c2lnbmF0dXJlLWJ5dGVz",
            "receipt_signing_key_id": "test-key-1",
        },
    }


@pytest.fixture()
def gateway(monkeypatch):
    """Turn the LLM on and point the SDK at a fake gateway that records every request."""
    from app.core import config
    from app.services import llm

    seen: list[httpx.Request] = []
    replies: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        content = replies.pop(0) if replies else json.dumps(GOOD)
        return httpx.Response(200, json=gateway_reply(content))

    monkeypatch.setenv("PRUNE_API_KEY", "prune_test_key")
    monkeypatch.setenv("LLM_MODEL", "big-requested-model")
    monkeypatch.setattr(llm, "_http_client", httpx.Client(transport=httpx.MockTransport(handler)))
    config.get_settings.cache_clear()
    yield {"seen": seen, "replies": replies}
    config.get_settings.cache_clear()


def _sign_in(client):
    assert client.post("/api/v1/auth/login", json={"passcode": "test-passcode"}).status_code == 200
    client.headers.update(OPERATOR_HEADERS)


def test_extraction_goes_through_the_gateway_and_is_audited(gateway, client, samples):
    _sign_in(client)
    text = samples["simulia-1"]["text"] + " Call 9876543210."
    body = client.post("/api/v1/signals", json={"text": text, "source": "health_worker"}).json()

    assert body["extraction_mode"] == "llm"
    assert body["flagged"] and body["rule"]["rule_id"] == "methanol"
    # Unknown symptom keys are dropped; keyword hits the model missed are kept.
    assert "made_up_symptom" not in body["extracted"]["symptoms"]
    assert "unconsciousness" in body["extracted"]["symptoms"]

    request = gateway["seen"][0]
    assert request.url.path.endswith("/chat/completions")
    assert request.headers["x-prune-cache"] == "off"
    assert request.headers["authorization"] == "Bearer prune_test_key"
    sent = json.loads(request.content)
    prompt = sent["messages"][1]["content"]
    assert body["signal_id"] in prompt, "the signal's unique id must be in the prompt"
    assert "9876543210" not in prompt and "[phone]" in prompt, "phone numbers are masked before the call"

    audit = client.get("/api/v1/audit").json()
    call = audit["calls"][0]
    assert audit["llm_enabled"] is True and audit["total_calls"] == 1
    assert call["purpose"] == "extraction" and call["backend"] == "prune" and call["ok"] is True
    assert call["model_requested"] == "big-requested-model" and call["model_answered"] == "small-routed-model"
    assert call["cache_hit"] is False
    assert call["gateway_fields_masked"] == ["phone"]
    assert call["receipt_signature"] == "c2lnbmF0dXJlLWJ5dGVz" and call["receipt_signing_key_id"] == "test-key-1"
    assert call["local_redactions"] == [{"kind": "phone", "count": 1}]
    assert call["signal_id"] == body["signal_id"]


def test_invalid_json_is_retried_once_then_rules_take_over(gateway, client, samples):
    _sign_in(client)
    gateway["replies"].extend(["this is not json", '{"number_ill": "many"}'])
    body = client.post("/api/v1/signals", json={"text": samples["simulia-1"]["text"]}).json()
    assert body["extraction_mode"] == "rules"
    assert body["flagged"] and body["extracted"]["number_ill"] == 4
    assert len(gateway["seen"]) == 2
    calls = client.get("/api/v1/audit").json()["calls"]
    assert len(calls) == 2 and calls[-1]["ok"] is False  # the unparseable answer is recorded as a failure


def test_gateway_failure_falls_back_to_rules(monkeypatch, client, samples):
    from app.core import config
    from app.services import llm

    def broken(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": {"message": "upstream down"}})

    monkeypatch.setenv("PRUNE_API_KEY", "prune_test_key")
    monkeypatch.setenv("LLM_MODEL", "big-requested-model")
    monkeypatch.setattr(llm, "_http_client", httpx.Client(transport=httpx.MockTransport(broken)))
    config.get_settings.cache_clear()
    try:
        _sign_in(client)
        body = client.post("/api/v1/signals", json={"text": samples["simulia-1"]["text"]}).json()
        assert body["extraction_mode"] == "rules" and body["flagged"]
        calls = client.get("/api/v1/audit").json()["calls"]
        assert calls and all(c["ok"] is False for c in calls)
    finally:
        config.get_settings.cache_clear()


def test_public_dry_run_never_calls_the_gateway(gateway, client, samples):
    body = client.post("/api/v1/signals/preview", json={"text": samples["simulia-1"]["text"]}).json()
    assert body["extraction_mode"] == "rules"
    assert gateway["seen"] == []
