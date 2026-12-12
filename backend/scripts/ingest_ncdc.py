#!/usr/bin/env python3
"""Download and parse the NCDC / IDSP weekly outbreak report PDFs into JSONL.

Source: the weekly outbreak reports published by India's National Centre for
Disease Control (Integrated Disease Surveillance Programme), listed at
https://ncdc.mohfw.gov.in/includes/WeeklyOutbreaks.php

Run from the repo root:

    python backend/scripts/ingest_ncdc.py --years 2024 2025 2026
    python backend/scripts/ingest_ncdc.py --years 2026 --limit 3
    python backend/scripts/ingest_ncdc.py --years 2024 2025 2026 --offline

Every downloaded file (the index page and each PDF) is cached under
backend/scripts/_cache/ncdc/ and never downloaded again. The cached index is
reused unless --refresh-index is given; --download-only fills the cache and
stops. Requests go one per second with a generic User-Agent, to the NCDC host
only. With the same cache the JSONL output is byte-identical between runs.

Cleaning choices (see ingest_report.json for what each run did):
  * state, district and disease are kept as printed; only line wraps are joined.
  * narrative lines join with a space; a line ending in a hyphenated word part
    ("Sub-" / "District") joins without one.
  * ids printed with a typo ("0R/BHA/2025/26/1164", "JH/SAR/2025/1245") are kept
    as printed; their year and week come from the file, and state_code is null
    unless the first segment is two letters.
  * rows in the "outbreaks of previous weeks reported late" and follow-up
    sections get late_report = true; those sections have no reporting date.
  * a repeated outbreak_id keeps its first occurrence (files in week order).

Outputs:
    backend/app/data/ncdc/outbreaks.jsonl      one outbreak row per line
    backend/app/data/ncdc/ingest_report.json   counts, failures, drops, notes
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
import time
from collections import Counter
from pathlib import Path
from urllib.parse import urljoin, urlparse

REPO_ROOT = Path(__file__).resolve().parents[2]
CACHE_DIR = REPO_ROOT / "backend" / "scripts" / "_cache" / "ncdc"
OUT_DIR = REPO_ROOT / "backend" / "app" / "data" / "ncdc"
OUT_JSONL = OUT_DIR / "outbreaks.jsonl"
OUT_REPORT = OUT_DIR / "ingest_report.json"

INDEX_URL = "https://ncdc.mohfw.gov.in/includes/WeeklyOutbreaks.php"
ALLOWED_HOSTS = {"ncdc.mohfw.gov.in"}
USER_AGENT = "Mozilla/5.0 (compatible; research-client)"
MIN_REQUEST_INTERVAL_S = 1.0
MAX_RETRIES = 2  # retries after the first attempt

PDF_LINK_RE = re.compile(
    r"""href\s*=\s*["']([^"']*/uploads/weekly_outbreaks/(\d{4})/week(\d{1,2})_\d+\.pdf)["']""",
    re.IGNORECASE,
)


def log(msg: str) -> None:
    """Print ASCII-only progress so the Windows console never chokes."""
    print(msg.encode("ascii", "replace").decode("ascii"), flush=True)


# --------------------------------------------------------------------------
# Download (polite, cached)
# --------------------------------------------------------------------------


class PoliteFetcher:
    """At most one request per second, a generic User-Agent, allowlisted hosts."""

    def __init__(self) -> None:
        import httpx  # imported lazily so --offline needs no HTTP library

        self._client = httpx.Client(
            headers={"User-Agent": USER_AGENT},
            timeout=httpx.Timeout(90.0, connect=20.0),
            follow_redirects=False,
        )
        self._last_request = 0.0

    def get(self, url: str) -> bytes:
        host = urlparse(url).hostname or ""
        if urlparse(url).scheme != "https" or host not in ALLOWED_HOSTS:
            raise ValueError(f"host not allowed: {url}")
        wait = MIN_REQUEST_INTERVAL_S - (time.monotonic() - self._last_request)
        if wait > 0:
            time.sleep(wait)
        try:
            resp = self._client.get(url)
        finally:
            self._last_request = time.monotonic()
        if resp.status_code != 200:
            raise RuntimeError(f"HTTP {resp.status_code}")
        return resp.content

    def close(self) -> None:
        self._client.close()


def _write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(data)
    tmp.replace(path)


def fetch_index(fetcher: PoliteFetcher | None, refresh: bool) -> str:
    cached = CACHE_DIR / "index.html"
    if cached.exists() and not refresh:
        log(f"index: using cached copy {cached.relative_to(REPO_ROOT)} (pass --refresh-index for a fresh listing)")
        return cached.read_text(encoding="utf-8", errors="replace")
    if fetcher is None:
        raise SystemExit("offline mode and no cached index at " + str(cached))
    last_err: Exception | None = None
    for _attempt in range(1 + MAX_RETRIES):
        try:
            data = fetcher.get(INDEX_URL)
            _write_atomic(cached, data)
            return data.decode("utf-8", errors="replace")
        except Exception as exc:  # noqa: BLE001 - network errors of any kind
            last_err = exc
    raise SystemExit(f"could not fetch the index: {last_err}")


def collect_pdf_links(index_html: str, years: list[int]) -> list[dict]:
    """PDF links from the index page, one per (year, week), in year/week order."""
    seen: dict[tuple[int, int], dict] = {}
    for m in PDF_LINK_RE.finditer(index_html):
        href, year, week = m.group(1), int(m.group(2)), int(m.group(3))
        if year not in years:
            continue
        url = urljoin(INDEX_URL, href)
        if (urlparse(url).hostname or "") not in ALLOWED_HOSTS:
            continue
        key = (year, week)
        if key not in seen:  # first link wins if the index lists a week twice
            seen[key] = {"year": year, "week": week, "url": url}
    return [seen[k] for k in sorted(seen)]


def cache_path_for(url: str) -> Path:
    parts = urlparse(url).path.split("/")
    return CACHE_DIR / parts[-2] / parts[-1]


def ensure_pdf(link: dict, fetcher: PoliteFetcher | None) -> tuple[Path | None, str | None]:
    """Return (path, None) when the PDF is cached or downloaded, else (None, error)."""
    path = cache_path_for(link["url"])
    if path.exists() and path.stat().st_size > 0:
        return path, None
    if fetcher is None:
        return None, "not in cache (offline)"
    last_err = "unknown error"
    for _attempt in range(1 + MAX_RETRIES):
        try:
            data = fetcher.get(link["url"])
            if not data.startswith(b"%PDF"):
                raise RuntimeError("response is not a PDF")
            _write_atomic(path, data)
            return path, None
        except Exception as exc:  # noqa: BLE001
            last_err = f"{type(exc).__name__}: {exc}"
    return None, last_err


# --------------------------------------------------------------------------
# PDF parsing
#
# The reports are ruled tables. pdfplumber's table finder supplies the
# geometry only: the header row gives each column's x-range, and the cells
# that hold an outbreak id give each record's vertical band. Every character
# is then assigned to (record, column) by its centre, and the text of each
# cell is rebuilt from those characters. This copes with the three layouts
# seen in 2024-2026:
#   * top-aligned cells, narrative drawn as one cell per line (2025-2026);
#   * vertically centred cells, so narrative lines sit above the id line
#     in the text stream (most of 2024);
#   * cell borders drawn as thin filled strips, with the id cell covering
#     only the middle of the record (a few 2024 weeks).
# Text that sits above the first record on a page continues the last record
# of the previous page (rows break across pages). Pages where ids are found
# outside any detected table fall back to splitting the page on id lines.
# --------------------------------------------------------------------------

FIELDS = (
    "outbreak_id",
    "state",
    "district",
    "disease",
    "cases",
    "deaths",
    "start_date",
    "report_date",
    "status",
    "narrative",
)
ID_RE = re.compile(r"([A-Z]{2})/([A-Z0-9]{2,6})/(20\d{2})/(\d{1,2})/(\d{1,6})")
# Ids as printed are sometimes malformed ("0R/BHA/2025/26/1164", "JH/SAR/2025/1245",
# "MP/RAI2025/34/1569", "2445120252000013-O"). Text in the id column that looks
# like one of these is kept as the row's id; year and week then come from the file.
LOOSE_ID_RE = re.compile(r"[A-Z0-9]{1,4}/[A-Z0-9/-]*\d{2,}[A-Z0-9/-]*|\d{8,}-?[A-Z]{0,2}")
# Section heading, e.g. "DISEASE OUTBREAKS OF PREVIOUS WEEKS REPORTED LATE" or
# "... PREVIOUS WEEKS reported from LATE". Upper case only, so narratives never match.
LATE_RE = re.compile(r"OUTBREAKS\s+OF\s+PREVIOUS\s+WEEKS|REPORTED\s+LATE")
DATA_FIELDS = ("cases", "deaths", "start_date", "report_date")
# Footer pieces, matched on the words of one line: "15 | Page" (also "15 | Pa ge"),
# "File No. ..." to the end of the line, and the e-office stamp "4746325/2026/O/O IDSP-NCDC".
PAGE_NO_RE = re.compile(r"\d+\s*\|\s*P\s*a\s*g\s*e")
STAMP_RE = re.compile(r"\d{5,}/20\d\d/\S+\s+IDSP\S*")


def _char_key(ch: dict) -> tuple:
    return (round(ch["x0"], 2), round(ch["top"], 2), ch["text"])


def _footer_words(line: list[dict]) -> list[dict]:
    """Words of a text line that belong to a page footer or stamp."""
    hits: list[dict] = []
    texts = [w["text"] for w in line]
    for i in range(len(line)):
        for j in range(i + 1, min(i + 5, len(line)) + 1):
            if PAGE_NO_RE.fullmatch(" ".join(texts[i:j])) or STAMP_RE.fullmatch(" ".join(texts[i:j])):
                hits.extend(line[i:j])
    for i, t in enumerate(texts):
        if t == "File" and i + 1 < len(texts) and texts[i + 1].startswith("No"):
            hits.extend(line[i:])
            break
    return hits


def classify_header(text: str) -> str | None:
    t = " ".join(text.lower().split())
    if not t:
        return None
    if "unique" in t or re.search(r"\bid\b", t):
        return "outbreak_id"
    if "state" in t:
        return "state"
    if "district" in t:
        return "district"
    if "disease" in t or "illness" in t:
        return "disease"
    if "death" in t:
        return "deaths"
    if "case" in t:
        return "cases"
    if "start" in t or "onset" in t:
        return "start_date"
    if "report" in t:
        return "report_date"
    if "status" in t:
        return "status"
    if "comment" in t or "action" in t:
        return "narrative"
    return None


def _cy(obj: dict) -> float:
    return (obj["top"] + obj["bottom"]) / 2


def _cx(obj: dict) -> float:
    return (obj["x0"] + obj["x1"]) / 2


def _inside(obj: dict, bbox: tuple) -> bool:
    x0, top, x1, bottom = bbox
    return x0 <= _cx(obj) <= x1 and top <= _cy(obj) <= bottom


def _contains(outer: tuple, inner: tuple, tol: float = 1.0) -> bool:
    return (
        outer[0] - tol <= inner[0]
        and outer[1] - tol <= inner[1]
        and inner[2] <= outer[2] + tol
        and inner[3] <= outer[3] + tol
        and (outer[2] - outer[0]) * (outer[3] - outer[1]) > (inner[2] - inner[0]) * (inner[3] - inner[1])
    )


def field_for_x(x: float, partition: list[tuple[float, float, str]]) -> str:
    """Column for an x position: the narrowest range containing it, else the nearest."""
    containing = [p for p in partition if p[0] <= x <= p[1]]
    if containing:
        return min(containing, key=lambda p: p[1] - p[0])[2]
    return min(partition, key=lambda p: min(abs(x - p[0]), abs(x - p[1])))[2]


def _group_lines(words: list[dict], tol: float = 3.0) -> list[list[dict]]:
    lines: list[list[dict]] = []
    for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
        if lines and abs(w["top"] - lines[-1][0]["top"]) <= tol:
            lines[-1].append(w)
        else:
            lines.append([w])
    return [sorted(line, key=lambda w: w["x0"]) for line in lines]


def find_headers(table, words: list[dict]) -> list[tuple[list, tuple[float, float]]]:
    """Column partition and vertical band of each header row in a table, top to bottom."""
    anchors = sorted(
        (w for w in words if _inside(w, table.bbox) and w["text"].lower().startswith("unique")),
        key=lambda w: w["top"],
    )
    headers: list[tuple[list, tuple[float, float]]] = []
    for anchor in anchors:
        ucy = _cy(anchor)
        if headers and headers[-1][1][0] <= ucy <= headers[-1][1][1]:
            continue
        row_cells = [c for c in table.cells if c[1] - 0.5 <= ucy <= c[3] + 0.5]
        if not row_cells:
            continue
        band = (min(c[1] for c in row_cells), max(c[3] for c in row_cells))
        hdr_words = [w for w in words if _inside(w, table.bbox) and band[0] <= _cy(w) <= band[1]]
        partition = []
        for c in sorted(row_cells, key=lambda c: c[0]):
            text = " ".join(w["text"] for w in hdr_words if c[0] <= _cx(w) <= c[2])
            field = classify_header(text)
            if field:
                partition.append((c[0], c[2], field))
        found = {p[2] for p in partition}
        if "outbreak_id" in found and "disease" in found:
            headers.append((partition, band))
    return headers


def _data_row_columns(cells: list[tuple], cy: float, min_width: float = 10.0) -> list[tuple]:
    """Cells crossing a data line, without narrow spacer cells and nested duplicates."""
    row = {tuple(round(v, 1) for v in c) for c in cells if c[1] - 0.5 <= cy <= c[3] + 0.5}
    row = [c for c in row if c[2] - c[0] >= min_width]
    row = [c for c in row if not any(o != c and _contains(o, c) for o in row)]
    return sorted(row, key=lambda c: c[0])


def repair_partition(partition, cells, words, bbox, hband) -> tuple[list, str | None]:
    """Check header labels against the first data row; fix a mislabelled header.

    Seen in 2026 week 33: the header lacks "Date of Reporting" and labels the
    narrative column "Unique ID." while the data rows have all ten columns.
    When the labels repeat a field, or lack the reporting date while the data
    row holds two dates, the data row's columns are taken in the standard order.
    """
    fields = [p[2] for p in partition]
    id_ranges = sorted(p for p in partition if p[2] == "outbreak_id")
    sub = (id_ranges[0][0], hband[1], id_ranges[0][1], bbox[3])
    ids = find_ids(words, [(sub[0], sub[2], "outbreak_id")], sub)
    if not ids:
        return partition, None
    cols = _data_row_columns(cells, ids[0]["cy"])
    n_dates = sum(
        1
        for c in cols
        if re.fullmatch(
            r"\d{1,2}[-./]\d{1,2}[-./]\d{2,4}",
            "".join(w["text"] for w in words if c[0] <= _cx(w) <= c[2] and c[1] <= _cy(w) <= c[3]),
        )
    )
    duplicate = len(fields) != len(set(fields))
    missing_report = "report_date" not in fields and n_dates >= 2
    if not duplicate and not missing_report:
        return partition, None
    if len(cols) == len(FIELDS) and n_dates == 2:
        order = list(FIELDS)
    elif len(cols) == len(FIELDS) - 1 and n_dates == 1:
        order = [f for f in FIELDS if f != "report_date"]
    else:
        return partition, f"header labels {fields} do not match {len(cols)} data columns ({n_dates} dates); header kept"
    fixed = [(c[0], c[2], f) for c, f in zip(cols, order)]
    return fixed, f"header labels {fields} do not match the data columns; took {len(cols)} columns in standard order"


def find_header_from_words(words: list[dict], page_width: float):
    """Header partition from word positions alone (fallback pages without a table)."""
    anchors = [w for w in words if w["text"].lower().startswith("unique")]
    if not anchors:
        return None
    a = min(anchors, key=lambda w: w["top"])
    band = (a["top"] - 14, a["bottom"] + 14)
    hdr = sorted((w for w in words if band[0] <= _cy(w) <= band[1]), key=lambda w: w["x0"])
    # cluster header words into labels by horizontal gaps
    clusters: list[list[dict]] = []
    for w in hdr:
        if clusters and w["x0"] - max(x["x1"] for x in clusters[-1]) < 6:
            clusters[-1].append(w)
        else:
            clusters.append([w])
    labels = []
    for cl in clusters:
        field = classify_header(" ".join(w["text"] for w in sorted(cl, key=lambda w: (w["top"], w["x0"]))))
        if field:
            labels.append([min(w["x0"] for w in cl), max(w["x1"] for w in cl), field])
    if len(labels) < 5:
        return None
    partition = []
    for i, (x0, x1, field) in enumerate(labels):
        left = 0.0 if i == 0 else (labels[i - 1][1] + x0) / 2
        right = page_width if i == len(labels) - 1 else (x1 + labels[i + 1][0]) / 2
        partition.append((left, right, field))
    return partition, (band[0], max(w["bottom"] for w in hdr))


def find_ids(words: list[dict], partition, region: tuple) -> list[dict]:
    """Outbreak ids in the id column of a region: [{'id', 'top', 'bottom', 'cy'}]."""
    id_words = [
        w
        for w in words
        if _inside(w, region) and field_for_x(_cx(w), partition) == "outbreak_id"
    ]
    lines = _group_lines(id_words)
    found = []
    used = set()
    for i, line in enumerate(lines):
        if i in used:
            continue
        text = re.sub(r"\s+", "", "".join(w["text"] for w in line)).upper()
        top, bottom = min(w["top"] for w in line), max(w["bottom"] for w in line)
        # An id may wrap inside a narrow cell: "AS/DAR/2025/23/9" + "59",
        # "MH/ESAGRN/2024/28/" + "1507". Join short follow-on lines of digits,
        # capitals and slashes that do not hold an id of their own.
        j = i + 1
        while j < len(lines) and lines[j][0]["top"] - bottom < 8:
            nxt = re.sub(r"\s+", "", "".join(w["text"] for w in lines[j])).upper()
            if not re.fullmatch(r"[A-Z0-9/]{1,12}", nxt) or ID_RE.search(nxt):
                break
            m0 = ID_RE.search(text)
            if m0 and m0.end() < len(text):
                break  # the id ends before the line does; nothing wraps
            text += nxt
            bottom = max(w["bottom"] for w in lines[j])
            used.add(j)
            j += 1
        m = ID_RE.search(text) or LOOSE_ID_RE.fullmatch(text)
        if m:
            cx = (min(w["x0"] for w in line) + max(w["x1"] for w in line)) / 2
            found.append({"id": m.group(0), "top": top, "bottom": bottom, "cy": (top + bottom) / 2, "cx": cx})
    return found


def record_bands(ids: list[dict], cells: list[tuple]) -> list[tuple[float, float]]:
    """Vertical band of each record: every cell crossing the id's line that holds no other id."""
    bands = []
    for k, rec in enumerate(ids):
        cy = rec["cy"]
        others = [r["cy"] for j, r in enumerate(ids) if j != k]
        top, bottom = rec["top"] - 1, rec["bottom"] + 1
        for c in cells:
            if c[1] - 0.5 <= cy <= c[3] + 0.5 and not any(c[1] <= o <= c[3] for o in others):
                top, bottom = min(top, c[1]), max(bottom, c[3])
        bands.append((top, bottom))
    return bands


