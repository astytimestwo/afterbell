"""Official alerts in: SACHET, India's national CAP alert feed (real data).

SACHET's feed URLs end in `.xml` but answer with a server-rendered HTML page, whatever
`Accept` header is sent. Each item on the page links to a CAP 1.2 XML file. Afterbell reads
the Odisha feed and the all-India feed, reads the CAP file of every Odisha item, and keeps
a cached copy so the home screen still has the alerts when the feed cannot be reached.

Safety rules for fetched content:
- Only https URLs on an allowlisted host are requested, including links found in a page.
  Redirects are not followed and every response is size-capped.
- The HTML page is read with the standard library's `html.parser`. XML (CAP files, or the
  page if the server ever switches to real RSS) is parsed only with `defusedxml`, with
  DTDs forbidden, so entity tricks are rejected rather than expanded.
"""

from __future__ import annotations

import asyncio
import codecs
import logging
import re
import threading
import unicodedata
import weakref
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from urllib.parse import parse_qs, urljoin, urlsplit

import httpx
from defusedxml import DefusedXmlException
from defusedxml import ElementTree as SafeET
from sqlalchemy import Engine, func, or_, true
from sqlalchemy import inspect as sa_inspect
from sqlmodel import Session, select

from app.core.config import get_settings
from app.core.db import get_engine
from app.core.geo import gazetteer, normalise_district
from app.core.timeutil import (
    format_ist,
    from_ist,
    iso_z,
    ist_date,
    to_naive_utc,
    utcnow,
)
from app.models.tables import Meta, OfficialAlert

log = logging.getLogger("sanket.sachet")

SOURCE_NAME = "SACHET, National Disaster Management Authority"
ODISHA_FEED = "https://sachet.ndma.gov.in/cap_public_website/rss/rss_odisha.xml"
ALL_INDIA_FEED = "https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml"
FEEDS: tuple[tuple[str, str, str], ...] = (
    ("odisha", "Odisha feed", ODISHA_FEED),
    ("india", "All-India feed", ALL_INDIA_FEED),
)
ALLOWED_HOSTS = frozenset({"sachet.ndma.gov.in"})
USER_AGENT = "AfterbellPrototype/0.1 (hackathon prototype; read-only)"
TIMEOUT_SECONDS = 20.0
MAX_DETAIL_FETCHES = 15  # CAP files read per poll
DETAIL_GAP_SECONDS = 0.5  # pause between CAP file requests
DETAIL_BUDGET_SECONDS = 120.0  # stop reading CAP files after this long in one poll
MAX_PAGE_BYTES = 2 * 1024 * 1024
MAX_CAP_BYTES = 512 * 1024
META_KEY = "sachet"
CAP_NAMESPACE_PREFIX = "urn:oasis:names:tc:emergency:cap:"
ODISHA_LIST_LIMIT = 20

_IDENTIFIER = re.compile(r"^\d{4,30}$")
_ETAG = re.compile(r'^(W/)?"[^"\x00-\x1f\x7f]{0,200}"$')
_SPACES = re.compile(r"\s+")
# The state's own name in Latin, Odia and Hindi script. Text is NFC-normalised before
# matching, which spells the Odia and Devanagari nukta letters as two code points.
_ODISHA_NAME = re.compile(
    "(?<![A-Za-z])(?:odisha|orissa)(?![A-Za-z])"
    "|ଓଡ଼ିଶା|ଓଡିଶା"  # Odia script
    "|ओडिशा|ओड़िशा|उड़ीसा",  # Hindi
    re.IGNORECASE,
)
_HEALTH_WORDS = ("poison", "liquor", "hooch", "methanol")

SessionFactory = Callable[[], Session]


class FeedError(Exception):
    """A fetch or parse problem with a short, safe description."""


@dataclass(frozen=True)
class FeedItem:
    identifier: str  # the numeric identifier in the CAP file link
    title: str  # in the issuing state's language
    link: str
    published_at: datetime  # naive UTC


@dataclass(frozen=True)
class CapDetail:
    sender: str | None
    status: str | None
    category: str | None
    event: str | None
    severity: str | None
    urgency: str | None
    headline_en: str | None
    area_desc: str | None
    expires_at: datetime | None
    districts: tuple[str, ...]
    names_odisha: bool  # the area text names the state


# ---- URLs ---------------------------------------------------------------------------


