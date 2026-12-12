"""Idempotent seeding. Runs on every startup, because free hosting wipes the disk.

Real: facility names and locations (OpenStreetMap), outbreak history (NCDC).
Simulated: stock, the demo hostel and its daily reports.
"""

from __future__ import annotations

import json
import logging
import random
from datetime import date, datetime, timedelta

from sqlmodel import Session, select

from app.core.config import DATA_DIR
from app.core.geo import district_point, find_block, gazetteer, normalise_district
from app.core.timeutil import from_ist, ist_date, to_ist
from app.models.schemas import HostelReportIn
from app.models.tables import Facility, Hostel, HostelReport, Meta, OutbreakHistory, Stock
from app.services import pipeline, readiness

log = logging.getLogger("sanket.seed")


def _load(name: str) -> dict | None:
    path = DATA_DIR / name
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def seed_facilities(session: Session) -> int:
    """Hospitals from data/facilities.json, or one placeholder per district when the file is absent."""
    existing = {f.key for f in session.exec(select(Facility)).all()}
    data = _load("facilities.json")
    rows: list[dict] = []
    if data and data.get("facilities"):
        rows = data["facilities"]
    else:
        # Fallback: a district headquarters hospital at the district's map label point.
        for district in gazetteer().districts:
            lat, lon = district_point(district)
            if lat is None:
                continue
            rows.append(
                {
                    "key": f"dhh-{district.lower()}",
                    "name": f"District Headquarters Hospital, {district}",
                    "kind": "district_hospital",
                    "district": district,
                    "lat": lat,
                    "lon": lon,
                    "location_source": "approximate",
                }
            )
        lat, lon = district_point("Cuttack")
        if lat is not None:
            rows.append(
                {
                    "key": "scb-cuttack",
                    "name": "SCB Medical College and Hospital, Cuttack",
                    "kind": "medical_college",
                    "district": "Cuttack",
                    "lat": lat,
                    "lon": lon,
                    "location_source": "approximate",
                }
            )
    # Drop facilities that are no longer in the file (for example the placeholders
    # used before the OpenStreetMap data was added), with their stock.
    wanted = {row["key"] for row in rows}
    for facility in session.exec(select(Facility)).all():
        if facility.key not in wanted:
            for stock in session.exec(select(Stock).where(Stock.facility_id == facility.id)).all():
                session.delete(stock)
            session.delete(facility)
    session.flush()

    added = 0
    for row in rows:
        if row["key"] in existing:
            continue
        district = normalise_district(row["district"])
        if district is None:
            continue
        osm_ref = f"{row['osm_type']}/{row['osm_id']}" if row.get("osm_id") else None
        session.add(
            Facility(
                key=row["key"],
                name=row["name"],
                kind=row.get("kind", "district_hospital"),
                district=district,
                lat=float(row["lat"]),
                lon=float(row["lon"]),
                location_source=row.get("location_source", "osm"),
                osm_ref=osm_ref,
            )
        )
        added += 1
    session.flush()
    return added


def seed_stock(session: Session, now: datetime) -> int:
    """Simulated stock, the same on every run. Fomepizole is zero everywhere (see readiness.json)."""
    ranges = readiness.config()["simulated_stock"]
    have = {(s.facility_id, s.item) for s in session.exec(select(Stock)).all()}
    added = 0
    for facility in session.exec(select(Facility)).all():
        spec = ranges.get(facility.kind) or ranges["district_hospital"]
        for item, (chance, low, high) in spec.items():
            if (facility.id, item) in have:
                continue
            rng = random.Random(f"sanket:{facility.key}:{item}")
            quantity = rng.randint(int(low), int(high)) if rng.random() < float(chance) else 0
            session.add(Stock(facility_id=facility.id, item=item, quantity=quantity, updated_at=now, is_simulated=True))
            added += 1
    session.flush()
    return added


def seed_history(session: Session) -> int:
    """Odisha rows from the parsed national outbreak reports (real)."""
    path = DATA_DIR / "ncdc" / "outbreaks.jsonl"
    if not path.exists():
        return 0
    from app.ml.labels import cause_group_for

    have = set(session.exec(select(OutbreakHistory.outbreak_id)).all())
    added = 0
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            # Go by the state column: a few Odisha rows carry a mistyped state code in their id.
            is_odisha = (row.get("state") or "").strip().lower() in ("odisha", "orissa") or row.get("state_code") in ("OD", "OR")
            if not is_odisha or row["outbreak_id"] in have:
                continue
            district = normalise_district(row.get("district"))
            if district is None:
                continue
            start = date.fromisoformat(row["start_date"]) if row.get("start_date") else None
            report = date.fromisoformat(row["report_date"]) if row.get("report_date") else None
            session.add(
                OutbreakHistory(
                    outbreak_id=row["outbreak_id"],
                    state="Odisha",
                    district=district,
                    district_as_reported=row.get("district") or "",
                    disease=row.get("disease") or "",
                    cause_group=cause_group_for(row.get("disease") or ""),
                    cases=row.get("cases"),
                    deaths=row.get("deaths"),
                    start_date=start,
                    report_date=report,
                    status=row.get("status"),
                    narrative=row.get("narrative") or "",
                    year=int(row["year"]),
                    week=int(row["week"]),
                    month=(start or report).month if (start or report) else None,
                    source_url=row.get("source_url") or "",
                )
            )
            have.add(row["outbreak_id"])
            added += 1
    session.flush()
    return added