def _value_like(text: str, field: str) -> bool:
    compact = re.sub(r"\s+", "", text)
    if field in ("cases", "deaths"):
        return bool(re.fullmatch(r"\d[\d,]*", compact))
    return bool(re.search(r"\d{1,2}[-./]\d{1,2}[-./]\d{2,4}", compact))


def chars_text(chars: list[dict]) -> str:
    from pdfplumber.utils import extract_text

    return extract_text(chars, x_tolerance=3, y_tolerance=3).strip()


def parse_pdf(path: str, year: int, week: int, url: str) -> dict:
    """Parse one weekly report into raw records (field text kept line by line)."""
    import logging

    import pdfplumber

    logging.getLogger("pdfminer").setLevel(logging.ERROR)

    records: list[dict] = []
    drops: Counter = Counter()
    notes: list[str] = []
    fallback_pages: list[int] = []
    partition = None
    late = False

    with pdfplumber.open(path) as pdf:
        for pno, page in enumerate(pdf.pages, 1):
            words = page.extract_words(x_tolerance=3, y_tolerance=3, return_chars=True)
            chars = page.chars
            # Text that is never cell content: the "reported late" heading, page
            # numbers ("15 | Page", or a bare number at the foot of the page),
            # "File No. ..." footers and the e-office stamp. Their characters are
            # skipped one by one, so cell text on the same line survives.
            late_top = None
            skip_chars: set[tuple] = set()
            for line in _group_lines(words):
                text = " ".join(w["text"] for w in line)
                if LATE_RE.search(text):
                    if not late and late_top is None:
                        late_top = min(w["top"] for w in line)
                    hit = line
                elif text.strip() == str(pno) and line[0]["top"] > 0.88 * page.height:
                    hit = line
                else:
                    hit = _footer_words(line)
                for w in hit:
                    skip_chars.update(_char_key(c) for c in w["chars"])

            # Regions to read, in page order: (bbox, cells, header band, partition).
            # Within a table, everything above a header row is a title and is skipped;
            # a second header row in the same table starts a new region.
            regions = []
            tables = page.find_tables()
            # Small tables nested inside a bigger one are text-background boxes
            # around single cells; reading them would duplicate records.
            tables = [
                t
                for t in tables
                if not any(o is not t and _contains(o.bbox, t.bbox) for o in tables)
            ]
            # A row is sometimes drawn as side-by-side tables (id..cases, deaths..status,
            # narrative), so a region spans the whole column range and record bands
            # use the cells of every table on the page.
            page_cells = [c for t in tables for c in t.cells]

            def _wide(box: tuple, part: list) -> tuple:
                return (min(box[0], part[0][0]), box[1], max(box[2], max(p[1] for p in part)), box[3])

            for t in sorted(tables, key=lambda t: t.bbox[1]):
                headers = find_headers(t, words)
                if not headers:
                    if partition is not None and find_ids(words, partition, t.bbox):
                        regions.append((_wide(t.bbox, partition), page_cells, None, partition))
                    continue
                # Rows above a header in the same table (the last rows of the main
                # section above the "reported late" header) keep the earlier layout.
                above = (t.bbox[0], t.bbox[1], t.bbox[2], headers[0][1][0])
                if partition is not None and above[3] - above[1] > 2 and find_ids(words, partition, above):
                    regions.append((_wide(above, partition), page_cells, None, partition))
                for i, (part, band) in enumerate(headers):
                    bottom = headers[i + 1][1][0] if i + 1 < len(headers) else t.bbox[3]
                    sub = (t.bbox[0], band[0], t.bbox[2], bottom)
                    part, note = repair_partition(part, t.cells, words, sub, band)
                    if note:
                        notes.append(f"page {pno}: {note}")
                    partition = part
                    regions.append((_wide(sub, part), page_cells, band, part))

            if partition is None:
                hdr = find_header_from_words(words, page.width)
                if hdr:
                    partition = hdr[0]
            if partition is None:
                continue

            # Ids outside every table region mean table detection failed on this page.
            all_ids = find_ids(words, partition, (0, 0, page.width, page.height))
            covered = [
                r for r in all_ids if any(b[0] <= r["cx"] <= b[2] and b[1] <= r["cy"] <= b[3] for b, *_ in regions)
            ]
            if len(covered) < len(all_ids):
                hdr = find_header_from_words(words, page.width)
                if hdr:
                    partition = hdr[0]
                top_limit = hdr[1][1] if hdr else (min(r["top"] for r in all_ids) - 2)
                regions = [((0, top_limit, page.width, page.height), None, None, partition)]
                fallback_pages.append(pno)
                notes.append(f"page {pno}: table not detected, split on id lines")

            for bbox, cells, hband, part in regions:
                ids = find_ids(words, part, bbox)
                if hband:
                    ids = [r for r in ids if r["cy"] > hband[1]]
                if cells is not None:
                    bands = record_bands(ids, cells)
                else:  # fallback: a record runs from its id line to the next id line
                    bands = [
                        (r["top"] - 1, (ids[k + 1]["top"] - 1) if k + 1 < len(ids) else bbox[3])
                        for k, r in enumerate(ids)
                    ]
                # open a record per id
                new_recs = []
                for r in ids:
                    is_late = late or (late_top is not None and r["cy"] > late_top)
                    rec = {"id": r["id"], "page": pno, "late": is_late, "parts": {}}
                    new_recs.append(rec)

                # assign characters
                groups: dict[tuple[int, str], list[dict]] = {}
                orphan: dict[int, list[tuple[str, dict]]] = {}
                for ch in chars:
                    if not _inside(ch, bbox):
                        continue
                    cy = _cy(ch)
                    if hband and cy <= hband[1] + 0.5:
                        continue  # header row and anything above it (titles)
                    if skip_chars and _char_key(ch) in skip_chars:
                        continue
                    field = field_for_x(_cx(ch), part)
                    hits = [k for k, b in enumerate(bands) if b[0] <= cy <= b[1]]
                    if hits:
                        k = min(hits, key=lambda k: abs(ids[k]["cy"] - cy))
                        groups.setdefault((k, field), []).append(ch)
                    else:
                        region_idx = sum(1 for b in bands if b[1] < cy)
                        orphan.setdefault(region_idx, []).append((field, ch))

                for (k, field), cs in sorted(groups.items(), key=lambda kv: (kv[0][0], FIELDS.index(kv[0][1]))):
                    text = chars_text(cs)
                    if text:
                        new_recs[k]["parts"].setdefault(field, []).append(text)
                for region_idx, items in sorted(orphan.items()):
                    by_field: dict[str, list[dict]] = {}
                    for field, ch in items:
                        by_field.setdefault(field, []).append(ch)
                    texts = {f: chars_text(cs) for f, cs in by_field.items()}
                    texts = {f: t for f, t in texts.items() if t}
                    if not texts:
                        continue
                    if any(_value_like(texts.get(f, ""), f) for f in DATA_FIELDS):
                        drops["no_id"] += 1
                        desc = "; ".join(f"{f}={' '.join(texts.get(f, '').split())[:40]!r}" for f in ("outbreak_id", "state", "district", "disease", "cases", "start_date"))
                        notes.append(f"page {pno}: row without an id dropped ({desc})")
                        continue
                    if region_idx == 0:
                        target = records[-1] if records else None
                        if target is not None and target["late"] != (late or (late_top is not None and bbox[1] > late_top)):
                            target = None
                    else:
                        target = new_recs[region_idx - 1]
                    if target is None:
                        notes.append(f"page {pno}: text before the first row ignored: {' '.join(texts.values())[:60]!r}")
                        continue
                    for f, t in texts.items():
                        target["parts"].setdefault(f, []).append(t)

                records.extend(new_recs)

            if late_top is not None:
                late = True

    return {
        "records": records,
        "drops": dict(drops),
        "notes": notes,
        "fallback_pages": fallback_pages,
    }


