# Sanket: project instructions

Read this before every task in this repo. The full build brief is in `BUILD_PROMPT.md`.

## What we are building

Sanket (ସଙ୍କେତ, Odia for "signal") is a hackathon prototype: a response-coordination hub for sudden health emergencies in Odisha, India, such as poisoned liquor, outbreaks in school hostels and snakebite. It takes in reports from many sources, opens one incident record, shows whether the district is ready to treat it (antidote, anti-venom, dialysis), assigns tasks with deadlines, drafts the public alert in the official alert format, and keeps a timed record of every step.

It is for HackOdisha 6.0, an online 36-hour hackathon. Submission closes at about 12:00 IST on 13 December 2026 (the team confirms the exact time on Devfolio). The judges are mostly startup founders and software engineers. They watch a 3-minute demo video and open the live link without logging in.

## Why it is shaped this way

Use these to make judgment calls where the spec is silent.

- **Detection was not what failed.** In the Simulia hooch tragedy (Balasore district, December 2026, 42 dead), officials knew of the deaths within hours. What failed came after: the cause was not treated as methanol early, the antidote was not stocked anywhere in the state, and exposed people kept arriving at hospital for days. So Sanket is about readiness and response. Never describe it as "early detection" or an "outbreak radar".
- **News scanning already exists.** India's National Centre for Disease Control runs an AI news scanner (Health Sentinel, built by Wadhwani AI). Do not build or pitch one.
- **Other teams are building single apps for one hazard and one kind of user.** Our difference is being the hub between them: many inputs, one incident record, output in the official standard. Things that make the hub real (an open intake API, the live official alert feed, standards-compliant alert output, a replay of a real event) matter more than extra screens.
- **Time is the scarcest thing.** A smaller product that works beats a bigger one that half works. The team may need to submit at any moment.

## Rules that hold for the whole build

1. **Label real and simulated data everywhere.** Every stored record carries `is_simulated`, and the UI shows a "Real" or "Simulated" badge beside anything a viewer could mistake for fact. The judges are technical; one mock number passed off as real would cost the whole project its credibility. Real: national outbreak reports, the official alert feed, the Simulia timeline. Simulated: ambulance calls, drug stock, hospital beds, hostel reports, people on recall lists, alert delivery.
2. **Do not invent facts.** Statistics, dates and quotes about the real world come only from the facts table in `BUILD_PROMPT.md`, each shown with its source link. Do not invent phone numbers, helplines, facility stock, testimonials or model metrics. Model metrics are computed from a held-out split and shown with the sample size.
3. **Sanket is not an official system and must not look like one.** No government emblems, logos or look-alike branding. Every page carries a visible "Prototype, not an official alert system" ribbon. Alerts are drafted and previewed but never sent anywhere, and generated alert files use the `Exercise` status. A realistic-looking poison-liquor alert that escaped the demo could cause real panic.
4. **No real personal data.** People on recall lists are synthetic, with obviously fake names and phone numbers. Hostel reporting collects counts and symptoms, never children's names. Redact names and phone numbers locally before any text goes to an LLM.
5. **Medical content stays at decision-support level.** Playbooks tell officials who to notify and what to check. They name standard elements of care already reported in the sources (antidote, dialysis, anti-venom) but give no doses or treatment protocols. Rule-based flags are labelled as rule-based, and every playbook says clinicians decide treatment.
6. **Everything works with no API keys.** Each external service (LLM, voice, trained model, official feed) has a local fallback, and the UI says which mode is active. Sponsor sign-ups may lag, and the demo cannot depend on a live third-party call.
7. **The main branch always runs.** Commit small, run the tests and the app before each commit, and never leave the app broken between milestones.

## Stack and layout

One container, one service. This keeps deployment to a single step.

- Backend: Python 3.11+, FastAPI, SQLModel on SQLite, httpx, pydantic v2, pytest.
- Frontend: React, Vite, TypeScript, Tailwind, react-leaflet with OpenStreetMap tiles. FastAPI serves the built frontend.
- If the team says they already have a stack, use theirs and keep the same API shape.

```
backend/app/        main.py, api/, core/, models/, services/, ml/, data/
backend/scripts/    ingest_ncdc.py, build_dataset.py, seed.py
backend/tests/
frontend/
examples/partner-app/   tiny client that posts a report to the hub
docs/               ADAPTION.md, DEPLOY.md, SECURITY.md, DATA.md
README.md  SUBMISSION.md  DEMO_SCRIPT.md  HUMAN_TODO.md
Dockerfile  Makefile  .env.example
```

Create these Makefile targets early and keep them working: `make dev` (backend and frontend with reload), `make test`, `make seed` (idempotent), `make build` (frontend build plus backend checks), `make docker`.

## Conventions

- Store times in UTC, display them in IST (Asia/Kolkata). The incident clock and the replay depend on this being right.
- District names vary by source (Sonepur/Subarnapur, Keonjhar/Kendujhar, Balasore/Baleshwar and others). Normalise through one alias table on the way in.
- Thresholds, playbooks and scenario data live in JSON files under `backend/app/data/`, not in code, so the team can tune them without a rebuild.
- Seeding is idempotent and runs on startup, because free hosting wipes the disk on restart.
- Look and feel: calm control room. Navy `#14213D`, warm white `#FBFAF6`, orange accent `#E8833A`, Space Grotesk for headings and Inter for text. Severity is never shown by colour alone; always pair it with a word.

## Security baseline

The app will be scanned by a security tool (ArgosX) for one of the prizes, and it handles health-related data.

- Reads are public. Operator actions need a passcode from the environment, exchanged for a signed HttpOnly cookie. Partner apps posting reports need an API key header. Rate-limit all write endpoints.
- Validate every input with pydantic. Use the ORM for all queries. Return generic errors, never stack traces.
- Parse external XML with `defusedxml`. Fetch only from an allowlist of hosts. Escape everything written into generated XML and HTML.
- Set security headers and a strict CORS allowlist. Pin dependencies. No secrets in the repo; provide `.env.example`.

## Sponsor tools and what each is for

| Tool | Job in Sanket | Environment variables |
|---|---|---|
| Prune (LLM gateway) | All LLM calls go through it. Its PII shield and signed receipts feed the audit trail. | `PRUNE_API_KEY`, `PRUNE_BASE_URL`, `LLM_MODEL` |
| Adaption (model training) | Trains the likely-cause model on real outbreak reports. | Named after reading its docs; `CAUSE_MODEL_BACKEND=baseline` or `adaption` |
| Gnani (voice) | Hindi and English speech for officials. It does not support Odia. | `GNANI_API_KEY` |
| ArgosX (security scan) | The team scans the deployed app; you fix what it finds. | none |

Other variables: `SANKET_OPERATOR_PASSCODE`, `SANKET_API_KEYS`, `DATABASE_URL`.

Read each tool's current documentation before writing its integration. If the docs are unreachable or a key is missing, leave a working fallback and a clear note in `HUMAN_TODO.md`. Do not guess an API.

## Working with the team

- Work through the milestones without waiting for approval. Stop only for things a person must do: accounts and keys, deployment, review of Odia text, recording the video. Ask for those in one batch and keep going on something else.
- After each milestone: run tests, run the app and look at the screen you changed, commit, then post a short status (what works now, what is simulated, what comes next).
- If something takes more than about twice its time box, cut scope and say what you cut.
- If teammates are running other sessions, stay inside the folders the team assigns you.
- When you finish, say plainly what is done, what is stubbed, and what you could not verify.
