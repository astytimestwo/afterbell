"""Test setup: a private in-memory database, a known passcode and API key, no network."""

from __future__ import annotations

import os
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

import tempfile  # noqa: E402

# Runtime files written by tests (feedback file, cached audio) go to a throwaway folder.
os.environ["SANKET_VAR_DIR"] = tempfile.mkdtemp(prefix="sanket-test-var-")
os.environ["SANKET_ENV"] = "development"
os.environ["DATABASE_URL"] = "sqlite://"
os.environ["SANKET_OPERATOR_PASSCODE"] = "test-passcode"
os.environ["SANKET_API_KEYS"] = "tests:test-partner-key-0123456789"
os.environ["SANKET_SECRET_KEY"] = "test-secret-key"
os.environ["SACHET_ENABLED"] = "0"
os.environ["PRUNE_API_KEY"] = ""
os.environ["LLM_MODEL"] = ""
os.environ["GNANI_API_KEY"] = ""

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

API_KEY = "test-partner-key-0123456789"
OPERATOR_HEADERS = {"X-Sanket-Request": "1"}


@pytest.fixture()
def client():
    """A fresh app and database for each test."""
    from app.core import config, db, security

    config.get_settings.cache_clear()
    db.get_engine.cache_clear()
    security.limiter.reset()
    from app.main import create_app

    with TestClient(create_app()) as test_client:
        yield test_client
    db.get_engine.cache_clear()


@pytest.fixture()
def operator(client):
    """The same client, signed in as operator."""
    response = client.post("/api/v1/auth/login", json={"passcode": "test-passcode"})
    assert response.status_code == 200
    client.headers.update(OPERATOR_HEADERS)
    return client


@pytest.fixture()
def samples():
    import json

    data = json.loads((BACKEND / "app" / "data" / "samples.json").read_text(encoding="utf-8"))
    return {s["key"]: s for s in data["samples"]}
