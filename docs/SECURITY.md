# Security

Afterbell is a hackathon prototype, not an official alert system. Reads are public; operator actions need a passcode exchanged for a signed HttpOnly cookie, partner apps need an API key, and sign-in and every endpoint that stores data are rate-limited.
Every request body is validated with pydantic, every query goes through the ORM, fetched XML is parsed with `defusedxml`, and alerts are drafted with CAP status `Exercise` and never sent.
The known gaps are listed near the end, followed by the tests that cover the rest.

## ArgosX scan

The team fills this in after scanning the deployed app.

| Date | URL scanned | Score | Findings fixed |
|---|---|---|---|
| | | | |

## Access model

Implemented in `backend/app/core/security.py`, with settings read by `get_settings` in `backend/app/core/config.py`.

| Action | Needs |
|---|---|
| Any read (`GET`) | Nothing |
| Send a report (`POST /api/v1/signals`) or a hostel count | A partner API key, or the operator cookie and request header |
| Tick tasks, add notes, close incidents, edit recall lists, draft and approve alerts, transcribe a voice note | The operator cookie and request header |

- The operator passcode comes from `SANKET_OPERATOR_PASSCODE`. `POST /api/v1/auth/login` compares it with `hmac.compare_digest` (`passcode_matches`).
- A correct passcode gets the cookie `sanket_op` (`issue_session`): a token signed with itsdangerous (`URLSafeTimedSerializer`, salt `sanket-operator-v1`), HttpOnly, SameSite=Strict, Secure in production, path `/`, valid for 12 hours. `read_session` checks the signature and age on every request, and refuses a session that has been signed out.
- In production with no passcode set, sign-in answers 503 and no one can act as operator.
- In development (`SANKET_ENV` not `production`), a missing passcode or partner key is replaced by a throwaway one, written to the server log (`lifespan` in `backend/app/main.py`). The Dockerfile sets `SANKET_ENV=production`.

## Cross-site request forgery

- `_require_csrf_header` in `backend/app/core/security.py`: a request authorised by the operator cookie that is not `GET`, `HEAD` or `OPTIONS` must carry `X-Sanket-Request: 1`, or it gets 403.
- A page on another site cannot add a custom header without a CORS preflight, and the allowlist refuses other origins. The cookie is also SameSite=Strict, so browsers leave it off cross-site requests.
- Requests authorised by `X-API-Key` need no such header, because browsers never attach that key on their own.
- The frontend sends the header on every write (`frontend/src/lib/api.ts`, `frontend/src/pages/Report.tsx`).
- `POST /api/v1/auth/logout` needs no request header. It clears the cookie and ends the session on the server (`clear_session`), so a copied cookie stops working. The list of ended sessions is held in memory.

## Partner API keys

- Partner apps send `X-API-Key`. `_partner_from_key` in `backend/app/core/security.py` compares it with every configured key using `hmac.compare_digest`, without stopping at the first match. An unknown key gets 401.
- Keys come from `SANKET_API_KEYS` as comma-separated `label:key` pairs (`_parse_api_keys` in `backend/app/core/config.py`). A key shorter than 16 characters is ignored with a warning.
- A key allows only `POST /api/v1/signals` and `POST /api/v1/hostels/{key}/reports` (`require_writer`). Reports record the sender as `partner:<label>`.
- Settings are read once, so adding or removing a key needs a restart.

## Rate limits

`rate_limit` and `RateLimiter` in `backend/app/core/security.py` keep a sliding window per bucket and client address, in memory, behind a lock. Every five minutes, entries idle for an hour are dropped. Over the limit the answer is 429 with `Retry-After`.

| Bucket | Limit | Endpoints |
|---|---|---|
| `login` | 5 per minute | `POST /api/v1/auth/login` |
| `write`, shared | 40 per minute | `POST /api/v1/signals`, `POST /api/v1/hostels/{key}/reports`, and the seven incident and alert writes in `backend/app/api/operator.py` and `backend/app/api/alerts.py` (tasks, notes, close, recall add and update, draft alert, approve alert) |
| `preview` | 30 per minute | `POST /api/v1/signals/preview`, the public dry run |
| `transcribe` | 10 per minute | `POST /api/v1/voice/transcribe` |
| `briefing-audio` | 6 per minute | `GET /api/v1/briefing/audio`, public |
| `all` | 600 per minute | Every path under `/api/`, reads included (`guard` in `backend/app/main.py`) |