def allowed_url(url: str) -> bool:
    """True only for an https URL on an allowlisted host, with no credentials or odd port."""
    if not isinstance(url, str) or not url or len(url) > 2048 or "\\" in url:
        return False
    if any(ch.isspace() or ord(ch) < 32 or ord(ch) == 127 for ch in url):
        return False
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return False
    if parts.scheme != "https" or parts.username is not None or parts.password is not None:
        return False
    if port not in (None, 443):
        return False
    return (parts.hostname or "").lower() in ALLOWED_HOSTS


def identifier_from_link(link: str) -> str | None:
    try:
        values = parse_qs(urlsplit(link).query).get("identifier", [])
    except ValueError:
        return None
    if len(values) == 1 and _IDENTIFIER.match(values[0]):
        return values[0]
    return None


# ---- text helpers -------------------------------------------------------------------


def _clean(text: str | None, limit: int = 2000) -> str:
    if not text:
        return ""
    return _SPACES.sub(" ", text).strip()[:limit]


def districts_in(text: str | None) -> list[str]:
    """Odisha district names in free text (Latin or Odia script), in order of appearance."""
    if not text:
        return []
    found: dict[str, int] = {}
    for candidate in {text, unicodedata.normalize("NFC", text)}:
        for pattern, target, kind in gazetteer().patterns:
            if kind != "district":
                continue
            hit = pattern.search(candidate)
            if hit is None:
                continue
            name = normalise_district(target) or target
            if name not in found or hit.start() < found[name]:
                found[name] = hit.start()
    return sorted(found, key=lambda name: found[name])


def names_odisha_state(text: str | None) -> bool:
    return bool(text) and _ODISHA_NAME.search(unicodedata.normalize("NFC", text)) is not None


def mentions_odisha(text: str | None) -> bool:
    """Does a feed title name Odisha or an Odisha district? Used to pick which CAP files to read."""
    return names_odisha_state(text) or bool(districts_in(text))


def is_health_related(alert: OfficialAlert) -> bool:
    if (alert.category or "").strip().lower() == "health":
        return True
    texts = [t.lower() for t in (alert.event, alert.headline_en, alert.title) if t]
    return any(word in t for t in texts for word in _HEALTH_WORDS)


def _parse_feed_date(text: str | None) -> datetime | None:
    if not text:
        return None
    try:
        value = parsedate_to_datetime(text.strip())
    except (TypeError, ValueError, IndexError):
        return None
    return to_naive_utc(value) if value is not None else None


def _parse_cap_time(text: str | None) -> datetime | None:
    if not text:
        return None
    try:
        value = datetime.fromisoformat(text.strip())
    except ValueError:
        return None
    if value.tzinfo is None:
        return None  # CAP times always carry an offset; do not guess one
    return to_naive_utc(value)


# ---- feed page ----------------------------------------------------------------------


class _FeedPage(HTMLParser):
    """Collects (link, title, date text) from SACHET's HTML rendering of a feed.

    Each item is `<dd><a href=".../FetchXMLFile?identifier=...">title</a></dd>` followed by
    `<dt><span class="comments">Sat, 12 Dec 2026 11:59:13 GMT</span></dt>`.
    """

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[list] = []
        self._href: str | None = None
        self._title: list[str] = []
        self._in_date = False
        self._date: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if tag == "a":
            href = (values.get("href") or "").strip()
            if "identifier=" in href:
                self._href, self._title = href, []
        elif tag == "span" and "comments" in (values.get("class") or "").split():
            self._in_date, self._date = True, []

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._href is not None:
            self.rows.append([self._href, "".join(self._title), None])
            self._href = None
        elif tag == "span" and self._in_date:
            self._in_date = False
            # The date follows its item: give it to the latest item that has none yet.
            if self.rows and self.rows[-1][2] is None:
                self.rows[-1][2] = "".join(self._date)

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._title.append(data)
        if self._in_date:
            self._date.append(data)


def _rows_from_html(text: str) -> list[list]:
    parser = _FeedPage()
    parser.feed(text)
    parser.close()
    return parser.rows


def _rows_from_rss(content: bytes) -> list[list]:
    """Real RSS 2.0, in case the server starts sending it. Parsed with defusedxml only."""
    try:
        root = SafeET.fromstring(content, forbid_dtd=True)
    except DefusedXmlException as exc:
        raise FeedError("the feed contains a DTD or entity declaration") from exc
    except SafeET.ParseError as exc:
        raise FeedError("the feed is not well-formed XML") from exc
    rows = []
    for item in root.iter("item"):
        link = _clean(item.findtext("link")) or _clean(item.findtext("guid"))
        rows.append([link, item.findtext("title") or "", item.findtext("pubDate")])
    return rows


