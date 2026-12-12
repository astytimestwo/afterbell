"""Settings, read once from the environment (and a local .env file if present)."""

from __future__ import annotations

import logging
import os
import secrets
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = BACKEND_DIR.parent
DATA_DIR = BACKEND_DIR / "app" / "data"
# Runtime files (the SQLite database, cached audio, the feedback file). Tests point this at a temp folder.
VAR_DIR = Path(os.environ.get("SANKET_VAR_DIR") or BACKEND_DIR / "var")
FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"

log = logging.getLogger("sanket")


def _load_dotenv(path: Path) -> None:
    """Minimal .env reader so local runs need no extra package. Real env wins."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def _flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _parse_api_keys(raw: str) -> dict[str, str]:
    """`label:key,label2:key2` or bare keys. Returns {key: label}."""
    keys: dict[str, str] = {}
    for index, part in enumerate(p.strip() for p in raw.split(",") if p.strip()):
        if ":" in part:
            label, _, key = part.partition(":")
            label, key = label.strip(), key.strip()
        else:
            label, key = f"partner-{index + 1}", part
        if len(key) >= 16:
            keys[key] = label or f"partner-{index + 1}"
        else:
            log.warning("Ignoring an API key shorter than 16 characters (label %s).", label)
    return keys


@dataclass(frozen=True)
class Settings:
    env: str
    database_url: str
    secret_key: str
    operator_passcode: str | None
    operator_passcode_generated: bool
    api_keys: dict[str, str] = field(default_factory=dict)
    api_keys_generated: bool = False
    allowed_origins: tuple[str, ...] = ()
    trusted_proxy_hops: int = 0
    # Sponsor services. Each has a local fallback when its key is missing.
    prune_api_key: str | None = None
    prune_base_url: str = "https://api.withprune.com/v1"
    llm_model: str | None = None
    gnani_api_key: str | None = None
    cause_model_backend: str = "baseline"
    # Official alert feed.
    sachet_enabled: bool = True
    sachet_poll_seconds: int = 300
    seed_on_startup: bool = True

    @property
    def is_production(self) -> bool:
        return self.env == "production"

    @property
    def llm_enabled(self) -> bool:
        return bool(self.prune_api_key and self.llm_model)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    _load_dotenv(REPO_ROOT / ".env")
    env = os.environ.get("SANKET_ENV", "development").strip().lower() or "development"
    production = env == "production"

    passcode = os.environ.get("SANKET_OPERATOR_PASSCODE", "").strip() or None
    passcode_generated = False
    if passcode is None and not production:
        # Local runs get a throwaway passcode so the operator screens can be tried.
        # In production a missing passcode simply leaves operator sign-in off.
        passcode = secrets.token_urlsafe(9)
        passcode_generated = True

    api_keys = _parse_api_keys(os.environ.get("SANKET_API_KEYS", ""))
    api_keys_generated = False
    if not api_keys and not production:
        api_keys = {secrets.token_urlsafe(24): "local-demo"}
        api_keys_generated = True

    default_db = f"sqlite:///{(VAR_DIR / 'sanket.db').as_posix()}"
    origins = tuple(o.strip().rstrip("/") for o in os.environ.get("SANKET_ALLOWED_ORIGINS", "").split(",") if o.strip())
    if not origins and not production:
        origins = ("http://localhost:5173", "http://127.0.0.1:5173")

    try:
        hops = max(0, int(os.environ.get("SANKET_TRUSTED_PROXY_HOPS", "0")))
    except ValueError:
        hops = 0
    try:
        poll = max(60, int(os.environ.get("SACHET_POLL_SECONDS", "300")))
    except ValueError:
        poll = 300

    backend = os.environ.get("CAUSE_MODEL_BACKEND", "baseline").strip().lower()
    if backend not in ("baseline", "adaption"):
        backend = "baseline"

    return Settings(
        env=env,
        database_url=os.environ.get("DATABASE_URL", "").strip() or default_db,
        secret_key=os.environ.get("SANKET_SECRET_KEY", "").strip() or secrets.token_urlsafe(32),
        operator_passcode=passcode,
        operator_passcode_generated=passcode_generated,
        api_keys=api_keys,
        api_keys_generated=api_keys_generated,
        allowed_origins=origins,
        trusted_proxy_hops=hops,
        prune_api_key=os.environ.get("PRUNE_API_KEY", "").strip() or None,
        prune_base_url=(os.environ.get("PRUNE_BASE_URL", "").strip() or "https://api.withprune.com/v1").rstrip("/"),
        llm_model=os.environ.get("LLM_MODEL", "").strip() or None,
        gnani_api_key=os.environ.get("GNANI_API_KEY", "").strip() or None,
        cause_model_backend=backend,
        sachet_enabled=_flag("SACHET_ENABLED", True),
        sachet_poll_seconds=poll,
        seed_on_startup=_flag("SANKET_SEED_ON_STARTUP", True),
    )