The client address comes from `client_ip`. With `SANKET_TRUSTED_PROXY_HOPS` set to n above 0, it is the n-th entry from the right of `X-Forwarded-For`; entries further left can be forged by the caller. Otherwise it is the socket address. `render.yaml` sets 1, for the host's one proxy.

## Input validation

Every request body is a pydantic model in `backend/app/models/schemas.py`. `StrictModel` sets `extra="forbid"`, so unknown fields are refused, and strips whitespace.

| Model | Limits |
|---|---|
| `SignalIn` | Text 3 to 4,000 characters; source, channel and hazard hint from fixed lists; latitude -90 to 90, longitude -180 to 180; count 0 to 100,000; district and block up to 60 characters |
| `LoginIn` | Passcode 1 to 200 characters |
| `EventNoteIn`, `CloseIncidentIn` | Notes up to 500 characters; confirmed cause from a fixed list of eleven keys, never free text |
| `RecallAddIn`, `RecallUpdateIn` | Count 1 to 25; village up to 80 characters; status and feeling from fixed lists |
| `HostelReportIn` | Present and sick 0 to 5,000; up to 20 symptoms, each cut to 40 characters; note up to 500 |
| `AlertDraftIn` | Template id up to 40 characters |

- Query and path parameters carry ranges too, for example `limit` 1 to 200 on `GET /api/v1/incidents` and alert ids of 1 to 40 characters.
- LLM output must validate as `ExtractedFields` before use, and unknown symptom keys are dropped.
- The `guard` middleware in `backend/app/main.py` answers 413 when `Content-Length` is not a number or exceeds 64 KiB (`MAX_JSON_BYTES`), or 3 MiB on `/api/v1/voice` paths (`MAX_UPLOAD_BYTES`). The voice endpoint also rejects a clip over 3 MiB and accepts only listed audio types. A request that sends a body with chunked transfer encoding and no `Content-Length` is refused with 411, so the cap cannot be skipped.
- `validation_error` in `main.py` answers 422 with at most ten problems, each a field path and pydantic's message. The value sent is never echoed; for an unknown field, the response names the field.
- The single-page-app route serves a file only when its resolved path lies inside `frontend/dist` (`_mount_frontend`).

## Database

- All queries go through SQLModel (`select(...).where(...)`), so values travel as bound parameters. A search of `backend/app` for `text(`, `.execute(`, `exec_driver_sql`, `executescript`, cursors and SQL keywords in strings found no raw SQL. The one pattern built at run time is an `ilike` in `public_payload` (`backend/app/services/sachet.py`), from the fixed word list `_HEALTH_WORDS`.
- The default database is a SQLite file, `backend/var/sanket.db`; `DATABASE_URL` overrides it.

## Errors

- `guard` in `backend/app/main.py` catches any unhandled exception, logs it with the method and path, and answers 500 with `{"detail": "Something went wrong on the server."}`. In a local check, an exception raised inside an endpoint produced exactly that body, with the security headers still set.
- `http_error` returns only the message string of an `HTTPException`; these strings are fixed text in the code or the framework. Unknown `/api/` paths get 404 `{"detail": "No such endpoint."}`.
- Failures of outside services are kept as short fixed descriptions or exception type names (`_short_error` in `sachet.py`, the `error` column of `AiAudit`), never as messages or traces.
- No log line in `backend/app` writes report text. FastAPI runs without debug mode, and the container starts uvicorn without `--reload`.

## XML