def _looks_like_rss(content: bytes) -> bool:
    head = content[:2048].lower()
    return b"<rss" in head and b"<html" not in head


def _decode(content: bytes, charset: str | None) -> str:
    encoding = "utf-8"
    if charset:
        try:
            encoding = codecs.lookup(charset).name
        except LookupError:
            encoding = "utf-8"
    return content.decode(encoding, errors="replace")


def parse_feed(content: bytes, page_url: str, charset: str | None = None) -> tuple[list[FeedItem], int]:
    """Items from a feed page (HTML rendering or RSS 2.0) and the number of items skipped.

    An item is skipped when its link is not an https link on an allowed host, has no
    numeric identifier, or has no readable date.
    """
    rows = _rows_from_rss(content) if _looks_like_rss(content) else _rows_from_html(_decode(content, charset))
    items: list[FeedItem] = []
    seen: set[str] = set()
    skipped = 0
    for href, title, date_text in rows:
        link = urljoin(page_url, href.strip()) if href else ""
        identifier = identifier_from_link(link) if allowed_url(link) else None
        published = _parse_feed_date(date_text)
        if identifier is None or published is None:
            skipped += 1
            continue
        if identifier in seen:
            continue
        seen.add(identifier)
        items.append(FeedItem(identifier, _clean(title, 1000) or "(untitled)", link, published))
    return items, skipped


# ---- CAP files ----------------------------------------------------------------------


def parse_cap(content: bytes) -> CapDetail:
    """The fields Afterbell shows from one CAP 1.2 file. Raises FeedError when it cannot be read."""
    try:
        root = SafeET.fromstring(content, forbid_dtd=True)
    except DefusedXmlException as exc:
        raise FeedError("the CAP file contains a DTD or entity declaration") from exc
    except SafeET.ParseError as exc:
        raise FeedError("the CAP file is not well-formed XML") from exc
    namespace, _, local = root.tag[1:].partition("}") if root.tag.startswith("{") else ("", "", root.tag)
    if local != "alert" or not namespace.startswith(CAP_NAMESPACE_PREFIX):
        raise FeedError("the file is not a CAP alert")

    def q(name: str) -> str:
        return f"{{{namespace}}}{name}"

    def text(element, name: str, limit: int = 2000) -> str | None:
        return _clean(element.findtext(q(name)), limit) or None

    infos = root.findall(q("info"))
    # CAP's default language is en-US; SACHET also uses en-IN, plus non-standard HI and OD.
    english = next((i for i in infos if (text(i, "language") or "en-US").lower().startswith("en")), None)
    primary = english if english is not None else (infos[0] if infos else None)

    def areas(blocks) -> list[str]:
        out: list[str] = []
        for info in blocks:
            for area in info.findall(q("area")):
                desc = text(area, "areaDesc", 1000)
                if desc and desc not in out:
                    out.append(desc)
        return out

    shown_areas = areas([primary]) if primary is not None else []
    all_areas = areas(infos)
    area_text = " ; ".join(all_areas)
    expires = text(primary, "expires") if primary is not None else None
    if expires is None:
        expires = next((text(i, "expires") for i in infos if text(i, "expires")), None)
    return CapDetail(
        sender=text(root, "sender", 200),
        status=text(root, "status", 40),
        category=text(primary, "category", 40) if primary is not None else None,
        event=text(primary, "event", 300) if primary is not None else None,
        severity=text(primary, "severity", 40) if primary is not None else None,
        urgency=text(primary, "urgency", 40) if primary is not None else None,
        headline_en=text(primary, "headline", 1000) if primary is not None else None,
        area_desc="; ".join(shown_areas or all_areas)[:2000] or None,
        expires_at=_parse_cap_time(expires),
        districts=tuple(districts_in(area_text)),
        names_odisha=names_odisha_state(area_text),
    )


