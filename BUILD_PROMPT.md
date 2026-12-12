# Build brief: Sanket

Read `CLAUDE.md` first (repo root, or pasted above this message). It has the standing rules. This file is the task.

## The task

Build Sanket, a response-coordination hub for sudden health emergencies in Odisha, as a deployed web app with a public repo, ready to submit to HackOdisha 6.0 by about 12:00 IST on 13 December 2026. The research and scoping are done; your job is to build it well and fast.

The one-line pitch: other teams built one app for one hazard; Sanket is the switchboard between those apps, field reporters and the official systems.

**Done means:**
- A signed-out judge can open the live link and, within three minutes, see: the Odisha map with real outbreak history, today's real official alerts, a hostel cluster being flagged, and the Simulia tragedy replayed with the methanol playbook, the readiness panel showing zero antidote, the recall list, the drafted alert and the incident clock.
- Every number on screen is either real with a source or labelled simulated.
- The repo has a README, tests that pass, and the submission pack described at the end.
- The app runs with no API keys, and gets better when keys are present.

## Before you write code

Spend about ten minutes on this, then start.

1. **Check what you can reach.** Find out whether this environment has open internet (try the data sources in Appendix D), whether Docker and Node are available, and what the current time is. Plan around what you find.
2. **Write `HUMAN_TODO.md` and show it to the team** so they work in parallel with you. It lists what only they can do:
   - Sign up for Prune and vault a provider key there; give you `PRUNE_API_KEY` and the model id for `LLM_MODEL`.
   - Sign up for Adaption through the hackathon referral link (every teammate), and be ready to upload a dataset.
   - Sign up for Gnani and create an API key.
   - Sign up for ArgosX (the scan happens after deployment).
   - Create the GitHub repo and pick a host for one Docker container (Render, Railway or Fly).
   - Have an Odia speaker review three short alert templates.
   - Record the demo video and fill in the Devfolio form.
3. **Resolve these unknowns early.** The person who wrote this brief could not verify them:
   - Adaption's API or upload flow (only its homepage was read).
   - The URL of SACHET's Odisha-only feed (the all-India feed is confirmed).
   - Whether Prune lets you turn caching off per request.
   - Whether the `edge-tts` library has a usable Odia voice.
   - A properly licensed Odisha district boundary file.

## Build order

Each milestone ends with tests passing, the app running and a commit. Milestones 1 to 5 are the submission. Aim to have them deployed by about 04:00 IST on 13 December, and stop adding features at 09:00 so the team has time to scan, record and submit. If you are behind, cut from the bottom.

| # | Milestone | Check before moving on |
|---|---|---|
| 1 | Skeleton: API, database, idempotent seed, map of Odisha with districts, prototype ribbon, Dockerfile. Hand the team `docs/DEPLOY.md` so the live link exists from the first hour. | `make dev` shows the map; `make docker` builds; health endpoint responds. |
| 2 | Intake to incident: report intake, extraction, detection rules, incident page with clock, tasks and playbook. | Posting the three Simulia test reports opens one critical incident with the methanol playbook. |
| 3 | Simulia replay and readiness panel. This is the centre of the demo. | The replay runs start to finish with no network and no keys. |
| 4 | Official alerts in and out: SACHET feed on the home screen, alert composer with CAP file output. | A generated alert parses as valid CAP 1.2 with status `Exercise`. |
| 5 | Hostel daily mode, outbreak history map, cause model baseline with measured accuracy, dataset export for Adaption. | The Sonepur hostel scenario is flagged; the metrics card shows a computed number and sample size. |
| 6 | Hub API with the partner example (snakebite routing). | The example page posts a bite report and gets back the nearest stocked facility. |
| 7 | Voice: Odia alert audio, Gnani briefing in Hindi or English. | Audio plays, or the UI says voice is off. |
| 8 | Adaption model switched in, audit page, learning-loop export. | Side-by-side metrics for baseline and Adaption on the same test set. |
| 9 | Stretch: inquiry report export, assistant that answers from the database. | |

Security hardening, the README and the submission pack are not a milestone; do them as you go and finish them before 09:00.

