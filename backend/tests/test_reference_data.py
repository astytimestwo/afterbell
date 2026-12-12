"""Checks on the OpenStreetMap reference files (no network needed).

backend/app/data/facilities.json and places.json are built by
backend/scripts/build_facilities.py.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

DATA = Path(__file__).resolve().parents[1] / "app" / "data"
NEIGHBOUR_KM = 25.0
ODISHA_LAT = (17.5, 22.8)
ODISHA_LON = (81.2, 87.7)
FACILITY_KINDS = {"medical_college", "district_hospital", "sub_district_hospital", "community_health_centre"}
PLACE_KINDS = {"district_hq", "block"}


def load(name: str) -> dict:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


@pytest.fixture(scope="module")
def districts() -> set[str]:
    return set(load("district_aliases.json")["districts"])


@pytest.fixture(scope="module")
def facilities() -> list[dict]:
    data = load("facilities.json")
    assert data["source"].startswith("OpenStreetMap contributors")
    assert data["fetched_at"]
    return data["facilities"]


@pytest.fixture(scope="module")
def places() -> list[dict]:
    data = load("places.json")
    assert data["source"].startswith("OpenStreetMap contributors")
    assert data["fetched_at"]
    return data["places"]


def test_files_parse_and_are_not_empty(facilities, places):
    assert facilities
    assert places


def test_every_district_is_canonical(facilities, places, districts):
    assert {f["district"] for f in facilities} <= districts
    assert {p["district"] for p in places} <= districts


def test_facility_keys_are_unique_slugs(facilities):
    keys = [f["key"] for f in facilities]
    assert len(keys) == len(set(keys))
    for key in keys:
        assert key == key.lower() and " " not in key


def test_facility_fields(facilities):
    for f in facilities:
        assert f["kind"] in FACILITY_KINDS, f
        assert f["location_source"] in {"osm", "nominatim"}, f
        assert f["osm_type"] in {"node", "way", "relation"}, f
        assert isinstance(f["osm_id"], int), f
        assert f["name"].strip(), f
        assert round(f["lat"], 5) == f["lat"] and round(f["lon"], 5) == f["lon"], f


def test_every_point_is_in_odisha_bounding_box(facilities, places):
    for item in [*facilities, *places]:
        assert ODISHA_LAT[0] <= item["lat"] <= ODISHA_LAT[1], item
        assert ODISHA_LON[0] <= item["lon"] <= ODISHA_LON[1], item


def test_scb_is_in_cuttack(facilities):
    scb = [f for f in facilities if f["key"] == "scb-cuttack"]
    assert len(scb) == 1
    assert scb[0]["district"] == "Cuttack"
    assert scb[0]["kind"] == "medical_college"


def test_facilities_cover_most_districts(facilities):
    assert len({f["district"] for f in facilities}) >= 25


def test_place_fields(places):
    names = set()
    for p in places:
        assert p["kind"] in PLACE_KINDS, p
        assert isinstance(p["aliases"], list), p
        assert p["name"] not in p["aliases"], p
        names.add((p["kind"], p["name"]))
        if p["kind"] == "block":
            assert isinstance(p["neighbours"], list), p
    assert len(names) == len(places), "a place is listed twice"


def test_simulia_and_khaira_are_blocks_in_balasore(places):
    blocks = {p["name"]: p for p in places if p["kind"] == "block"}
    for name in ("Simulia", "Khaira"):
        assert name in blocks
        assert blocks[name]["district"] == "Balasore"
    simulia, khaira = blocks["Simulia"], blocks["Khaira"]
    close = km(simulia["lat"], simulia["lon"], khaira["lat"], khaira["lon"]) <= NEIGHBOUR_KM
    assert ("Khaira" in simulia["neighbours"]) == close
    assert ("Simulia" in khaira["neighbours"]) == close


def test_every_neighbour_list_follows_the_distance_rule(places):
    blocks = {p["name"]: p for p in places if p["kind"] == "block"}
    for name, block in blocks.items():
        expected = {
            other_name
            for other_name, other in blocks.items()
            if other_name != name
            and other["district"] == block["district"]
            and km(block["lat"], block["lon"], other["lat"], other["lon"]) <= NEIGHBOUR_KM
        }
        assert set(block["neighbours"]) == expected, name
