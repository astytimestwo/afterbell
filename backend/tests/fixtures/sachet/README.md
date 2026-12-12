# SACHET test fixtures

Real copies, fetched on 12 Dec 2026 at about 18:10 IST from sachet.ndma.gov.in and trimmed:

- `rss_odisha.html`: the Odisha feed page (served as HTML at `.../rss/rss_odisha.xml`), 3 of its 10 items.
- `rss_india.html`: the all-India feed page (`.../rss/rss_india.xml`), the first 4 of its 100 items.
- `cap_1795265107673012.xml` (sender CWC) and `cap_1795181471028012.xml` (sender Odisha-SDMA), linked from the
  Odisha feed, and `cap_1797076751433016.xml` (sender IMD-Patna), linked from the all-India feed. CAP 1.2 files
  from the `FetchXMLFile` links, unchanged.

Hand-written, not real data:

- `rss_sample.xml`: the RSS 2.0 form, to test the parser's fallback.
- `cap_with_doctype.xml`: a CAP-shaped file with a DTD and entities, which must be rejected and never expanded.

`../CAP-v1.2.xsd` is the OASIS CAP 1.2 schema, from https://docs.oasis-open.org/emergency/cap/v1.2/CAP-v1.2.xsd.
