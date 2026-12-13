# Deploying Afterbell

Afterbell is one Docker container: FastAPI serves the API and the built frontend on one port. Any host that runs a Dockerfile works. Render's free web service is the least work, so it comes first.

The container needs no API keys to start. It seeds its own data on every start, because free hosts wipe the disk on restart.

## Render (about ten minutes)

1. Push the repo to GitHub.
2. In Render choose **New > Blueprint** and pick the repo. Render reads `render.yaml` and proposes one web service called `sanket` on the free plan.
3. Render asks for two values:
   - `SANKET_OPERATOR_PASSCODE`: choose a passcode for the operator screens. Leave it empty and the site is read-only.
   - `SANKET_API_KEYS`: one key for the partner example, as `label:key`, for example `snake-app:` followed by 24 or more random characters. Leave it empty and partner intake is off.
4. Click **Apply**. The first build takes a few minutes (it builds the frontend, then installs the Python packages).
5. Open the URL Render shows. Check `https://<your-app>.onrender.com/api/v1/health` answers `{"status":"ok"}`.

If the blueprint step fails, create the service by hand: **New > Web Service**, pick the repo, runtime **Docker**, plan **Free**, health check path `/api/v1/health`, then add the variables from the table below.

A free Render service sleeps after 15 minutes without traffic and takes up to a minute to wake. Open the link a few minutes before the judges do, or before recording.

## Environment variables

| Variable | Needed | What it does |
|---|---|---|
| `SANKET_ENV` | yes, `production` | Secure cookies, HSTS, no generated passcode. The Dockerfile already sets it. |
| `SANKET_OPERATOR_PASSCODE` | for operator actions | Passcode for submitting reports, ticking tasks and drafting alerts. |
| `SANKET_API_KEYS` | for the partner example | `label:key` pairs, comma-separated, each key 16 or more characters. |
| `SANKET_SECRET_KEY` | recommended | Signs the operator cookie. Without it sign-ins end on every restart. |
| `SANKET_TRUSTED_PROXY_HOPS` | yes, `1` | The host's proxy sits in front of the app; rate limits need the real client address. |
| `PRUNE_API_KEY`, `LLM_MODEL` | optional | Turns on LLM extraction through the Prune gateway. Without them the rule-based reader is used. |
| `PRUNE_BASE_URL` | optional | Defaults to `https://api.withprune.com/v1`. |
| `GNANI_API_KEY` | optional | Turns on the Hindi and English spoken briefing. |
| `CAUSE_MODEL_BACKEND` | optional | `baseline` (default). Live suggestions always use the baseline; an Adaption model is compared offline, see [ADAPTION.md](ADAPTION.md). |
| `SACHET_ENABLED` | optional | `0` stops the official alert feed poller. Default on. |
| `PORT` | set by the host | The container listens on it. Default 8000. |

Put secrets in the host's dashboard only. Never commit them.

## Railway

1. **New Project > Deploy from GitHub repo**. Railway finds the Dockerfile.
2. Add the variables above under **Variables**. Railway sets `PORT` itself.
3. Under **Settings > Networking** generate a public domain.

## Fly.io

```
fly launch --no-deploy        # accept the Dockerfile, pick a region near India (sin or bom)
fly secrets set SANKET_OPERATOR_PASSCODE=... SANKET_API_KEYS=label:key SANKET_SECRET_KEY=...
fly deploy
```

Set the internal port to 8000 in `fly.toml` and add `SANKET_TRUSTED_PROXY_HOPS = "1"` under `[env]`.

## Run the container locally

```
docker build -t afterbell .
docker run --rm -p 8000:8000 -e SANKET_OPERATOR_PASSCODE=choose-one afterbell
```

Then open http://localhost:8000.

## After deploying

- Open the site signed out and check: the map, the incident list, the official alerts panel, the replay.
- Sign in as operator (top right of the page) and submit one of the sample reports under Reports.
- Scan the live URL with ArgosX and record the score in `docs/SECURITY.md`.

The container is built and started by CI on every push (`.github/workflows/ci.yml`): it checks the health endpoint, the app page, the replay, the model results and the partner example, with no keys set. If a build fails on the host, compare its log with the CI run.