# --------------------------------------------------------------------------
# Cleaning
# --------------------------------------------------------------------------

_PUNCT = ".,;:()[]'\"!?*"


def _norm_word(w: str) -> str:
    return w.strip(_PUNCT).lower()


def build_vocab(raw_records: list[dict]) -> set[str]:
    """Words seen away from any line break: evidence that a joined word is real."""
    vocab: set[str] = set()
    for rec in raw_records:
        for field in ("narrative", "disease", "status", "state", "district"):
            lines = "\n".join(rec["parts"].get(field, [])).split("\n")
            n = len(lines)
            for li, line in enumerate(lines):
                ws = line.split()
                for wi, w in enumerate(ws):
                    if (wi == 0 and li > 0) or (wi == len(ws) - 1 and li < n - 1):
                        continue
                    nw = _norm_word(w)
                    if len(nw) > 1:
                        vocab.add(nw)
    return vocab


def _wrapped_word(a: str, b: str, vocab: set[str]) -> bool:
    if not b[0].islower():
        return False  # "Rama / Rao", "Saraikela / Kharsawan" are separate words
    na, nb = _norm_word(a), _norm_word(b)
    if _norm_word(a + b) in vocab and (na not in vocab or nb not in vocab):
        return True
    return na not in vocab and nb not in vocab


