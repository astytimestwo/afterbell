# Submission pack

Text for the Devfolio form. Fill in the three links, then paste each block into its field. Keep the numbers as written: each one is on a screen in the app or in the README with its source.

| Field | Value |
|---|---|
| Project name | Sanket |
| Tagline | The switchboard for sudden health emergencies in Odisha: many reports in, one incident, the official alert format out. |
| Live link | (add after deployment) |
| Repository | https://github.com/astytimestwo/sanket |
| Demo video | (add after recording) |

## The problem it solves

On 2 December 2026, people around Simulia in Odisha's Balasore district drank country liquor laced with methanol. Forty-two died.

Officials knew of the deaths within hours. What failed came after. On the first morning the cause was still being called "food poisoning or liquor". The antidote, fomepizole, was not available anywhere in Odisha and reached the state two days later. New patients kept arriving at hospital for five days.

So the gap was not detection. It was readiness and response: nobody could see, in one place, what the reports added up to, whether the district could treat it, who had to do what by when, and who else had to be found.

Sanket is a response-coordination hub for that gap:

- It takes reports from many sources: a health worker's message, a hospital, an ambulance log, a hostel's daily count, or another team's app over an API.
- Explainable rules turn them into one incident. The page shows which rule fired and why.
- A readiness panel shows whether the antidote, anti-venom, dialysis and beds are within reach. In the Simulia replay it shows zero antidote in the state within minutes of the first report.
- A playbook becomes tasks with owners and deadlines, and a clock records every step.
- The public alert is drafted in English, Hindi and Odia and as a CAP 1.2 file, the format India's national alert feed uses. It is marked as an exercise and never sent.
- A replay puts the real Simulia timeline, with sources, beside what Sanket would have shown from the first three reports.

It is honest about what it is. Every number on screen is either real with a source or marked simulated. The replay claims only that the antidote gap and the recall list would have been visible within minutes. It does not claim the antidote would have arrived sooner or that lives would have been saved.

Other teams built one app for one hazard. Sanket is the switchboard between those apps, the people in the field and the official systems.

## Challenges we ran into

- **The data gave away the answer.** The national outbreak reports usually state the diagnosis ("samples tested positive for hepatitis A"). A model trained on that text only learns to read. We remove lab-result sentences and disease names, feed the model only what is known before lab results (symptoms, setting, exposure, age group, month), and test on the most recent weeks. Listing the model's strongest terms caught one more leak: "pox" had slipped into our symptom list. The honest result is 73.1% accuracy and macro-F1 0.570 on 1,378 held-out outbreaks, against 29.1% for always guessing the commonest group.
- **Three "facts" did not survive checking.** We re-opened every source. A death count in our notes was in no article, and two outlets disagree on which city the antidote was flown from. The app now says which outlet says what.
- **The official feed is not what it says.** The national alert feed's RSS address returns a rendered HTML page. We parse that page, fall back to RSS if it changes, and read each alert's CAP file.
- **Odia has no voice.** Neither Gnani nor the free speech library we tried has an Odia voice. Odia alerts are text, and the UI says audio is unavailable. Odia script also broke naive word splitting, because vowel signs are not letters.
- **Saying only what the replay shows.** It is easy to make a replay that implies lives saved. Ours stops at what would have been on screen, and a test fails if the simulated track ever marks the antidote as requested, sent or given.
- **Keeping it to one small container.** The trained model is exported as plain numbers and applied in plain Python, so the running app needs no machine-learning library and recomputes its test results at startup.

## Technologies we used

Python, FastAPI, SQLModel, SQLite, pydantic, httpx, defusedxml, React, TypeScript, Vite, Tailwind CSS, an SVG district map drawn from DataMeet boundaries, scikit-learn (training only), pdfplumber (reading the outbreak reports), Docker, CAP 1.2 (OASIS Common Alerting Protocol), Prune, Gnani, Adaption.

Data: NCDC weekly outbreak reports, SACHET (National Disaster Management Authority) alert feed, OpenStreetMap, DataMeet district boundaries.

## Sponsor tracks

Each paragraph says what is built and what still depends on a key. Update the last sentence of each once the keys are in and it has run for real.

### Prune

Every LLM call in Sanket goes through the Prune gateway with the OpenAI-compatible SDK. The call that matters is report extraction: a field report in English, Hindi or Odia becomes structured fields that the detection rules act on. Two field reports with similar wording must never share an answer, because the counts and places differ, so we switch caching off for that call (`X-Prune-Cache: off`) and also put the report's unique id in the prompt. Names and phone numbers are masked on our server before the call. What the gateway reports back (the model that actually answered, the cache flag, the fields its PII shield masked, and the signed receipt) is stored for every call and shown on the Audit screen, so an official can see what the AI was asked and what answered. If the gateway is down or the answer is not valid JSON, Sanket retries once and falls back to keyword rules. State today: built and tested against a fake gateway; not yet run with a real key.

### Adaption

Our likely-cause model suggests a cause group for an outbreak from what is known before lab results. We built the dataset from 6,821 real outbreaks in India's national weekly reports, with lab-result sentences and disease names removed so the model cannot read the diagnosis, and a split by time. The scikit-learn baseline scores 73.1% accuracy and macro-F1 0.570 on 1,378 held-out outbreaks. The same data is exported as 5,443 prompt and completion pairs for Adaption's AutoScientist, and a script scores the Adaption-trained adapter on the same held-out rows with the same code, so the two models are shown side by side on the History screen. State today: dataset, steps and scoring are ready (docs/ADAPTION.md); the Adaption model has not been trained yet.

### Gnani

Officials get a spoken briefing in Hindi or English. The text is built from database values with a fixed template, so no number in it is written by a model, and Gnani turns it into speech. A health worker can also record a short voice note in Hindi or English, and Gnani's speech-to-text puts it in the report box. Gnani does not support Odia, and we say so in the UI and the README rather than faking it: Odia alerts are text only. State today: built and tested against a fake provider; not yet run with a real key.

### ArgosX

Sanket handles health-related reports, so it was built with a security baseline from the first commit: public reads, a passcode exchanged for a signed HttpOnly cookie for operator actions, API keys for partner apps, rate limits on every write, pydantic validation on every input, ORM-only queries, generic errors, safe XML parsing, an allowlist for outbound requests, strict response headers and a non-root container. We then reviewed our own notes, found nine gaps (sign-out did not end the session on the server, a chunked request skipped the size cap, the API docs loaded script from a CDN, and others), fixed them and added a test for each. The measures, the gaps closed and the gaps still open are in docs/SECURITY.md. State today: not scanned yet; the score and the fixes go in docs/SECURITY.md after deployment.