def _apply_detail(row: OfficialAlert, detail: CapDetail) -> None:
    row.sender = detail.sender
    row.status = detail.status
    row.category = detail.category
    row.event = detail.event
    row.severity = detail.severity
    row.urgency = detail.urgency
    row.headline_en = detail.headline_en
    row.area_desc = detail.area_desc
    row.expires_at = detail.expires_at
    row.districts = list(detail.districts)
    # From the Odisha feed, or sent by an Odisha agency, or its area is in Odisha.
    row.is_odisha = (
        row.in_odisha_feed
        or "odisha" in (detail.sender or "").lower()
        or bool(detail.districts)
        or detail.names_odisha
    )
    row.detail_fetched = True


# ---- database -----------------------------------------------------------------------

_checked_engines: weakref.WeakSet[Engine] = weakref.WeakSet()
_schema_lock = threading.Lock()


def ensure_schema(engine: Engine) -> None:
    """Rebuild the official-alert table if a local database still has an older layout.

    The table only caches a public feed, so dropping an outdated copy loses nothing:
    the next poll fills it again. Checked once per engine.
    """
    if engine in _checked_engines:
        return
    with _schema_lock:
        if engine in _checked_engines:
            return
        table = OfficialAlert.__table__  # type: ignore[attr-defined]
        inspector = sa_inspect(engine)
        if inspector.has_table(table.name):
            have = {column["name"] for column in inspector.get_columns(table.name)}
            if not set(table.columns.keys()) <= have:
                log.warning("Rebuilding the cached official-alert table (older layout found).")
                table.drop(engine)
                table.create(engine)
        else:
            table.create(engine)
        _checked_engines.add(engine)


def _default_session() -> Session:
    return Session(get_engine())


def _store_items(session: Session, pages: dict[str, list[FeedItem]], now: datetime) -> None:
    on_odisha_page = {item.identifier for item in pages.get("odisha", [])}
    on_india_page = {item.identifier for item in pages.get("india", [])}
    items: dict[str, FeedItem] = {}
    for feed_items in pages.values():
        for item in feed_items:
            items.setdefault(item.identifier, item)
    if not items:
        return
    existing = {
        row.identifier: row
        for row in session.exec(select(OfficialAlert).where(OfficialAlert.identifier.in_(list(items)))).all()  # type: ignore[attr-defined]
    }
    for identifier, item in items.items():
        row = existing.get(identifier)
        if row is None:
            row = OfficialAlert(
                identifier=identifier, title=item.title, link=item.link, published_at=item.published_at, fetched_at=now
            )
        else:
            row.title, row.link, row.published_at, row.fetched_at = item.title, item.link, item.published_at, now
        if identifier in on_odisha_page:
            row.in_odisha_feed = True
        if identifier in on_india_page:
            row.in_india_feed = True
        if row.in_odisha_feed:
            row.is_odisha = True
        elif not row.detail_fetched:
            # Until its CAP file is read, a national item counts as Odisha when its title
            # names the state or a district. The CAP file then decides.
            row.is_odisha = mentions_odisha(row.title)
        session.add(row)
    session.flush()


def _detail_candidates(session: Session, now: datetime) -> list[tuple[str, str, str | None]]:
    """(identifier, link, etag to revalidate) for the CAP files to read this poll."""
    rows = session.exec(select(OfficialAlert).where(OfficialAlert.is_odisha == true())).all()
    unread = sorted((r for r in rows if not r.detail_fetched), key=lambda r: r.published_at, reverse=True)
    # Alerts still in force are re-checked with If-None-Match; expired ones are left alone.
    active = sorted(
        (r for r in rows if r.detail_fetched and r.expires_at is not None and r.expires_at > now),
        key=lambda r: r.published_at,
        reverse=True,
    )
    picked = [(r.identifier, r.link, None) for r in unread]
    picked += [(r.identifier, r.link, r.etag) for r in active]
    return picked[:MAX_DETAIL_FETCHES]


def _count(session: Session, *conditions) -> int:
    query = select(func.count()).select_from(OfficialAlert)
    for condition in conditions:
        query = query.where(condition)
    return int(session.exec(query).one())


def _newest_odisha(session: Session) -> datetime | None:
    return session.exec(
        select(func.max(OfficialAlert.published_at)).where(OfficialAlert.is_odisha == true())
    ).one()


def _label(state: str, now: datetime, last_ok: datetime | None, partial: bool) -> str:
    if state == "live":
        return f"Live: fetched {format_ist(now)}"
    failed = "the latest fetch was incomplete" if partial else "the latest fetch failed"
    if state == "cached":
        return f"Cached copy from {format_ist(last_ok)}; {failed}" if last_ok else f"Cached copy; {failed}"
    return "Not reached yet: the latest fetch failed"


