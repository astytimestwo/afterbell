"""Voice: a spoken briefing for officials, and voice notes turned into text.

Provider: Gnani (Vachana API), Hindi and Indian English only. Gnani does not support
Odia, and the free edge-tts library has no Odia voice either (checked 12 December
2026), so Odia alerts are shown as text and the UI says audio is unavailable.

What was read in Gnani's docs on 12 December 2026:
- Base URL https://api.vachana.ai, header `X-API-Key-ID`.
- Text to speech: POST /api/v1/tts/inference with JSON {text, voice, model, language,
  audio_config{sample_rate, container}}. The answer is the audio itself. At most 2,048
  characters. One request at a time.
- Speech to text: POST /stt/v3, multipart {audio_file, language_code, model, format}.
  Clips up to 30 seconds. The answer is JSON with `transcript`.

The briefing text is built from database values with a fixed template, so no number
in it can be made up. With no key, the text is still shown and the audio is off.
"""

from __future__ import annotations

import contextlib
import hashlib
import logging
import time
from datetime import datetime

import httpx
from sqlmodel import Session, select

from app.core.config import VAR_DIR, get_settings
from app.core.timeutil import format_ist, iso_z, to_ist
from app.models.tables import AiAudit, Incident, OfficialAlert, Task
from app.services import readiness
from app.services.incidents import SEVERITY_ORDER

log = logging.getLogger("sanket.voice")

GNANI_BASE = "https://api.vachana.ai"
TTS_MODEL = "timbre-v3.0"
STT_MODEL = "prisma-v3.0"
VOICES = {"en": ("en-IN", "Sunaina"), "hi": ("hi-IN", "Shivani")}
MAX_TTS_CHARS = 2000
AUDIO_TYPES = {
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
    "audio/aac": "aac",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/m4a": "m4a",
}

# Tests put a fake transport here so the provider code runs with no network and no key.
_transport: httpx.BaseTransport | None = None

HINDI_HAZARD = {
    "methanol": "संदिग्ध मेथनॉल विषाक्तता",
    "hostel_outbreak": "छात्रावास में बीमारी",
    "cluster": "समुदाय में बीमारी का समूह",
    "snakebite": "सर्पदंश",
}
HINDI_SEVERITY = {"critical": "गंभीर", "high": "उच्च", "moderate": "मध्यम", "low": "निम्न"}


class VoiceError(Exception):
    """A provider call failed. The message is safe to show."""


def enabled() -> bool:
    return bool(get_settings().gnani_api_key)


def status() -> dict:
    return {
        "provider": "Gnani",
        "enabled": enabled(),
        "languages": ["English", "Hindi"],
        "odia_audio": False,
        "note": "Gnani does not support Odia, so Odia alerts are shown as text."
        if enabled()
        else "Read-aloud is not set up on this server. The voice service used for it has no Odia voice, so Odia alerts are shown as text either way.",
    }


def _place(incident: Incident) -> str:
    if incident.block and incident.district:
        return f"{incident.block} block, {incident.district}"
    return incident.block or incident.district or "place not stated"