- Fetched XML is parsed only with `defusedxml.ElementTree.fromstring(..., forbid_dtd=True)`: CAP files in `parse_cap` and RSS in `_rows_from_rss` (`backend/app/services/sachet.py`), and drafts in `validate_cap` (`backend/app/services/cap.py`). A DTD or entity declaration raises an error, so nothing is expanded. The standard library's `ElementTree` is imported only to build XML.
- The feed pages are HTML and are read with the standard library's `html.parser`.
- `build_cap` in `cap.py` creates every element with `ElementTree`, which escapes `<`, `>` and `&` in text. `_xml_text` also removes characters XML 1.0 forbids, and `cap_identifier` keeps only letters, digits, dot, underscore and hyphen.
- Tests: `test_xml_with_a_doctype_is_rejected_not_expanded` and `test_a_hostile_cap_file_is_not_stored` in `backend/tests/test_sachet.py` (a hand-written CAP file with a DTD, and an RSS string with nested entities); `test_hostile_text_is_escaped`, `test_identifier_never_carries_restricted_characters` and `test_generated_alerts_pass_the_oasis_schema` in `backend/tests/test_cap.py`.

## Outbound requests

| Code | Destination | Controls |
|---|---|---|
| `backend/app/services/sachet.py` | `sachet.ndma.gov.in` only | `allowed_url` checks every URL, including links found in pages: https, allowlisted host, port 443, no credentials. No redirects, 20 s timeout, 2 MiB page and 512 KiB CAP file caps. |
| `backend/app/services/voice.py` | `https://api.vachana.ai` (Gnani), fixed in code | Fixed paths, no redirects, 30 s timeout. Only with `GNANI_API_KEY`. |
| `backend/app/services/llm.py` | `PRUNE_BASE_URL`, default `https://api.withprune.com/v1` | Set by whoever deploys. 20 s timeout, no retries. Only with `PRUNE_API_KEY` and `LLM_MODEL`. |

No request handler fetches a URL taken from user input. The only URLs requested are these constants and the links read from SACHET pages, which must pass the allowlist. The data scripts in `backend/scripts/` make their own requests, only when someone runs them by hand.

## Response headers

`apply_security_headers` in `backend/app/core/security.py` runs on every response, including errors and 413s.

| Header | Value |
|---|---|
| `Content-Security-Policy` | The app policy below; the docs policy on `/api/docs` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `no-referrer` |
| `Permissions-Policy` | `geolocation=(self), microphone=(self), camera=(), payment=(), usb=()` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains`, in production only |
| `Cache-Control` | `no-store` on `/api/` responses that set none |

App policy (`CSP_APP`): `default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. No outside host is allowed: the map is drawn in the page from the district boundary file, with no tile server behind it. Stylesheets must come from this origin; inline style attributes stay allowed because the map and the charts position things with them.

Docs policy (`CSP_DOCS`), for paths starting with `/api/docs` only: the same as the app policy for scripts (`script-src 'self'`), with `style-src 'self' 'unsafe-inline'` because the docs viewer writes its own style elements. The viewer (swagger-ui-dist 5.36.0, Apache-2.0) is vendored under `backend/app/static/swagger` and served from this origin with a small start-up script of its own, so the page loads no third-party code and no inline script.

## CORS

`create_app` in `backend/app/main.py` adds `CORSMiddleware` only when `SANKET_ALLOWED_ORIGINS` lists origins. It is empty by default in production, so no other origin can read responses or pass a preflight. In development the default is the Vite dev server (`http://localhost:5173`, `http://127.0.0.1:5173`). Listed origins get credentials, `GET` and `POST`, and the headers `Content-Type`, `X-API-Key` and `X-Sanket-Request`. There is no wildcard.

## Secrets and dependencies

- `.gitignore` excludes `.env` and `.env.*` except `.env.example`, which lists every variable with an empty value. A search of tracked files and git history found only placeholders and the fixed test values in `backend/tests/conftest.py`.
- `render.yaml` generates `SANKET_SECRET_KEY` on Render and leaves the passcode and API keys to be typed into the dashboard (`sync: false`).
- `backend/requirements.txt` pins the eight direct packages with `==`. `backend/requirements.lock`, made from it with `uv pip compile --universal`, pins every package, direct and indirect, and the container installs from that file.
- `frontend/package-lock.json` is committed, and the `Dockerfile` installs with `npm ci`, which uses the locked versions.
- The runtime image runs as the unprivileged user `afterbell` (uid 10001), which owns only `backend/var`.

## Personal data

