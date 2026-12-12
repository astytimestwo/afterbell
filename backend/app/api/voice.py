"""Voice endpoints: the briefing as text and speech, and voice notes as text."""

from __future__ import annotations

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from sqlmodel import Session

from app.core.db import get_session
from app.core.security import MAX_UPLOAD_BYTES, Actor, rate_limit, require_operator
from app.core.timeutil import utcnow
from app.services import voice
from app.services.redact import redact

router = APIRouter(prefix="/api/v1")
SessionDep = Annotated[Session, Depends(get_session)]


@router.get("/voice/status", tags=["voice"])
def voice_status() -> dict:
    return voice.status()


@router.get("/briefing", tags=["voice"], summary="The briefing for officials, built from database values")
def get_briefing(session: SessionDep, lang: Literal["en", "hi"] = "en") -> dict:
    return voice.briefing(session, utcnow(), lang)


@router.get(
    "/briefing/audio",
    tags=["voice"],
    summary="The briefing as speech (Hindi or English, through Gnani)",
    dependencies=[Depends(rate_limit("briefing-audio", 6, 60))],
)
def briefing_audio(session: SessionDep, lang: Annotated[Literal["en", "hi"], Query()] = "en") -> Response:
    if not voice.enabled():
        raise HTTPException(503, "Voice is off: no Gnani key on this server.")
    now = utcnow()
    text = voice.briefing(session, now, lang)["text"]
    try:
        audio, cached = voice.synthesize(session, text, lang, now)
    except voice.VoiceError as exc:
        session.commit()
        raise HTTPException(502, str(exc)) from exc
    session.commit()
    return Response(audio, media_type="audio/mpeg", headers={"Cache-Control": "no-store", "X-Sanket-Audio-Cache": "hit" if cached else "miss"})


@router.post(
    "/voice/transcribe",
    tags=["voice"],
    summary="Turn a short voice note into text (Hindi or English)",
    dependencies=[Depends(rate_limit("transcribe", 10, 60))],
)
async def transcribe(
    session: SessionDep,
    _actor: Annotated[Actor, Depends(require_operator)],
    audio_file: Annotated[UploadFile, File(description="WAV, MP3, OGG, FLAC, AAC or M4A, up to 30 seconds")],
    lang: Annotated[Literal["en", "hi"], Form()] = "hi",
) -> dict:
    if not voice.enabled():
        raise HTTPException(503, "Voice is off: no Gnani key on this server.")
    data = await audio_file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "The clip is too large. Keep it under 30 seconds.")
    if not data:
        raise HTTPException(422, "The clip is empty.")
    if (audio_file.content_type or "").split(";")[0].strip().lower() not in voice.AUDIO_TYPES:
        raise HTTPException(415, "That audio format is not accepted. Use WAV, MP3, OGG, FLAC, AAC or M4A.")
    try:
        transcript = voice.transcribe(session, data, audio_file.content_type or "", lang, utcnow())
    except voice.VoiceError as exc:
        session.commit()
        raise HTTPException(502, str(exc)) from exc
    session.commit()
    # Names and phone numbers are masked before the text goes back to the page.
    return {"transcript": redact(transcript).text, "language": lang, "provider": "Gnani"}
