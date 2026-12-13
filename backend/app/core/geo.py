"""Districts, places and distances.

District names differ between sources (Sonepur/Subarnapur, Keonjhar/Kendujhar,
Balasore/Baleshwar). Everything goes through `normalise_district` on the way in.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass, field
from functools import lru_cache

from app.core.config import DATA_DIR

_SQUASH = re.compile(r"[\s.\-_']+")


def _squash(name: str) -> str:
    return _SQUASH.sub("", name.strip().lower())


@dataclass(frozen=True)
class Place:
    name: str
    kind: str  # "district", "district_hq" or "block"
    district: str
    lat: float
    lon: float
    aliases: tuple[str, ...] = ()
    neighbours: tuple[str, ...] = ()


@dataclass(frozen=True)
class Gazetteer:
    districts: tuple[str, ...]
    district_lookup: dict[str, str]
    district_points: dict[str, tuple[float, float]]
    places: tuple[Place, ...]
    place_lookup: dict[str, Place] = field(default_factory=dict)
    # (compiled pattern, place or district name, kind) ordered longest first
    patterns: tuple[tuple[re.Pattern[str], str, str], ...] = ()
    places_file_present: bool = False


def _word_pattern(term: str) -> re.Pattern[str]:
    if term.isascii():
        return re.compile(rf"(?<![A-Za-z0-9]){re.escape(term)}(?![A-Za-z0-9])", re.IGNORECASE)
    # Indic scripts take case endings and vowel signs, so match the name anywhere.
    return re.compile(re.escape(term))


@lru_cache(maxsize=1)
def gazetteer() -> Gazetteer:
    alias_data = json.loads((DATA_DIR / "district_aliases.json").read_text(encoding="utf-8"))["districts"]
    district_lookup: dict[str, str] = {}
    for name, aliases in alias_data.items():
        district_lookup[_squash(name)] = name
        for alias in aliases:
            district_lookup[_squash(alias)] = name

    district_points: dict[str, tuple[float, float]] = {}
    geo_path = DATA_DIR / "odisha_districts.geojson"
    if geo_path.exists():
        for feature in json.loads(geo_path.read_text(encoding="utf-8"))["features"]:
            props = feature["properties"]
            district_points[props["district"]] = (props["label_lat"], props["label_lon"])

    places: list[Place] = []
    places_path = DATA_DIR / "places.json"
    if places_path.exists():
        for item in json.loads(places_path.read_text(encoding="utf-8")).get("places", []):
            district = district_lookup.get(_squash(item["district"]))
            if district is None:
                continue
            places.append(
                Place(
                    name=item["name"],
                    kind=item.get("kind", "block"),
                    district=district,
                    lat=float(item["lat"]),
                    lon=float(item["lon"]),
                    aliases=tuple(item.get("aliases", [])),
                    neighbours=tuple(item.get("neighbours", [])),
                )
            )

    place_lookup: dict[str, Place] = {}
    terms: list[tuple[str, str, str]] = []
    for place in places:
        if place.kind != "block":
            continue
        for term in (place.name, *place.aliases):
            place_lookup.setdefault(_squash(term), place)
            terms.append((term, place.name, "block"))
    for name, aliases in alias_data.items():
        for term in (name, *aliases):
            terms.append((term, name, "district"))
    # District headquarters towns only help when they are not already a district or block name.
    for place in places:
        if place.kind == "district_hq" and _squash(place.name) not in district_lookup:
            for term in (place.name, *place.aliases):
                if _squash(term) not in place_lookup:
                    terms.append((term, place.district, "district"))

    terms.sort(key=lambda t: len(t[0]), reverse=True)
    patterns = tuple((_word_pattern(term), target, kind) for term, target, kind in terms)

    return Gazetteer(
        districts=tuple(alias_data.keys()),
        district_lookup=district_lookup,
        district_points=district_points,
        places=tuple(places),
        place_lookup=place_lookup,
        patterns=patterns,
        places_file_present=places_path.exists(),
    )


def normalise_district(name: str | None) -> str | None:
    """Map any known spelling to the name Afterbell shows. Unknown names give None."""
    if not name:
        return None
    cleaned = re.sub(r"\(.*?\)", "", name)
    cleaned = re.sub(r"\b(district|dist|zilla|jilla)\b", "", cleaned, flags=re.IGNORECASE)
    gz = gazetteer()
    return gz.district_lookup.get(_squash(cleaned)) or gz.district_lookup.get(_squash(name))


def find_block(name: str | None, district: str | None = None) -> Place | None:
    if not name:
        return None
    cleaned = re.sub(r"\b(block|tehsil|tahasil|cd block)\b", "", name, flags=re.IGNORECASE)
    place = gazetteer().place_lookup.get(_squash(cleaned))
    if place and district and place.district != district:
        return None
    return place


@dataclass(frozen=True)
class LocatedPlace:
    district: str | None
    block: str | None
    lat: float | None
    lon: float | None
    matched_text: str | None
    precision: str  # "block", "district" or "unknown"


def locate_in_text(text: str) -> LocatedPlace:
    """Find the most specific known place named in free text."""
    gz = gazetteer()
    block: Place | None = None
    block_text: str | None = None
    district: str | None = None
    matched: str | None = None
    for pattern, target, kind in gz.patterns:
        hit = pattern.search(text)
        if not hit:
            continue
        if kind == "block" and block is None:
            candidate = gz.place_lookup.get(_squash(target))
            # A block name that is also a district name (Balasore, Sonepur) only counts with the word "block".
            if candidate and _squash(target) in gz.district_lookup:
                after = text[hit.end() : hit.end() + 12].lower()
                if "block" not in after:
                    continue
            block, block_text = candidate, hit.group(0)
        elif kind == "district" and district is None:
            district, matched = target, hit.group(0)
        if block is not None and district is not None:
            break
    if block is not None:
        return LocatedPlace(block.district, block.name, block.lat, block.lon, block_text, "block")
    if district is not None:
        lat, lon = gz.district_points.get(district, (None, None))
        return LocatedPlace(district, None, lat, lon, matched, "district")
    return LocatedPlace(None, None, None, None, None, "unknown")


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def blocks_adjacent(block_a: str | None, block_b: str | None) -> bool:
    """Same block, or listed as neighbours in the gazetteer (an approximation)."""
    if not block_a or not block_b:
        return False
    if _squash(block_a) == _squash(block_b):
        return True
    gz = gazetteer()
    a, b = gz.place_lookup.get(_squash(block_a)), gz.place_lookup.get(_squash(block_b))
    if a is None or b is None:
        return False
    return b.name in a.neighbours or a.name in b.neighbours


def district_point(district: str | None) -> tuple[float | None, float | None]:
    if not district:
        return (None, None)
    return gazetteer().district_points.get(district, (None, None))


def in_odisha_bounds(lat: float, lon: float) -> bool:
    return 17.5 <= lat <= 22.8 and 81.2 <= lon <= 87.7


@lru_cache(maxsize=1)
def _district_polygons() -> tuple[tuple[str, tuple[float, float, float, float], list[list[list[float]]]], ...]:
    """(district, bounding box, polygons as lists of rings) from the boundary file."""
    path = DATA_DIR / "odisha_districts.geojson"
    if not path.exists():
        return ()
    out = []
    for feature in json.loads(path.read_text(encoding="utf-8"))["features"]:
        geometry = feature["geometry"]
        polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
        rings = [ring for polygon in polygons for ring in polygon[:1]]  # outer rings only
        lons = [pt[0] for ring in rings for pt in ring]
        lats = [pt[1] for ring in rings for pt in ring]
        out.append((feature["properties"]["district"], (min(lons), min(lats), max(lons), max(lats)), rings))
    return tuple(out)


def _in_ring(lon: float, lat: float, ring: list[list[float]]) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def district_at(lat: float | None, lon: float | None) -> str | None:
    """Which district a point falls in, from the boundary file. None when outside Odisha."""
    if lat is None or lon is None:
        return None
    for district, (min_lon, min_lat, max_lon, max_lat), rings in _district_polygons():
        if min_lon <= lon <= max_lon and min_lat <= lat <= max_lat and any(_in_ring(lon, lat, r) for r in rings):
            return district
    return None
