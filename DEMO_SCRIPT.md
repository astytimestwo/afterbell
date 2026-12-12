# Demo script: 3 minutes

Record at 1440 by 900 or larger, signed out unless a shot says otherwise. The replay needs no network once the page has loaded, so it can be recorded offline.

Before recording:

- Open the live link a few minutes early so the free host is awake.
- Check the official alerts panel says "Live".
- For shot 5, sign in as operator first (top right of the page) in a second tab.
- `/replay?step=1` opens the replay at its first step. Any step number works.

Say the numbers only as they appear on screen. Every figure below was checked against its source on 12 December 2026; if a page has changed since, drop the figure.

| # | Time | Screen | What to show | What to say |
|---|---|---|---|---|
| 1 | 0:00 to 0:30 | Replay (`/replay`), paused at step 1 | The title, the claim box, the "What happened" column | "On 2 December, people around Simulia in Balasore drank liquor laced with methanol. Forty-two died. Officials knew within hours. What failed came after: on the first morning the cause was still being called food poisoning or liquor, the antidote was not in the state, and patients kept arriving for five days. Detection was not the gap. Readiness and response were. That is what Sanket is for." |
| 2 | 0:30 to 0:55 | Command view (`/`) | The map, then click "History" above the map, then the official alerts panel | "This is the command view. The district shapes, the hospitals and this outbreak history are real: 521 outbreaks from the national weekly reports. These are today's official alerts for Odisha, live from the national feed. Everything with a dashed outline is simulated, and it says so." |
| 3 | 0:55 to 1:25 | Hostel incident (click "Hostel cluster" in the incident list), then "See the daily counts" | The "Why was this flagged?" box, the likely cause with its percentages, the 14-day chart, the real August outbreak | "A hostel warden files one count a day. No names. On day five the count crossed the rule: at least three sick and double the weekly average. Sanket opened an incident and the model suggests viral hepatitis. It is a suggestion from a model that is right seven times in ten on reports it never saw. And this district had a real hepatitis outbreak in August." |
| 4 | 1:25 to 2:15 | Replay (`/replay`), press Play at "Normal" speed | Let it run through the three reports. Pause when the antidote tile turns red. Scroll to the readiness panel, the task "Request antidote from outside Odisha", then the recall list | "Now the same week again, with Sanket. These three reports are invented and placed on the morning of 3 December. The first one, from a health worker, trips the methanol rule: liquor, loss of vision, one unconscious. The incident opens at 06:10. The readiness check runs at once: no antidote anywhere in the state, and a task appears to request it from outside. The second and third reports join the same incident. The recall list starts filling. In reality the antidote reached the state on the night of the 4th. We are not claiming it would have come sooner. We are showing the gap would have been on screen within minutes." |
| 5 | 2:15 to 2:40 | Same replay, scroll to "Public alert"; then the operator tab on a live incident, click "Show the CAP 1.2 file" | The three language tabs with "needs review" on Hindi and Odia, the CAP file with status Exercise | "The alert is drafted in English, Hindi and Odia, and as a CAP file, the format the national alert system uses. It validates against the CAP 1.2 schema. Status is Exercise, and nothing is ever sent: only authorised agencies can publish there. The Odia text is marked as needing review until a speaker signs it off." |
| 6 | 2:40 to 2:52 | Audit (`/audit`), then `/partner-app/` | The AI calls table (or the rule-based note), then press "Send to the hub" on the partner page | "Every AI call is logged with the gateway's signed receipt. And Sanket is a hub: this is another team's kind of app reporting a snakebite over our API and getting the nearest hospital with anti-venom back." |
| 7 | 2:52 to 3:00 | Command view | The whole screen | "Other teams built one app for one hazard. Sanket is the switchboard between those apps, the people in the field and the official systems." |

## If something is not ready

| Not ready | What to do |
|---|---|
| No Prune key | Shot 6 shows the audit screen's rule-based note instead of the table. Say: "Without a key it runs on keyword rules, and says so." |
| No Gnani key | Do not show the briefing audio. The briefing text is on the command view. |
| No Adaption model | Shot 3: say only the baseline number. The History screen says the Adaption model is not evaluated yet. |
| The official feed is unreachable | The panel says "Cached at" with the time. Say that instead of "live". |

## Lines not to say

- "Early detection" or "outbreak radar". Sanket is about readiness and response.
- That Sanket would have saved lives or brought the antidote sooner.
- That Sanket is connected to SACHET or any official channel. It reads the public feed and produces a file in the same format.
- Any number that is not on the screen.
