# Design: deployment

Refs use `DEPLOY-n.m` from `requirements.md`.

## 1. Overview

```
 Mac (deploy.sh)                       VPS
 ───────────────                       ───────────────────────────────────────────────
 typecheck, vitest, build              /home/ubuntu/apps/spellbound/
 git archive HEAD ─ scp (sha256) ──►     .env (600, made by make-env.sh)   data/   models/
 dist/ archive    ─ scp (sha256) ──►     docker-compose.yml   repo/ (source, replaced)
                                       docker compose up -d --build
                                         ┌───────────── network namespace of spellbound-net ─────────────┐
 browser ─► cst-caddy ─► spellbound-net:3001 ─► spellbound (Node, 0.0.0.0:3001) ──► 127.0.0.1:8790 ─► spellbound-voice
            (cst_default)                                                                          (Kokoro, 1 GB)
                         └─ static: /srv/sites/spellbound  ◄── rsync from dist/ (3 passes)
```

## 2. Decisions

| # | Decision | Why |
|---|----------|-----|
| D1 | Three containers: `spellbound-net` (alpine, `sleep infinity`, 16 MB) owns the network namespace; the API and the worker join it with `network_mode: service:spellbound-net`. | The worker only listens on 127.0.0.1 and `VOICE_WORKER_URL` only accepts loopback, so both must share one namespace. If one of them owned it, restarting the owner would cut the other off. With a third owner each can restart alone. Rule: if `spellbound-net` itself is recreated, recreate the other two too (compose does this when it changes the owner). |
| D2 | Pinned tags: `node:22.23.4-slim`, `python:3.12.16-slim`, `alpine:3.24.4`. | Exact tags, no `latest`. Chosen from memory of tags I am confident exist; the human checks them (the first `docker compose build` fails fast if one is wrong). Python 3.12 is a guess for the pinned wheels in `voice-worker/requirements.txt`; use the minor version the human generated that file with if different. |
| D3 | API install: `npm ci --workspace server --include-workspace-root=false --ignore-scripts`, no `--omit=dev`, no `NODE_ENV=production`. | The server runs on `tsx`, a dev dependency of the `server` workspace. The lock file has `node_modules/tsx` 4.23.15 with its own `esbuild` 0.28.2 and the `linux-x64` and `linux-arm64` binaries as optional packages, so no install script is needed. The build ends with `node --import tsx --eval 0`: a missing tsx or binary fails the build, not the first start. The root `tsconfig.json` is not copied: tsx falls back to its defaults, and the server imports with `.js` names that tsx maps to `.ts`. |
| D4 | `HOST=0.0.0.0` for the API. | Caddy is another container, so loopback is not reachable. The server logs `startup_warning host_is_not_loopback`; that line is expected here. The port is not published, so only containers on `cst_default` can reach it. **The trust in `X-Client-IP` now rests on that network:** a container on `cst_default` that talks to `spellbound-net:3001` directly could forge the header and dodge the per-IP limits. Acceptable on a private network we control; do not attach untrusted containers to `cst_default`. This departs from `HOST=127.0.0.1` in snap-a-list D9 and task 40; `docs/OPS.md` records the reason and the task 40 entry points to it. |
| D5 | The API root file system is read-only, `/tmp` is a 32 MB tmpfs, `/data` is the only other writable path. `TSX_DISABLE_CACHE=1` and `TMPDIR=/tmp`. | tsx writes a compile cache under the temp directory. With the cache switched off nothing is written; if that variable is not honoured by this tsx version, the tmpfs `/tmp` takes the write, so the start cannot fail. The budget file and the voice cache write only to `/data`. The voice worker is not read-only: its phonemizer may write temporary files. |
| D6 | API healthcheck: `GET /api/ping`, healthy when the answer is `404`. | The app has no health route and code must not change. An unknown path is answered by the app's own handler without a token, a limit, a log line or an AI call. Any connection error or other status is unhealthy. |
| D7 | Voice healthcheck: Python `urllib` against `/health` (200 only when the model is loaded). `start_period` 90 s. | Standard library only (the image has Python). The `Host` header sent by urllib is `127.0.0.1:8790`, which the worker accepts. |
| D8 | CSP is the one given, unchanged. Findings from the code: one external script file (`<script type="module" src>`), no inline script, no `eval`; no `blob:` or `data:` URL anywhere; fonts are real files (five `.woff2` in `dist/assets`, none inlined); audio is fetched and decoded with Web Audio (`connect-src`); the photo is a `File` read by `createImageBitmap`, drawn on a canvas and uploaded with `fetch` (no object URL, no `<img>`, no camera API); speech uses the browser voice (no CSP directive); the worker is `/sw.js` (`worker-src 'self'`); no inline `style` attribute or `<style>` in markup, only CSSOM (`el.style.x = …`), which CSP allows. | `blob:`/`data:` in `img-src`/`media-src` and `'unsafe-inline'` in `style-src` look unneeded today, but nothing was run in a browser here, so the policy stays as asked. Tighten later after a browser check (open the console, play all three modes, snap a list, install the PWA). `camera=(self)` is harmless: no `getUserMedia` call exists. |
| D9 | `{client_ip}` as the source of `X-Client-IP`, with no `trusted_proxies` in the site block. | In Caddy 2.7 and later `client_ip` is the TCP peer unless the peer is listed in `trusted_proxies`; with none listed, `X-Forwarded-For` is ignored. `header_up` replaces a value sent by the client. Check two things on the box: the shared Caddy's version is 2.7 or later, and its global options set no `trusted_proxies`. If the domain is behind Cloudflare's proxy, every visitor would look like a Cloudflare address: then trusted proxies and `client_ip` must be set up on purpose. Docker's userland proxy can hide the source address of IPv6 clients (all share one bridge address, one shared limit): the safe side, but worth a look. |
| D10 | `lb_try_duration 15s` and `lb_try_interval 500ms`. | A restart of the API (a few seconds) gives a short wait, not a 502. It only retries when no connection could be made, so a request is never sent twice. |
| D11 | Static files go to `/srv/sites/spellbound` with `sudo rsync -rtp --chmod=D755,F644` into the directory, never replacing it, in three passes: everything except `index.html`, `sw.js`, `manifest.webmanifest` (no delete); those three; then a full pass with `--delete`. | A bind mount follows the inode, so the directory must stay. The shell and the worker name hashed files; the files must exist before the names are published. Files end up owned by root and world-readable, which is all Caddy needs. |
| D12 | `deploy.sh` stages under `apps/spellbound` (never `/tmp`), checks SHA-256 after each upload, checks `.env` (mode 600) and both model files before the slow uploads, and does not trust the exit code of the helper: every remote step ends with a marker it must see. It never prints `.env` or any environment value. Docker's own logs are printed only on a failed health check. | The uplink is slow and has truncated uploads; the helper's exit-code behaviour is not known to this spec. |
| D13 | The compose file on the server is a copy with `context: ..` rewritten to `context: ./repo` (done on the Mac, checked, uploaded). The source is `git archive HEAD` of only the paths the images need, plus `deploy/` and `.dockerignore`. | One compose file in git works from the repository; the server copy sits next to `.env`, `data/` and `models/`. |
| D14 | `make-env.sh` sends the provider key as a mode-600 file (never on a command line, never on stdin of an unknown helper), writes `.env` on the server with `DEVICE_TOKEN_SECRET` from `openssl rand -hex 32`, and deletes the file on both sides, also on failure. | `ps` and shell history would show a key on a command line. `--replace` makes a new token secret; old device tokens stop working and browsers ask for new ones. |
| D15 | `fetch-model.sh` copies to `*.part`, checks both SHA-256 sums, and only then renames and sets owner 1000. | A half-copied or wrong model never sits under the real name. |
| D16 | Memory plan (no swap): net 16 MB + API 256 MB + voice 1 GB (peak near 600 MB, `memswap_limit` equal so it cannot use swap). | The kernel kills only the container that goes over; `restart: unless-stopped` brings it back. |
| D17 | Rollback is a deploy of an older commit: `git checkout <tag or hash>`, then `bash deploy/deploy.sh`. The budget file and the voice cache are in `data/` and survive. | Simple and uses the same checked path. Old images are not kept. |
| D18 | `deploy-files.test.ts` reads the files and uses plain text rules (no YAML library). | The risks it guards (a missing `mem_limit`, a published port, a leaked key or address) are all visible in text. It skips itself in the key scan. |

## 3. Things for the human

1. `chmod +x deploy/*.sh` if you want to run them directly (the docs use `bash deploy/…`), and commit.
2. Check the three image tags (D2).
3. Put `Caddyfile.spellbound` into the shared Caddy and reload (OPS.md).
4. `make-env.sh`, `fetch-model.sh`, `deploy.sh`, in that order (OPS.md).
