# Data

Each dataset Afterbell uses: where it came from, how it was parsed and what was left out. Afterbell is a hackathon prototype, not an official alert system. Every count below was read from the file named beside it or produced by running the code named beside it. The scripts that build the files are in `backend/scripts/`.

## Summary

Names, licences and sources follow `backend/app/data/sources.json`, which also feeds the About screen.

| Dataset | Kind | Source | Licence | In the repo |
|---|---|---|---|---|
| District boundaries | Real | DataMeet district map (Census 2011) | Creative Commons Attribution 2.5 India | `backend/app/data/odisha_districts.geojson` |
| Hospital names and locations | Real | OpenStreetMap | Open Database Licence, OpenStreetMap contributors | `backend/app/data/facilities.json`; towns and blocks in `places.json` |
| Outbreak history | Real | NCDC weekly outbreak reports | Government of India publication | `backend/app/data/ncdc/` |
| Official alerts | Real | SACHET public feeds | Public feed of the National Disaster Management Authority | `official_alerts` table, filled by `backend/app/services/sachet.py` |
| The Simulia timeline | Real | News reports, one link per event | News reports, linked | `backend/app/data/scenario_simulia.json` |
| Drug stock, dialysis slots and beds | Simulated | Invented | None | `seed_stock`, `backend/app/data/readiness.json` |
| Reports, incidents and tasks | Simulated | Test reports entered in the app | None | Database; samples in `backend/app/data/samples.json` |
| The hostel and its daily counts | Simulated | Invented | None | `backend/app/data/scenario_hostel.json` |
| People on recall lists | Simulated | Generated | None | `add_recall_people` in `backend/app/services/incidents.py` |
| Drafted alerts and their delivery | Simulated | Templates | None | `alerts_out` table, `backend/app/data/alert_templates.json` |

## National outbreak reports (real)

Source index: https://ncdc.mohfw.gov.in/includes/WeeklyOutbreaks.php. The script `backend/scripts/ingest_ncdc.py` writes `backend/app/data/ncdc/outbreaks.jsonl` (one outbreak per line, 16 keys) and the run report `backend/app/data/ncdc/ingest_report.json` (generated 12 December 2026, 13:23 UTC).

| Year | PDFs found, downloaded and parsed | Rows kept |
|---|---|---|
| 2024 | 52 (weeks 1 to 52) | 3,020 |
| 2025 | 52 (weeks 1 to 52) | 2,221 |
| 2026 | 38 (weeks 1 to 38) | 1,580 |
| Total | 142, none failed | 6,821 |

How it parses (`parse_pdf` and `finalize`):

- PDF links come from the index page. Each file is downloaded once, one request per second, from `ncdc.mohfw.gov.in` only, and cached under `backend/scripts/_cache/ncdc/` (git-ignored).
- pdfplumber's table finder supplies only the geometry. The header row gives each column's x-range, and the cells holding an outbreak id give each record's vertical band. Every character is assigned to a record and column by its centre, and cell text is rebuilt from those characters.
- Text above the first record on a page continues the last record of the previous page, so rows split across pages are merged.
- Wrapped lines are rejoined (`join_lines`). A line ending in a hyphenated part joins without a space. In short cells (state, district, disease, status) a lower-case piece joins its neighbour without a space when the joined word appears unwrapped elsewhere in the corpus (`build_vocab`), as in "Gastroente" + "ritis", or when neither piece appears on its own.
- Page numbers, "File No." footers, the e-office stamp and the "reported late" heading are skipped.
- A page whose ids fall outside every detected table falls back to splitting the text on id lines. That fallback never triggered in this run (`fallback_pages` is empty).
- Rows in the "outbreaks of previous weeks reported late" sections get `late_report: true`. State, district and disease are kept as printed; counts become integers and dates ISO dates.

What the run report records:

- Dropped: 4 rows, all repeated outbreak ids; the first occurrence is kept. `GJ/BKT/2024/29/1638` came back in the late sections of 2024 weeks 31, 32 and 33, and `TN/PUD/2025/02/29` appeared twice in 2025 week 2. In all four, the dropped copy differs from the kept row in district or disease text (`same_district_and_disease: false`).
- Null fields: 771 rows have one. 762 are the late-report rows, which have no `report_date` because those sections print none. 9 have no `state_code` because the printed id does not start with two letters.
- Ids not in the standard `state/district/year/week/serial` form: 25, kept as printed, for example `0R/BHA/2025/26/1164` (zero for the letter O) and `JH/SAR/2025/1245` (no week). Their year and week come from the file.
- One mislabelled header: 2026 week 33, page 3. It lacks "Date of Reporting" and labels the narrative column "Unique ID.", while the data rows have ten columns. `repair_partition` took the ten columns in the standard order and logged a note.

Left out: the duplicates above, reports before 2024, and weeks after week 38 of 2026, the last report published when the data was read. No row was dropped for a missing id or disease.

Tests: `backend/tests/test_ncdc_parser.py` parses `backend/tests/fixtures/ncdc_week35_2026.pdf` (week 35 of 2026) and expects 31 rows, no drops, no fallback, eight rows field by field, a row continued across pages, wrapped cells and the late section. It is skipped when pdfplumber is not installed. `backend/tests/test_ncdc_data.py` checks the committed file: keys, unique ids, ISO dates, types and sort order.

## Odisha history shown in the app

`seed_history` in `backend/app/services/seed.py` copies Odisha rows into the `outbreak_history` table on every start, skipping rows already there.

- A row counts as Odisha when its state column reads Odisha or Orissa, or its id starts with `OD` or `OR`. The state column matters because eight Odisha rows carry a wrong code in their id: six start with `0R` (a zero) and two with `PR` and `MG`.
- The district goes through `normalise_district` in `backend/app/core/geo.py`, which maps every spelling listed in `backend/app/data/district_aliases.json` to one name. Rows whose district cannot be matched are dropped.
- Counted by running the seed against an in-memory database: 522 candidate rows, 1 dropped, 521 loaded (2024: 261, 2025: 152, 2026: 108), covering all 30 districts. The dropped row is `OR/BAL/2025/20/858`: its id starts with `OR`, but its state column says Rajasthan and its district is Sirohi.
- Each row keeps the district as reported, the disease, a cause group from `cause_group_for`, counts, dates, the month and the link to its PDF.

## Cause-model dataset

`backend/scripts/build_dataset.py` turns all 6,821 rows (all of India) into examples, using `backend/app/ml/dataset.py` and the group table `backend/app/data/cause_groups.json`. Narratives usually state the diagnosis, so each row goes through four steps, in this order:

1. Sentences with a lab cue (`lab_sentence_cues`, such as "sample", "positive", "elisa", "confirmed") are removed (`remove_lab_sentences`).
2. Disease names (`strip_terms`) are removed from what is left (`remove_disease_names`).
3. The rule-based reader used for live reports (`rule_extract` in `backend/app/services/extraction.py`) extracts symptoms, setting, exposure and age group.
4. `build_feature_text` in `backend/app/ml/features.py` writes those fields plus the month as one line, for example `symptoms: fever, rash; setting: village; exposure: none known; ages: 8-15; month: December`. The model input is this line, never the narrative.

The label is the cause group of the printed disease name: the first group in `order` with a matching term (`cause_group_for` in `backend/app/ml/labels.py`). Live reports reach the model through the same `build_feature_text` (`_model_cause` and `ingest_hostel_report` in `backend/app/services/pipeline.py`). In rule-based mode their fields also come from the same reader; with the LLM gateway on, they come from the LLM, merged with the reader's results (`_merge_with_rules` in `backend/app/services/llm.py`).

The split in `backend/app/data/ncdc/split.json` is by time, on the week in the outbreak id. Training holds weeks up to week 6 of 2026 (5,443 rows); testing holds weeks 7 to 38 of 2026 (1,378 rows). No row lacked a date, and 78.6% of rows yield at least one symptom. Ids are unique, and the script asserts that none is in both files.