`redact` in `backend/app/services/redact.py` masks text locally, by pattern. It runs on report text before it is stored or sent to the LLM (`ingest_signal` in `backend/app/services/pipeline.py`), on operator notes, the closing note, the recall village and the hostel note, and on voice transcripts before they reach the page. The LLM receives only a fixed instruction, the masked text, the reporter type and hazard hint given by the sender, and the signal id.

| Caught | Missed, checked by calling `redact` |
|---|---|
| Ten-digit mobile numbers starting 6 to 9, with an optional +91 or 0, written whole or in groups ("98765 43210", "987-654-3210") | Names with no cue: "Ramesh Kumar has fever" |
| The same numbers written in Devanagari or Odia digits | Lower-case names: "his name is ramesh" |
| Landlines: 0, a 2 to 4 digit code, a space or hyphen, then 6 to 8 digits | Names in Devanagari or Odia script |
| Twelve-digit numbers, with or without a space or hyphen between groups of four; email addresses | Phone numbers broken by more than four spaces or hyphens |
| One to three capitalised words after Mr, Mrs, Ms, Shri, Sri, Smt, Kumari, Dr or Late, or after "name is", "patient name", s/o, d/o, w/o, c/o, "son of", "daughter of", "wife of", "husband of", or a word such as "patient" or "girl" followed by "named" | |

- The confirmed cause at closing is one of a fixed list of keys, so it cannot carry free text. A block name the gazetteer does not recognise is masked like other free text before it is stored (`_locate` in `backend/app/services/pipeline.py`).
- Voice notes go to Gnani as audio, so a name spoken in a clip reaches Gnani before any masking.
- Recall lists hold synthetic people only. The API takes a count and a village, never a person, and `add_recall_people` in `backend/app/services/incidents.py` writes names like "Test Person 07" and numbers like "00000-00007".
- The hostel report (`HostelReportIn`) holds a date, counts present and sick, symptoms and an optional note. It has no name field.

## Alert safety

- `build_cap` in `backend/app/services/cap.py` always writes status `Exercise`, a `note` saying the file is prototype output not sent to any alerting channel, the sender `afterbell-prototype@afterbell.invalid` on the reserved `.invalid` domain, the sender name "Afterbell prototype (exercise, not an authority)", a `PrototypeExercise` parameter, and an exercise prefix on each headline in English, Hindi and Odia. It writes no geocodes.
- `validate_cap` reports any status other than `Exercise`, and an Exercise alert without a note, as problems.
- Drafting and approval (`draft_alert` and `approve_alert` in `backend/app/services/alerts.py`) store the draft and log the step. Neither makes a network call; the three clients under outbound requests are the only ones in the app.
- The CAP file downloads as an attachment named `afterbell-exercise-<id>.xml`.

## AI calls

- LLM calls go only through `chat_json` in `backend/app/services/llm.py`, and only when `PRUNE_API_KEY` and `LLM_MODEL` are set. Caching is off for each request (`X-Prune-Cache: off`).
- Each call writes an `AiAudit` row (`backend/app/models/tables.py`), whether it worked or not: purpose, model requested and answered, a SHA-256 hash of the prompt (not its text), local redaction counts, cache hit, fields the gateway masked, receipt signature, error type and latency. Gnani calls write rows too (`_audit` in `backend/app/services/voice.py`). `GET /api/v1/audit` shows the rows.
- The model's answer must validate as `ExtractedFields`. After one retry, the rule-based reader takes over.
- `POST /api/v1/signals/preview`, the public dry run, calls `ingest_signal` with `store=False` and `use_llm=False`, so it never reaches the gateway and stores nothing.

## Known gaps

