"""Operator sessions, partner API keys, rate limits and response headers.

Reads are public. Operator actions need a passcode from the environment, which is
exchanged for a signed HttpOnly cookie. Partner apps send an API key header.
"""

from __future__ import annotations

import hmac
import secrets
import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass

from fastapi import HTTPException, Request, Response, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

from app.core.config import get_settings

SESSION_COOKIE = "sanket_op"
SESSION_SECONDS = 12 * 3600
CSRF_HEADER = "x-sanket-request"
API_KEY_HEADER = "x-api-key"
MAX_JSON_BYTES = 64 * 1024
MAX_UPLOAD_BYTES = 3 * 1024 * 1024


@dataclass(frozen=True)
class Actor:
    kind: str  # "operator" or "partner"
    label: str


def _serializer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(get_settings().secret_key, salt="sanket-operator-v1")


def passcode_matches(candidate: str) -> bool:
    expected = get_settings().operator_passcode
    if not expected:
        return False
    return hmac.compare_digest(expected.encode("utf-8"), candidate.encode("utf-8"))


def issue_session(response: Response) -> None:
    token = _serializer().dumps({"role": "operator", "sid": secrets.token_hex(8)})
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_SECONDS,
        httponly=True,
        samesite="strict",
        secure=get_settings().is_production,
        path="/",
    )


# Signing out ends the session on the server too: a copied cookie stops working.
# Held in memory, which is enough for one process; a restart invalidates every cookie
# anyway unless SANKET_SECRET_KEY is set.
_revoked_sessions: set[str] = set()


def clear_session(response: Response, request: Request | None = None) -> None:
    if request is not None:
        data = _load_session(request)
        if data and isinstance(data.get("sid"), str):
            if len(_revoked_sessions) > 5000:
                _revoked_sessions.clear()
            _revoked_sessions.add(data["sid"])
    response.delete_cookie(SESSION_COOKIE, path="/", httponly=True, samesite="strict")


def _load_session(request: Request) -> dict | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    try:
        data = _serializer().loads(token, max_age=SESSION_SECONDS)
    except (BadSignature, SignatureExpired):
        return None
    return data if isinstance(data, dict) and data.get("role") == "operator" else None


def read_session(request: Request) -> dict | None:
    data = _load_session(request)
    if data is None or data.get("sid") in _revoked_sessions:
        return None
    return data


def is_operator(request: Request) -> bool:
    return read_session(request) is not None


def _require_csrf_header(request: Request) -> None:
    # Browsers cannot add a custom header to a cross-site request without a CORS
    # preflight, and the CORS allowlist is strict. With SameSite=Strict on the
    # cookie this closes cross-site request forgery.
    if request.method not in ("GET", "HEAD", "OPTIONS") and request.headers.get(CSRF_HEADER) != "1":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Missing request header.")


def require_operator(request: Request) -> Actor:
    if read_session(request) is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Operator sign-in required.")
    _require_csrf_header(request)
    return Actor("operator", "operator")


def _partner_from_key(request: Request) -> Actor | None:
    supplied = request.headers.get(API_KEY_HEADER, "")
    if not supplied:
        return None
    found: str | None = None
    for key, label in get_settings().api_keys.items():
        if hmac.compare_digest(key.encode("utf-8"), supplied.encode("utf-8")):
            found = label
    if found is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Unknown API key.")
    return Actor("partner", found)


def require_writer(request: Request) -> Actor:
    """A partner app with an API key, or a signed-in operator."""
    partner = _partner_from_key(request)
    if partner is not None:
        return partner
    if read_session(request) is not None:
        _require_csrf_header(request)
        return Actor("operator", "operator")
    if not get_settings().api_keys and not get_settings().operator_passcode:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Report intake is not configured on this server.")
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Send an API key or sign in as operator.")


def client_ip(request: Request) -> str:
    hops = get_settings().trusted_proxy_hops
    if hops > 0:
        forwarded = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
        if len(forwarded) >= hops:
            # Entries to the left of the trusted hops can be forged by the caller.
            return forwarded[-hops]
    return request.client.host if request.client else "unknown"


class RateLimiter:
    """Sliding-window limiter held in memory. Enough for one small service."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()
        self._last_sweep = time.monotonic()

    def check(self, key: str, limit: int, window: float) -> float | None:
        """Record a hit. Returns seconds to wait when over the limit, else None."""
        now = time.monotonic()
        with self._lock:
            if now - self._last_sweep > 300:
                self._sweep(now)
            hits = self._hits[key]
            while hits and now - hits[0] > window:
                hits.popleft()
            if len(hits) >= limit:
                return max(1.0, window - (now - hits[0]))
            hits.append(now)
            return None

    def _sweep(self, now: float) -> None:
        for key in [k for k, v in self._hits.items() if not v or now - v[-1] > 3600]:
            del self._hits[key]
        self._last_sweep = now

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def rate_limit(bucket: str, limit: int, window_seconds: int = 60):
    """Dependency factory: at most `limit` calls per window per client address."""

    def dependency(request: Request) -> None:
        wait = limiter.check(f"{bucket}:{client_ip(request)}", limit, float(window_seconds))
        if wait is not None:
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                "Too many requests. Try again shortly.",
                headers={"Retry-After": str(int(wait))},
            )

    return dependency


# The app loads nothing from any other host: the map is drawn from the boundary file, with no tile server.
CSP_APP = "; ".join(
    [
        "default-src 'self'",
        "script-src 'self'",
        # Stylesheets must come from this origin. Inline style attributes stay allowed
        # because the map and the charts position things with them.
        "style-src 'self'",
        "style-src-attr 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "media-src 'self' blob: data:",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
)
# The interactive API docs are served from this origin (app/static/swagger), so they
# need no third-party host. The viewer writes its own style elements, hence the one
# relaxation, which applies to /api/docs only.
CSP_DOCS = "; ".join(
    [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        "font-src 'self' data:",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
)


def apply_security_headers(request: Request, response: Response) -> None:
    path = request.url.path
    headers = response.headers
    headers["Content-Security-Policy"] = CSP_DOCS if path.startswith("/api/docs") else CSP_APP
    headers["X-Content-Type-Options"] = "nosniff"
    headers["X-Frame-Options"] = "DENY"
    headers["Referrer-Policy"] = "no-referrer"
    headers["Permissions-Policy"] = "geolocation=(self), microphone=(self), camera=(), payment=(), usb=()"
    headers["Cross-Origin-Opener-Policy"] = "same-origin"
    headers["Cross-Origin-Resource-Policy"] = "same-origin"
    if get_settings().is_production:
        headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if path.startswith("/api/") and "cache-control" not in headers:
        headers["Cache-Control"] = "no-store"
    elif path.startswith("/assets/") and response.status_code == 200:
        # Build output with a content hash in each file name: safe to cache for a long time.
        headers["Cache-Control"] = "public, max-age=31536000, immutable"
