"""All LLM calls go through the Prune gateway (OpenAI-compatible) and are audited.

What was read in Prune's docs on 12 December 2026:
- Base URL https://api.withprune.com/v1, `Authorization: Bearer <prune key>`.
- `X-Prune-Cache: off` turns caching off for one request. Field reports must never
  share a cached answer, because the counts and places differ, so extraction sends it
  and also puts the signal's unique id in the prompt.
- The response body carries `prune_metadata` (cache_hit, original_model, routed_model,
  pii_shield.fields_masked, receipt_signature, receipt_signing_key_id; "fields vary by
  request"). The top-level `model` is the model that actually answered.

Text is redacted locally before it gets here. With no key configured, nothing in this
module is called and the rule-based reader is used instead.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from datetime import datetime
from typing import Any

from pydantic import ValidationError
from sqlmodel import Session

from app.core.config import get_settings
from app.models.schemas import ExtractedFields, SignalIn
from app.models.tables import AiAudit
from app.services.extraction import lexicon, rule_extract

log = logging.getLogger("sanket.llm")

_EXTRACTION_SYSTEM = """You read short field reports about possible health emergencies in Odisha, India.
The report may be in English, Hindi or Odia, in any script. Names and phone numbers have already been removed.
Return one JSON object and nothing else, with exactly these keys:
- reporter_type: one of health_worker, hostel_warden, hospital, ambulance, partner_app, citizen, unknown
- place_text: the place as written, or null
- district: the Odisha district if stated or clearly implied, or null
- block: the block if stated, or null
- number_ill: integer count of people ill (not counting the dead), or null if not stated
- deaths: integer count of deaths, or null if none are mentioned
- symptoms: array of keys chosen only from this list: {symptom_keys}
- exposure: one of liquor, shared_meal, water_source, animal_bite, none_known
- onset_text: when it started, in a few English words, or null
- setting: one of hostel, village, feast, worksite, school, unknown
- age_group: a range such as "11-19", or "children", or "adults", or null
Do not guess numbers. Do not add a diagnosis. Use null when the report does not say."""


def enabled() -> bool:
    return get_settings().llm_enabled


# Tests swap in a fake transport here, so the gateway code runs with no network and no key.
_http_client = None


def _client():
    from openai import OpenAI

    settings = get_settings()
    return OpenAI(
        api_key=settings.prune_api_key, base_url=settings.prune_base_url, timeout=20.0, max_retries=0, http_client=_http_client
    )


def _hash(*parts: str) -> str:
    digest = hashlib.sha256()
    for part in parts:
        digest.update(part.encode("utf-8"))
        digest.update(b"\x00")
    return digest.hexdigest()


def _header_flag(headers: Any, name: str) -> bool | None:
    try:
        value = headers.get(name)
    except Exception:
        return None
    if value is None:
        return None
    return str(value).strip().lower() in ("1", "true", "yes", "hit")


def chat_json(
    session: Session,
    *,
    purpose: str,
    system: str,
    user: str,
    now: datetime,
    cache: str | None = "off",
    signal_uid: str | None = None,
    local_redactions: list[dict] | None = None,
    max_tokens: int = 500,
) -> dict | None:
    """One gateway call that must return a JSON object. Writes an audit row either way."""
    settings = get_settings()
    headers = {"X-Prune-Cache": cache} if cache else {}
    audit = AiAudit(
        at=now,
        purpose=purpose,
        backend="prune",
        model_requested=settings.llm_model,
        input_hash=_hash(system, user),
        local_redactions=local_redactions or [],
        signal_public_id=signal_uid,
    )
    started = time.monotonic()
    result: dict | None = None
    try:
        raw = _client().chat.completions.with_raw_response.create(
            model=settings.llm_model,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
            response_format={"type": "json_object"},
            temperature=0,
            max_tokens=max_tokens,
            extra_headers=headers,
        )
        completion = raw.parse()
        meta = (getattr(completion, "model_extra", None) or {}).get("prune_metadata") or {}
        if not isinstance(meta, dict):
            meta = {}
        shield = meta.get("pii_shield") if isinstance(meta.get("pii_shield"), dict) else {}
        audit.model_answered = getattr(completion, "model", None) or meta.get("routed_model")
        cache_hit = meta.get("cache_hit")
        audit.cache_hit = bool(cache_hit) if cache_hit is not None else _header_flag(raw.headers, "x-prune-cache-hit")
        masked = shield.get("fields_masked")
        audit.gateway_fields_masked = [str(m) for m in masked] if isinstance(masked, list) else None
        audit.receipt_signature = meta.get("receipt_signature")
        audit.receipt_signing_key_id = meta.get("receipt_signing_key_id")
        audit.gateway_metadata = meta or None
        content = completion.choices[0].message.content or ""
        parsed = json.loads(content)
        if not isinstance(parsed, dict):
            raise ValueError("The model did not return a JSON object.")
        result = parsed
    except Exception as exc:
        audit.ok = False
        audit.error = type(exc).__name__
        log.warning("Gateway call failed (%s): %s", purpose, type(exc).__name__)
    audit.latency_ms = int((time.monotonic() - started) * 1000)
    session.add(audit)
    return result


def extract_report(
    session: Session, redacted_text: str, *, payload: SignalIn, signal_uid: str, now: datetime
) -> ExtractedFields | None:
    """LLM reading of a report, checked by pydantic. One retry, then None (rules take over)."""
    lex = lexicon()
    system = _EXTRACTION_SYSTEM.format(symptom_keys=", ".join(key for key, _label, _p in lex.symptoms))
    hints = []
    if payload.source != "unknown":
        hints.append(f"Reporter type given by the sender: {payload.source}.")
    if payload.hazard_hint:
        hints.append(f"The sending app believes this is: {payload.hazard_hint}.")
    # The unique id keeps two similar reports from ever sharing a cached answer.
    user = f"Report id: {signal_uid}\n" + ("\n".join(hints) + "\n" if hints else "") + f"Report:\n{redacted_text}"

    redactions = payload_redactions(redacted_text)
    for attempt in (1, 2):
        prompt = user if attempt == 1 else user + "\n\nYour last answer was not valid. Return only the JSON object described."
        data = chat_json(
            session,
            purpose="extraction",
            system=system,
            user=prompt,
            now=now,
            cache="off",
            signal_uid=signal_uid,
            local_redactions=redactions,
        )
        if data is None:
            continue
        try:
            fields = ExtractedFields.model_validate(data)
        except ValidationError:
            continue
        return _merge_with_rules(fields, redacted_text, payload)
    return None


def payload_redactions(redacted_text: str) -> list[dict]:
    """Count the placeholders left by local redaction, for the audit row."""
    out = []
    for kind in ("name", "phone", "email", "id number"):
        count = redacted_text.count(f"[{kind}]")
        if count:
            out.append({"kind": kind, "count": count})
    return out


def _merge_with_rules(fields: ExtractedFields, text: str, payload: SignalIn) -> ExtractedFields:
    """Keep only known symptom keys and let the keyword reader fill what the model left out.

    The detection rules depend on a few danger symptoms, so a keyword hit is never dropped.
    """
    known = {key for key, _label, _p in lexicon().symptoms}
    rules = rule_extract(
        text,
        source=payload.source,
        hazard_hint=payload.hazard_hint,
        count=payload.count,
        district=payload.district,
        block=payload.block,
    )
    symptoms = [s for s in fields.symptoms if s in known]
    for symptom in rules.symptoms:
        if symptom not in symptoms:
            symptoms.append(symptom)
    return fields.model_copy(
        update={
            "symptoms": symptoms,
            "number_ill": fields.number_ill if fields.number_ill is not None else rules.number_ill,
            "deaths": fields.deaths if fields.deaths is not None else rules.deaths,
            "exposure": fields.exposure if fields.exposure != "none_known" else rules.exposure,
            "setting": fields.setting if fields.setting != "unknown" else rules.setting,
            "reporter_type": fields.reporter_type if fields.reporter_type != "unknown" else rules.reporter_type,
            "district": fields.district or rules.district,
            "block": fields.block or rules.block,
            "place_text": fields.place_text or rules.place_text,
        }
    )