## Specification

### 1. Data model

Keep it small. Suggested tables:

- `signals`: one incoming report. Source, received time, raw text, extracted fields, district, block, coordinates, `is_simulated`.
- `incidents`: hazard, status, severity, place, opened time, playbook, the signals attached to it.
- `incident_events`: the clock. Stage, time, actor, note. Stages: first signal, incident opened, cause suspected, officials notified, antidote requested, antidote dispatched, first patient treated, alert drafted, alert approved, closed.
- `tasks`: incident, title, owner role, due time, status.
- `facilities` and `stock`: hospitals and what they hold (fomepizole, medical ethanol, dialysis slots, anti-venom, ventilator beds, ICU beds).
- `exposed_persons`: synthetic recall list with a contact status.
- `official_alerts`: cached items from the SACHET feed.
- `outbreak_history`: rows parsed from the national weekly outbreak reports.
- `alerts_out`: drafted alerts with their text per language and the CAP file.
- `ai_audit`: every LLM call with purpose, model, input hash, and the gateway's receipt fields.

### 2. Intake and extraction

Reports arrive as free text (typed, or transcribed voice) from a hostel warden, a health worker, a hospital, a simulated ambulance log or a partner app. Turn each into structured fields: reporter type, place, number ill, deaths, symptoms as a normalised English list, exposure (liquor, shared meal, water source, animal bite, none known), onset time, setting (hostel, village, feast, worksite).

- With a Prune key: one LLM call through the gateway using the OpenAI-compatible SDK, returning JSON validated by pydantic. Retry once on invalid JSON, then fall back.
- Without a key: a rule-based extractor with keyword lists in English, Hindi and Odia transliteration. The UI shows "Rule-based mode".
- Redact names and phone numbers locally before the call, and store what the gateway says it masked.

**Watch for:** Prune has a semantic cache that reuses answers for similar prompts. Two different field reports with similar wording must never share an extraction, because the counts and places differ. Turn caching off for these calls if the docs allow it; otherwise put the signal's unique id in the prompt. Log `cache_hit` in the audit table either way.

### 3. Detection and likely cause

Detection is rule-based and explainable. Each incident page has a "Why was this flagged?" box that shows the rule and the numbers. Starting thresholds, kept in a JSON file:

- **Suspected methanol (critical):** liquor exposure plus any of visual disturbance, breathlessness or unconsciousness; or liquor exposure with three or more people ill or any death. Two such signals within 24 hours in the same or neighbouring block join one incident.
- **Hostel cluster:** today's sick count is at least 3 and at least double the hostel's 7-day average, or at least 10% of residents.
- **General cluster:** five or more people with the same syndrome in one block within 48 hours.
- **Snakebite:** every report opens a routing request immediately; there is no cluster logic.

The likely cause comes from two places, and the UI says which:
- Rules, for methanol and snakebite. The national outbreak reports almost never include these, so no model can learn them from that data.
- The cause model, for outbreak-type illness (section 10).

### 4. Incidents, clock, tasks and playbooks

An incident page shows the header (hazard, place, severity, running clock), the "why flagged" box, the playbook as a task list with owner roles and deadlines, the readiness panel, the recall list where relevant, the alert composer and the timeline.

Playbooks are JSON. Write three:

- **Suspected methanol poisoning.** Notify the chief district medical officer and the collector. Tell receiving hospitals to treat as suspected methanol until ruled out, under their own clinical protocol, and to contact the National Poisons Information Centre. Check antidote and dialysis availability and request stock from the nearest site that has it. Start recall of everyone who drank from the same source, including people who feel well, because symptoms can appear 12 to 24 hours later. Ask excise and police to seal the source and trace the seller's customers. Draft the area alert.
- **Hostel outbreak.** Block medical officer visit within 24 hours, water testing and chlorination, kitchen check, daily count follow-up for seven days, report into the national surveillance platform (IHIP).
- **Snakebite.** Route to the nearest facility with anti-venom and a ventilator, notify the local health worker, and tell the family to go straight to hospital.

Do not add doses or treatment steps. If you include the poison centre's phone number, take it from the AIIMS page in Appendix D; do not write one from memory.

