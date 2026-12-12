"""The likely-cause model behind one interface.

Backends: `baseline` (TF-IDF plus logistic regression, trained locally with
scikit-learn and exported as plain numbers) and `adaption` (a model trained on
Adaption, when the team has one and has evaluated it). Methanol and
snakebite never come here: they are set by rules, because the national outbreak
reports almost never contain them.
"""

from __future__ import annotations

import logging
from typing import Protocol

log = logging.getLogger("sanket.ml")


class CauseModel(Protocol):
    name: str

    def predict(self, feature_text: str, top: int = 3) -> list[dict]: ...

    def metrics(self) -> dict: ...


_model: CauseModel | None = None
_load_error: str | None = None
_loaded = False


def get_model() -> CauseModel | None:
    """Load the configured backend once. Returns None when no model can be built."""
    global _model, _load_error, _loaded
    if _loaded:
        return _model
    _loaded = True
    try:
        from app.ml import baseline

        _model = baseline.load()
    except Exception as exc:  # the app must run without a model
        _load_error = type(exc).__name__
        log.warning("Cause model unavailable: %s", exc)
        _model = None
    return _model


def reset() -> None:
    global _model, _load_error, _loaded
    _model, _load_error, _loaded = None, None, False


def suggest_cause(feature_text: str) -> dict | None:
    """Top cause groups for a feature text, or None when no model is available."""
    model = get_model()
    if model is None:
        return None
    try:
        top = model.predict(feature_text, top=3)
    except Exception as exc:
        log.warning("Cause model prediction failed: %s", exc)
        return None
    if not top:
        return None
    return {
        "source": "model",
        "backend": model.name,
        "label": top[0]["label"],
        "group": top[0]["group"],
        "probability": top[0]["probability"],
        "top": top,
        "features": feature_text,
        "detail": "Suggested by the cause model from symptoms, setting, exposure, age group and month. A suggestion, not a diagnosis.",
    }


def status() -> dict:
    model = get_model()
    return {"available": model is not None, "backend": model.name if model else None, "error": _load_error}
