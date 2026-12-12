"""Seed the database. Idempotent: running it twice adds nothing the second time.

    python backend/scripts/seed.py

The app also seeds itself on startup, because free hosting wipes the disk on restart.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlmodel import Session  # noqa: E402

from app.core.db import get_engine, init_db  # noqa: E402
from app.core.timeutil import utcnow  # noqa: E402
from app.services.seed import seed_all  # noqa: E402


def main() -> int:
    init_db()
    with Session(get_engine()) as session:
        counts = seed_all(session, utcnow())
    print("Added in this run:", counts)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