### 5. Readiness

For each district and hazard, a score from 0 to 100 with every factor visible: stock of the needed items within reach, distance to the nearest stocked facility, dialysis or ventilator availability, and seasonal risk. Seasonal risk comes from the real outbreak history for outbreak-type hazards. For snakebite there is no monthly data, so use a monsoon weighting and label it an assumption.

Facilities: pull real hospital names and locations for Odisha from OpenStreetMap if reachable; otherwise seed one district headquarters hospital per district plus SCB Medical College and Hospital, Cuttack. All stock figures are simulated and labelled. One stock fact is real and should drive the demo: during Simulia, fomepizole was not available anywhere in Odisha and was flown in from New Delhi.

### 6. Official alerts in, standard alert out

**In.** Fetch SACHET, the national disaster alert feed, on the server every few minutes and cache it. Show Odisha's alerts on the home screen with "live" or "cached at" and the time. Prefer the Odisha feed if you can find its URL on the feed list page; otherwise filter the all-India feed by Odisha district names. Each feed item links to a CAP XML file with area details. If the feed is unreachable, show the last cached copy and say so.

When this brief was written (12 December 2026), the all-India feed for 6 to 12 December held only weather, fog, avalanche, forest-fire and test alerts, and nothing about the poisoning. That observation is the reason for the next part. Re-check it against the live feed before the team repeats it, and note that the feed did not go back to 3 to 5 December.

**Out.** The alert composer drafts a short alert in English, Hindi and Odia from the incident's fields, and produces a CAP 1.2 XML file: category Health, status `Exercise`, a note saying it is a prototype, a sender id on an `.invalid` domain, and one info block per language. Read SACHET's CAP structure guide if reachable and follow its conventions. Describe the result as "format-ready for the official channel", never as connected to it: only authorised agencies can publish there.

Odia and Hindi text drafted by the LLM is marked "machine-translated, needs review" until an operator approves it. Keep three fixed templates (methanol recall, hostel outbreak, snakebite) so the team's Odia speaker has a small, fixed thing to review.

### 7. Simulia replay

This is the centre of the demo. A player with a time scrubber and speed control runs a scenario file with two tracks side by side:

- **What happened:** the real events from Appendix B, each with its source link.
- **With Sanket (simulation):** invented reports injected at plausible times, run through the real pipeline, so the viewer watches the incident open, the methanol rule fire, the readiness panel show zero fomepizole in the state, the out-of-state request task appear, the recall list fill and the alert get drafted.

Suggested simulated reports, all labelled simulated: 3 December 06:10, a health worker's voice note from Simulia block (four men who drank country liquor last night are vomiting and cannot see properly, one is unconscious); 06:40, an ambulance log from Khaira block (two similar patients); 07:15, a health centre (six patients, one death).

Be exact about what the replay claims. It shows that the antidote gap and the recall list would have been visible within minutes of the first reports. It does not claim that the antidote would have arrived sooner or that lives would have been saved. Put that sentence on the replay screen.

The replay must run with no network and no keys, since it will be recorded for the video.

### 8. Hostel daily mode

A mobile-friendly form: hostel, date, residents present, number sick, symptoms ticked from a list, optional note. No names. A hostel page shows the last 14 days and whether today crossed the threshold.

Seed one scenario: a simulated residential school hostel in Subarnapur (Sonepur) district with counts of 1, 0, 2, 1, 6, 9 over six days and symptoms of fever, yellow eyes and vomiting. The cause model should suggest water-borne hepatitis. Link it to real history: the same district had a real hepatitis A and E outbreak in August 2026 (Appendix C).

### 9. Hub API and the partner example

Two public endpoints make Sanket a hub that other apps can use:

- `POST /api/v1/signals` (API key required): any app sends a report with a hazard hint, text, coordinates and count. The response includes the signal id, the incident it joined, and routing advice.
- `GET /api/v1/readiness/nearest?item=anti_venom&lat=..&lon=..`: the nearest facilities holding that item, each marked simulated.