def join_lines(parts: list[str], vocab: set[str] | None) -> str:
    """Join wrapped cell lines.

    A line ending in a hyphenated word part ("Sub-") joins without a space.
    With a vocabulary (short cells: state, district, disease, status), a
    second piece that starts in lower case joins without a space when the
    joined word occurs elsewhere unwrapped and one of the pieces does not
    ("Gastroente" + "ritis"), or when neither piece occurs as a word on its
    own ("Kallakuric" + "hi"). Otherwise lines join with a space.
    """
    lines = [ln.strip() for ln in "\n".join(parts).split("\n") if ln.strip()]
    if not lines:
        return ""
    out = lines[0]
    for nxt in lines[1:]:
        a = out.split()[-1]
        b = nxt.split()[0]
        if len(a) > 1 and a.endswith("-") and a[-2].isalnum():
            out += nxt
        elif vocab is not None and a[-1].isalpha() and b[0].isalpha() and _wrapped_word(a, b, vocab):
            out += nxt
        else:
            out += " " + nxt
    return " ".join(out.split())


def parse_int(text: str) -> int | None:
    """A count, or None. "1 (Clade I)" reads as 1: a number followed by a bracketed remark."""
    compact = re.sub(r"\s+", "", text)
    m = re.fullmatch(r"(\d{1,3}(?:,\d{3})+|\d+)(\([^()]*\))?", compact)
    if m:
        return int(m.group(1).replace(",", ""))
    return None