def seed_hostel(session: Session, now: datetime) -> int:
    """The simulated hostel in Subarnapur, with six daily reports run through the real pipeline."""
    data = _load("scenario_hostel.json")
    if not data:
        return 0
    spec = data["hostel"]
    hostel = session.exec(select(Hostel).where(Hostel.key == spec["key"])).first()
    if hostel is None:
        place = find_block(spec.get("block"), normalise_district(spec["district"]))
        lat, lon = (place.lat, place.lon) if place else district_point(normalise_district(spec["district"]))
        hostel = Hostel(
            key=spec["key"],
            name=spec["name"],
            district=normalise_district(spec["district"]) or spec["district"],
            block=spec.get("block"),
            lat=lat,
            lon=lon,
            residents=int(spec["residents"]),
            is_simulated=True,
        )
        session.add(hostel)
        session.flush()
    if session.exec(select(HostelReport.id).where(HostelReport.hostel_id == hostel.id)).first() is not None:
        return 0

    hour, minute = (int(part) for part in data["report_time_ist"].split(":"))
    local_now = to_ist(now)
    last_day = ist_date(now)
    if (local_now.hour, local_now.minute) < (hour, minute):
        last_day -= timedelta(days=1)  # today's report has not been filed yet
    days = data["days"]
    for offset, day_spec in enumerate(days):
        day = last_day - timedelta(days=len(days) - 1 - offset)
        filed_at = from_ist(day.year, day.month, day.day, hour, minute)
        pipeline.ingest_hostel_report(
            session,
            hostel,
            HostelReportIn(report_date=day, present=day_spec["present"], sick=day_spec["sick"], symptoms=day_spec["symptoms"]),
            now=filed_at,
            submitted_by="seed",
        )
    return len(days)


def seed_official_alerts(session: Session) -> int:
    """Start with the shipped copy of the Odisha alert feed (real), marked as cached.

    A fresh server has an empty database. If the official feed cannot be reached from the
    host, this copy is what the home screen shows, with its date, until a live fetch works.
    """
    from app.core.timeutil import format_ist, to_naive_utc
    from app.models.tables import OfficialAlert

    data = _load("sachet_snapshot.json")
    if not data or session.get(Meta, "sachet") is not None:
        return 0
    if session.exec(select(OfficialAlert.id)).first() is not None:
        return 0

    def when(text: str | None) -> datetime | None:
        return to_naive_utc(datetime.fromisoformat(text.replace("Z", "+00:00"))) if text else None

    taken = when(data["taken_at"])
    newest = None
    for item in data["alerts"]:
        published = when(item["published_at"])
        newest = published if newest is None or (published and published > newest) else newest
        session.add(
            OfficialAlert(
                identifier=item["identifier"],
                title=item["title"],
                link=item["link"],
                published_at=published,
                fetched_at=taken,
                sender=item.get("sender"),
                event=item.get("event"),
                severity=item.get("severity"),
                urgency=item.get("urgency"),
                area_desc=item.get("area_desc"),
                headline_en=item.get("headline_en"),
                expires_at=when(item.get("expires_at")),
                status=item.get("status"),
                is_odisha=True,
                districts=item.get("districts") or [],
                detail_fetched=True,
                category=item.get("category"),
                in_odisha_feed=bool(item.get("in_odisha_feed", True)),
                in_india_feed=False,
            )
        )
    session.add(
        Meta(
            key="sachet",
            value={
                "state": "cached",
                "label": f"Cached copy from {format_ist(taken)}, shipped with the app. No live fetch yet on this server",
                "fetched_at": data["taken_at"],
                "last_ok_at": data["taken_at"],
                "all_india_items": data.get("all_india_items", 0),
                "all_india_oldest_at": data.get("all_india_oldest_at"),
                "all_india_newest_at": data.get("all_india_newest_at"),
                "odisha_items": len(data["alerts"]),
                "newest_odisha_at": data["alerts"][0]["published_at"] if data["alerts"] else None,
                "error": None,
            },
            updated_at=taken,
        )
    )
    session.flush()
    return len(data["alerts"])


def seed_all(session: Session, now: datetime) -> dict:
    counts = {
        "facilities": seed_facilities(session),
        "stock": seed_stock(session, now),
        "history": seed_history(session),
        "hostel_reports": seed_hostel(session, now),
        "official_alerts": seed_official_alerts(session),
    }
    marker = session.get(Meta, "seed") or Meta(key="seed")
    marker.value = {"last_run_added": counts}
    marker.updated_at = now
    session.add(marker)
    session.commit()
    log.info("Seed complete: %s", counts)
    return counts


def seed_reference(session: Session, now: datetime) -> None:
    """Facilities and stock only. Used by the replay's private database."""
    seed_facilities(session)
    seed_stock(session, now)
    session.commit()