def _write_meta(
    session: Session,
    *,
    now: datetime,
    pages: dict[str, list[FeedItem]],
    errors: list[str],
    skipped: int,
    details_read: int,
    details_unchanged: int,
    detail_errors: int,
) -> dict:
    row = session.get(Meta, META_KEY)
    previous = dict(row.value) if row is not None else {}
    ok = not errors
    stored = _count(session)
    state = "live" if ok else ("cached" if stored else "off")
    last_ok_text = iso_z(now) if ok else previous.get("last_ok_at")
    last_ok = _parse_iso(last_ok_text)
    india = pages.get("india")
    newest = _newest_odisha(session)
    value = {
        "state": state,
        "label": _label(state, now, last_ok, partial=bool(pages)),
        "fetched_at": iso_z(now),
        "last_ok_at": last_ok_text,
        "all_india_items": len(india) if india is not None else previous.get("all_india_items", 0),
        "all_india_oldest_at": iso_z(min(i.published_at for i in india)) if india else previous.get("all_india_oldest_at"),
        "all_india_newest_at": iso_z(max(i.published_at for i in india)) if india else previous.get("all_india_newest_at"),
        "odisha_items": _count(session, OfficialAlert.is_odisha == true()),
        "newest_odisha_at": iso_z(newest) if newest else None,
        "error": "; ".join(errors)[:300] or None,
        "cap_files_read": details_read,
        "cap_files_unchanged": details_unchanged,
        "cap_file_errors": detail_errors,
        "links_skipped": skipped,
    }
    if row is None:
        row = Meta(key=META_KEY, value=value, updated_at=now)
    else:
        row.value, row.updated_at = value, now
    session.add(row)
    return value


# ---- fetching -----------------------------------------------------------------------


def _client(transport: httpx.AsyncBaseTransport | None = None) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        timeout=httpx.Timeout(TIMEOUT_SECONDS),
        follow_redirects=False,
        headers={"User-Agent": USER_AGENT, "Accept": "text/html, application/rss+xml, application/xml;q=0.9, */*;q=0.5"},
        transport=transport,
    )


async def _fetch(
    client: httpx.AsyncClient, url: str, *, limit: int, etag: str | None = None
) -> tuple[int, bytes, httpx.Headers, str | None]:
    """(status, body, headers, charset). The body is read only for a 200, up to `limit` bytes."""
    if not allowed_url(url):
        raise FeedError("a link outside the allowlist was not fetched")
    headers = {"If-None-Match": etag} if etag and _ETAG.match(etag) else {}
    async with client.stream("GET", url, headers=headers) as response:
        if response.status_code != 200:
            return response.status_code, b"", response.headers, None
        declared = response.headers.get("content-length", "")
        if declared.isdigit() and int(declared) > limit:
            raise FeedError("the response is too large")
        chunks: list[bytes] = []
        size = 0
        async for chunk in response.aiter_bytes():
            size += len(chunk)
            if size > limit:
                raise FeedError("the response is too large")
            chunks.append(chunk)
        return 200, b"".join(chunks), response.headers, response.charset_encoding


def _short_error(exc: BaseException) -> str:
    if isinstance(exc, FeedError):
        return str(exc)
    if isinstance(exc, httpx.TimeoutException):
        return "timed out"
    if isinstance(exc, httpx.HTTPError):
        return f"network error ({type(exc).__name__})"
    return "could not be read"