def parse_date(text: str) -> str | None:
    compact = re.sub(r"\s+", "", text)
    m = re.fullmatch(r"(\d{1,2})[-./](\d{1,2})[-./](\d{4}|\d{2})", compact)
    if not m:
        return None
    d, mth, y = int(m.group(1)), int(m.group(2)), m.group(3)
    yr = int(y) + 2000 if len(y) == 2 else int(y)
    try:
        return dt.date(yr, mth, d).isoformat()
    except ValueError:
        return None


def finalize(raw: dict, vocab: set[str] | None, url: str, year: int, week: int) -> dict | None:
    """Clean one raw record. year and week are the file's, used when the id lacks them."""
    oid = raw["id"]
    if not oid:
        return None
    m = ID_RE.fullmatch(oid)
    if m:
        state_code, yr, wk = m.group(1), int(m.group(3)), int(m.group(4))
    else:
        first = oid.split("/", 1)[0]
        state_code = first if re.fullmatch(r"[A-Z]{2}", first) else None
        yr, wk = year, week
    text = {f: join_lines(raw["parts"].get(f, []), vocab) for f in FIELDS}
    narrative = join_lines(raw["parts"].get("narrative", []), None)
    return {
        "outbreak_id": oid,
        "state_code": state_code,
        "state": text["state"] or None,
        "district": text["district"] or None,
        "disease": text["disease"] or None,
        "cases": parse_int(text["cases"]),
        "deaths": parse_int(text["deaths"]),
        "start_date": parse_date(text["start_date"]),
        "report_date": parse_date(text["report_date"]),
        "status": text["status"] or None,
        "narrative": narrative or None,
        "year": yr,
        "week": wk,
        "late_report": bool(raw["late"]),
        "source_url": url,
        "page": raw["page"],
    }


