"""Build the facility and place reference files from OpenStreetMap.

Writes two files under backend/app/data/:

  facilities.json  real hospital names and positions: the district headquarters
                   hospital of each district, the state's referral hospitals
                   and government medical college hospitals, and a few
                   sub-district hospitals and community health centres in
                   Balasore and Subarnapur districts.
  places.json      a small gazetteer for the report parser: the headquarters
                   town of each district and the blocks of Balasore and
                   Subarnapur districts.

Sources (OpenStreetMap contributors, ODbL):

  Overpass API     every amenity=hospital / healthcare=hospital feature in a box
                   around Odisha, plus all other health facilities in boxes
                   around Balasore and Subarnapur districts.
  Nominatim        towns, block headquarters, and district hospitals that the
                   Overpass data does not label.

Every point gets its district by point-in-polygon against
backend/app/data/odisha_districts.geojson; anything outside all 30 polygons is
dropped. The selection rules and search terms below are hand-curated, but
every name and coordinate written comes from a cached response. District
headquarters towns and the two block lists were checked against
https://en.wikipedia.org/wiki/List_of_districts_of_Odisha (read 2026-12-12).

Run from the repo root (needs httpx and shapely):

    python backend/scripts/build_facilities.py

Raw responses are cached under backend/scripts/_cache/osm/ (git-ignored) with a
.meta.json beside each one; delete that folder to fetch fresh data.
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx
from shapely.geometry import Point, shape
from shapely.prepared import prep

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "backend" / "app" / "data"
CACHE = ROOT / "backend" / "scripts" / "_cache" / "osm"
DISTRICTS_FILE = DATA / "odisha_districts.geojson"
ALIASES_FILE = DATA / "district_aliases.json"
FACILITIES_OUT = DATA / "facilities.json"
PLACES_OUT = DATA / "places.json"

USER_AGENT = "Mozilla/5.0 (compatible; research-client)"
# Tried in order. On 12 Dec 2026 the main server refused this client (406) and
# the next two mirrors had no database loaded; the last one answered.
OVERPASS_ENDPOINTS = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
)
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
NOMINATIM_GAP_S = 1.1  # usage policy: at most one request per second
ODISHA_BBOX = (17.5, 81.2, 22.8, 87.7)  # south, west, north, east
NEIGHBOUR_KM = 25.0  # blocks this close (great-circle) count as neighbours
DHH_MAX_KM = 25.0  # a district HQ hospital must be this close to the HQ town

# ---------------------------------------------------------------------------
# Curated search terms. Names shown in the app come from the first entry;
# coordinates always come from the responses.
# ---------------------------------------------------------------------------

# District headquarters towns (Wikipedia list above). The first spelling is
# the one Sanket shows; every entry is tried as a Nominatim search term.
DISTRICT_HQ: dict[str, list[str]] = {
    "Angul": ["Angul"],
    "Balangir": ["Balangir", "Bolangir"],
    "Balasore": ["Balasore", "Baleshwar"],
    "Bargarh": ["Bargarh"],
    "Bhadrak": ["Bhadrak"],
    "Boudh": ["Boudh", "Baudh"],
    "Cuttack": ["Cuttack"],
    "Deogarh": ["Deogarh", "Debagarh"],
    "Dhenkanal": ["Dhenkanal"],
    "Gajapati": ["Paralakhemundi", "Parlakhemundi"],
    "Ganjam": ["Chhatrapur", "Chatrapur"],
    "Jagatsinghpur": ["Jagatsinghpur", "Jagatsinghapur"],
    "Jajpur": ["Jajpur"],
    "Jharsuguda": ["Jharsuguda"],
    "Kalahandi": ["Bhawanipatna"],
    "Kandhamal": ["Phulbani", "Phulabani"],
    "Kendrapara": ["Kendrapara"],
    "Keonjhar": ["Keonjhar", "Kendujhar"],
    "Khordha": ["Khordha", "Khurda"],
    "Koraput": ["Koraput"],
    "Malkangiri": ["Malkangiri", "Malkanagiri"],
    "Mayurbhanj": ["Baripada"],
    "Nabarangpur": ["Nabarangpur", "Nabarangapur"],
    "Nayagarh": ["Nayagarh"],
    "Nuapada": ["Nuapada"],
    "Puri": ["Puri"],
    "Rayagada": ["Rayagada"],
    "Sambalpur": ["Sambalpur"],
    "Subarnapur": ["Sonepur", "Subarnapur", "Sonpur"],
    "Sundargarh": ["Sundargarh"],
}

# Community development blocks, each placed at its headquarters town or
# village (the search terms name that place). Lists match the subdivision
# table of the Wikipedia page above. Balasore Sadar and Sonepur blocks are
# headquartered in the district towns of the same name.
BLOCKS: dict[str, dict[str, list[str]]] = {
    "Balasore": {
        "Bahanaga": ["Bahanaga"],
        "Balasore Sadar": ["Balasore", "Baleshwar"],
        "Baliapal": ["Baliapal"],
        "Basta": ["Basta"],
        "Bhograi": ["Bhograi", "Bhogarai"],
        "Jaleswar": ["Jaleswar"],
        "Khaira": ["Khaira"],
        "Nilagiri": ["Nilagiri"],
        "Oupada": ["Oupada"],
        "Remuna": ["Remuna"],
        "Simulia": ["Simulia", "Similia"],
        "Soro": ["Soro"],
    },
    "Subarnapur": {
        "Binika": ["Binika", "Binka"],
        "Birmaharajpur": ["Birmaharajpur"],
        "Dunguripali": ["Dunguripali", "Dungripali"],
        "Sonepur": ["Sonepur", "Subarnapur", "Sonpur"],
        "Tarbha": ["Tarbha"],
        "Ullunda": ["Ullunda", "Ulunda"],
    },
}

# Blocks whose headquarters town has another name: the town's OSM names are
# not aliases of the block.
BLOCK_HQ_ELSEWHERE = {"Balasore Sadar"}

# Spellings seen on the Wikipedia page above, added to a place's aliases.
WIKIPEDIA_SPELLINGS: dict[str, list[str]] = {
    "block:Balasore Sadar": ["Baleshwar Sadar"],
    "block:Bhograi": ["Bhogarai"],
    "block:Soro": ["Sora"],
    "block:Sonepur": ["Sonpur"],
    "district_hq:Angul": ["Anugola"],
    "district_hq:Balasore": ["Baleshwar"],
    "district_hq:Bargarh": ["Baragada"],
    "district_hq:Bhawanipatna": ["Bhabanipatana"],
    "district_hq:Cuttack": ["Kataka"],
    "district_hq:Deogarh": ["Debagada"],
    "district_hq:Jagatsinghpur": ["Jagatsinghapur"],
    "district_hq:Kendrapara": ["Kendrapada"],
    "district_hq:Keonjhar": ["Kendujhar"],
    "district_hq:Nabarangpur": ["Nabarangapur"],
    "district_hq:Nayagarh": ["Nayagada"],
    "district_hq:Sonepur": ["Sonpur", "Subarnapur"],
    "district_hq:Sundargarh": ["Sundaragada"],
}

# Referral hospitals named in the build brief: (key, district, kind, name pattern).
REFERRAL = [
    ("scb-cuttack", "Cuttack", "medical_college", r"\bS\.?\s?C\.?\s?B\b|Srirama Chandra Bhanja"),
    ("mkcg-berhampur", "Ganjam", "medical_college", r"\bM\.?\s?K\.?\s?C\.?\s?G\b"),
    ("vimsar-burla", "Sambalpur", "medical_college", r"\bVIMSAR\b|Veer Surendra Sai"),
    ("aiims-bhubaneswar", "Khordha", "medical_college", r"\bAIIMS\b|All India Institute of Medical"),
    ("capital-hospital-bhubaneswar", "Khordha", "district_hospital", r"^Capital Hospital\b"),
]

# Where OSM labels no hospital as the district hospital, the brief allows a
# named city hospital to stand in (Cuttack). Matched within the district only.
CITY_HOSPITAL_STAND_IN = {"Cuttack": r"^City Hospital, Cuttack$"}

# Sub-district hospitals and CHCs: (district, how many, anchor place names).
LOCAL_FACILITIES = [
    ("Balasore", 4, ["Simulia", "Khaira", "Soro"]),
    ("Subarnapur", 3, ["Sonepur"]),
]

NOT_GENERAL = re.compile(
    r"\b(TB|tuberculosis|veterinary|animal|ayurved\w*|homo?eo\w*|leprosy|cancer|eye|dental|"
    r"mental|maternity|blood bank|naturopathy)\b",
    re.I,
)
DH_NAME = re.compile(r"\bdistrict\b.*\bhospital\b|\bhospital\b.*\bdistrict\b|^D\.?H\b|\bD\.?H\.?H\b", re.I)
SDH_NAME = re.compile(r"\bsub[- ]?(divisional|division|district)\b|\bS\.?D\.?H\b", re.I)
CHC_NAME = re.compile(r"\bC\.?H\.?C\b|\bcommunity health (centre|center)\b", re.I)
MEDICAL_COLLEGE = re.compile(r"medical college", re.I)
GOVERNMENT = re.compile(r"\bgov", re.I)

KIND_ORDER = ("medical_college", "district_hospital", "sub_district_hospital", "community_health_centre")
PLACE_TYPES = {"city": 0, "town": 1, "village": 2, "suburb": 3, "hamlet": 4, "locality": 5}
NAME_KEYS = ("name", "name:en", "alt_name", "old_name", "official_name", "short_name", "alt_name:en")


# ---------------------------------------------------------------------------
# Fetching with a cache
# ---------------------------------------------------------------------------


def now_utc() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def say(text: str) -> None:
    print(text.encode("ascii", "replace").decode("ascii"))


def read_cache(path: Path):
    meta = path.with_name(path.stem + ".meta.json")
    if path.exists() and meta.exists():
        return json.loads(path.read_text(encoding="utf-8")), json.loads(meta.read_text(encoding="utf-8"))
    return None


def write_cache(path: Path, raw: bytes, meta: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    path.with_name(path.stem + ".meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")


def overpass(name: str, query: str) -> tuple[dict, dict]:
    path = CACHE / f"overpass_{name}.json"
    cached = read_cache(path)
    if cached:
        return cached
    errors = []
    for url in OVERPASS_ENDPOINTS:
        for attempt in range(3):
            if attempt:
                time.sleep(15 * attempt)
            try:
                resp = httpx.post(url, data={"data": query}, headers={"User-Agent": USER_AGENT}, timeout=240)
            except httpx.HTTPError as exc:
                errors.append(f"{url}: {type(exc).__name__}")
                break
            if resp.status_code in (429, 502, 503, 504):
                errors.append(f"{url}: HTTP {resp.status_code}")
                continue  # busy: retry the same server
            if resp.status_code != 200:
                errors.append(f"{url}: HTTP {resp.status_code}")
                break
            try:
                data = resp.json()
            except ValueError:
                errors.append(f"{url}: not JSON")
                break
            if not data.get("elements"):
                errors.append(f"{url}: no elements")
                break
            meta = {
                "endpoint": url,
                "query": query,
                "fetched_at": now_utc(),
                "osm_base": data.get("osm3s", {}).get("timestamp_osm_base"),
            }
            write_cache(path, resp.content, meta)
            say(f"overpass {name}: {len(data['elements'])} elements from {url}")
            return data, meta
    raise SystemExit("Overpass failed on every endpoint: " + "; ".join(errors))


_last_nominatim = 0.0


def nominatim(query: str, **extra: str) -> tuple[list, dict]:
    global _last_nominatim
    params = {
        "q": query,
        **extra,
        "format": "jsonv2",
        "countrycodes": "in",
        "limit": "10",
        "addressdetails": "1",
        "namedetails": "1",
    }
    slug = re.sub(r"[^a-z0-9]+", "-", " ".join([query, *extra.values()]).lower()).strip("-")[:60]
    digest = hashlib.sha1(json.dumps(params, sort_keys=True).encode()).hexdigest()[:8]
    path = CACHE / "nominatim" / f"{slug}-{digest}.json"
    cached = read_cache(path)
    if cached:
        return cached
    wait = NOMINATIM_GAP_S - (time.monotonic() - _last_nominatim)
    if wait > 0:
        time.sleep(wait)
    resp = httpx.get(
        NOMINATIM_URL,
        params=params,
        headers={"User-Agent": USER_AGENT, "Accept-Language": "en"},
        timeout=60,
    )
    _last_nominatim = time.monotonic()
    resp.raise_for_status()
    data = resp.json()
    meta = {"url": NOMINATIM_URL, "params": params, "fetched_at": now_utc()}
    write_cache(path, resp.content, meta)
    return data, meta


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------


class Districts:
    def __init__(self) -> None:
        collection = json.loads(DISTRICTS_FILE.read_text(encoding="utf-8"))
        self.polygons = [(f["properties"]["district"], shape(f["geometry"])) for f in collection["features"]]
        self.prepared = [(name, prep(geom)) for name, geom in self.polygons]
        canonical = set(json.loads(ALIASES_FILE.read_text(encoding="utf-8"))["districts"])
        missing = {name for name, _ in self.polygons} ^ canonical
        if missing:
            raise SystemExit(f"district names differ between boundary file and alias table: {sorted(missing)}")

    def at(self, lat: float, lon: float) -> str | None:
        point = Point(lon, lat)
        for name, geom in self.prepared:
            if geom.contains(point):
                return name
        return None

    def bbox(self, district: str, pad: float = 0.05) -> tuple[float, float, float, float]:
        geom = next(g for name, g in self.polygons if name == district)
        west, south, east, north = geom.bounds
        return (round(south - pad, 3), round(west - pad, 3), round(north + pad, 3), round(east + pad, 3))


def km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def latin(text: str) -> bool:
    return bool(text) and all(ord(ch) < 0x250 for ch in text)


# ---------------------------------------------------------------------------
# Places
# ---------------------------------------------------------------------------


def own_names(item: dict) -> set[str]:
    names = item.get("namedetails") or {}
    found = {item.get("name") or ""}
    for key, value in names.items():
        if key in NAME_KEYS:
            found.update(part.strip() for part in value.split(";"))
    return {n for n in found if n}


def resolve_place(
    terms: list[str], district: str, districts: Districts, used: list[dict], allow_area: bool = False
) -> dict | None:
    """Nominatim place named like one of the terms whose point lies in the district.

    Tries each term as a settlement search (featureType=city: cities, towns,
    villages), then as free text. With allow_area, a tehsil boundary of the
    same name is the last resort: its point stands in for the town, and the
    place's located_at field says so. (On 12 Dec 2026 OSM had no settlement
    node for Malkangiri town or Remuna.)
    """
    wanted = {norm(t) for t in terms}
    searches = [(t, {"featureType": "city"}) for t in terms] + [(f"{t}, Odisha", {}) for t in terms]
    passes = [False, True] if allow_area else [False]
    for area_pass in passes:
        for query, extra in searches:
            results, meta = nominatim(query, **extra)
            best = None
            for index, item in enumerate(results):
                category, kind, address_type = item.get("category"), item.get("type"), item.get("addresstype")
                if category == "place" and kind in PLACE_TYPES:
                    rank = PLACE_TYPES[kind]
                elif area_pass and category == "boundary" and kind == "administrative" and address_type == "county":
                    rank = 9
                else:
                    continue
                if not wanted & {norm(n) for n in own_names(item)}:
                    continue
                lat, lon = float(item["lat"]), float(item["lon"])
                found = districts.at(lat, lon)
                if found != district:
                    say(f"  skip {query}: {item.get('display_name', '')[:70]} lies in {found}, expected {district}")
                    continue
                if best is None or (rank, index) < best[0]:
                    best = ((rank, index), item, lat, lon)
            if best:
                _, item, lat, lon = best
                used.append(meta)
                return {
                    "lat": round(lat, 5),
                    "lon": round(lon, 5),
                    "osm_names": sorted(n for n in own_names(item) if latin(n)),
                    "osm_type": item.get("osm_type"),
                    "osm_id": item.get("osm_id"),
                    "type": item.get("type") if item.get("category") == "place" else f"{item.get('addresstype')} boundary",
                }
    return None


def build_places(districts: Districts) -> tuple[list[dict], list[dict], dict[str, dict]]:
    used: list[dict] = []
    places: list[dict] = []
    hq_points: dict[str, dict] = {}
    for district, terms in DISTRICT_HQ.items():
        found = resolve_place(terms, district, districts, used, allow_area=True)
        if not found:
            say(f"no point for district HQ {terms[0]} ({district})")
            continue
        hq_points[district] = found
        places.append(make_place(terms[0], "district_hq", district, found))
    for district, blocks in BLOCKS.items():
        block_places = []
        for block, terms in blocks.items():
            found = resolve_place(terms, district, districts, used, allow_area=True)
            if not found:
                say(f"no point for block {block} ({district})")
                continue
            block_places.append(make_place(block, "block", district, found))
        for place in block_places:
            place["neighbours"] = sorted(
                other["name"]
                for other in block_places
                if other is not place and km(place["lat"], place["lon"], other["lat"], other["lon"]) <= NEIGHBOUR_KM
            )
        places.extend(block_places)
    return places, used, hq_points


def make_place(name: str, kind: str, district: str, found: dict) -> dict:
    # OSM names are spellings of the place that was found. They are not
    # spellings of a block headquartered in a differently named town.
    osm_names = set() if (kind == "block" and name in BLOCK_HQ_ELSEWHERE) else set(found["osm_names"])
    aliases = osm_names | set(WIKIPEDIA_SPELLINGS.get(f"{kind}:{name}", []))
    aliases = sorted({a for a in aliases if a.isascii() and norm(a) != norm(name)}, key=str.lower)
    place = {
        "name": name,
        "kind": kind,
        "district": district,
        "lat": found["lat"],
        "lon": found["lon"],
        "aliases": aliases,
        "osm_type": found["osm_type"],
        "osm_id": found["osm_id"],
        "located_at": found["type"],
    }
    if kind == "block":
        place["neighbours"] = []
    say(
        f"  {kind:11s} {name:15s} {district:12s} {found['lat']:.5f} {found['lon']:.5f} "
        f"{found['osm_type']}/{found['osm_id']} ({found['type']}) aliases={aliases}"
    )
    return place


# ---------------------------------------------------------------------------
# Facilities
# ---------------------------------------------------------------------------


def load_features(data: dict, districts: Districts) -> list[dict]:
    rows = []
    for element in data["elements"]:
        if element["type"] == "node":
            lat, lon = element.get("lat"), element.get("lon")
        else:
            centre = element.get("center") or {}
            lat, lon = centre.get("lat"), centre.get("lon")
        tags = element.get("tags") or {}
        if lat is None or not tags.get("name"):
            continue
        district = districts.at(lat, lon)
        if district is None:
            continue
        rows.append(
            {
                "osm_type": element["type"],
                "osm_id": element["id"],
                "name": tags["name"].strip(),
                "tags": tags,
                "lat": lat,
                "lon": lon,
                "district": district,
            }
        )
    return rows


def preference(row: dict) -> tuple:
    """Higher is better when OSM holds the same hospital twice."""
    return ("wikidata" in row["tags"], row["osm_type"] != "node", len(row["tags"]))


def classify_local(row: dict) -> str | None:
    tags, name = row["tags"], row["name"]
    description = tags.get("description", "")
    if NOT_GENERAL.search(name) or re.search(r"\bPHC\b|primary health", name, re.I):
        return None
    if description == "Sub-District Hospital" or SDH_NAME.search(name):
        return "sub_district_hospital"
    if description in ("Community Health Centre", "Community Health Center") or CHC_NAME.search(name):
        return "community_health_centre"
    return None


def is_district_hospital(row: dict) -> bool:
    tags, name = row["tags"], row["name"]
    if NOT_GENERAL.search(name) or tags.get("description") == "Sub-District Hospital" or SDH_NAME.search(name):
        return False
    return tags.get("description") == "District Hospital" or bool(DH_NAME.search(name))


def facility(key: str, row: dict, kind: str, source: str = "osm") -> dict:
    return {
        "key": key,
        "name": row["name"],
        "kind": kind,
        "district": row["district"],
        "lat": round(row["lat"], 5),
        "lon": round(row["lon"], 5),
        "osm_type": row["osm_type"],
        "osm_id": row["osm_id"],
        "location_source": source,
    }


def nominatim_hospital(district: str, town: str, hq: dict, districts: Districts, used: list[dict]) -> dict | None:
    templates = (
        "District Headquarters Hospital {}",
        "District Headquarter Hospital {}",
        "District Head Quarters Hospital {}",
        "District Head Quarter Hospital {}",
        "District Hospital {}",
        "DHH {}",
    )
    for template in templates:
        results, meta = nominatim(template.format(town))
        for item in results:
            name = (item.get("namedetails") or {}).get("name") or item.get("name") or ""
            lat, lon = float(item["lat"]), float(item["lon"])
            row = {
                "osm_type": item.get("osm_type"),
                "osm_id": item.get("osm_id"),
                "name": name.strip(),
                "tags": {},
                "lat": lat,
                "lon": lon,
                "district": districts.at(lat, lon),
            }
            hospital_like = item.get("category") in ("amenity", "healthcare", "building") and (
                item.get("type") in ("hospital", "clinic", "yes") or item.get("category") == "healthcare"
            )
            if (
                hospital_like
                and row["district"] == district
                and is_district_hospital(row)
                and km(lat, lon, hq["lat"], hq["lon"]) <= DHH_MAX_KM
            ):
                used.append(meta)
                return row
    return None


def build_facilities(districts: Districts, hq_points: dict[str, dict], places: list[dict]) -> tuple[list[dict], list[dict], dict]:
    used: list[dict] = []
    south, west, north, east = ODISHA_BBOX
    hospitals_query = (
        f"[out:json][timeout:180][bbox:{south},{west},{north},{east}];\n"
        '(nwr["amenity"="hospital"]; nwr["healthcare"="hospital"];);\n'
        "out center tags;"
    )
    data, meta = overpass("hospitals_odisha_bbox", hospitals_query)
    used.append(meta)
    rows = load_features(data, districts)

    boxes = [districts.bbox(d) for d, _n, _a in LOCAL_FACILITIES]
    parts = []
    for s, w, n, e in boxes:
        parts.append(f'nwr["amenity"~"^(clinic|doctors|hospital)$"]({s},{w},{n},{e});')
        parts.append(f'nwr["healthcare"]({s},{w},{n},{e});')
    local_query = "[out:json][timeout:180];\n(" + "\n".join(parts) + ");\nout center tags;"
    local_data, local_meta = overpass("health_balasore_subarnapur", local_query)
    used.append(local_meta)
    seen = {(r["osm_type"], r["osm_id"]) for r in rows}
    rows += [r for r in load_features(local_data, districts) if (r["osm_type"], r["osm_id"]) not in seen]

    chosen: list[dict] = []
    taken: set[tuple[str, int]] = set()
    report: dict = {"no_dhh": [], "nominatim": [], "stand_in": [], "dhh_ambiguous": [], "local": []}

    def take(key: str, row: dict, kind: str, source: str = "osm") -> None:
        taken.add((row["osm_type"], row["osm_id"]))
        chosen.append(facility(key, row, kind, source))

    # Referral hospitals named in the brief.
    for key, district, kind, pattern in REFERRAL:
        matches = [r for r in rows if r["district"] == district and re.search(pattern, r["name"], re.I)]
        if not matches:
            say(f"referral hospital not found: {key}")
            continue
        take(key, max(matches, key=preference), kind)

    # Other government medical college hospitals.
    for row in sorted(rows, key=lambda r: (r["district"], r["name"])):
        tags = row["tags"]
        government = GOVERNMENT.search(tags.get("operator", "")) or tags.get("operator:type") == "government"
        if not (MEDICAL_COLLEGE.search(row["name"]) and government) or (row["osm_type"], row["osm_id"]) in taken:
            continue
        key = f"mch-{slug(row['district'])}"
        suffix = 2
        while any(f["key"] == key for f in chosen):
            key = f"mch-{slug(row['district'])}-{suffix}"
            suffix += 1
        take(key, row, "medical_college")

    # District headquarters hospitals: OSM-labelled ones, nearest the HQ town.
    for district in sorted(DISTRICT_HQ):
        hq = hq_points.get(district)
        if hq is None:
            report["no_dhh"].append(district)
            continue
        candidates = sorted(
            (
                (km(r["lat"], r["lon"], hq["lat"], hq["lon"]), r["name"], r)
                for r in rows
                if r["district"] == district and is_district_hospital(r) and (r["osm_type"], r["osm_id"]) not in taken
            ),
            key=lambda c: (c[0], c[1], c[2]["osm_id"]),
        )
        candidates = [c for c in candidates if c[0] <= DHH_MAX_KM]
        key = f"dhh-{slug(district)}"
        if candidates:
            if len(candidates) > 1:
                report["dhh_ambiguous"].append(
                    (district, [(round(c[0], 1), c[2]["name"], c[2]["osm_type"], c[2]["osm_id"]) for c in candidates])
                )
            take(key, candidates[0][2], "district_hospital")
            continue
        found = nominatim_hospital(district, DISTRICT_HQ[district][0], hq, districts, used)
        if found:
            take(key, found, "district_hospital", "nominatim")
            report["nominatim"].append((district, found["name"]))
            continue
        stand_in = CITY_HOSPITAL_STAND_IN.get(district)
        matches = [r for r in rows if stand_in and r["district"] == district and re.search(stand_in, r["name"])]
        if matches:
            row = max(matches, key=preference)
            take(key, row, "district_hospital")
            report["stand_in"].append((district, row["name"]))
            continue
        report["no_dhh"].append(district)

    # Sub-district hospitals and CHCs near the anchor places.
    points = {p["name"]: p for p in places}
    for district, limit, anchors in LOCAL_FACILITIES:
        anchor_points = [points[a] for a in anchors if a in points]
        if not anchor_points:
            say(f"no anchor places for {district}")
            continue
        candidates = []
        for row in rows:
            if row["district"] != district or (row["osm_type"], row["osm_id"]) in taken:
                continue
            kind = classify_local(row)
            if kind is None:
                continue
            distance, anchor = min((km(row["lat"], row["lon"], p["lat"], p["lon"]), p["name"]) for p in anchor_points)
            candidates.append((distance, row["name"], anchor, kind, row))
        picked_names: set[str] = set()
        count = 0
        for distance, name, anchor, kind, row in sorted(candidates, key=lambda c: (c[0], c[1])):
            if count >= limit:
                break
            if norm(local_label(name)) in picked_names:  # same facility mapped twice
                continue
            prefix = "sdh" if kind == "sub_district_hospital" else "chc"
            key = f"{prefix}-{slug(local_label(name)) or row['osm_id']}"
            while any(f["key"] == key for f in chosen):
                key += "-2"
            take(key, row, kind)
            picked_names.add(norm(local_label(name)))
            report["local"].append((district, name, kind, anchor, round(distance, 1)))
            count += 1

    chosen.sort(key=lambda f: (KIND_ORDER.index(f["kind"]), f["district"], f["name"].lower()))
    return chosen, used, report


GENERIC_WORDS = re.compile(
    r"\b(sub|divisional|division|district|hospital|community|health|centre|center|chc|sdh|government|govt|the|of)\b|[-.,]",
    re.I,
)


def local_label(name: str) -> str:
    return " ".join(GENERIC_WORDS.sub(" ", name).split())


# ---------------------------------------------------------------------------


def latest(metas: list[dict]) -> str:
    return max(m["fetched_at"] for m in metas)


def main() -> int:
    districts = Districts()
    places, place_sources, hq_points = build_places(districts)
    facilities, facility_sources, report = build_facilities(districts, hq_points, places)

    keys = [f["key"] for f in facilities]
    if len(keys) != len(set(keys)):
        raise SystemExit("duplicate facility keys")

    FACILITIES_OUT.write_text(
        json.dumps(
            {
                "source": "OpenStreetMap contributors, ODbL",
                "fetched_at": latest(facility_sources),
                "_note": (
                    "Real names and positions from OpenStreetMap (Overpass API; Nominatim where location_source "
                    "says so). District assigned by point-in-polygon against odisha_districts.geojson. "
                    "Built by backend/scripts/build_facilities.py. Holds no stock or capacity data."
                ),
                "facilities": facilities,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    PLACES_OUT.write_text(
        json.dumps(
            {
                "source": "OpenStreetMap contributors, ODbL (Nominatim)",
                "fetched_at": latest(place_sources),
                "_note": (
                    "District headquarters towns and the blocks of Balasore and Subarnapur, each block placed at "
                    "its headquarters town or village. neighbours lists the other blocks of the same district "
                    f"within {NEIGHBOUR_KM:g} km great-circle distance: an approximation of adjacency, not the "
                    "official boundary. located_at names the OSM feature the point comes from: a settlement "
                    "(city, town or village) or, where OSM has no settlement of that name, the tehsil "
                    "('county boundary'). Aliases are spellings seen in OpenStreetMap or on "
                    "https://en.wikipedia.org/wiki/List_of_districts_of_Odisha. "
                    "Built by backend/scripts/build_facilities.py."
                ),
                "places": places,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    by_kind: dict[str, int] = {}
    for f in facilities:
        by_kind[f["kind"]] = by_kind.get(f["kind"], 0) + 1
    say(f"wrote {FACILITIES_OUT.relative_to(ROOT)}: {len(facilities)} facilities {by_kind}")
    say(f"  districts covered: {len({f['district'] for f in facilities})}")
    say(f"  no district HQ hospital: {report['no_dhh']}")
    say(f"  from Nominatim: {report['nominatim']}")
    say(f"  city-hospital stand-ins: {report['stand_in']}")
    for district, options in report["dhh_ambiguous"]:
        say(f"  {district}: several labelled district hospitals, nearest the HQ town taken: {options}")
    for item in report["local"]:
        say(f"  local: {item}")
    say(f"wrote {PLACES_OUT.relative_to(ROOT)}: {len(places)} places")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