Publish the OpenAPI docs. In `examples/partner-app/`, build a single small page that reports a snakebite and shows the routing answer. This is how snakebite appears in Sanket: routing only. Do not build snake identification, and do not name or copy any other team's project.

### 10. Cause model: dataset, baseline and Adaption

**Data.** The National Centre for Disease Control publishes a weekly outbreak report as a PDF. Each row has an id, state, district, disease, cases, deaths, start date, report date, status and a narrative. Parse all of India for 2024 to 2026; Odisha rows also feed the history map. See Appendix C for the format, fixture rows and known traps. Time-box ingestion to about 90 minutes. If it runs over, keep what parsed cleanly (2026 alone is fine) and move on.

**Labels.** Map the reported diseases to about ten cause groups: diarrhoeal and water-borne, food poisoning, viral hepatitis or jaundice, typhoid, mosquito-borne (dengue, chikungunya, malaria), scrub typhus and leptospirosis, rash illnesses (measles, chickenpox, mumps), encephalitis, toxic exposure, other or unknown fever. Keep the mapping in a JSON file.

**Watch for leakage.** The narratives usually state the answer ("samples tested positive for hepatitis A"). A model trained on the full text learns to read the diagnosis, which tells us nothing. The real task is suggesting a cause from what is known before lab results: symptoms, setting, exposure, age group, season. Strip sentences about lab results and remove disease names from the input. Build the input as the same structured feature text for training rows and for live signals (for example "symptoms: loose motion, vomiting; setting: school hostel; exposure: shared meal; ages: 11-19; month: August"), so training and serving match and reports in any language work after extraction.

**Split and metrics.** Split by time (train on older weeks, test on the most recent) and by outbreak id. Report accuracy and macro-F1 with the test-set size, plus a confusion matrix. Show the real numbers even if they are modest.

**Three backends behind one interface:**
- `baseline`: TF-IDF plus logistic regression in scikit-learn, trained locally. This makes the app work immediately and gives the comparison number.
- `adaption`: the model trained on Adaption. Export `train.jsonl`, `test.jsonl` and the label map, and write `docs/ADAPTION.md` with exact steps for the team to upload and train. Read Adaption's docs before writing the client. If you cannot reach them, leave the adapter stubbed with a clear note.
- Rules, for methanol and snakebite, as in section 3.

When the Adaption model is ready, evaluate it on the same test set and show both results side by side. That comparison is the Adaption track entry.

### 11. Voice

- **Odia alert audio:** try the `edge-tts` Python library with an Odia voice. Generate audio for approved alert templates and cache the files. If there is no usable voice, show the Odia text only and say audio is unavailable.
- **Gnani, for officials:** a spoken morning briefing in Hindi or English, and optional voice input for reports in those two languages. Build the briefing text from database values with a template so the numbers cannot be made up. State in the UI and README that Gnani does not support Odia.

### 12. Audit and the learning loop

- The audit page lists every AI call with its purpose, model, whether personal details were masked, the cache flag and the gateway's signed receipt. Use the field names Prune actually returns.
- When an operator closes an incident with a confirmed cause, append a labelled example to a feedback file and show a counter ("3 confirmed outcomes queued for the next training run"). Do not claim the model retrains itself.

### 13. Screens

1. **Command view (home):** Odisha map with districts shaded by active incidents or readiness, the incident list with running clocks, the official alerts strip, and a data-mode legend.
2. **Incident page:** as in section 4.
3. **Readiness board:** districts by hazards, with scores and the factor breakdown on click.
4. **History:** district-by-month heatmap and table from the real outbreak reports, plus the model metrics card.
5. **Report intake:** hostel form and free-text or voice report, built for a phone.
6. **Replay:** the Simulia player.
7. **Audit.**
8. **About the data:** what is real, what is simulated, every source with its link, and the limits of the prototype.

## Out of scope

No news scraping, snake identification, pharmacy sales signals or feast registration. No real SMS, calls or alert publishing. No user accounts beyond the operator passcode. No native mobile app.

## Deliverables besides the code

