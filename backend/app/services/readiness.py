"""Readiness: can this district treat this hazard today?

A score from 0 to 100 with every factor visible. Stock is simulated and labelled.
The seasonal factor for outbreak illness comes from the real outbreak reports.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache

from sqlmodel import Session, func, select

from app.core.config import DATA_DIR
from app.core.geo import district_point, gazetteer, haversine_km
from app.core.timeutil import to_ist
from app.models.schemas import FacilityRoute, RoutingAdvice
from app.models.tables import STOCK_ITEMS, Facility, OutbreakHistory, Stock

SIMULIA_FACT = {
    "text": "During the Simulia tragedy fomepizole was not available in Odisha. It was brought in from outside the state on the night of 4 to 5 December 2026, two days after the liquor was drunk.",
    "sources": [
        {
            "label": "OTV (from New Delhi, late on Friday night)",
            "url": "https://odishatv.in/odisha/odisha-hooch-tragedy-life-saving-fomepizole-injection-rushed-from-delhi-for-critical-patients-12868503",
        },
        {
            "label": "New Indian Express (from Mumbai, about 1 am on Saturday)",
            "url": "https://www.newindianexpress.com/states/odisha/2026/Dec/05/odisha-hooch-tragedy-toll-rises-to-36-as-accused-liquor-trader-dies-in-judicial-custody",
        },
    ],
}

MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")


@lru_cache(maxsize=1)
def config() -> dict:
    return json.loads((DATA_DIR / "readiness.json").read_text(encoding="utf-8"))


def hazard_key_for(incident_hazard: str) -> str:
    return config()["incident_hazard_map"].get(incident_hazard, "outbreak")


@dataclass
class StockedFacility:
    facility: Facility
    stock: dict[str, int]


def load_stock(session: Session) -> list[StockedFacility]:
    facilities = {f.id: StockedFacility(f, {}) for f in session.exec(select(Facility)).all()}
    for row in session.exec(select(Stock)).all():
        holder = facilities.get(row.facility_id)
        if holder is not None:
            holder.stock[row.item] = row.quantity
    return list(facilities.values())


def band(score: int) -> str:
    if score >= 70:
        return "Ready"
    if score >= 40:
        return "Partly ready"
    return "Not ready"


def _route(holder: StockedFacility, item: str, km: float | None, also: tuple[str, ...]) -> FacilityRoute:
    f = holder.facility
    return FacilityRoute(
        facility=f.name,
        kind=f.kind,
        district=f.district,
        lat=f.lat,
        lon=f.lon,
        distance_km=round(km, 1) if km is not None else None,
        item=item,
        item_label=STOCK_ITEMS.get(item, item),
        units=holder.stock.get(item, 0),
        also={a: holder.stock.get(a, 0) for a in also},
        is_simulated=True,
        location_source=f.location_source,
    )


def nearest_with_item(
    stocked: list[StockedFacility],
    item: str,
    lat: float | None,
    lon: float | None,
    *,
    limit: int = 3,
    also: tuple[str, ...] = (),
    require: tuple[str, ...] = (),
) -> list[FacilityRoute]:
    """Facilities holding `item` (and every item in `require`), nearest first."""
    rows: list[tuple[float, FacilityRoute]] = []
    for holder in stocked:
        if holder.stock.get(item, 0) <= 0 or any(holder.stock.get(r, 0) <= 0 for r in require):
            continue
        km = haversine_km(lat, lon, holder.facility.lat, holder.facility.lon) if lat is not None and lon is not None else None
        rows.append((km if km is not None else 0.0, _route(holder, item, km, also)))
    rows.sort(key=lambda r: (r[0], r[1].facility))
    return [route for _km, route in rows[:limit]]


def history_month_counts(session: Session) -> dict[tuple[str, int], int]:
    rows = session.exec(
        select(OutbreakHistory.district, OutbreakHistory.month, func.count())
        .where(OutbreakHistory.month.is_not(None))  # type: ignore[union-attr]
        .group_by(OutbreakHistory.district, OutbreakHistory.month)
    ).all()
    return {(district, int(month)): int(count) for district, month, count in rows}


def panel(
    stocked: list[StockedFacility],
    hazard_key: str,
    lat: float | None,
    lon: float | None,
    district: str | None,
    now: datetime,
    history_counts: dict[tuple[str, int], int] | None = None,
) -> dict:
    """The readiness panel for one place and hazard."""
    cfg = config()
    spec = cfg["hazards"][hazard_key]
    weights = cfg["weights"]
    reach, far = cfg["reach_km"], cfg["far_km"]
    if (lat is None or lon is None) and district:
        lat, lon = district_point(district)
    month = to_ist(now).month

    def units_in_reach(item: str) -> int:
        total = 0
        for holder in stocked:
            qty = holder.stock.get(item, 0)
            if qty <= 0:
                continue
            if lat is None or lon is None or haversine_km(lat, lon, holder.facility.lat, holder.facility.lon) <= reach:
                total += qty
        return total

    def statewide(item: str) -> int:
        return sum(holder.stock.get(item, 0) for holder in stocked)

    key_item, support_item = spec["key_item"], spec["support_item"]
    key_label, support_label = STOCK_ITEMS[key_item], STOCK_ITEMS[support_item]
    key_reach = units_in_reach(key_item)
    key_state = statewide(key_item)
    nearest_key = nearest_with_item(stocked, key_item, lat, lon, limit=1)
    support_reach = units_in_reach(support_item)

    factors: list[dict] = []
    stock_points = round(weights["stock"] * min(1.0, key_reach / spec["key_need"]))
    factors.append(
        {
            "key": "stock",
            "label": f"{key_label} within {reach} km",
            "points": stock_points,
            "max": weights["stock"],
            "detail": f"{key_reach} unit{'s' if key_reach != 1 else ''} within {reach} km; {spec['key_need']} or more scores full marks.",
            "basis": "Simulated stock",
        }
    )
    if nearest_key and nearest_key[0].distance_km is not None:
        km = nearest_key[0].distance_km
        distance_points = round(weights["distance"] * max(0.0, 1.0 - km / far))
        distance_detail = f"Nearest stocked site: {nearest_key[0].facility}, {km:.0f} km."
    elif nearest_key:
        distance_points, distance_detail = weights["distance"] // 2, f"Nearest stocked site: {nearest_key[0].facility}."
    else:
        distance_points, distance_detail = 0, f"No facility in Odisha shows {key_label.lower()} stock."
    factors.append(
        {
            "key": "distance",
            "label": "Distance to the nearest stocked site",
            "points": distance_points,
            "max": weights["distance"],
            "detail": distance_detail,
            "basis": "Real facility locations, simulated stock",
        }
    )
    support_points = round(weights["support"] * min(1.0, support_reach / spec["support_need"]))
    factors.append(
        {
            "key": "support",
            "label": f"{support_label} within {reach} km",
            "points": support_points,
            "max": weights["support"],
            "detail": f"{support_reach} within {reach} km; {spec['support_need']} or more scores full marks.",
            "basis": "Simulated stock",
        }
    )

    season_kind = spec["season"]
    if season_kind == "history":
        count = (history_counts or {}).get((district or "", month), 0)
        risk = min(1.0, count / cfg["history_risk_full_at"])
        season_detail = f"{count} reported outbreak{'s' if count != 1 else ''} in {district or 'this district'} in {MONTHS[month - 1]} across 2024 to 2026."
        season_basis = "Real outbreak reports"
    elif season_kind == "monsoon_assumption":
        risk = float(cfg["monsoon_risk_by_month"][str(month)])
        season_detail = f"{MONTHS[month - 1]}: seasonal weighting {risk:.1f} of 1."
        season_basis = "Assumption"
    else:
        risk = 0.5
        season_detail = spec["season_note"]
        season_basis = "No data"
    factors.append(
        {
            "key": "season",
            "label": "Seasonal risk this month",
            "points": round(weights["season"] * (1.0 - risk)),
            "max": weights["season"],
            "detail": season_detail if season_kind == "none" else f"{season_detail} {spec['season_note']}",
            "basis": season_basis,
        }
    )

    score = int(sum(f["points"] for f in factors))
    items = []
    for item, role in [(key_item, "key"), *[(i, "also") for i in spec["also_show"]], (support_item, "support")]:
        near = nearest_with_item(stocked, item, lat, lon, limit=1)
        items.append(
            {
                "item": item,
                "label": STOCK_ITEMS[item],
                "role": role,
                "units_in_reach": units_in_reach(item),
                "units_statewide": statewide(item),
                "nearest": near[0].model_dump() if near else None,
                "is_simulated": True,
            }
        )

    gap = key_state == 0
    result = {
        "hazard": hazard_key,
        "label": spec["label"],
        "district": district,
        "score": score,
        "band": band(score),
        "factors": factors,
        "items": items,
        "gap": gap,
        "gap_text": f"No facility in Odisha shows {key_label.lower()} stock." if gap else None,
        "reach_km": reach,
        "is_simulated": True,
        "real_fact": SIMULIA_FACT if hazard_key == "methanol" else None,
        "real_facts": real_facts(hazard_key, district),
    }
    return result


@lru_cache(maxsize=1)
def reference() -> dict:
    """Real reference figures (NCRB, essential medicines list, dialysis centres, Census, snakebite deaths, hostels)."""
    return json.loads((DATA_DIR / "reference_stats.json").read_text(encoding="utf-8"))


def real_facts(hazard_key: str, district: str | None) -> list[dict]:
    """Sourced facts shown beside a readiness panel. Each says where it comes from; secondary sources say so."""
    ref = reference()
    facts: list[dict] = []
    if hazard_key == "methanol":
        facts.append({**SIMULIA_FACT, "secondary": False})
        fome = ref["fomepizole"]
        facts.append(
            {
                "text": f"{fome['nlem']['text'].split(' Its antidotes')[0]} {fome['approval']['text']}",
                "sources": [{"label": fome["nlem"]["label"], "url": fome["nlem"]["url"]}, {"label": fome["approval"]["label"], "url": fome["approval"]["url"]}],
                "secondary": False,
            }
        )
        dial = ref["dialysis"]
        facts.append({"text": dial["text"], "sources": [{"label": dial["label"], "url": dial["url"]}], "secondary": False})
    elif hazard_key == "snakebite" and district:
        snake = ref["snakebite_by_district"]
        row = snake["by_district"].get(district)
        if row is not None:
            facts.append(
                {
                    "text": f"{row['fy2023_24']} snakebite deaths were recorded in {district} in 2023-24, out of {snake['totals']['fy2023_24']} across Odisha.",
                    "sources": [{"label": snake["label"], "url": snake["url"]}],
                    "secondary": True,
                }
            )
    return facts


def board(session: Session, now: datetime) -> dict:
    """Every district against every hazard."""
    stocked = load_stock(session)
    counts = history_month_counts(session)
    cfg = config()
    rows = []
    for district in gazetteer().districts:
        lat, lon = district_point(district)
        cells = {key: panel(stocked, key, lat, lon, district, now, counts) for key in cfg["hazards"]}
        rows.append({"district": district, "lat": lat, "lon": lon, "hazards": cells})
    return {
        "hazards": [{"key": key, "label": spec["label"]} for key, spec in cfg["hazards"].items()],
        "districts": rows,
        "reach_km": cfg["reach_km"],
        "is_simulated": True,
        "note": "Stock figures are simulated. Facility names and locations are real (OpenStreetMap). The outbreak seasonal factor uses real reports.",
    }


def routing_for(
    stocked: list[StockedFacility], incident_hazard: str, lat: float | None, lon: float | None
) -> RoutingAdvice | None:
    """Where to send the patient or the request, for the hazards that need routing."""
    if incident_hazard == "snakebite":
        routes = nearest_with_item(stocked, "anti_venom", lat, lon, limit=3, also=("ventilator_beds",), require=("ventilator_beds",))
        if not routes:
            return RoutingAdvice(summary="No facility shows both anti-venom and a ventilator (simulated stock).", gap=True)
        first = routes[0]
        where = f", {first.distance_km:.0f} km away" if first.distance_km is not None else ""
        return RoutingAdvice(
            summary=f"Nearest facility with anti-venom and a ventilator: {first.facility}{where} (simulated stock).",
            facilities=routes,
        )
    if incident_hazard == "methanol":
        antidote = nearest_with_item(stocked, "fomepizole", lat, lon, limit=1)
        dialysis = nearest_with_item(stocked, "dialysis_slots", lat, lon, limit=3, also=("medical_ethanol", "icu_beds"))
        if antidote:
            first = antidote[0]
            where = f", {first.distance_km:.0f} km away" if first.distance_km is not None else ""
            summary = f"Nearest antidote stock: {first.facility}{where} (simulated stock)."
        else:
            summary = "No facility in Odisha shows antidote stock (simulated stock). Dialysis sites are listed nearest first."
        return RoutingAdvice(summary=summary, facilities=[*antidote, *dialysis], gap=not antidote)
    return None