def sort_key(row: dict) -> tuple:
    tail = re.search(r"(\d+)\D*$", row["outbreak_id"])
    serial = int(tail.group(1)) if tail else 0
    return (row["year"], row["week"], serial, row["outbreak_id"])


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------


def _parse_job(job: tuple) -> dict:
    path, year, week, url = job
    try:
        return {"ok": True, **parse_pdf(path, year, week, url)}
    except Exception as exc:  # noqa: BLE001 - record and carry on
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}"}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--years", type=int, nargs="+", default=[2024, 2025, 2026])
    ap.add_argument("--limit", type=int, default=None, help="process only the first N PDFs")
    ap.add_argument("--offline", action="store_true", help="use only cached files")
    ap.add_argument("--refresh-index", action="store_true", help="re-download the index page")
    ap.add_argument("--download-only", action="store_true", help="fill the cache and stop")
    args = ap.parse_args(argv)

    fetcher = None if args.offline else PoliteFetcher()
    try:
        index_html = fetch_index(fetcher, args.refresh_index)
        links = collect_pdf_links(index_html, sorted(set(args.years)))
        if args.limit is not None:
            links = links[: args.limit]
        log(f"index: {len(links)} PDF links for years {sorted(set(args.years))}")
        for i, link in enumerate(links, 1):
            path, err = ensure_pdf(link, fetcher)
            link["path"], link["error"] = path, err
            status = "ok" if path else f"FAILED ({err})"
            log(f"[{i}/{len(links)}] {link['year']} week {link['week']}: {status}")
    finally:
        if fetcher is not None:
            fetcher.close()
    if args.download_only:
        return 0

    jobs = [(str(link["path"]), link["year"], link["week"], link["url"]) for link in links if link["path"]]
    log(f"parsing {len(jobs)} PDFs ...")
    if len(jobs) > 1:
        import os
        from concurrent.futures import ProcessPoolExecutor

        with ProcessPoolExecutor(max_workers=min(8, os.cpu_count() or 1)) as ex:
            results = list(ex.map(_parse_job, jobs))
    else:
        results = [_parse_job(j) for j in jobs]
    by_url = {job[3]: res for job, res in zip(jobs, results)}

    # Wrap-joining evidence comes from every record in this run.
    all_raw = [rec for res in results if res.get("ok") for rec in res["records"]]
    vocab = build_vocab(all_raw)

    years = sorted(set(args.years))
    per_year = {
        y: {"pdfs_found": 0, "pdfs_downloaded": 0, "pdfs_parsed": 0, "pdfs_failed": 0, "failed": []}
        for y in years
    }
    drops: Counter = Counter()
    rows: list[dict] = []
    seen_ids: dict[str, dict] = {}
    duplicates: list[dict] = []
    notes: dict[str, list[str]] = {}
    fallback: dict[str, list[int]] = {}
    for link in links:
        stats = per_year[link["year"]]
        stats["pdfs_found"] += 1
        if not link["path"]:
            stats["pdfs_failed"] += 1
            stats["failed"].append({"url": link["url"], "stage": "download", "error": link["error"]})
            continue
        stats["pdfs_downloaded"] += 1
        res = by_url[link["url"]]
        if not res.get("ok"):
            stats["pdfs_failed"] += 1
            stats["failed"].append({"url": link["url"], "stage": "parse", "error": res["error"]})
            continue
        n_rows = 0
        drops.update(res["drops"])
        for raw in res["records"]:
            row = finalize(raw, vocab, link["url"], link["year"], link["week"])
            if row is None:
                drops["no_id"] += 1
                continue
            if not row["disease"]:
                drops["no_disease"] += 1
                continue
            if row["outbreak_id"] in seen_ids:
                drops["duplicate_id"] += 1
                kept = seen_ids[row["outbreak_id"]]
                duplicates.append(
                    {
                        "outbreak_id": row["outbreak_id"],
                        "kept_from": kept["source_url"],
                        "dropped_from": row["source_url"],
                        "dropped_row_is_late_report": row["late_report"],
                        "same_district_and_disease": (kept["district"], kept["disease"])
                        == (row["district"], row["disease"]),
                    }
                )
                continue
            seen_ids[row["outbreak_id"]] = row
            rows.append(row)
            n_rows += 1
        if n_rows == 0:
            stats["pdfs_failed"] += 1
            stats["failed"].append({"url": link["url"], "stage": "parse", "error": "no rows found"})
        else:
            stats["pdfs_parsed"] += 1
        if res["notes"]:
            notes[link["url"]] = res["notes"]
        if res["fallback_pages"]:
            fallback[link["url"]] = res["fallback_pages"]

    rows.sort(key=sort_key)
    write_outputs(rows, per_year, drops, notes, fallback, duplicates)
    log(f"rows kept: {len(rows)}; dropped: {dict(sorted(drops.items()))}")
    return 0