- `README.md`: the problem in five lines, what Sanket does, a real-versus-simulated table, an architecture diagram in Mermaid, how to run it, a "Sponsor tools used" section that says truthfully what is integrated and what is stubbed, model metrics, limits, and sources.
- `SUBMISSION.md`: text for the Devfolio fields (the problem it solves, challenges, technologies) and a short paragraph for each sponsor track entered.
- `DEMO_SCRIPT.md`: a 3-minute shot list. Simulia in 30 seconds; a hostel cluster flagged and given a likely cause; Simulia replayed; the official feed and the drafted alert; the audit trail; one closing line.
- `docs/SECURITY.md`: the measures taken, and a place to record the ArgosX score.
- `docs/DATA.md`: each dataset, its source, how it was parsed and what was left out.

## What to tell the team when you finish

What is live and working, what is simulated, what is stubbed and why, the model's measured results, anything from the facts table you could not re-verify, and the list of things still waiting on a person.

---

## Appendix A: facts you may use

These were gathered on 12 December 2026. Show the source beside each number. Before a number goes in the README or the video script, open its link; if the page is gone or says something different, drop the number.

| Fact | Source | How it was checked |
|---|---|---|
| Lightning, drowning and snakebite killed 6,578 people in Odisha in 2023-24 and 2024-25 (3,860 drowning, 2,118 snakebite, 600 lightning). The state paid ₹263.12 crore in ex gratia at ₹4 lakh per death. | https://dailypioneer.com/india/lightning-drowning-snakebites-kill-6578-in-odisha-in-two-years | Read in full |
| Snakebite deaths: 1,147 in 2023-24 and 971 in 2024-25. Doctors say the first hour matters and that visits to traditional healers cost time. | https://odishatv.in/odisha/snakebite-deaths-raise-alarm-as-delayed-treatment-beyond-golden-hour-claims-lives-in-odisha-12042155 | Read in full |
| Simulia: methanol confirmed; 42 deaths. | https://www.hindustantimes.com/india-news/methanol-found-in-hooch-linked-to-42-deaths-in-odisha-101796786688219.html | Search snippet |
| SCB hospital, Cuttack, as of 11 Dec: 84 admitted, 21 died, 15 left against medical advice, 33 still under treatment (16 in ICU). No new patient since the evening of 7 Dec. Eight needed dialysis earlier. | https://www.newindianexpress.com/states/odisha/2026/Dec/12/odisha-death-toll-rises-to-21-at-scb-mch-16-in-icu | Read in full |
| Fomepizole was not available in Odisha and was brought from New Delhi late on Friday 4 Dec. | https://odishatv.in/odisha/odisha-hooch-tragedy-life-saving-fomepizole-injection-rushed-from-delhi-for-critical-patients-12868503 | Read in full |
| By about 10:30 on 3 Dec the collector had reported seven deaths and excise teams were on site; the minister was still undecided between food poisoning and liquor. | https://sambadenglish.com/latest-news/spurious-liquor-claims-seven-lives-in-odishas-baleshwar-12861640 | Via research agent, not re-opened |
| The liquor was delivered on phone orders across two districts; a family of three died on 5 Dec. | https://www.newindianexpress.com/states/odisha/2026/Dec/08/death-on-demand-serving-poison-to-the-poor-at-doorsteps-in-odisha | Via research agent, not re-opened |
| About 350 people were hospitalised. | https://www.thehindu.com/news/national/odisha/odisha-hooch-tragedy-toll-increases-as-more-die-during-treatment/article71783373.ece | Search snippet via research agent |
| Symptoms of methanol poisoning often start 12 to 24 hours after drinking; official actions by date. | https://www.shanmugamiasacademy.in/current-affairs/2959 | Read in full (a secondary explainer) |
| Health Sentinel, an AI news scanner built by Wadhwani AI for the national disease-control centre, covers 13 languages including Odia and has run since 2022. | https://arxiv.org/html/2506.19548v2 and https://www.wadhwaniai.org/impact/healthcare/mds/ | Via research agent; second link by snippet |
| Odisha's tribal-welfare hostels: about 5.7 lakh boarders in about 6,700 hostels, 336 visiting nurses, 26 student deaths in eight months. | https://www.newindianexpress.com/states/odisha/2025/Mar/09/houses-of-horrors | Via research agent, not re-opened |
| Hospital reporting recorded 23 snakebite deaths in Odisha in 2025. | https://argusenglish.in/odisha/the-serpents-lesson-how-pm-awas-yojana-can-cut-odishas-high-snakebite-deaths-exclusive | Via research agent, not re-opened |
| IHIP is the national surveillance platform with mobile reporting and dashboards; Odisha joined its first phase in 2018. | https://idsp.mohfw.gov.in/index4.php?lang=1&level=0&linkid=454&lid=3977 | Read in full |
| Gnani supports ten languages; Odia is not supported for speech-to-text. | https://docs.gnani.ai/resources/indian-languages | Read in full |

