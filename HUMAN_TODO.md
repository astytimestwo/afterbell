# Things only the team can do

Sanket runs without any of these. Each one switches a fallback over to the real service. Do them in this order; the first three decide whether there is a live link to submit.

Last updated: 12 Dec 2026, 19:55 IST.

## 1. Before anything else

| # | What | How | Done? |
|---|---|---|---|
| 1 | Decide whether the repo goes public with the build brief in it | The repo is at https://github.com/astytimestwo/sanket and is **private**. `BUILD_PROMPT.md` and `CLAUDE.md` are in it (notes on the judges and on other teams). Tell Claude "make it public" or "remove the brief first". Devfolio needs a public repo. | |
| 2 | Deploy | [docs/DEPLOY.md](docs/DEPLOY.md). Render: New > Blueprint > pick the repo. Render can read a private repo once you authorise it. | |
| 3 | Set the operator passcode and one partner key on the host | `SANKET_OPERATOR_PASSCODE` (your choice) and `SANKET_API_KEYS` (`label:key`, key of 16 or more characters). Keep both out of the repo and out of chat. | |
| 4 | Open the live link signed out and walk through "Try it in three minutes" in the README | The container builds and starts in CI on GitHub (checked 12 Dec, 19:50 IST). If the build fails on the host anyway, paste the build log to Claude. | |

## 2. Sponsor keys (each one upgrades a fallback)

Set these as environment variables on the host, then redeploy. Tell Claude when each is in, so the README and SUBMISSION.md can say "run with a real key".

| # | What | Variable | Until it arrives |
|---|---|---|---|
| 5 | Prune: sign up, store a provider key in its vault | `PRUNE_API_KEY`, `LLM_MODEL` (the model id your vaulted key serves) | Reports are read by keyword rules and the UI says "Rule-based mode". |
| 6 | After the Prune key is in: submit one sample report as operator, then open the Audit screen | | Check the row shows the model that answered, the cache flag and a receipt. If a field is empty, tell Claude which. |
| 7 | Adaption: every teammate signs up through the hackathon referral link, then follow [docs/ADAPTION.md](docs/ADAPTION.md) | `ADAPTION_API_KEY` (in your shell only) | The History screen shows only the baseline numbers. |
| 8 | Gnani: create an API key | `GNANI_API_KEY` | The briefing is text only and the UI says voice is off. |
| 9 | After the Gnani key is in: press "Play the briefing" on the command view in English and Hindi | | If it fails, the error under the button says why. Tell Claude. |
| 10 | ArgosX: sign up, scan the live URL | | Paste the findings to Claude. Record the score in [docs/SECURITY.md](docs/SECURITY.md). |

## 3. Before submitting

| # | What | Notes |
|---|---|---|
| 11 | An Odia speaker reviews the three alert templates | File: `backend/app/data/alert_templates.json`. For each of the three templates, read the `or` block (headline, description, instruction). When it is right, change `"review": "needs_review"` to `"review": "reviewed"`. Same for the `hi` blocks with a Hindi speaker. Until then the UI shows "Machine-translated, needs review". |
| 12 | The same speaker glances at the Odia keywords | File: `backend/app/data/lexicon.json` and the Odia district names in `district_aliases.json`. These only affect what the rule-based reader recognises. |
| 13 | Confirm the submission deadline on Devfolio | The brief says about 12:00 IST on 13 December. |
| 14 | Record the 3-minute video | Shot list in [DEMO_SCRIPT.md](DEMO_SCRIPT.md). The replay plays with no network once loaded. |
| 15 | Fill in the Devfolio form | Text for each field in [SUBMISSION.md](SUBMISSION.md). Add the live link and the video link at the top. |
| 16 | Open each source link in the README once more before quoting a number in the video | They were all re-opened on 12 December. News pages get edited. |

## What changed from the brief (read this before recording)

Every source in the brief was re-opened on 12 December. Three things changed:

1. **"At least 13 dead" on 4 December is in no source.** The New Indian Express reported 32 that day, with 26 confirmed by the district administration. The replay uses that.
2. **Where the antidote came from is disputed.** OTV says New Delhi, late on Friday night. The New Indian Express says Mumbai, at about 1 am on Saturday. Both say it was not available in Odisha. The app names both outlets. Do not say "flown in from New Delhi" as plain fact in the video; say "brought in from outside the state".
3. **Symptom timing.** News reports describe people falling ill soon after drinking. The "12 to 24 hours" line comes from a secondary explainer and is kept only as the general reason for recalling people who feel well.

Also found: the live official feed holds no health or poisoning alert at all. All 110 stored alerts are weather, flood and similar, and the newest Odisha item is dated 21 November. That is checked live by the app, so re-read the panel before saying it on camera.

## What was found on this machine

- Docker and `make` are not installed here. The container build is checked by CI on GitHub instead, and it passes. The commands behind each make target were run by hand.
- External browsers stop working here at 21:45 IST. Every screen was checked on a desktop width before that; phone widths were checked by measuring the layout at 390 px.

## Unknowns from the brief, resolved

| Unknown | Answer |
|---|---|
| Adaption's API or upload flow | It fine-tunes generative models on prompt and completion pairs, needs 1,000 or more rows, and returns a LoRA adapter to download. No hosted inference. Steps in docs/ADAPTION.md. |
| The Odisha-only SACHET feed | `https://sachet.ndma.gov.in/cap_public_website/rss/rss_odisha.xml`. It answers as an HTML page, which the parser reads. |
| Whether Prune can turn caching off per request | Yes: the header `X-Prune-Cache: off`. Extraction sends it. |
| Whether `edge-tts` has an Odia voice | No. Hindi and Indian English only. Odia alerts are text. |
| A licensed Odisha district boundary file | DataMeet district map (Census 2011), Creative Commons Attribution 2.5 India. |
| The poison centre's phone number | The AIIMS page lists no helpline number, so the playbook links to the page and shows no number. |
