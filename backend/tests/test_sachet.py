"""Official alerts in (SACHET): parsing, the Odisha filter, the host allowlist and the poll.

No network: the feed is replaced by an httpx.MockTransport serving trimmed real copies
from tests/fixtures/sachet (see the README there for what is real and what is hand-written).
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from pathlib import Path

import httpx
import pytest
from sqlalchemy import text
from sqlmodel import Session, select

from app.core.db import memory_engine
from app.core.timeutil import iso_z
from app.models.tables import OfficialAlert
from app.services import sachet

FIXTURES = Path(__file__).parent / "fixtures" / "sachet"
NOW = datetime(2026, 12, 12, 12, 30)  # naive UTC: 18:00 IST on 12 Dec 2026
CAP_URL = "https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier={}"
ODISHA_IDS = ["1795265107673012", "1795181471028012", "1795171180987012"]
BALASORE_ODIA = "ବାଲେଶ୍ୱର"  # from the district alias table
ODISHA_ODIA = "ଓଡ଼ିଶା"


def fixture(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


class FakeSachet:
    """Stands in for sachet.ndma.gov.in and records every request it gets."""

    def __init__(self, pages: dict[str, bytes] | None = None, caps: dict[str, bytes] | None = None, fail: bool = False):
        self.pages = pages if pages is not None else {
            sachet.ODISHA_FEED: fixture("rss_odisha.html"),
            sachet.ALL_INDIA_FEED: fixture("rss_india.html"),
        }
        # The third Odisha item has no fixture file, so the fake answers 404 for it.
        self.caps = caps if caps is not None else {
            ident: fixture(f"cap_{ident}.xml") for ident in ("1795265107673012", "1795181471028012", "1797076751433016")
        }
        self.fail = fail
        self.requests: list[httpx.Request] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.fail:
            return httpx.Response(503, text="Service unavailable")
        url = str(request.url)
        if url in self.pages:
            return httpx.Response(200, content=self.pages[url], headers={"content-type": "text/html;charset=UTF-8"})
        ident = request.url.params.get("identifier")
        if request.url.path.endswith("/FetchXMLFile") and ident in self.caps:
            etag = f'"etag-{ident}"'
            if request.headers.get("if-none-match") == etag:
                return httpx.Response(304, headers={"etag": etag})
            return httpx.Response(200, content=self.caps[ident], headers={"content-type": "text/xml;charset=UTF-8", "etag": etag})
        return httpx.Response(404)

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handler)

    def cap_requests(self) -> list[httpx.Request]:
        return [r for r in self.requests if r.url.path.endswith("/FetchXMLFile")]


def poll(engine, server: FakeSachet, now: datetime = NOW) -> dict:
    return asyncio.run(sachet.poll_once(lambda: Session(engine), transport=server.transport(), now=now, detail_gap=0))


def stored(engine) -> dict[str, OfficialAlert]:
    with Session(engine) as session:
        return {row.identifier: row for row in session.exec(select(OfficialAlert)).all()}


# ---- parsing ------------------------------------------------------------------------


def test_html_feed_page_is_parsed():
    items, skipped = sachet.parse_feed(fixture("rss_odisha.html"), sachet.ODISHA_FEED, "utf-8")
    assert skipped == 0
    assert [i.identifier for i in items] == ODISHA_IDS
    first = items[0]
    assert first.title.startswith("River Jalaka at Mathani Road Bridge in Balasore district of Odisha")
    assert first.link == CAP_URL.format("1795265107673012")
    assert first.published_at == datetime(2026, 11, 21, 12, 45, 9)  # "Sat, 21 Nov 2026 12:45:09 GMT"
    assert items[1].title.endswith("SRC, Odisha")  # an Odia-language title

    india, skipped = sachet.parse_feed(fixture("rss_india.html"), sachet.ALL_INDIA_FEED)
    assert skipped == 0 and len(india) == 4
    assert india[0].published_at == datetime(2026, 12, 12, 12, 16, 37)


def test_rss_fallback_is_parsed_and_foreign_links_dropped():
    items, skipped = sachet.parse_feed(fixture("rss_sample.xml"), sachet.ODISHA_FEED)
    assert [i.identifier for i in items] == ["1000000000000012", "1000000000000016"]
    assert skipped == 1  # the item that links to another host
    assert items[0].published_at == datetime(2026, 11, 21, 12, 45, 9)
    assert all(i.link.startswith("https://sachet.ndma.gov.in/") for i in items)


def test_cap_files_are_read():
    sdma = sachet.parse_cap(fixture("cap_1795181471028012.xml"))
    assert sdma.sender == "Odisha-SDMA" and sdma.status == "Actual"
    assert (sdma.category, sdma.event, sdma.severity, sdma.urgency) == ("Met", "Moderate Rain", "Severe", "Expected")
    assert sdma.headline_en.startswith("Moderate Rain,light thunder")  # the English block, not the Odia one
    assert sdma.area_desc == "7 districts of Odisha"
    assert sdma.expires_at == datetime(2026, 11, 20, 16, 29)  # 21:59 IST
    assert sdma.names_odisha and sdma.districts == ()  # districts are only in LGD codes here

    cwc = sachet.parse_cap(fixture("cap_1795265107673012.xml"))
    assert cwc.sender == "CWC" and cwc.event == "Flood"
    assert cwc.area_desc == "Jalaka, Mathani Road Bridge, Balasore, Odisha"
    assert cwc.districts == ("Balasore",)

    patna = sachet.parse_cap(fixture("cap_1797076751433016.xml"))
    assert patna.sender == "IMD-Patna" and patna.area_desc == "PATNA"
    assert patna.headline_en.startswith("Thunderstorm with Lightning is very likely")
    assert patna.districts == () and not patna.names_odisha


def test_odisha_filter():
    assert sachet.mentions_odisha("River Jalaka at Mathani Road Bridge in Balasore district of Odisha")
    assert sachet.mentions_odisha("Heavy rain likely over Baleshwar and Kendujhar")  # other spellings
    assert sachet.mentions_odisha(f"{BALASORE_ODIA} ଜିଲ୍ଲା")  # Odia script district
    assert sachet.mentions_odisha(f"{ODISHA_ODIA}ରେ")  # the state's name in Odia script
    assert sachet.mentions_odisha("\u0b13\u0b5c\u0b3f\u0b36\u0b3e")  # same name, precomposed letter
    india, _ = sachet.parse_feed(fixture("rss_india.html"), sachet.ALL_INDIA_FEED)
    assert not any(sachet.mentions_odisha(i.title) for i in india)  # Bihar alerts in Hindi
    assert not sachet.mentions_odisha("Thunderstorm with Lightning over Patna")
    assert sachet.districts_in("Baleswar, Bhadrak, Jagatsinghapur") == ["Balasore", "Bhadrak", "Jagatsinghpur"]


def test_url_allowlist():
    assert sachet.allowed_url(sachet.ODISHA_FEED) and sachet.allowed_url(CAP_URL.format("1"))
    for bad in (
        "http://sachet.ndma.gov.in/cap_public_website/rss/rss_odisha.xml",
        "https://evil.example/cap_public_website/FetchXMLFile?identifier=1",
        "https://sachet.ndma.gov.in.evil.example/x",
        "https://sachet.ndma.gov.in@evil.example/x",
        "https://evil.example\\@sachet.ndma.gov.in/x",
        "https://sachet.ndma.gov.in:8443/x",
        "https://sachet.ndma.gov.in/x y",
        "javascript:alert(1)",
        "",
    ):
        assert not sachet.allowed_url(bad), bad


def test_xml_with_a_doctype_is_rejected_not_expanded():
    with pytest.raises(sachet.FeedError, match="DTD"):
        sachet.parse_cap(fixture("cap_with_doctype.xml"))
    hostile_rss = (
        b'<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]>'
        b'<rss version="2.0"><channel><item><title>&b;</title></item></channel></rss>'
    )
    with pytest.raises(sachet.FeedError, match="DTD"):
        sachet.parse_feed(hostile_rss, sachet.ODISHA_FEED)


# ---- the poll -----------------------------------------------------------------------


def test_poll_stores_both_feeds_and_reads_odisha_cap_files():
    engine = memory_engine()
    server = FakeSachet()
    meta = poll(engine, server)

    assert meta["state"] == "live" and meta["error"] is None
    assert meta["label"] == "Live: fetched 12 Dec 2026, 18:00 IST"
    assert meta["fetched_at"] == meta["last_ok_at"] == iso_z(NOW)
    assert meta["all_india_items"] == 4 and meta["odisha_items"] == 3
    assert meta["newest_odisha_at"] == "2026-11-21T12:45:09Z"
    assert meta["cap_files_read"] == 2 and meta["cap_file_errors"] == 1  # one file answers 404

    rows = stored(engine)
    assert len(rows) == 7
    cwc = rows["1795265107673012"]
    assert cwc.is_odisha and cwc.in_odisha_feed and not cwc.in_india_feed and cwc.detail_fetched
    assert cwc.sender == "CWC" and cwc.districts == ["Balasore"] and cwc.category == "Met"
    assert cwc.etag == '"etag-1795265107673012"'
    assert cwc.expires_at == datetime(2026, 11, 22, 4, 30)
    assert rows["1795181471028012"].sender == "Odisha-SDMA"
    assert rows["1795171180987012"].is_odisha and not rows["1795171180987012"].detail_fetched
    patna = rows["1797076751433016"]
    assert patna.in_india_feed and not patna.is_odisha and not patna.detail_fetched and patna.sender is None

    # CAP files are read for Odisha items only, and every request is a plain read-only GET.
    assert {r.url.params["identifier"] for r in server.cap_requests()} == set(ODISHA_IDS)
    assert {r.url.host for r in server.requests} == {"sachet.ndma.gov.in"}
    assert all(r.method == "GET" and r.headers["user-agent"] == sachet.USER_AGENT for r in server.requests)


def test_an_odisha_item_on_the_all_india_feed_is_found_by_its_title():
    item = (
        b'<dd>\n<a href="https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier=1795265107673012">'
        b"River Jalaka at Mathani Road Bridge in Balasore district of Odisha</a>\n</dd>\n"
        b'<dt>\n<br>\n<span class="comments">Sat, 21 Nov 2026 12:45:09 GMT</span>\n</dt>\n</dl>'
    )
    india = fixture("rss_india.html").replace(b"</dl>", item)
    server = FakeSachet(pages={sachet.ALL_INDIA_FEED: india})  # the Odisha page answers 404
    engine = memory_engine()
    meta = poll(engine, server)

    assert meta["state"] == "cached" and "Odisha feed: HTTP 404" in meta["error"]
    assert "incomplete" in meta["label"]
    row = stored(engine)["1795265107673012"]
    assert row.in_india_feed and not row.in_odisha_feed
    assert row.detail_fetched and row.is_odisha and row.districts == ["Balasore"]
    assert [r.url.params["identifier"] for r in server.cap_requests()] == ["1795265107673012"]


def test_links_to_other_hosts_are_never_fetched():
    page = fixture("rss_odisha.html").replace(
        b"https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier=1795265107673012",
        b"https://evil.example/cap_public_website/FetchXMLFile?identifier=1795265107673012",
    )
    server = FakeSachet(pages={sachet.ODISHA_FEED: page, sachet.ALL_INDIA_FEED: fixture("rss_india.html")})
    engine = memory_engine()
    meta = poll(engine, server)

    assert {r.url.host for r in server.requests} == {"sachet.ndma.gov.in"}
    assert meta["links_skipped"] == 1
    assert "1795265107673012" not in stored(engine)

    async def direct() -> None:
        async with sachet._client(server.transport()) as client:
            await sachet._fetch(client, "https://evil.example/x", limit=1000)

    before = len(server.requests)
    with pytest.raises(sachet.FeedError):
        asyncio.run(direct())
    assert len(server.requests) == before


def test_active_alerts_are_rechecked_with_if_none_match():
    engine = memory_engine()
    server = FakeSachet()
    when = datetime(2026, 11, 21, 13, 0)  # the CWC flood alert is still in force; the rain alert has expired
    poll(engine, server, now=when)
    server.requests.clear()
    meta = poll(engine, server, now=when + timedelta(minutes=5))

    rechecks = {r.url.params["identifier"]: r.headers.get("if-none-match") for r in server.cap_requests()}
    assert rechecks["1795265107673012"] == '"etag-1795265107673012"'
    assert "1795181471028012" not in rechecks  # expired: not asked for again
    assert rechecks["1795171180987012"] is None  # never read: asked for again, unconditionally
    assert meta["cap_files_unchanged"] == 1
    assert stored(engine)["1795265107673012"].sender == "CWC"  # kept after the 304


def test_a_failed_poll_keeps_the_stored_alerts():
    engine = memory_engine()
    poll(engine, FakeSachet())
    later = NOW + timedelta(minutes=5)
    meta = poll(engine, FakeSachet(fail=True), now=later)

    assert meta["state"] == "cached"
    assert meta["fetched_at"] == iso_z(later) and meta["last_ok_at"] == iso_z(NOW)
    assert meta["label"] == "Cached copy from 12 Dec 2026, 18:00 IST; the latest fetch failed"
    assert "Odisha feed: HTTP 503" in meta["error"] and "All-India feed: HTTP 503" in meta["error"]
    assert meta["all_india_items"] == 4 and meta["odisha_items"] == 3
    rows = stored(engine)
    assert len(rows) == 7 and rows["1795265107673012"].sender == "CWC"


def test_a_first_poll_that_fails_leaves_the_feed_off():
    meta = poll(memory_engine(), FakeSachet(fail=True))
    assert meta["state"] == "off" and meta["last_ok_at"] is None and meta["odisha_items"] == 0


def test_a_hostile_cap_file_is_not_stored():
    caps = {"1795265107673012": fixture("cap_with_doctype.xml")}
    engine = memory_engine()
    meta = poll(engine, FakeSachet(caps=caps))
    row = stored(engine)["1795265107673012"]
    assert not row.detail_fetched and row.sender is None and row.headline_en is None
    assert meta["cap_file_errors"] == 3  # the hostile file, plus two the fake does not have


def test_poll_forever_survives_a_crashing_poll(monkeypatch):
    calls: list[int] = []

    async def broken(*_args, **_kwargs):
        calls.append(1)
        raise RuntimeError("boom")

    async def fake_sleep(_seconds):
        if len(calls) >= 2:
            raise asyncio.CancelledError  # stands in for app shutdown

    monkeypatch.setattr(sachet, "poll_once", broken)
    monkeypatch.setattr("asyncio.sleep", fake_sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(sachet.poll_forever())
    assert len(calls) == 2  # the error was logged and the loop went on


def test_an_older_table_layout_is_rebuilt():
    engine = memory_engine()
    with engine.begin() as connection:
        connection.execute(text("DROP TABLE official_alerts"))
        connection.execute(text("CREATE TABLE official_alerts (id INTEGER PRIMARY KEY, identifier VARCHAR NOT NULL)"))
        connection.execute(text("INSERT INTO official_alerts (identifier) VALUES ('1')"))
    sachet.ensure_schema(engine)
    poll(engine, FakeSachet())
    assert len(stored(engine)) == 7


# ---- the public endpoint ------------------------------------------------------------


def drop_shipped_copy() -> None:
    """These tests start from a server that has never held an alert, so remove the copy shipped with the app."""
    from sqlmodel import Session, delete

    from app.core.db import get_engine
    from app.models.tables import Meta

    with Session(get_engine()) as session:
        session.exec(delete(OfficialAlert))
        session.exec(delete(Meta).where(Meta.key == "sachet"))
        session.commit()


def test_official_alerts_endpoint(client, monkeypatch):
    monkeypatch.setattr("app.api.alerts.utcnow", lambda: NOW)
    drop_shipped_copy()
    empty = client.get("/api/v1/official-alerts").json()
    assert empty["state"] == "off" and empty["label"] == "Polling is off on this server"
    assert empty["is_real"] is True and empty["odisha"] == [] and empty["all_india"]["items"] == 0
    assert empty["note"] == "Nothing has been fetched from the official feed yet."

    from app.core.db import get_engine

    poll(get_engine(), FakeSachet())
    body = client.get("/api/v1/official-alerts").json()
    assert body["state"] == "live" and body["is_real"] is True
    assert body["source"] == {
        "name": "SACHET, National Disaster Management Authority",
        "odisha_feed": sachet.ODISHA_FEED,
        "all_india_feed": sachet.ALL_INDIA_FEED,
    }
    assert [a["identifier"] for a in body["odisha"]] == ODISHA_IDS  # newest first
    first = body["odisha"][0]
    assert first["sender"] == "CWC" and first["districts"] == ["Balasore"] and first["event"] == "Flood"
    assert first["published_at"] == "2026-11-21T12:45:09Z" and first["active"] is False
    assert first["link"] == CAP_URL.format("1795265107673012")
    assert body["odisha"][2]["active"] is None  # its CAP file could not be read, so expiry is unknown
    assert body["newest_odisha_at"] == "2026-11-21T12:45:09Z"
    assert body["all_india"]["items"] == 4 and body["all_india"]["published_today_ist"] == 4
    assert body["all_india"]["about_odisha_today"] == 0
    assert body["all_india"]["latest"][0]["identifier"] == "1797077701705016"  # newest first
    assert body["health_alerts_in_feed"] == 0
    assert body["note"] == (
        "The newest Odisha alert in the feed is dated 21 Nov 2026. "
        "The all-India feed page holds 4 items, published 12 Dec 2026; 4 stored items were published today (IST). "
        "None of the 2 alerts whose CAP files were read is in the Health category "
        "or mentions poison, liquor, hooch or methanol in English."
    )
    feed_mode = client.get("/api/v1/meta").json()["modes"]["official_feed"]
    assert feed_mode["state"] == "live"


def test_health_alerts_are_counted(client, monkeypatch):
    monkeypatch.setattr("app.api.alerts.utcnow", lambda: NOW)
    drop_shipped_copy()
    from app.core.db import get_engine

    health = fixture("cap_1795265107673012.xml").replace(b"<cap:category>Met</cap:category>", b"<cap:category>Health</cap:category>")
    poll(get_engine(), FakeSachet(caps={"1795265107673012": health}))
    body = client.get("/api/v1/official-alerts").json()
    assert body["health_alerts_in_feed"] == 1
    assert "1 stored alert is in the CAP Health category or mentions poison, liquor, hooch or methanol." in body["note"]