## Appendix B: Simulia timeline for the replay

Use only these events on the "What happened" track. Death counts differ between outlets; show the outlet with each.

| When (IST) | Event | Source |
|---|---|---|
| Wed 2 Dec, evening | People in and around Simulia, Balasore district, drink country liquor from a local outlet. | Shanmugam explainer |
| Thu 3 Dec, by about 10:30 | Collector reports seven deaths; excise teams on site. Minister says the cause could be food poisoning or liquor. | Sambad English |
| Thu 3 Dec | Administrative inquiry ordered; the state human rights commission takes up the case. | Shanmugam explainer |
| Fri 4 Dec | At least 13 dead. Crime Branch probe ordered; seven excise officials suspended. | New Indian Express; Shanmugam explainer |
| Fri 4 Dec, late night | Fomepizole arrives at SCB hospital from New Delhi. | OTV |
| Sat 5 Dec | Toll reaches 36. A family of three dies. Judicial inquiry ordered; suspensions rise to 11. | New Indian Express; Shanmugam explainer |
| Sun 6 Dec | Toll 37; nine more patients referred to SCB. Residents of Khaira block a road with six bodies. | New Indian Express |
| Mon 7 Dec | Last new admissions at SCB. | New Indian Express |
| About 9 Dec | Forensic reports confirm methanol; toll 42. Statewide shutdown called by the opposition. | Hindustan Times; New Indian Express |
| Fri 11 Dec | SCB: 21 dead of 84 admitted; 16 still in ICU. | New Indian Express |

New Indian Express links for the dated entries (seen as headlines, not read in full):
- 5 Dec toll: https://www.newindianexpress.com/states/odisha/2026/Dec/05/odisha-hooch-tragedy-toll-rises-to-36-as-accused-liquor-trader-dies-in-judicial-custody
- 6 Dec toll: https://www.newindianexpress.com/states/odisha/2026/Dec/06/odisha-hooch-tragedy-death-toll-mounts-to-37-nine-more-patients-referred-to-cuttacks-scb-hospital
- Khaira blockade: https://www.newindianexpress.com/states/odisha/2026/Dec/07/odishas-khaira-rages-over-hooch-deaths-locals-block-road-with-6-bodies
- Shutdown call: https://www.newindianexpress.com/states/odisha/2026/Dec/07/bjd-calls-odisha-bandh-on-dec-9-shunt-out-excise-min-says-naveen-patnaik
- 7 and 11 Dec at SCB: the 12 Dec article in Appendix A.

## Appendix C: national outbreak reports

- Index of weekly PDFs: https://ncdc.mohfw.gov.in/includes/WeeklyOutbreaks.php. File names end in an unpredictable number, so collect links from the index. Be polite: cache every PDF and fetch slowly.
- Fixture: https://ncdc.mohfw.gov.in/uploads/weekly_outbreaks/2026/week35_1793611737.pdf (week 35, 24 to 30 August 2026, 16 pages). Your parser should reproduce the rows below from it.
- Row ids look like `OD/KEO/2026/35/1435` (state, district code, year, week, serial). Odisha's prefix is `OD` in this file but `OR` in earlier 2026 weeks; accept both.
- Rows often continue across pages, and cell text wraps mid-word ("Under / Surveillance", "Gastroente / ritis"). Try table extraction first and merge continuation rows; fall back to splitting text on the id pattern.
- These reports rarely contain liquor poisoning or snakebite.

