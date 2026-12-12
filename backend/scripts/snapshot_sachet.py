"""Save the Odisha alerts now in the database as the copy shipped with the app.

    python backend/scripts/snapshot_sachet.py

A fresh container starts with an empty database. If the official feed cannot be
reached from the host at that moment, there would be nothing to show. So the app
ships one real copy of the Odisha feed, taken by this script, and shows it as
"cached" with its date until the first live fetch succeeds.

Run the app once with the feed on, wait for a fetch, then run this.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlmodel import Session, select  # noqa: E402

from app.core.config import DATA_DIR  # noqa: E402
from app.core.db import get_engine  # noqa: E402
from app.core.timeutil import iso_z  # noqa: E402
from app.models.tables import Meta, OfficialAlert  # noqa: E402

FIELDS = (
    "identifier", "title", "link", "sender", "event", "severity", "urgency", "area_desc", "headline_en",
    "status", "is_odisha", "districts", "category", "in_odisha_feed", "in_india_feed",
)  # fmt: skip


def main() -> int:
    with Session(get_engine()) as session:
        meta = session.get(Meta, "sachet")
        if meta is None or meta.value.get("state") != "live":
            print("The feed has not been fetched live in this database. Start the app, wait for a fetch, then run this again.", file=sys.stderr)
            return 1
        rows = session.exec(select(OfficialAlert).where(OfficialAlert.is_odisha == True).order_by(OfficialAlert.published_at.desc())).all()  # noqa: E712
        alerts = []
        for row in rows:
            item = {name: getattr(row, name, None) for name in FIELDS}
            item["published_at"] = iso_z(row.published_at)
            item["expires_at"] = iso_z(row.expires_at) if row.expires_at else None
            alerts.append(item)
        snapshot = {
            "_note": "A real copy of SACHET's Odisha alerts, shipped so a fresh server has something to show if the feed cannot be reached. Shown as cached, with this date, until the first live fetch.",
            "taken_at": meta.value["last_ok_at"],
            "all_india_items": meta.value.get("all_india_items", 0),
            "all_india_oldest_at": meta.value.get("all_india_oldest_at"),
            "all_india_newest_at": meta.value.get("all_india_newest_at"),
            "alerts": alerts,
        }
    out = DATA_DIR / "sachet_snapshot.json"
    out.write_text(json.dumps(snapshot, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {out.name}: {len(alerts)} Odisha alerts, taken {snapshot['taken_at']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