| Cause group | Train | Test |
|---|---|---|
| Diarrhoeal or water-borne illness | 1,885 | 283 |
| Rash illness | 1,168 | 401 |
| Food poisoning | 743 | 208 |
| Mosquito-borne illness | 579 | 144 |
| Viral hepatitis or jaundice | 542 | 171 |
| Other or unknown fever | 243 | 63 |
| Typhoid | 101 | 43 |
| Scrub typhus or leptospirosis | 100 | 23 |
| Encephalitis | 82 | 42 |
| Toxic exposure | 0 | 0 |

Of the ten groups, only toxic exposure (methanol, liquor, pesticide and other poisonings) does not occur in the data. Outputs in `backend/app/data/ncdc/`: `train.jsonl` and `test.jsonl` (id, text, label, year, week), `label_map.json`, `split.json`, and `adaption_train.jsonl` and `adaption_test.jsonl`, the same rows as prompt and completion pairs for Adaption. Re-running the script on the committed `outbreaks.jsonl` on 12 December 2026 reproduced all six files byte for byte.

## Baseline model

- `backend/scripts/train_baseline.py` trains with scikit-learn, which is a development dependency only (`backend/requirements-dev.txt`): TF-IDF over one- and two-word terms with sublinear counts, then logistic regression.
- Selection, from `baseline_metrics.json`: eight settings (class weight none or balanced, C of 0.5, 1, 2 or 4) are trained on the earlier training weeks (4,665 rows) and scored on a validation slice, the last fifth of the training weeks (778 rows). The highest macro-F1 wins: balanced weights, C = 1.0 (validation macro-F1 0.5554). The model is then refitted on all 5,443 training rows. The test weeks play no part in the choice.
- `backend/app/data/ncdc/baseline_model.json` holds the exported numbers: 2,564 terms, their idf values, and weights for 9 classes. `backend/app/ml/baseline.py` applies them in plain Python, so the app needs no machine-learning library.
- When the app loads the model, `load` in `baseline.py` scores it on `test.jsonl` again, and the app shows those numbers. They match the training run:

| Measure on the held-out weeks (n_test = 1,378) | Value |
|---|---|
| Accuracy | 0.7308 |
| Macro-F1 | 0.5698 |
| Accuracy of always answering the largest class (rash illness) | 0.291 |

The model is weak on rare groups: scrub typhus or leptospirosis F1 0.04 (23 test rows), typhoid 0.25 (43), other or unknown fever 0.36 (63). Re-running the two scripts reproduces the committed files byte for byte.

One leak was found and fixed on 12 December 2026 by listing the strongest terms for each cause group in the trained model: the symptom list had "pox" as a word for rash, which let a disease name into the features. It was removed and the model retrained; the numbers above are from after the fix. The strongest terms are now all symptoms, settings, exposures, ages or months.

Methanol and snakebite are set by rules, not by the model (`check_methanol` and `check_snakebite` in `backend/app/services/detection.py`); the model has no toxic-exposure class. `backend/app/ml/registry.py` always loads this baseline. `CAUSE_MODEL_BACKEND=adaption` is accepted by the settings, but no Adaption model or `adaption_metrics.json` is in the repo.

## District boundaries (real)

