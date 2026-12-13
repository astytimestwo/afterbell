"""Afterbell: one FastAPI service that serves the API and the built frontend."""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlmodel import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api import alerts, history, operator, public, replay, voice
from app.core.config import FRONTEND_DIST, REPO_ROOT, get_settings
from app.core.db import get_engine, init_db
from app.core.security import MAX_JSON_BYTES, MAX_UPLOAD_BYTES, apply_security_headers, client_ip, limiter
from app.core.timeutil import utcnow
from app.services import replay as replay_service

log = logging.getLogger("sanket")

API_REQUESTS_PER_MINUTE = 600
STATIC_DIR = Path(__file__).resolve().parent / "static"

# The API docs page. The viewer (swagger-ui-dist, Apache-2.0) is vendored under
# app/static/swagger and served from this origin, so the page loads no third-party code.
DOCS_PAGE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Afterbell hub API</title>
    <link rel="stylesheet" href="/api/docs/assets/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="/api/docs/assets/swagger-ui-bundle.js"></script>
    <script src="/api/docs/assets/init.js"></script>
  </body>
</html>
"""

DESCRIPTION = """
**Prototype, not an official alert system.** Afterbell is a response-coordination hub for
sudden health emergencies in Odisha: many inputs, one incident record, output in the
official alert format (CAP 1.2, status `Exercise`). Nothing is ever sent anywhere.

Two endpoints make it a hub other apps can use:

- `POST /api/v1/signals` with an `X-API-Key` header: send a report, get back the incident it
  joined and routing advice.
- `GET /api/v1/readiness/nearest`: the nearest facilities holding an item.

All stock, reports and incidents are simulated and marked `is_simulated`. Real data: the
national outbreak reports, the official alert feed, facility names and locations.
"""


def _warm_replay() -> None:
    try:
        replay_service.get_replay("simulia")
    except Exception:  # the app must start even if the scenario file is broken
        log.exception("The replay could not be prepared at startup.")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    init_db()
    if settings.seed_on_startup:
        from app.services.seed import seed_all

        with Session(get_engine()) as session:
            seed_all(session, utcnow())
    if settings.operator_passcode_generated:
        log.warning("No SANKET_OPERATOR_PASSCODE set. Passcode for this local run: %s", settings.operator_passcode)
    if settings.api_keys_generated:
        log.warning("No SANKET_API_KEYS set. Partner API key for this local run: %s", next(iter(settings.api_keys)))
    if settings.is_production and not settings.operator_passcode:
        log.warning("SANKET_OPERATOR_PASSCODE is not set: operator sign-in is off.")

    # Build the replay now, off the request path, so the first visitor does not wait for it.
    asyncio.get_running_loop().run_in_executor(None, _warm_replay)

    tasks: list[asyncio.Task] = []
    with suppress(ImportError):
        from app.services import sachet

        if settings.sachet_enabled:
            tasks.append(asyncio.create_task(sachet.poll_forever()))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        for task in tasks:
            with suppress(asyncio.CancelledError, Exception):
                await task


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Afterbell hub API",
        version="0.1.0",
        description=DESCRIPTION,
        docs_url=None,  # served below from this origin, with no third-party script
        redoc_url=None,
        openapi_url="/api/openapi.json",
        lifespan=lifespan,
    )

    app.add_middleware(GZipMiddleware, minimum_size=1024)
    if settings.allowed_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=list(settings.allowed_origins),
            allow_credentials=True,
            allow_methods=["GET", "POST"],
            allow_headers=["Content-Type", "X-API-Key", "X-Sanket-Request"],
            max_age=600,
        )

    @app.middleware("http")
    async def guard(request: Request, call_next):
        length = request.headers.get("content-length")
        limit = MAX_UPLOAD_BYTES if request.url.path.startswith("/api/v1/voice") else MAX_JSON_BYTES
        if length is not None and (not length.isdigit() or int(length) > limit):
            response = JSONResponse({"detail": "Request body too large."}, status_code=413)
        elif request.url.path.startswith("/api/") and (wait := limiter.check(f"all:{client_ip(request)}", API_REQUESTS_PER_MINUTE, 60.0)) is not None:
            # A ceiling on every API call from one address, reads included.
            response = JSONResponse(
                {"detail": "Too many requests. Try again shortly."}, status_code=429, headers={"Retry-After": str(int(wait))}
            )
        elif length is None and request.method in ("POST", "PUT", "PATCH") and "chunked" in request.headers.get("transfer-encoding", "").lower():
            # A body with no declared length cannot be checked against the size cap, so it is refused.
            response = JSONResponse({"detail": "Send a Content-Length header."}, status_code=411)
        else:
            try:
                response = await call_next(request)
            except Exception:
                log.exception("Unhandled error on %s %s", request.method, request.url.path)
                response = JSONResponse({"detail": "Something went wrong on the server."}, status_code=500)
        apply_security_headers(request, response)
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, exc: RequestValidationError):
        # Say what is wrong without echoing the input back.
        problems = [
            {"field": ".".join(str(part) for part in err.get("loc", ()) if part != "body"), "message": err.get("msg", "Invalid value")}
            for err in exc.errors()[:10]
        ]
        return JSONResponse({"detail": "The request is not valid.", "problems": problems}, status_code=422)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request: Request, exc: StarletteHTTPException):
        detail = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return JSONResponse({"detail": detail}, status_code=exc.status_code, headers=getattr(exc, "headers", None))

    app.include_router(public.router)
    app.include_router(operator.router)
    app.include_router(alerts.router)
    app.include_router(replay.router)
    app.include_router(history.router)
    app.include_router(voice.router)

    @app.get("/api/docs", include_in_schema=False)
    async def api_docs():
        return HTMLResponse(DOCS_PAGE)

    app.mount("/api/docs/assets", StaticFiles(directory=STATIC_DIR / "swagger"), name="docs-assets")

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
    async def api_not_found(rest: str):
        raise HTTPException(404, "No such endpoint.")

    partner = REPO_ROOT / "examples" / "partner-app"
    if (partner / "index.html").exists():
        # The partner example: a separate tiny client served from the same host.
        app.mount("/partner-app", StaticFiles(directory=partner, html=True), name="partner-app")

    _mount_frontend(app)
    return app


def _mount_frontend(app: FastAPI) -> None:
    index = FRONTEND_DIST / "index.html"
    if not index.exists():

        @app.get("/", include_in_schema=False)
        async def no_frontend():
            return JSONResponse(
                {
                    "app": "Afterbell",
                    "notice": "Prototype, not an official alert system",
                    "detail": "The frontend is not built. Run `npm run build` in frontend/, or open /api/docs.",
                }
            )

        return

    assets = FRONTEND_DIST / "assets"
    if assets.exists():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")
    root = FRONTEND_DIST.resolve()

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str):
        if path:
            candidate = (root / path).resolve()
            # Serve real files from the build folder only; never step outside it.
            if candidate.is_file() and root in candidate.parents:
                return FileResponse(candidate)
        return FileResponse(index, headers={"Cache-Control": "no-cache"})


app = create_app()