def write_outputs(rows, per_year, drops, notes, fallback, duplicates) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with open(OUT_JSONL, "w", encoding="utf-8", newline="\n") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    rows_by_year = Counter(r["year"] for r in rows)
    null_by_field = Counter(k for r in rows for k, v in r.items() if v is None)
    report = {
        "generated_at": dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "source_index": INDEX_URL,
        "pdfs_by_file_year": {str(y): s for y, s in per_year.items()},
        "rows_kept_by_year": {str(y): rows_by_year[y] for y in sorted(rows_by_year)},
        "rows_kept_total": len(rows),
        "rows_dropped_by_reason": {k: drops[k] for k in sorted(drops)},
        "duplicate_ids_dropped": duplicates,
        "rows_with_any_null_field": sum(1 for r in rows if any(v is None for v in r.values())),
        "null_count_by_field": {k: null_by_field[k] for k in sorted(null_by_field)},
        "late_report_rows": sum(1 for r in rows if r["late_report"]),
        "odisha_rows": sum(1 for r in rows if r["state_code"] in ("OD", "OR")),
        "odisha_rows_by_state_name": sum(1 for r in rows if (r["state"] or "").lower() in ("odisha", "orissa")),
        "state_codes": sorted({r["state_code"] for r in rows if r["state_code"]}),
        "rows_without_state_code": sum(1 for r in rows if not r["state_code"]),
        "ids_not_in_standard_form": sorted(r["outbreak_id"] for r in rows if not ID_RE.fullmatch(r["outbreak_id"])),
        "fallback_pages": fallback,
        "parse_notes": notes,
    }
    with open(OUT_REPORT, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
        fh.write("\n")


if __name__ == "__main__":
    sys.exit(main())