- The rate limiter lives in one process's memory and resets on restart. It counts per client address, so a caller with many addresses gets many times the limit.
- One shared operator passcode and no user accounts. Every operator action is logged as "Operator".
- The list of signed-out sessions is in memory. If `SANKET_SECRET_KEY` is set and the app restarts, a cookie that was signed out before the restart works again until its 12 hours end.
- The signing key is random per start unless `SANKET_SECRET_KEY` is set, so without it every restart ends all sign-ins.
- The app policy still allows inline style attributes (`style-src-attr 'unsafe-inline'`), and the docs page allows inline style elements.
- `GET /api/v1/briefing/audio` needs no sign-in. With a Gnani key set, a briefing that is not cached costs one text-to-speech call. The briefing text changes only when the data behind it changes (an incident opens, a task is done, a deadline passes), the endpoint is limited to 6 calls a minute per address, and the cache keeps the newest 40 clips.
- SQLite on an ephemeral disk. On a free host the disk is wiped on restart, so reports, incidents and audit rows are lost; seeding restores only the reference data and the demo hostel. The file is neither encrypted nor backed up.
- Name masking is pattern-based and misses the cases listed under personal data. Voice notes reach Gnani as audio before any masking.
- `SANKET_TRUSTED_PROXY_HOPS` must match the real number of proxies. Set too high, or with the app reachable around the proxy, a caller can choose its own address. Left at 0 behind a proxy, all callers share one bucket.
- An `AiAudit` row is committed with its request, so a request that fails after the call loses its row.
- The Docker base images are named by tag (`node:22-slim`, `python:3.11-slim`), not by digest. A rebuild can pull a newer base image.

### Closed after review on 12 December 2026

A review of this document found gaps that have since been fixed, each with a test in `backend/tests/test_security.py` or `test_extraction.py`:

| Gap | Fix |
|---|---|
| Signing out did not revoke the session | `clear_session` records the session id; `read_session` refuses it (`test_sign_out_ends_the_session_on_the_server`) |
| A chunked request skipped the body size cap | Refused with 411 (`test_body_without_a_declared_length_is_refused`) |
| Reads had no rate limit | A ceiling of 600 calls a minute per address on every API path (`test_every_api_call_counts_towards_a_ceiling`) |
| The API docs loaded script from a CDN with inline script allowed | The viewer is served from this origin, with no inline script (`test_api_docs_load_no_third_party_code`) |
| Inline style elements were allowed | `style-src 'self'` |
| Grouped phone numbers and Devanagari or Odia digits were not masked | Masked (`test_redaction_catches_grouped_and_indic_digit_numbers`) |
| The confirmed cause and unknown block names were stored unmasked | A fixed list, and masking (`test_closing_takes_only_a_known_cause`, `test_unknown_block_names_are_masked_like_other_free_text`) |
| The spoken briefing changed every minute, so each visit could cost a call | The text is stable and the audio cache is bounded |
| Indirect packages were not pinned | `backend/requirements.lock` |

## Tests

`backend/tests/test_security.py` covers public reads, writes needing an operator or key, the cookie flags and request header, sign-out ending the session, the login limit, the ceiling on all API calls, validation errors that do not echo input, the 413 cap and the 411 refusal, paths that try to leave the build folder, the API docs page, the fixed list of causes, the security headers and the plain 404. Other tests that cover the measures above:

- `backend/tests/test_alerts_api.py`: `test_drafting_needs_operator_sign_in`.
- `backend/tests/test_voice.py`: `test_voice_note_needs_operator_and_masks_phone_numbers`.
- `backend/tests/test_extraction.py`: `test_redaction_masks_phones_and_cued_names`, `test_redaction_catches_grouped_and_indic_digit_numbers`, `test_unknown_block_names_are_masked_like_other_free_text`.
- `backend/tests/test_pipeline.py`: `test_recall_list_is_synthetic`, `test_preview_stores_nothing`, `test_partner_example_page_is_served`.
- `backend/tests/test_llm_gateway.py`: `test_extraction_goes_through_the_gateway_and_is_audited`, `test_public_dry_run_never_calls_the_gateway`.
- `backend/tests/test_cap.py`: `test_generated_alert_is_a_valid_exercise` and the XML tests above.
- `backend/tests/test_sachet.py`: `test_url_allowlist`, `test_links_to_other_hosts_are_never_fetched`, `test_active_alerts_are_rechecked_with_if_none_match` and the XML tests above.

`make test` runs them, and CI runs them on every push (`.github/workflows/ci.yml`), along with the lint, the frontend build and a container that is built and started. `pip-audit` on `backend/requirements.txt` and `npm audit` on the frontend reported no known vulnerabilities on 12 December 2026.
