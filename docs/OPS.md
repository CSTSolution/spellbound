# Spellbound operations

Short notes for whoever runs the site. The design reasons are in `.kiro/specs/deployment/design.md`. No secret and no server address is written here or in git.

## What runs

One VPS with a shared Caddy (container `cst-caddy`, Docker network `cst_default`).

| Part | Where | What it is |
|------|-------|------------|
| Static site | `/srv/sites/spellbound` | The `dist/` build. Caddy serves it. |
| `spellbound-net` | container, 16 MB | Does nothing. It only owns the network, so the two below can restart one at a time. |
| `spellbound` | container, 256 MB | The API (Node, Hono, run with `tsx`). Port 3001, not published. Caddy sends `/api` to `spellbound-net:3001`. |
| `spellbound-voice` | container, 1 GB | The voice worker (Kokoro). Listens on 127.0.0.1:8790 inside the shared network. Only the API can reach it. |

Files on the server, in `/home/ubuntu/apps/spellbound/`: `.env` (mode 600, made on the server, never in git), `docker-compose.yml`, `repo/` (the source of the last deploy), `data/`, `models/`.

## Environment variables

Set in `.env` on the server. `deploy/make-env.sh` writes the first five. Compose sets `HOST`, `PORT`, `VOICE_WORKER_URL`, `BUDGET_FILE` and `VOICE_CACHE_DIR` and they win over `.env`. Names and meaning only:

| Name | Meaning |
|------|---------|
| `ANTHROPIC_API_KEY` | Provider key for the photo feature. |
| `DEVICE_TOKEN_SECRET` | Signs device tokens. At least 32 bytes. A new value makes old tokens invalid. |
| `AI_DAILY_BUDGET_USD` | Most money the photo feature may spend per UTC day. |
| `AI_PRICE_IN_USD_PER_MTOK` | Price of input tokens, per million. Used to count spend. |
| `AI_PRICE_OUT_USD_PER_MTOK` | Price of output tokens, per million. |
| `AI_DISABLED` | `1` turns the photo feature off (answers 503). |
| `VOICE_DISABLED` | `1` turns the runtime voice (`/api/say`) off. |
| `VOICE_DAILY_SYNTH_CAP` | Most worker calls per UTC day. Default 2000. |
| `VOICE_CACHE_MAX_FILES` | Most clips kept on disk. Default 5000. |
| `LIMIT_*` | Optional rate-limit overrides (see `server/src/config.ts`). |
| `HOST`, `PORT` | Where the API listens. Set by compose: `0.0.0.0` and `3001`. |
| `VOICE_WORKER_URL` | Loopback address of the worker. Set by compose. |
| `BUDGET_FILE` | Where the day's spend is saved. Set by compose to `/data/budget.json`. |
| `VOICE_CACHE_DIR` | Where clips are cached. Set by compose to `/data/voice`. |

The worker reads `KOKORO_MODEL_DIR` (`/models`) and `VOICE_WORKER_PORT` (8790), set by compose.

## Node and npm

Run `nvm use` first. It reads `.nvmrc` and selects Node 22.23.4, the same version as production. `deploy/deploy.sh` stops if the version is different.

npm 10 crashes on this lock file when it changes dependencies ("Cannot read properties of null (reading 'edgesOut')"). For dependency changes use `npx npm@11 install`. `npm ci` is unaffected: it reads the lock file as it is.

## First setup

1. Add `deploy/Caddyfile.spellbound` to the shared Caddy (paste it or import it). Check the Caddy version is 2.7 or later and that the global options set no `trusted_proxies`. Validate, then reload, inside `cst-caddy`, with the path of the shared Caddyfile as Caddy sees it: `caddy validate --config <path>` then `caddy reload --config <path>`.
2. Point the DNS name at the server.
3. `bash deploy/make-env.sh <budget-usd> <price-in> <price-out>` (look the numbers up; there are no defaults). It reads the key from the control folder and prints only the variable names.
4. Put the two Kokoro files on the server, then `bash deploy/fetch-model.sh <folder-on-server>`. It checks both SHA-256 sums.
5. `bash deploy/deploy.sh` (add `--no-smoke` if DNS is not ready).

## Deploy

```
bash deploy/deploy.sh
```

Run it from the repository on the Mac with a clean git tree. `OVH_DIR` is the control folder (default: `../OVH` next to the repository). It type-checks, runs the tests, builds, uploads (checking SHA-256), builds the images, waits for both health checks, publishes the static files, and runs a smoke check that spends no AI money. It stops with a message at the first problem. Static files are published in an order that is safe for visitors: the entry files (`index.html`, `sw.js`, the manifest) go up only after all other files are in place.

After the first deploy, check by hand: `curl -sI <site>/index.html` is a redirect to `/`; `curl -s <site>/ | grep -i '<script'` shows one module script; the browser console shows no CSP errors while you play, snap a list and install the app.

## Roll back

Deploy an older version:

```
git checkout <tag-or-hash>
bash deploy/deploy.sh
git checkout -        # back to your branch
```

`data/` is not touched, so the budget and the voice cache stay. Old images are not kept.

## Kill switches

On the server, in `/home/ubuntu/apps/spellbound/`:

```
echo AI_DISABLED=1 >> .env              # or VOICE_DISABLED=1
sudo docker compose up -d --force-recreate spellbound
```

To switch back on, delete that line from `.env` and run the same second command. The photo feature then answers 503 at once. No deploy is needed. Only the API container restarts; the voice worker is not touched.

## Where state lives

- Budget: `data/budget.json` (inside the container: `/data/budget.json`). It is the day's spend. Deleting it resets the day's spend to zero, so do not delete it to "clean up".
- Voice cache: `data/voice/*.mp3`. Safe to delete; clips are made again when asked.
- Device tokens and rate limits are in memory. A restart clears the rate limits.

## The host warning

The API log shows `startup_warning` with `host_is_not_loopback` at every start. This is expected here: the API must listen on `0.0.0.0` so Caddy (another container) can reach it. The port is not published, so only containers on `cst_default` can reach it. The server trusts `X-Client-IP` from Caddy for per-IP limits, so do not attach containers you do not control to `cst_default`.

## Memory

There is no swap, so every container has a limit: net 16 MB, API 256 MB, voice 1 GB (no swap either). The voice worker peaks near 600 MB while it makes a clip. If a container goes over, only that container is stopped and restarted. See the use now with `sudo docker stats --no-stream`.

If `spellbound-net` is ever restarted or recreated by hand, restart the other two as well: they keep the network of the old one.

## Logs

```
sudo docker logs --tail 100 -f spellbound          # API: one JSON line per request, no secrets, hashed ids
sudo docker logs --tail 100 -f spellbound-voice    # worker: status and time only, never the word
sudo docker logs --tail 100 cst-caddy              # access and certificate messages
sudo docker compose ps                             # health, from /home/ubuntu/apps/spellbound/
```

Health: the API check asks for an unknown `/api` path and expects the app's own 404. It does not call the AI and costs nothing.
