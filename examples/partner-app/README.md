# Partner example

A single page that reports a snakebite to the Afterbell hub and shows the routing answer. It has no build step and no dependencies: three static files.

This is how snakebite appears in Afterbell: routing only. The hub does not identify snakes.

## Try it

- **Served by the hub:** open `/partner-app/` on a running Afterbell (for example `http://localhost:8000/partner-app/`). The hub address is filled in for you.
- **On its own:** open `index.html` from any static host, type the hub address, and add the page's origin to `SANKET_ALLOWED_ORIGINS` on the hub so the browser is allowed to call it.

Without an API key the page does a dry run (`POST /api/v1/signals/preview`), which reads the report and returns routing advice but stores nothing. With a key from `SANKET_API_KEYS` it posts a real signal (`POST /api/v1/signals`) and the hub opens an incident.

## The two calls

```
POST /api/v1/signals
X-API-Key: <key>
Content-Type: application/json

{"text": "Snakebite reported ...", "hazard_hint": "snakebite", "lat": 21.5516, "lon": 86.8718, "count": 1}
```

The answer carries `signal_id`, `incident_id`, the rule that fired, and `routing.facilities`: the nearest facilities with anti-venom and a ventilator, each marked `is_simulated`.

```
GET /api/v1/readiness/nearest?item=anti_venom&lat=21.5516&lon=86.8718
```

Items: `anti_venom`, `fomepizole`, `medical_ethanol`, `dialysis_slots`, `ventilator_beds`, `icu_beds`. The full API description is at `/api/docs` on the hub.

All stock figures are simulated. Hospital names and locations are real (OpenStreetMap contributors, ODbL).
