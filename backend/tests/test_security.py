from conftest import API_KEY

SAMPLE = {"text": "Two people have fever in Puri."}


def test_reads_are_public(client):
    for path in ("/api/v1/health", "/api/v1/meta", "/api/v1/incidents", "/api/v1/readiness", "/api/v1/districts/summary"):
        assert client.get(path).status_code == 200, path


def test_writes_need_operator_or_key(client):
    assert client.post("/api/v1/signals", json=SAMPLE).status_code == 401
    assert client.post("/api/v1/signals", json=SAMPLE, headers={"X-API-Key": "wrong-key-wrong-key-wrong"}).status_code == 401
    assert client.post("/api/v1/signals", json=SAMPLE, headers={"X-API-Key": API_KEY}).status_code == 200


def test_operator_cookie_is_httponly_and_needs_request_header(client):
    assert client.post("/api/v1/auth/login", json={"passcode": "nope"}).status_code == 401
    response = client.post("/api/v1/auth/login", json={"passcode": "test-passcode"})
    assert response.status_code == 200
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie
    assert client.get("/api/v1/auth/me").json()["operator"] is True
    # Cookie alone is not enough for a write: the custom header is required.
    assert client.post("/api/v1/signals", json=SAMPLE).status_code == 403
    assert client.post("/api/v1/signals", json=SAMPLE, headers={"X-Sanket-Request": "1"}).status_code == 200


def test_login_is_rate_limited(client):
    codes = [client.post("/api/v1/auth/login", json={"passcode": "nope"}).status_code for _ in range(7)]
    assert codes[:5] == [401] * 5 and 429 in codes[5:]


def test_validation_errors_do_not_echo_input(client):
    response = client.post("/api/v1/signals/preview", json={"text": "x", "surprise": "<script>alert(1)</script>"})
    assert response.status_code == 422
    assert "<script>" not in response.text
    assert "problems" in response.json()


def test_oversized_body_is_rejected(client):
    response = client.post("/api/v1/signals/preview", json={"text": "a" * 70000})
    assert response.status_code == 413


def test_security_headers(client):
    headers = client.get("/api/v1/health").headers
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["x-frame-options"] == "DENY"
    assert "default-src 'self'" in headers["content-security-policy"]
    assert headers["cache-control"] == "no-store"


def test_unknown_api_path_is_a_plain_404(client):
    response = client.get("/api/v1/nope")
    assert response.status_code == 404 and response.json() == {"detail": "No such endpoint."}


def test_body_without_a_declared_length_is_refused(client):
    def chunks():
        yield b'{"text": "'
        yield b"a" * 10
        yield b'"}'

    response = client.post("/api/v1/signals/preview", content=chunks(), headers={"Content-Type": "application/json"})
    assert response.status_code == 411


def test_frontend_paths_cannot_escape_the_build_folder(client):
    for path in ("/..%2f..%2fbackend%2frequirements.txt", "/%2e%2e/%2e%2e/README.md", "/assets/..%2f..%2f..%2fREADME.md"):
        response = client.get(path)
        assert "fastapi==" not in response.text and "# Afterbell" not in response.text, path


def test_sign_out_ends_the_session_on_the_server(client):
    assert client.post("/api/v1/auth/login", json={"passcode": "test-passcode"}).status_code == 200
    copied = dict(client.cookies)
    assert client.get("/api/v1/auth/me").json()["operator"] is True
    assert client.post("/api/v1/auth/logout").status_code == 200
    # Replaying the copied cookie must not work any more.
    client.cookies.update(copied)
    assert client.get("/api/v1/auth/me").json()["operator"] is False
    assert client.post("/api/v1/signals", json=SAMPLE, headers={"X-Sanket-Request": "1"}).status_code == 401


def test_every_api_call_counts_towards_a_ceiling(client, monkeypatch):
    from app import main

    monkeypatch.setattr(main, "API_REQUESTS_PER_MINUTE", 5)
    codes = [client.get("/api/v1/health").status_code for _ in range(7)]
    assert codes[:5] == [200] * 5 and codes[5:] == [429, 429]
    assert client.get("/").status_code == 200  # pages are not counted


def test_api_docs_load_no_third_party_code(client):
    page = client.get("/api/docs")
    assert page.status_code == 200
    assert "cdn." not in page.text and "https://" not in page.text and "<script>" not in page.text
    policy = page.headers["content-security-policy"]
    assert "script-src 'self'" in policy and "unsafe-inline" not in policy.split("script-src")[1].split(";")[0]
    assert client.get("/api/docs/assets/init.js").status_code == 200
    assert client.get("/api/docs/assets/swagger-ui-bundle.js").status_code == 200
    assert client.get("/api/openapi.json").status_code == 200


def test_closing_takes_only_a_known_cause(operator):
    created = operator.post("/api/v1/signals", json={"text": "A man was bitten by a snake in Puri.", "hazard_hint": "snakebite"}).json()
    bad = operator.post(f"/api/v1/incidents/{created['incident_id']}/close", json={"confirmed_cause": "Mr Ramesh Das, 9876543210"})
    assert bad.status_code == 422 and "9876543210" not in bad.text
    good = operator.post(f"/api/v1/incidents/{created['incident_id']}/close", json={"confirmed_cause": "snakebite"})
    assert good.status_code == 200 and good.json()["status"] == "closed"