async def poll_once(
    session_factory: SessionFactory | None = None,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    now: datetime | None = None,
    detail_gap: float = DETAIL_GAP_SECONDS,
) -> dict:
    """Fetch both feed pages, read the CAP files of Odisha items, store everything.

    Returns the status row written to `Meta` under the key `sachet`. Network and parse
    failures are recorded in that row rather than raised.
    """
    factory = session_factory or _default_session
    now = now or utcnow()
    pages: dict[str, list[FeedItem]] = {}
    errors: list[str] = []
    skipped = 0
    details: dict[str, tuple[CapDetail, str | None]] = {}
    unchanged = detail_errors = 0

    async with _client(transport) as client:
        for key, label, url in FEEDS:
            try:
                status, body, _headers, charset = await _fetch(client, url, limit=MAX_PAGE_BYTES)
                if status != 200:
                    raise FeedError(f"HTTP {status}")
                items, dropped = parse_feed(body, url, charset)
                if not items:
                    raise FeedError("no items found on the page")
                pages[key] = items
                skipped += dropped
            except Exception as exc:  # noqa: BLE001  (recorded in the status row, never raised)
                errors.append(f"{label}: {_short_error(exc)}")
                log.warning("SACHET %s: %s", label, _short_error(exc))

        with factory() as session:
            ensure_schema(session.get_bind())  # type: ignore[arg-type]
            _store_items(session, pages, now)
            # When neither page could be fetched the host is probably down: read no CAP files.
            candidates = _detail_candidates(session, now) if pages else []
            session.commit()

        deadline = asyncio.get_running_loop().time() + DETAIL_BUDGET_SECONDS
        for index, (identifier, link, etag) in enumerate(candidates):
            if asyncio.get_running_loop().time() > deadline:
                break
            if index and detail_gap > 0:
                await asyncio.sleep(detail_gap)
            try:
                status, body, headers, _charset = await _fetch(client, link, limit=MAX_CAP_BYTES, etag=etag)
                if status == 304 and etag:
                    unchanged += 1
                    continue
                if status != 200:
                    raise FeedError(f"HTTP {status}")
                new_etag = headers.get("etag")
                details[identifier] = (parse_cap(body), new_etag if new_etag and _ETAG.match(new_etag) else None)
            except Exception as exc:  # noqa: BLE001  (one bad file must not stop the poll)
                detail_errors += 1
                log.warning("SACHET CAP file %s: %s", identifier, _short_error(exc))

    with factory() as session:
        if details:
            rows = session.exec(
                select(OfficialAlert).where(OfficialAlert.identifier.in_(list(details)))  # type: ignore[attr-defined]
            ).all()
            for row in rows:
                detail, etag = details[row.identifier]
                _apply_detail(row, detail)
                row.etag = etag
                session.add(row)
            session.flush()
        meta = _write_meta(
            session,
            now=now,
            pages=pages,
            errors=errors,
            skipped=skipped,
            details_read=len(details),
            details_unchanged=unchanged,
            detail_errors=detail_errors,
        )
        session.commit()
    return meta


async def poll_forever() -> None:
    """Poll at once, then every `SACHET_POLL_SECONDS`. Never raises (except on shutdown)."""
    interval = get_settings().sachet_poll_seconds
    while True:
        try:
            await poll_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("SACHET poll failed; trying again in %s s", interval)
        await asyncio.sleep(interval)


# ---- public payload -----------------------------------------------------------------


def _day(value: datetime) -> str:
    local = ist_date(value)
    return f"{local.day} {local:%b %Y}"


def _day_range(first: datetime, last: datetime) -> str:
    a, b = ist_date(first), ist_date(last)
    if a == b:
        return _day(first)
    if a.year == b.year:
        return f"{a.day} {a:%b} to {b.day} {b:%b %Y}"
    return f"{_day(first)} to {_day(last)}"


def _alert_payload(row: OfficialAlert, now: datetime) -> dict:
    return {
        "identifier": row.identifier,
        "title": row.title,
        "headline_en": row.headline_en,
        "event": row.event,
        "category": row.category,
        "severity": row.severity,
        "urgency": row.urgency,
        "status": row.status,
        "sender": row.sender,
        "area_desc": row.area_desc,
        "districts": row.districts,
        "published_at": iso_z(row.published_at),
        "expires_at": iso_z(row.expires_at) if row.expires_at else None,
        "active": (row.expires_at > now) if row.expires_at else None,
        "detail_fetched": row.detail_fetched,
        "link": row.link,
    }


def _parse_iso(text: str | None) -> datetime | None:
    if not text:
        return None
    try:
        return to_naive_utc(datetime.fromisoformat(text))
    except ValueError:
        return None


