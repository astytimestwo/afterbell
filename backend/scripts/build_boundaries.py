"""Build the Odisha district boundary file used by the map.

Source: DataMeet "India - District Map" (Census 2011 districts),
https://github.com/datameet/maps/tree/master/Districts
Licence: Creative Commons Attribution 2.5 India.

Odisha has had the same 30 districts since 1993, so the 2011 census shapes
are still current.

Run from the repo root (needs pyshp and shapely, see requirements-scripts.txt):

    python backend/scripts/build_boundaries.py

It caches the shapefile under backend/scripts/_cache/datameet/ and writes
backend/app/data/odisha_districts.geojson.
"""

from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

import shapefile  # pyshp
import shapely
from shapely.geometry import mapping, shape

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "backend" / "scripts" / "_cache" / "datameet"
OUT = ROOT / "backend" / "app" / "data" / "odisha_districts.geojson"
ALIASES = ROOT / "backend" / "app" / "data" / "district_aliases.json"
BASE_URL = "https://raw.githubusercontent.com/datameet/maps/master/Districts/Census_2011/2011_Dist."
USER_AGENT = "Mozilla/5.0 (compatible; research-client)"
TOLERANCE_DEG = 0.004  # roughly 450 m, invisible at state zoom


def fetch() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    for ext in ("shp", "dbf", "shx", "prj"):
        target = CACHE / f"2011_Dist.{ext}"
        if target.exists():
            continue
        req = urllib.request.Request(BASE_URL + ext, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=120) as resp:  # noqa: S310 (fixed https URL)
            target.write_bytes(resp.read())


def canonical_names() -> dict[str, str]:
    data = json.loads(ALIASES.read_text(encoding="utf-8"))
    lookup: dict[str, str] = {}
    for name, aliases in data["districts"].items():
        lookup[name.lower()] = name
        for alias in aliases:
            lookup[alias.lower()] = name
    return lookup


def round_coords(obj, places: int = 4):
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(obj[0], places), round(obj[1], places)]
        return [round_coords(item, places) for item in obj]
    return obj


def main() -> int:
    fetch()
    lookup = canonical_names()
    reader = shapefile.Reader(str(CACHE / "2011_Dist.shp"), encoding="latin-1")
    fields = [f[0] for f in reader.fields[1:]]
    rows = []
    for sr in reader.iterShapeRecords():
        rec = dict(zip(fields, sr.record))
        state = str(rec.get("ST_NM", "")).strip().lower()
        if state not in ("odisha", "orissa"):
            continue
        raw_name = str(rec.get("DISTRICT", "")).strip()
        name = lookup.get(raw_name.lower())
        if name is None:
            print(f"no alias for district name in source: {raw_name!r}", file=sys.stderr)
            return 1
        rows.append((name, raw_name, rec, shape(sr.shape.__geo_interface__)))

    if len(rows) != 30:
        print(f"expected 30 Odisha districts, found {len(rows)}", file=sys.stderr)
        return 1

    geoms = [shapely.make_valid(g) for *_rest, g in rows]
    try:
        simplified = list(shapely.coverage_simplify(geoms, TOLERANCE_DEG))
        method = "coverage_simplify"
    except Exception:  # older GEOS or an invalid coverage: simplify one by one
        simplified = [g.simplify(TOLERANCE_DEG, preserve_topology=True) for g in geoms]
        method = "simplify"

    features = []
    for (name, raw_name, rec, _g), geom in sorted(zip(rows, simplified), key=lambda item: item[0][0]):
        centroid = geom.representative_point()
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "district": name,
                    "source_name": raw_name,
                    "census_code": str(rec.get("censuscode", "")),
                    "label_lat": round(centroid.y, 4),
                    "label_lon": round(centroid.x, 4),
                },
                "geometry": {
                    "type": geom.geom_type,
                    "coordinates": round_coords(mapping(geom)["coordinates"]),
                },
            }
        )

    collection = {
        "type": "FeatureCollection",
        "name": "odisha_districts",
        "attribution": "District boundaries: DataMeet India community, Census 2011 districts, CC BY 2.5 IN",
        "source_url": "https://github.com/datameet/maps/tree/master/Districts",
        "simplified": {"method": method, "tolerance_degrees": TOLERANCE_DEG},
        "features": features,
    }
    OUT.write_text(json.dumps(collection, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}: {len(features)} districts, {OUT.stat().st_size // 1024} KB, {method}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