| Id | State, district | Disease | Cases | Deaths | Start | Presentation |
|---|---|---|---|---|---|---|
| OD/ANG/2026/35/1434 | Odisha, Angul | Scrub typhus | 46 | 0 | 29-08-2026 | Fever; most affected 15 to 44 years |
| OD/KEO/2026/35/1435 | Odisha, Keonjhar | Acute diarrhoeal disease | 47 | 0 | 24-08-2026 | After two village feasts; drinking water from tent-house tankers |
| OD/KHO/2026/35/1436 | Odisha, Khordha | Hepatitis A | 16 | 0 | 26-08-2026 | Fever and abdominal pain |
| OD/SON/2026/35/1437 | Odisha, Sonepur | Hepatitis A and E | 12 | 0 | 28-08-2026 | Fever and yellow eyes; most affected 5 to 14 years |
| AP/SRI/2026/35/1417 | Andhra Pradesh, Sri Sathya Sai | Suspected food poisoning | 19 | 0 | 25-08-2026 | Loose motion and stomach pain after lunch at a school hostel; ages 11 to 19 |
| RJ/KOT/2026/35/1438 | Rajasthan, Kota | Suspected food poisoning | 35 | 0 | 24-08-2026 | Vomiting, nausea, dizziness after a school mid-day meal |
| JH/GAR/2026/35/1426 | Jharkhand, Garhwa | Fever | 8 | 2 | 24-08-2026 | One family; two children died |
| MH/JAL/2026/35/1430 | Maharashtra, Jalgaon | Dengue | 17 | 0 | 22-08-2026 | Fever with body ache; ages 12 to 72 |

## Appendix D: notes on the outside services

Read the current docs for each before integrating. These notes are what was seen on 12 December 2026.

**SACHET (official alerts).**
- All-India feed: https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml
- State feed list (find the Odisha link here): https://sachet.ndma.gov.in/CapFeed
- Guides: https://sachet.ndma.gov.in/docs/CAP_XML_Structure_and_Interpretation_Guide.pdf and https://sachet.ndma.gov.in/docs/Integration_Guide_For_Agencies.pdf
- Items carry a title in the issuing state's language, a publication time in GMT, and a link to the CAP XML.

**Prune (LLM gateway).** https://www.withprune.com/ and https://www.withprune.com/docs/how-it-works
- OpenAI-compatible: point the SDK at `https://api.withprune.com/v1` with the Prune key. The team's provider key is stored in Prune's vault.
- Responses carry a `prune_metadata` object. The homepage example shows `cache_hit`, `original_model`, `routed_model`, `pii_shield` with `fields_masked`, `receipt_signature` and `receipt_signing_key_id`. Confirm the exact fields in the docs.
- It may route a request to a cheaper model. Log the model that actually answered.

**Gnani (voice).** https://docs.gnani.ai/api/introduction/introduction (index at https://docs.gnani.ai/llms.txt)
- Base URL `https://api.vachana.ai`, header `X-API-Key-ID`.
- Speech-to-text: `POST /stt/v3` with form fields `audio_file`, `model` (`prisma-v3.0`), `language_code` (`hi-IN`, `en-IN`) and `format`. The REST call takes clips up to 30 seconds.
- Text-to-speech and a Python SDK (`gnani-vachana`) are documented there.

**Adaption (model training).** https://adaptionlabs.ai/
- Only the homepage was read. It describes AutoScientist (give it an objective and it trains a model on your task) and dataset tools, with uploads from Hugging Face, Kaggle, Google Sheets, direct upload or API. Find the real workflow in the product or its docs.

**Poison centre.** AIIMS National Poisons Information Centre: https://aiims.edu/index.php?option=com_content&view=article&id=10197&Itemid=3809&lang=en

**Maps.** OpenStreetMap tiles and hospital data need attribution on the map. For district boundaries, find an openly licensed Odisha file (the DataMeet community maps project is one place to look), check its licence and credit it. If none is reachable, use approximate district headquarters positions and label the map "approximate".