def briefing(session: Session, now: datetime, lang: str = "en") -> dict:
    """The briefing as text, with the numbers it was built from."""
    open_incidents = session.exec(select(Incident).where(Incident.status == "open")).all()
    open_incidents.sort(key=lambda i: (-SEVERITY_ORDER.get(i.severity, 0), i.opened_at))
    by_severity: dict[str, int] = {}
    for incident in open_incidents:
        by_severity[incident.severity] = by_severity.get(incident.severity, 0) + 1

    items = []
    for incident in open_incidents[:3]:
        tasks = session.exec(select(Task).where(Task.incident_id == incident.id)).all()
        items.append(
            {
                "id": incident.public_id,
                "hazard": incident.hazard,
                "severity": incident.severity,
                "title": incident.title,
                "place": _place(incident),
                "ill": incident.total_ill,
                "deaths": incident.total_deaths,
                # A fixed time, not a running count, so the same briefing is not paid for twice.
                "first_signal": format_ist(incident.first_signal_at),
                "tasks_done": sum(1 for t in tasks if t.status == "done"),
                "tasks_total": len(tasks),
                "tasks_overdue": sum(1 for t in tasks if t.status != "done" and t.due_at < now),
            }
        )

    stocked = readiness.load_stock(session)
    antidote_units = sum(holder.stock.get("fomepizole", 0) for holder in stocked)
    alerts = session.exec(select(OfficialAlert).where(OfficialAlert.is_odisha == True)).all()  # noqa: E712
    in_force = sum(1 for a in alerts if a.expires_at is not None and a.expires_at > now)

    numbers = {
        "open_incidents": len(open_incidents),
        "by_severity": by_severity,
        "antidote_units_in_state": antidote_units,
        "official_alerts_in_force": in_force,
        "official_alerts_stored": len(alerts),
    }
    date_text = to_ist(now).strftime("%d %B %Y").lstrip("0")
    text = _hindi(date_text, numbers, items) if lang == "hi" else _english(date_text, numbers, items)
    return {
        "language": "hi" if lang == "hi" else "en",
        "language_name": "Hindi" if lang == "hi" else "English",
        "text": text[:MAX_TTS_CHARS],
        "generated_at": iso_z(now),
        "generated_label": format_ist(now),
        "numbers": numbers,
        "incidents": items,
        "built_from": "A fixed template filled with database values. No number is written by a model.",
        "translation_note": "The Hindi wording is a fixed template drafted by machine and needs review." if lang == "hi" else None,
        "voice": status(),
        "is_simulated": True,
    }


def _english(date_text: str, numbers: dict, items: list[dict]) -> str:
    count = numbers["open_incidents"]
    parts = [f"Afterbell briefing for {date_text}. This is a prototype. Incidents and stock figures are simulated."]
    if count == 0:
        parts.append("No incidents are open.")
    else:
        breakdown = ", ".join(f"{n} {level}" for level, n in sorted(numbers["by_severity"].items(), key=lambda kv: -SEVERITY_ORDER.get(kv[0], 0)))
        parts.append(f"{count} incident{'s are' if count != 1 else ' is'} open: {breakdown}.")
    for item in items:
        sentence = (
            f"{item['severity'].capitalize()}: {item['title']}. {item['ill']} ill, {item['deaths']} dead. "
            f"First signal {item['first_signal']}. {item['tasks_done']} of {item['tasks_total']} tasks done"
        )
        sentence += f", {item['tasks_overdue']} overdue." if item["tasks_overdue"] else "."
        parts.append(sentence)
    if numbers["antidote_units_in_state"] == 0:
        parts.append("Readiness: no facility in Odisha shows antidote stock for methanol poisoning.")
    in_force = numbers["official_alerts_in_force"]
    parts.append(f"Official alerts in force for Odisha: {in_force if in_force else 'none'}.")
    parts.append("End of briefing.")
    return " ".join(parts)


def _hindi(date_text: str, numbers: dict, items: list[dict]) -> str:
    count = numbers["open_incidents"]
    parts = [f"संकेत ब्रीफिंग, {date_text}। यह एक प्रोटोटाइप है। घटनाएँ और स्टॉक के आँकड़े सिम्युलेटेड हैं।"]
    if count == 0:
        parts.append("कोई घटना खुली नहीं है।")
    else:
        breakdown = ", ".join(
            f"{n} {HINDI_SEVERITY.get(level, level)}" for level, n in sorted(numbers["by_severity"].items(), key=lambda kv: -SEVERITY_ORDER.get(kv[0], 0))
        )
        parts.append(f"{count} घटनाएँ खुली हैं: {breakdown}।")
    for item in items:
        sentence = (
            f"{HINDI_SEVERITY.get(item['severity'], item['severity'])}: {HINDI_HAZARD.get(item['hazard'], item['title'])}, {item['place']}। "
            f"{item['ill']} बीमार, {item['deaths']} की मृत्यु। {item['tasks_total']} में से {item['tasks_done']} कार्य पूरे"
        )
        sentence += f", {item['tasks_overdue']} कार्य समय से पीछे।" if item["tasks_overdue"] else "।"
        parts.append(sentence)
    if numbers["antidote_units_in_state"] == 0:
        parts.append("तैयारी: ओडिशा के किसी भी अस्पताल में मेथनॉल विषाक्तता के एंटीडोट का स्टॉक नहीं है।")
    in_force = numbers["official_alerts_in_force"]
    parts.append(f"ओडिशा के लिए लागू आधिकारिक अलर्ट: {in_force if in_force else 'कोई नहीं'}।")
    parts.append("ब्रीफिंग समाप्त।")
    return " ".join(parts)


