"""Voice: briefing text from database values; Gnani calls exercised against a fake provider."""

import httpx
import pytest

from conftest import OPERATOR_HEADERS


@pytest.fixture()
def gnani(monkeypatch):
    from app.core import config
    from app.services import voice

    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/api/v1/tts/inference":
            return httpx.Response(200, content=b"ID3-fake-mp3-bytes", headers={"content-type": "audio/mpeg"})
        if request.url.path == "/stt/v3":
            return httpx.Response(200, json={"success": True, "transcript": "Simulia block mein teen log bimar hain, call 9876543210", "model": "prisma-v3.0"})
        return httpx.Response(404)

    monkeypatch.setenv("GNANI_API_KEY", "gnani-test-key")
    monkeypatch.setattr(voice, "_transport", httpx.MockTransport(handler))
    monkeypatch.setattr(voice, "VAR_DIR", voice.VAR_DIR / "test-audio-cache")
    config.get_settings.cache_clear()
    yield seen
    config.get_settings.cache_clear()
    import shutil

    shutil.rmtree(voice.VAR_DIR, ignore_errors=True)


def test_briefing_text_is_built_from_database_values(client):
    listed = client.get("/api/v1/incidents?status=open").json()["incidents"]
    briefing = client.get("/api/v1/briefing").json()
    assert briefing["numbers"]["open_incidents"] == len(listed)
    assert f"{len(listed)} incident" in briefing["text"]
    assert "prototype" in briefing["text"].lower() and "simulated" in briefing["text"].lower()
    assert "no facility in Odisha shows antidote stock" in briefing["text"]
    assert briefing["voice"]["enabled"] is False and briefing["voice"]["odia_audio"] is False
    hindi = client.get("/api/v1/briefing?lang=hi").json()
    assert hindi["language"] == "hi" and "प्रोटोटाइप" in hindi["text"] and hindi["translation_note"]


def test_audio_is_off_without_a_key(client):
    response = client.get("/api/v1/briefing/audio")
    assert response.status_code == 503 and "Voice is off" in response.json()["detail"]


def test_briefing_audio_goes_to_gnani_once_and_is_cached(gnani, client):
    first = client.get("/api/v1/briefing/audio?lang=hi")
    assert first.status_code == 200 and first.headers["content-type"] == "audio/mpeg"
    assert first.content == b"ID3-fake-mp3-bytes" and first.headers["x-sanket-audio-cache"] == "miss"
    request = gnani[0]
    assert request.url.host == "api.vachana.ai" and request.headers["x-api-key-id"] == "gnani-test-key"
    import json

    sent = json.loads(request.content)
    assert sent["language"] == "hi-IN" and sent["model"] == "timbre-v3.0" and sent["audio_config"]["container"] == "mp3"
    assert len(sent["text"]) <= 2048

    second = client.get("/api/v1/briefing/audio?lang=hi")
    assert second.status_code == 200 and second.headers["x-sanket-audio-cache"] == "hit"
    assert len(gnani) == 1, "the same briefing must not be sent twice"
    calls = client.get("/api/v1/audit").json()["calls"]
    assert calls[0]["purpose"] == "briefing_speech" and calls[0]["backend"] == "gnani" and calls[0]["ok"] is True


def test_voice_note_needs_operator_and_masks_phone_numbers(gnani, client):
    clip = {"audio_file": ("note.wav", b"RIFF-fake-wav", "audio/wav")}
    assert client.post("/api/v1/voice/transcribe", files=clip, data={"lang": "hi"}).status_code == 401
    assert client.post("/api/v1/auth/login", json={"passcode": "test-passcode"}).status_code == 200
    ok = client.post("/api/v1/voice/transcribe", files=clip, data={"lang": "hi"}, headers=OPERATOR_HEADERS)
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert "Simulia block" in body["transcript"] and "9876543210" not in body["transcript"]
    bad = client.post("/api/v1/voice/transcribe", files={"audio_file": ("note.exe", b"MZ", "application/octet-stream")}, data={"lang": "hi"}, headers=OPERATOR_HEADERS)
    assert bad.status_code == 415 and "format" in bad.json()["detail"]
