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