- `backend/scripts/build_boundaries.py` downloads the DataMeet `2011_Dist` shapefile (https://github.com/datameet/maps/tree/master/Districts), licensed Creative Commons Attribution 2.5 India.
- It keeps features whose state is Odisha or Orissa, maps each name through `district_aliases.json`, and stops if a name is unknown or the count is not 30.
- Each shape is repaired with `shapely.make_valid`. The 30 shapes are then simplified together with `shapely.coverage_simplify` at a tolerance of 0.004 degrees (about 450 m, per the script). If that fails, each is simplified alone with `simplify(preserve_topology=True)`. The file records which ran: `coverage_simplify`.
- Coordinates are rounded to four decimals, and each district gets a label point from `representative_point`.
- Output: `backend/app/data/odisha_districts.geojson`, 30 features, 181,969 bytes, with the attribution in the file and in `GET /api/v1/districts/summary`.

## Hospitals and places (real)

`backend/scripts/build_facilities.py` reads OpenStreetMap through the Overpass API (every `amenity=hospital` or `healthcare=hospital` in a box around Odisha, plus all health facilities around Balasore and Subarnapur) and through Nominatim (towns, block headquarters, unlabelled district hospitals). Each point gets its district by point-in-polygon against the boundary file; points outside all 30 districts are dropped.

`backend/app/data/facilities.json` (fetched 12 December 2026, 12:38 UTC) holds 41 facilities:

| Kind | Count |
|---|---|
| District hospital: 27 district headquarters hospitals plus Capital Hospital (Bhubaneswar) | 28 |
| Medical college | 6 |
| Community health centre (Balasore 4, Subarnapur 2) | 6 |
| Sub-district hospital (Subarnapur) | 1 |

29 of the 30 districts have at least one facility. Kendrapara has none. Ganjam and Mayurbhanj have no district headquarters hospital entry but have a medical college (MKCG and PRM). Cuttack's entry is "City Hospital, Cuttack", a named city hospital the script allows as a stand-in (`CITY_HOSPITAL_STAND_IN`). Facility names are kept exactly as mapped, including case, as in "fakir mahan medical college and hospital". The file holds no stock or capacity data.

`backend/app/data/places.json` (fetched 12:37 UTC the same day) holds 48 places: the 30 district headquarters towns and 18 blocks (12 in Balasore, 6 in Subarnapur), each block at its headquarters town or village. Place names are the spellings curated in the script; OpenStreetMap spellings become aliases. Two points come from a tehsil boundary because OpenStreetMap had no settlement of that name: Malkangiri town and Remuna block (`located_at: "county boundary"`).

Block adjacency is approximated: `neighbours` lists the other blocks of the same district within 25 km great-circle distance (`NEIGHBOUR_KM`). Dunguripali and Tarbha have no neighbour under this rule. It is used in one place: `blocks_adjacent` in `backend/app/core/geo.py`, called by `_find_methanol_incident` in `backend/app/services/pipeline.py`. A methanol report joins an open methanol incident when it arrives within 24 hours of an attached report (`join_window_hours` in `backend/app/data/thresholds.json`) from the same or a neighbouring block. When either report has no block, the same district is enough. `backend/tests/test_reference_data.py` checks both files and the distance rule.

## Official alerts (real)

`backend/app/services/sachet.py` polls two public SACHET feeds at startup and then every `SACHET_POLL_SECONDS` (default 300, at least 60). `SACHET_ENABLED=0` turns polling off.

- Odisha: https://sachet.ndma.gov.in/cap_public_website/rss/rss_odisha.xml
- All of India: https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml

Both URLs end in `.xml` but answer with a server-rendered HTML page. `_FeedPage`, built on the standard library's `html.parser`, reads each item's link (`FetchXMLFile?identifier=...`), title and date. If a response ever looks like RSS, `_rows_from_rss` reads it with `defusedxml` instead. Items are skipped when the link is not https on the allowed host, has no numeric identifier, or has no readable date.

CAP files are read for items on the Odisha feed and for all-India items whose title names Odisha (Latin, Odia or Hindi script) or an Odisha district. Unread files go first, newest first. Alerts still in force are re-checked with `If-None-Match` and the stored ETag. At most 15 files are read per poll, 0.5 seconds apart, within 120 seconds. Once its CAP file is read, an item counts as Odisha when it was on the Odisha feed, its sender names Odisha, or its area text names the state or a district.

Fetching rules: https only, host `sachet.ndma.gov.in` only, port 443, no credentials, no redirects followed, pages capped at 2 MiB and CAP files at 512 KiB.

`OfficialAlert` in `backend/app/models/tables.py` stores the identifier, title, link and times, and from the CAP file the sender, status, category, event, severity, urgency, English headline, area text, expiry, matched districts and ETag, plus a flag for each feed and for Odisha. Descriptions, instructions, polygons, geocodes and non-English headlines are not stored. A status row in `meta` (key `sachet`) says `live` when the last poll read both pages, `cached` when it failed and stored alerts are shown, and `off` when polling is disabled or has never worked. `GET /api/v1/official-alerts` returns it with `is_real: true`. `backend/tests/fixtures/sachet/` holds trimmed real copies of both pages and three CAP files.

A fresh server starts with an empty database. So that the home screen has something to show when the feed cannot be reached from the host, the app ships one real copy of the Odisha feed, `backend/app/data/sachet_snapshot.json` (10 alerts, taken on 12 December 2026 at 19:59 IST by `backend/scripts/snapshot_sachet.py`). `seed_official_alerts` in `backend/app/services/seed.py` loads it marked as cached, with its date, and the first live fetch replaces it.

## The Simulia timeline (real)

`real_track` in `backend/app/data/scenario_simulia.json` holds ten events from 2 to 11 December 2026. Every event has at least one source link. Where outlets disagree, on death counts and on where the antidote was flown from, the text names the outlet. One event has a known time (`time_known: true`): seven deaths reported by about 10:30 on 3 December. The other nine have a date, sometimes a part of the day, but no time; their `sort_ist` value only sets the order. The replay (`backend/app/services/replay.py`) shows them beside the simulated track, and the scenario's `claim` says what it does not claim: that the antidote would have arrived sooner or that lives would have been saved.

Every source was re-opened on 12 December 2026 and three statements from the first notes were changed:

| First note | What the sources say | What the app says now |
|---|---|---|
| "At least 13 dead" on 4 December | No source has that figure. The New Indian Express reported 32 that day, with 26 confirmed by the district administration. | The 4 December event gives 32, by outlet, with the confirmed 26. |
| The antidote was flown in from New Delhi | OTV says New Delhi, late on Friday night. The New Indian Express says Mumbai, at about 1 am on Saturday. Both say it was not available in Odisha. | "Brought in from outside the state on the night of 4 to 5 December", with both outlets named and linked. |
| Symptoms began 12 to 24 hours after drinking | News reports describe people falling ill soon after drinking on the night of 2 December. The 12 to 24 hour line is from a secondary explainer about methanol in general. | The line is kept only as the general reason for recalling people who feel well, and is marked as coming from a secondary explainer. |

The facts shown on the About screen, with their links, are in `backend/app/data/sources.json`.

## Simulated data

| Data | How it is made | Where |
|---|---|---|
| Stock of six items at each facility | `simulated_stock` gives a chance, a low and a high per item and facility kind. `random.Random` is seeded with the facility key and item, so every start gives the same 246 rows. Fomepizole is 0 for every kind. | `seed_stock` in `backend/app/services/seed.py`, `backend/app/data/readiness.json` |
| Demo hostel | One invented hostel in Subarnapur, 120 residents, six days of counts filed at 08:30 IST through the real pipeline. | `seed_hostel`, `backend/app/data/scenario_hostel.json` |
| Replay steps | Nine invented steps on the morning of 3 December: three reports, two tasks, two recall additions, one recall update, one alert draft. They run in a private in-memory database with the LLM off. | `simulated_track` in `scenario_simulia.json`, `backend/app/services/replay.py` |
| Recall-list people | Names like "Test Person 07" and numbers like "00000-00007". | `add_recall_people` in `backend/app/services/incidents.py` |
| Sample reports | Seven reports for the intake screen and tests: five in English, one in transliterated Hindi, one in Odia. | `backend/app/data/samples.json` |

Zero fomepizole follows the reported fact that the antidote was not available in Odisha during Simulia (`simulia-fomepizole` in `sources.json`, with OTV and New Indian Express links). Everything entered through the intake is stored with `is_simulated` true: `ingest_signal` and `ingest_hostel_report` set it, and incidents, incident events, hostel reports, recall entries, drafted alerts and stock rows default to true in `backend/app/models/tables.py`.

## Keyword lists

`backend/app/data/lexicon.json` drives the rule-based reader in `backend/app/services/extraction.py`: 21 symptoms, syndromes, exposures, settings, reporter types, number words, and words for people, illness and death. Terms are in English, in Devanagari and Odia script, and in Latin transliteration. Latin terms match whole words; Indic-script terms match anywhere. The Hindi and Odia terms are best effort and have not been reviewed by a native speaker. The file's note says so, `sources.json` lists it among the limits, and the Odia-script names in `district_aliases.json` carry the same caveat.

## Rebuilding the data

Run from the repo root, in this order. Steps 2 to 4 need the network.

1. `pip install -r backend/requirements-scripts.txt` (pdfplumber, httpx, pyshp, shapely).
2. `python backend/scripts/ingest_ncdc.py --years 2024 2025 2026`. Add `--offline` to re-parse the cache without the network, or `--refresh-index` for a fresh list of PDFs.
3. `python backend/scripts/build_boundaries.py`.
4. `python backend/scripts/build_facilities.py`. It reads the boundary file from step 3.
5. `pip install -r backend/requirements-dev.txt` (the runtime packages, the test tools and scikit-learn).
6. `python backend/scripts/build_dataset.py`. It reads `outbreaks.jsonl`.
7. `python backend/scripts/train_baseline.py`. It reads `train.jsonl` and `test.jsonl`.
8. `make seed`, or `python backend/scripts/seed.py`. The app also seeds itself on every start, and seeding twice adds nothing.

Downloads are cached under `backend/scripts/_cache/` (git-ignored), so a second run of steps 2 to 4 reuses them.

## Reference figures (added 13 December 2026)

Real figures read from each source on 13 December 2026 and built into `backend/app/data/reference_stats.json` by `backend/scripts/build_reference_stats.py` from the tables in `backend/app/data/reference/`. Served at `/api/v1/reference`.

| Figure | Source | Where it shows |
|---|---|---|
| Deaths from illicit/spurious liquor, India and Odisha, 2018 to 2024; Odisha snakebite deaths | NCRB, Accidental Deaths & Suicides in India (Table 1.9 in 2018-19, Table 1.10 from 2020) | About |
| Fomepizole not on the National List of Essential Medicines 2022; approved by CDSCO on 14 March 2016 | NLEM 2022 PDF; CDSCO new-drug list from 2016 | Methanol readiness panel, About |
| PMNDP dialysis centres in Odisha: 33 (2021-22) to 68 (2025-26), all 30 districts | Lok Sabha unstarred question 924, 24 July 2026 | Methanol readiness panel, About |
| Population of the 30 districts (sums to 41,974,218) | Census 2011, table A-01 | History layer "per 100,000" |
| Snakebite deaths by district, FY2023-24 and FY2024-25 | Odisha Assembly written reply (Annexure-A), as published by Ommcom News, 13 March 2025. Secondary: transcribed from the published image; every column matches its printed total | Snakebite readiness panel (marked "Secondary source"), About |
| ST and SC hostels and boarders by district | ST & SC Development Department, Annual Activity Report 2025-26. The district table adds to 5,863 hostels; the report's text says 5,967 | Hostel page, About |
| How fast outbreaks are reported: Odisha 249 of 493 on the day they began, 451 within two days; India 2,602 of 6,034 and 5,081 | Computed from the NCDC weekly outbreak reports already in `ncdc/outbreaks.jsonl`: days from "date of start of outbreak" to "date of reporting", over rows where both dates were read | Command wall ("Outbreaks since 2024"), History, About |

Not found: monthly snakebite deaths for Odisha, and any primary source saying fomepizole is marketed in India.
