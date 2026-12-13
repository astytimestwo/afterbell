# Afterbell

**A response-coordination hub for sudden health emergencies in Odisha. Prototype, not an official alert system.**

Built for HackOdisha 6.0. The name is for what has to happen after the alarm bell rings: the response.

![The command view: the Odisha map with open incidents, the most severe incident with its clock, and the state's figures](docs/img/command-view.png)

## The problem

On the evening of 2 December 2026, people in and around Simulia, Balasore district, drank country liquor laced with methanol. By 9 December the toll stood at 42 ([Hindustan Times](https://www.hindustantimes.com/india-news/methanol-found-in-hooch-linked-to-42-deaths-in-odisha-101796786688219.html)).

Officials knew of the deaths within hours. What failed came after. On the morning of 3 December the cause was still described as "food poisoning or liquor" ([Sambad English](https://sambadenglish.com/latest-news/spurious-liquor-claims-seven-lives-in-odishas-baleshwar-12861640)). The antidote, fomepizole, was not available in Odisha and reached the state on the night of 4 to 5 December ([OTV](https://odishatv.in/odisha/odisha-hooch-tragedy-life-saving-fomepizole-injection-rushed-from-delhi-for-critical-patients-12868503), [New Indian Express](https://www.newindianexpress.com/states/odisha/2026/Dec/05/odisha-hooch-tragedy-toll-rises-to-36-as-accused-liquor-trader-dies-in-judicial-custody)). New patients kept arriving at SCB hospital until 7 December ([New Indian Express](https://www.newindianexpress.com/states/odisha/2026/Dec/12/odisha-death-toll-rises-to-21-at-scb-mch-16-in-icu)).

Detection was not the gap. Readiness and response were. Afterbell is built for that part.

## What Afterbell does

Other tools handle one hazard for one kind of user. Afterbell is the switchboard between those tools, field reporters and the official systems: many inputs, one incident record, output in the official standard.

1. **Takes reports from many sources.** Free text from a health worker, a hospital or an ambulance log, a daily count from a hostel, or a report from another app over an API. English, Hindi or Odia.
2. **Opens one incident.** Explainable rules decide what a report means. Two reports from neighbouring blocks within 24 hours join the same incident. The page says which rule fired and with what numbers.
3. **Shows whether the district can treat it.** A readiness panel lists the antidote, anti-venom, dialysis and beds within reach, with every factor behind the score.
4. **Assigns the work.** A playbook becomes a task list with owners and deadlines, and a clock records each step. The timed record downloads as one document, for the inquiry that follows.
5. **Drafts the public alert in the official format.** English, Hindi and Odia text plus a CAP 1.2 file, always with status `Exercise`. Nothing is sent.
6. **Replays a real event.** The Simulia timeline, with sources, beside what Afterbell would have shown from the first three reports.

![The Simulia replay: the moment as a caption, where things stand on a small board, and the real and simulated steps on one timeline](docs/img/replay.png)

The replay is exact about its claim: it shows that the antidote gap and the recall list would have been visible within minutes of the first reports. It does not claim that the antidote would have arrived sooner or that lives would have been saved.

## What is real and what is simulated

Every screen marks this. Solid outline means real, dashed outline means simulated.

| Real | Simulated |
|---|---|
| District boundaries ([DataMeet](https://github.com/datameet/maps/tree/master/Districts), CC BY 2.5 IN) | Reports, incidents, tasks and clocks |
| 41 hospital names and locations ([OpenStreetMap](https://www.openstreetmap.org/copyright), ODbL) | Drug stock, dialysis slots and beds |
| 6,821 outbreak rows from 142 national weekly reports, 2024 to week 38 of 2026 ([NCDC](https://ncdc.mohfw.gov.in/includes/WeeklyOutbreaks.php)) | The hostel and its daily counts |
| Live official alerts ([SACHET](https://sachet.ndma.gov.in/CapFeed), National Disaster Management Authority) | People on recall lists (synthetic, with obviously fake names) |
| The Simulia timeline, each event with its source | Drafted alerts and every operator action in the replay |

The full list, with every fact and its source link, is in [`backend/app/data/sources.json`](backend/app/data/sources.json) and on the About screen. Every source was re-opened on 12 December 2026. Three facts from our early notes did not survive that check and were changed; see [docs/DATA.md](docs/DATA.md).

## Architecture

One container, one service. FastAPI serves the API and the built React frontend.

```mermaid
flowchart LR
  subgraph IN[Inputs]
    R1["Health worker, hospital, ambulance log"]
    R2[Hostel daily count]
    R3[Partner app with API key]
  end

  subgraph HUB["Afterbell hub: FastAPI and SQLite"]
    A[Mask names and phone numbers] --> B["Read the report: keyword rules (an LLM gateway only if a key is set)"]
    B --> C[Detection rules]
    C --> D["Incident: clock, playbook tasks, recall list"]
    M[Likely-cause model] --> D
    D --> E[Readiness panel]
    D --> F["Alert composer: CAP 1.2, status Exercise"]
    G["Audit table: every AI call"]
  end

  R1 --> A
  R2 --> C
  R3 --> A
  S[(SACHET official alert feed)] --> HUB
  N[(NCDC weekly outbreak reports)] --> M
  O[("OpenStreetMap hospitals, DataMeet boundaries")] --> E
  HUB --> UI["React app: command view, incident, readiness, history, replay, audit"]
  HUB --> API[Hub API for other apps]
```

- Backend: Python 3.11, FastAPI, SQLModel on SQLite, httpx, pydantic v2, pytest.
- Frontend: React, Vite, TypeScript, Tailwind. The map is drawn in the page as SVG from the district boundary file, so it needs no tile server.
- Thresholds, playbooks, alert templates and scenarios are JSON files in `backend/app/data/`, so they can be tuned without a rebuild.
- The database is seeded on every start, because free hosting wipes the disk.

## Run it

Needs Python 3.11 or newer and Node 20 or newer. No API keys are needed.

```bash
python -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements-dev.txt      # Windows: backend\.venv\Scripts\pip
cd frontend && npm ci && npm run build && cd ..
backend/.venv/bin/python -m uvicorn app.main:app --app-dir backend --port 8000
```

Open http://localhost:8000. The server log prints a throwaway operator passcode and a partner API key for the local run.

| Make target | What it runs |
|---|---|
| `make install` | Creates the Python environment and installs both sets of dependencies |
| `make dev` | Backend on port 8000 and the Vite dev server on port 5173, both with reload |
| `make test` | `pytest` in `backend/` (121 tests) |
| `make seed` | `python backend/scripts/seed.py`, safe to run again and again |
| `make build` | Frontend build, lint and the tests |
| `make docker` | `docker build -t afterbell .` |

Deployment steps for Render, Railway and Fly are in [docs/DEPLOY.md](docs/DEPLOY.md). CI runs the tests, builds the frontend, and builds and starts the container on every push. Environment variables are listed in [`.env.example`](.env.example).

## Try it in three minutes

No sign-in is needed for any of this.

1. **Command view** (`/command`; `/` opens a short scrolling presentation that ends there): the Odisha map, the most severe open incident with its running clock, and four figures for the state. Switch the map to "History" for real outbreak counts per district, and read today's official alerts under the map.
2. **Replay** (`/replay`): press Play. Real events on the left, simulated reports on the right, and the incident page below as it would have looked at each moment.
3. **The hostel incident**: on the command view, open "Hostel cluster". Six days of counts crossed the threshold and the model suggests viral hepatitis. The same district had a real hepatitis A and E outbreak in August 2026.
4. **Reports** (`/report`): pick a sample report and press "Dry run". You see what was read from it, which rule fires and where it would be routed. Submitting for real needs the operator passcode.
5. **For other apps**: the hub API at `/api/docs`, and a partner example at `/partner-app/` that reports a snakebite and gets the nearest stocked facility back.

## The likely-cause model

For outbreak-type illness Afterbell suggests a cause group from what is known before lab results: symptoms, setting, exposure, age group and month.

- **Data:** 6,821 outbreaks from the national weekly reports, all of India. Sentences about lab results and all disease names are removed first, because the reports usually state the diagnosis and a model that reads it learns nothing useful. The model input is a structured feature text, built the same way for live reports.
- **Split:** by time. Trained on 5,443 outbreaks up to week 6 of 2026, tested on the 1,378 that came after. No outbreak is in both sets.
- **Baseline:** TF-IDF plus logistic regression (scikit-learn). Settings were chosen on a validation slice of the training weeks, not on the test weeks.

| Measured on the 1,378 held-out outbreaks | |
|---|---|
| Accuracy | 73.1% |
| Macro-F1 | 0.570 |
| For comparison, always guessing the commonest group | 29.1% |

| Cause group | Test outbreaks | Precision | Recall | F1 |
|---|---|---|---|---|
| Rash illness | 401 | 0.99 | 0.96 | 0.98 |
| Diarrhoeal or water-borne illness | 283 | 0.72 | 0.65 | 0.69 |
| Food poisoning | 208 | 0.60 | 0.73 | 0.66 |
| Viral hepatitis or jaundice | 171 | 0.74 | 0.70 | 0.72 |
| Mosquito-borne illness | 144 | 0.72 | 0.69 | 0.70 |
| Other or unknown fever | 63 | 0.39 | 0.33 | 0.36 |
| Typhoid | 43 | 0.21 | 0.30 | 0.25 |
| Encephalitis | 42 | 0.71 | 0.76 | 0.74 |
| Scrub typhus or leptospirosis | 23 | 0.04 | 0.04 | 0.04 |

The model is weak on rare groups and it suggests, it does not diagnose. Methanol and snakebite never go to the model: the national reports almost never contain them, so they are set by rules, and the UI says which is which. The app recomputes these numbers at startup and shows them on the History screen.

## Sponsor tools used

Stated as it is today. Each has a working fallback and the UI says which mode is active.

| Tool | Job in Afterbell | State |
|---|---|---|
| **Prune** (LLM gateway) | Every LLM call goes through it: report extraction, with caching switched off per request (`X-Prune-Cache: off`) and the report's unique id in the prompt, so two similar field reports can never share an answer. The gateway's metadata (model that answered, cache flag, masked fields, signed receipt) is stored in the audit table and shown on the Audit screen. | Not used in the submitted build: no key was set up, so reports are read by the keyword rules and the UI says "Rule-based mode". The client stays in the code, written to Prune's docs and tested against a fake gateway (`backend/tests/test_llm_gateway.py`); it has never run against the real service. |
| **Adaption** (model training) | Training the likely-cause model on the outbreak data. The dataset is exported as prompt and completion pairs (5,443 training rows). | Not used in the submitted build: no Adaption model was trained, so the app uses the scikit-learn baseline and shows only its numbers. The exported dataset and the steps stay in the repo ([docs/ADAPTION.md](docs/ADAPTION.md)). |
| **Gnani** (voice) | A spoken briefing for officials in Hindi or English, and voice notes turned into report text. Gnani does not support Odia, so Odia alerts are text only. | Not used in the submitted build: no key was set up, so the briefing is shown as text and the UI says "Voice is off". The client stays in the code, tested against a fake provider (`backend/tests/test_voice.py`); it has never run against the real service. |
| **ArgosX** (security scan) | Scanning the deployed app. | Not scanned yet. The measures taken, the gaps closed after our own review and the gaps still open are in [docs/SECURITY.md](docs/SECURITY.md). |

## Hub API

Two endpoints make Afterbell a hub other apps can use. Full description at `/api/docs`.

```
POST /api/v1/signals                     (X-API-Key header)
{"text": "Snakebite reported ...", "hazard_hint": "snakebite", "lat": 21.55, "lon": 86.87, "count": 1}
```

The answer carries the signal id, the incident it opened or joined, the rule that fired and routing advice.

```
GET /api/v1/readiness/nearest?item=anti_venom&lat=21.55&lon=86.87
```

The nearest facilities holding the item, each marked simulated. The example client is in [`examples/partner-app/`](examples/partner-app/).

## Limits

- A hackathon prototype built in 36 hours. Not an official system, and not connected to any government channel.
- All stock, reports and incidents are simulated. The readiness score is only as good as the stock data behind it, and here that data is invented.
- The rule-based reader works from keyword lists and misses unusual wording. Its Hindi and Odia terms, and the Hindi and Odia alert texts, were machine-drafted and are marked as needing review.
- Phone numbers in the usual formats are masked. Names are masked only where the wording gives them away.
- Playbooks are decision support: who to notify and what to check. No doses, no treatment steps. Clinicians decide treatment.
- Distances are straight lines, and neighbouring blocks are approximated by distance.
- The database is rebuilt on every restart.

## Repository layout

```
backend/app/        main.py, api/, core/, models/, services/, ml/, data/
backend/scripts/    ingest_ncdc.py, build_dataset.py, train_baseline.py, seed.py and the data builders
backend/tests/      121 tests, no network needed
frontend/           React app
examples/partner-app/   a tiny client that posts a report to the hub
docs/               DEPLOY.md, DATA.md, SECURITY.md, ADAPTION.md, DESIGN.md
SUBMISSION.md  DEMO_SCRIPT.md
```

## Sources

Every real-world fact in the app, with its link, is in [`backend/app/data/sources.json`](backend/app/data/sources.json). The main ones:

- Simulia: [Hindustan Times](https://www.hindustantimes.com/india-news/methanol-found-in-hooch-linked-to-42-deaths-in-odisha-101796786688219.html), [New Indian Express, 12 Dec](https://www.newindianexpress.com/states/odisha/2026/Dec/12/odisha-death-toll-rises-to-21-at-scb-mch-16-in-icu), [OTV](https://odishatv.in/odisha/odisha-hooch-tragedy-life-saving-fomepizole-injection-rushed-from-delhi-for-critical-patients-12868503), [Sambad English](https://sambadenglish.com/latest-news/spurious-liquor-claims-seven-lives-in-odishas-baleshwar-12861640), [The Hindu](https://www.thehindu.com/news/national/odisha/odisha-hooch-tragedy-toll-increases-as-more-die-during-treatment/article71783373.ece)
- Snakebite and other deaths in Odisha: [The Pioneer](https://dailypioneer.com/india/lightning-drowning-snakebites-kill-6578-in-odisha-in-two-years), [OTV](https://odishatv.in/odisha/snakebite-deaths-raise-alarm-as-delayed-treatment-beyond-golden-hour-claims-lives-in-odisha-12042155)
- Hostels: [New Indian Express, March 2025](https://www.newindianexpress.com/states/odisha/2025/Mar/09/houses-of-horrors)
- Existing systems: [Health Sentinel paper](https://arxiv.org/html/2506.19548v2), [IHIP](https://idsp.mohfw.gov.in/index4.php?lang=1&level=0&linkid=454&lid=3977), [SACHET](https://sachet.ndma.gov.in/About)
- Data: [NCDC weekly outbreak reports](https://ncdc.mohfw.gov.in/includes/WeeklyOutbreaks.php), [OpenStreetMap](https://www.openstreetmap.org/copyright), [DataMeet](https://github.com/datameet/maps/tree/master/Districts), [OASIS CAP 1.2 schema](https://docs.oasis-open.org/emergency/cap/v1.2/CAP-v1.2.xsd)
