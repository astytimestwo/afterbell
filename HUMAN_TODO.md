# Things only the team can do

Sanket runs without any of these. Each one switches a fallback over to the real service, so send keys whenever they are ready and keep going with the rest.

Last updated: 12 Dec 2026, 17:50 IST.

## Needed soon (the build is waiting on these)

| # | What | Who | What to hand back |
|---|---|---|---|
| 1 | Create the public GitHub repo (empty, no README) | anyone | The repo URL. Then run `git remote add origin <url>` and `git push -u origin main` from this folder, or tell Claude to push. |
| 2 | Pick a host for one Docker container: Render, Railway or Fly. Render's free web service is the least work. | anyone | The live URL. Steps will be in `docs/DEPLOY.md`. |
| 3 | Choose an operator passcode and set it on the host as `SANKET_OPERATOR_PASSCODE` | anyone | Nothing. Keep it out of the repo and out of chat. |

## Sponsor accounts (each one upgrades a fallback)

| # | What | Variable | Until it arrives |
|---|---|---|---|
| 4 | Sign up for Prune and store a provider key in its vault. Send the Prune key and the model id. | `PRUNE_API_KEY`, `LLM_MODEL` | Reports are read by the rule-based extractor and the UI says "Rule-based mode". |
| 5 | Sign up for Adaption through the hackathon referral link (every teammate). Be ready to upload `train.jsonl` and `test.jsonl`; exact steps will be in `docs/ADAPTION.md`. | set after its docs are read | The likely-cause model is the local scikit-learn baseline. |
| 6 | Sign up for Gnani and create an API key. | `GNANI_API_KEY` | The spoken briefing is off and the UI says so. |
| 7 | Sign up for ArgosX. Scan the live URL after deployment and send the findings. | none | `docs/SECURITY.md` has an empty slot for the score. |

## Before submission

| # | What | Notes |
|---|---|---|
| 8 | An Odia speaker reviews three short alert templates (methanol recall, hostel outbreak, snakebite). | They show as "machine-translated, needs review" until approved. The file to review will be `backend/app/data/alert_templates.json`. |
| 9 | Confirm the exact submission deadline on Devfolio. | The brief says about 12:00 IST on 13 December. |
| 10 | Record the 3-minute demo video. | Shot list will be in `DEMO_SCRIPT.md`. The replay runs with no network, so it can be recorded offline. |
| 11 | Fill in the Devfolio form. | Text for each field will be in `SUBMISSION.md`. |
| 12 | Re-open every source link in the README before quoting a number in the video. | Some facts in the brief were checked only by search snippet. The README will mark which ones. |

## What was found on this machine (12 Dec, 17:40 IST)

- Open internet: yes. The official alert feed, the national outbreak reports, and the Prune, Gnani and Adaption sites all answer.
- Docker is not installed here, so the Dockerfile cannot be built on this PC. The first real build happens on the host. If it fails there, paste the log.
- `make` is not installed here. The Makefile is still provided for the judges; the README lists the plain commands behind each target.
- Odia speech: the free `edge-tts` library has Hindi and Indian-English voices but no Odia voice. Odia alerts will be shown as text, with a note that audio is unavailable.
- The official alert feed (SACHET) answers as an HTML page rather than raw RSS. The parser reads that page.

## Unknowns from the brief (status)

| Unknown | Status |
|---|---|
| Adaption's API or upload flow | Being read now |
| URL of the Odisha-only SACHET feed | Being looked up; the all-India feed filtered by district is the fallback |
| Whether Prune can turn caching off per request | Being read now |
| Whether `edge-tts` has an Odia voice | Resolved: it does not |
| A licensed Odisha district boundary file | Resolved: DataMeet district map (Census 2011 districts), Creative Commons Attribution 2.5 India |