def _client() -> httpx.Client:
    return httpx.Client(
        base_url=GNANI_BASE,
        timeout=30.0,
        follow_redirects=False,
        transport=_transport,
        headers={"X-API-Key-ID": get_settings().gnani_api_key or "", "User-Agent": "AfterbellPrototype/0.1"},
    )


def _audit(session: Session, now: datetime, purpose: str, model: str, started: float, error: str | None, text: str = "") -> None:
    session.add(
        AiAudit(
            at=now,
            purpose=purpose,
            backend="gnani",
            model_requested=model,
            model_answered=model if error is None else None,
            input_hash=hashlib.sha256(text.encode("utf-8")).hexdigest() if text else "",
            ok=error is None,
            error=error,
            latency_ms=int((time.monotonic() - started) * 1000),
        )
    )


def synthesize(session: Session, text: str, lang: str, now: datetime) -> tuple[bytes, bool]:
    """Speech for a briefing. Cached by text, so the same briefing is paid for once.

    Returns the MP3 bytes and whether they came from the cache.
    """
    if not enabled():
        raise VoiceError("Voice is off: no Gnani key on this server.")
    language, voice = VOICES["hi" if lang == "hi" else "en"]
    text = text[:MAX_TTS_CHARS]
    key = hashlib.sha256(f"{TTS_MODEL}|{voice}|{language}|{text}".encode()).hexdigest()
    cache = VAR_DIR / "audio" / f"{key}.mp3"
    if cache.exists():
        return cache.read_bytes(), True

    started = time.monotonic()
    error: str | None = None
    audio = b""
    try:
        with _client() as client:
            response = client.post(
                "/api/v1/tts/inference",
                json={"text": text, "voice": voice, "model": TTS_MODEL, "language": language, "audio_config": {"sample_rate": 24000, "container": "mp3"}},
            )
        if response.status_code != 200 or not response.content:
            error = f"HTTP {response.status_code}"
        else:
            audio = response.content
    except httpx.HTTPError as exc:
        error = type(exc).__name__
    _audit(session, now, "briefing_speech", TTS_MODEL, started, error, text)
    if error is not None:
        log.warning("Gnani text-to-speech failed: %s", error)
        raise VoiceError("The voice service did not return audio. The briefing text is still shown.")
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_bytes(audio)
    _prune_audio_cache(cache.parent)
    return audio, False


def _prune_audio_cache(folder, keep: int = 40) -> None:
    """Keep only the newest clips, so the cache cannot grow without limit."""
    clips = sorted(folder.glob("*.mp3"), key=lambda p: p.stat().st_mtime, reverse=True)
    for stale in clips[keep:]:
        with contextlib.suppress(OSError):
            stale.unlink()


def transcribe(session: Session, audio: bytes, content_type: str, lang: str, now: datetime) -> str:
    """A short voice note (Hindi or English, up to 30 seconds) as text."""
    if not enabled():
        raise VoiceError("Voice is off: no Gnani key on this server.")
    extension = AUDIO_TYPES.get((content_type or "").split(";")[0].strip().lower())
    if extension is None:
        raise VoiceError("That audio format is not accepted. Use WAV, MP3, OGG, FLAC, AAC or M4A.")
    language = "hi-IN" if lang == "hi" else "en-IN"
    started = time.monotonic()
    error: str | None = None
    transcript = ""
    try:
        with _client() as client:
            response = client.post(
                "/stt/v3",
                data={"language_code": language, "model": STT_MODEL, "format": "transcribe"},
                files={"audio_file": (f"note.{extension}", audio, content_type)},
            )
        payload = response.json() if response.headers.get("content-type", "").startswith("application/json") else {}
        if response.status_code != 200 or not payload.get("success", True) or not isinstance(payload.get("transcript"), str):
            error = f"HTTP {response.status_code}"
        else:
            transcript = payload["transcript"].strip()
    except (httpx.HTTPError, ValueError) as exc:
        error = type(exc).__name__
    _audit(session, now, "voice_note", STT_MODEL, started, error)
    if error is not None:
        log.warning("Gnani speech-to-text failed: %s", error)
        raise VoiceError("The voice service could not read that clip. Type the report instead.")
    return transcript[:4000]