def _note(
    *,
    newest_odisha: datetime | None,
    india_items: int,
    india_oldest: datetime | None,
    india_newest: datetime | None,
    today_count: int,
    health_count: int,
    read_count: int,
    fetched: bool,
) -> str:
    """Sentences built only from the stored data."""
    if not fetched:
        return "Nothing has been fetched from the official feed yet."
    parts = []
    if newest_odisha is not None:
        parts.append(f"The newest Odisha alert in the feed is dated {_day(newest_odisha)}.")
    else:
        parts.append("No Odisha alert is stored.")
    if india_items:
        span = f", published {_day_range(india_oldest, india_newest)}" if india_oldest and india_newest else ""
        parts.append(
            f"The all-India feed page holds {india_items} items{span}; "
            f"{today_count} stored items were published today (IST)."
        )
    if health_count:
        noun, verb = ("alert is", "mentions") if health_count == 1 else ("alerts are", "mention")
        parts.append(
            f"{health_count} stored {noun} in the CAP Health category or {verb} poison, liquor, hooch or methanol."
        )
    elif read_count == 1:
        parts.append(
            "The one alert whose CAP file was read is not in the Health category "
            "and does not mention poison, liquor, hooch or methanol in English."
        )
    elif read_count:
        parts.append(
            f"None of the {read_count} alerts whose CAP files were read is in the Health category "
            "or mentions poison, liquor, hooch or methanol in English."
        )
    return " ".join(parts)


def public_payload(session: Session, now: datetime) -> dict:
    """What `GET /api/v1/official-alerts` returns. Everything here is real feed data."""
    ensure_schema(session.get_bind())  # type: ignore[arg-type]
    row = session.get(Meta, META_KEY)
    meta = dict(row.value) if row is not None else {}
    if meta:
        state, label = meta.get("state", "off"), meta.get("label", "")
    else:
        state = "off"
        label = "Polling is off on this server" if not get_settings().sachet_enabled else "Not fetched yet"

    odisha_rows = session.exec(
        select(OfficialAlert)
        .where(OfficialAlert.is_odisha == true())
        .order_by(OfficialAlert.published_at.desc(), OfficialAlert.id.desc())  # type: ignore[attr-defined]
        .limit(ODISHA_LIST_LIMIT)
    ).all()
    latest_india = session.exec(
        select(OfficialAlert)
        .where(OfficialAlert.in_india_feed == true())
        .order_by(OfficialAlert.published_at.desc(), OfficialAlert.id.desc())  # type: ignore[attr-defined]
        .limit(5)
    ).all()
    today = ist_date(now)
    day_start = from_ist(today.year, today.month, today.day)
    today_count = _count(
        session,
        OfficialAlert.in_india_feed == true(),
        OfficialAlert.published_at >= day_start,
        OfficialAlert.published_at < day_start + timedelta(days=1),
    )
    odisha_today = _count(
        session,
        OfficialAlert.in_india_feed == true(),
        OfficialAlert.is_odisha == true(),
        OfficialAlert.published_at >= day_start,
        OfficialAlert.published_at < day_start + timedelta(days=1),
    )
    health_conditions = [func.lower(OfficialAlert.category) == "health"]
    for column in (OfficialAlert.event, OfficialAlert.headline_en, OfficialAlert.title):
        health_conditions += [column.ilike(f"%{word}%") for word in _HEALTH_WORDS]  # type: ignore[union-attr]
    health_count = _count(session, or_(*health_conditions))
    read_count = _count(session, OfficialAlert.detail_fetched == true())
    newest = _newest_odisha(session)
    india_items = int(meta.get("all_india_items") or 0)

    return {
        "state": state,
        "label": label,
        "fetched_at": meta.get("fetched_at"),
        "last_ok_at": meta.get("last_ok_at"),
        "error": meta.get("error"),
        "is_real": True,
        "source": {"name": SOURCE_NAME, "odisha_feed": ODISHA_FEED, "all_india_feed": ALL_INDIA_FEED},
        "odisha": [_alert_payload(r, now) for r in odisha_rows],
        "odisha_total": _count(session, OfficialAlert.is_odisha == true()),
        "newest_odisha_at": iso_z(newest) if newest else None,
        "all_india": {
            "items": india_items,
            "published_today_ist": today_count,
            "about_odisha_today": odisha_today,
            "oldest_at": meta.get("all_india_oldest_at"),
            "newest_at": meta.get("all_india_newest_at"),
            "latest": [
                {
                    "identifier": r.identifier,
                    "title": r.title,
                    "published_at": iso_z(r.published_at),
                    "is_odisha": r.is_odisha,
                    "link": r.link,
                }
                for r in latest_india
            ],
        },
        "health_alerts_in_feed": health_count,
        "note": _note(
            newest_odisha=newest,
            india_items=india_items,
            india_oldest=_parse_iso(meta.get("all_india_oldest_at")),
            india_newest=_parse_iso(meta.get("all_india_newest_at")),
            today_count=today_count,
            health_count=health_count,
            read_count=read_count,
            fetched=bool(meta) and _count(session) > 0,
        ),
    }
