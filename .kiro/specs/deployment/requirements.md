# Requirements: deployment

Production deployment of Spellbound on one VPS that already runs a shared Caddy (container `cst-caddy`, Docker network `cst_default`). The API and the voice worker run as containers; the static site is published to a folder that Caddy already serves.

This spec covers the files in `deploy/`, a root `.dockerignore`, `docs/OPS.md` and one asset test. It does not change app, server, guard or web code.

Conventions: EARS keywords in capitals. IDs are `DEPLOY-n.m`. The repository is public: no file may hold a secret, a server address or a path from a developer's computer.

Related: `.kiro/steering/tech.md` (stack, AI endpoint guard), `.kiro/specs/pwa-offline/design.md` section 13 (first Caddy block), `.kiro/specs/voice` (worker), `.kiro/specs/snap-a-list` (guard, task 40).

---

## DEPLOY-1 Images

- DEPLOY-1.1 THE API image SHALL be built from a pinned `node` slim tag, install only the `server` workspace from the lock file (`npm ci`, scripts off), keep `tsx` (the server runs on it), and run as the non-root `node` user from `/app`.
- DEPLOY-1.2 THE API image SHALL NOT contain `web/`, `.env*`, `.git`, `node_modules` from the host, `dist`, or test files.
- DEPLOY-1.3 THE voice image SHALL be built from a pinned `python` slim tag, with `ffmpeg` and the pinned Python requirements, SHALL contain only `worker.py` and `voice_core.py` from the repository, and SHALL run as uid 1000.
- DEPLOY-1.4 IF `tsx` or its platform binary is missing after install, THEN the API image build SHALL fail.

## DEPLOY-2 Containers

- DEPLOY-2.1 THE stack SHALL have three services: a network owner (`spellbound-net`), the API (`spellbound`) and the voice worker (`spellbound-voice`). The API and the worker SHALL share the network namespace of the owner.
- DEPLOY-2.2 EVERY service SHALL have `mem_limit`. THE voice service SHALL have `mem_limit` and `memswap_limit` of `1g`.
- DEPLOY-2.3 THE stack SHALL publish no ports and SHALL join the external network `cst_default`.
- DEPLOY-2.4 THE API and voice services SHALL drop all capabilities and set `no-new-privileges`. THE API root file system SHALL be read-only, with a writable `/tmp` and `/data` only, and its start SHALL NOT depend on a writable cache.
- DEPLOY-2.5 EVERY service SHALL restart unless stopped. THE API and the voice worker SHALL each have a healthcheck. THE API healthcheck SHALL NOT call any AI route, mint a token or spend money.
- DEPLOY-2.6 THE budget file and the voice cache SHALL live in `/data` (host folder `data/`), which survives deploys.

## DEPLOY-3 Caddy

- DEPLOY-3.1 THE site block SHALL proxy `/api` and `/api/*` (any method) to `spellbound-net:3001` and SHALL set `X-Client-IP` from Caddy's client address, overwriting any value sent by the client.
- DEPLOY-3.2 WHEN the upstream is down for a short time, THE proxy SHALL retry the connection for up to 15 s before it answers with an error.
- DEPLOY-3.3 THE static handler SHALL serve `/srv/sites/spellbound`, SHALL revalidate `/`, `/index.html`, `/sw.js` and `/manifest.webmanifest`, SHALL cache `/assets/*` as immutable, `/icons/*` and `/audio/*` for one day, and SHALL answer a missing file with a real 404 (no fallback to the shell).
- DEPLOY-3.4 EVERY response SHALL carry `X-Robots-Tag`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` and a Content-Security-Policy, and SHALL NOT carry `Server`.
- DEPLOY-3.5 THE Content-Security-Policy SHALL allow only what the shipped code uses (see design D8).

## DEPLOY-4 Deploy script

- DEPLOY-4.1 THE script SHALL refuse to run on a dirty git tree and SHALL stop if the type check, the tests or the build fail, or if the built files contain a key-shaped string.
- DEPLOY-4.2 THE script SHALL upload the source archive and the `dist/` archive to a staging folder under the app folder (never `/tmp`) and SHALL compare the SHA-256 on the server with the local one before it uses either.
- DEPLOY-4.3 IF `.env` (or its mode is not 600) or a model file is missing on the server, THEN the script SHALL stop with a clear message and SHALL NOT print `.env`.
- DEPLOY-4.4 THE script SHALL wait for both healthchecks with a time limit and, on failure, SHALL print the last log lines of the failing container and no environment values.
- DEPLOY-4.5 THE script SHALL publish static files into the existing directory (never replace it) in this order: everything except the three entry files, without delete; the three entry files; then a final pass with delete. A visitor SHALL NOT get an `index.html` that names a file that is not there yet.
- DEPLOY-4.6 UNLESS `--no-smoke` is given, THE script SHALL run a smoke check from the developer's computer that spends no AI money.
- DEPLOY-4.7 THE script SHALL delete nothing on the server except its own staging files and the old source folder.

## DEPLOY-5 Secrets and models

- DEPLOY-5.1 THE env script SHALL create `.env` (mode 600) only if it does not exist, unless `--replace` is given. IT SHALL read the provider key from the control folder, SHALL never print it, and SHALL NOT pass it on a command line.
- DEPLOY-5.2 THE env script SHALL generate `DEVICE_TOKEN_SECRET` on the server and SHALL NOT print it. THE budget and the two prices SHALL come from arguments with no defaults.
- DEPLOY-5.3 THE model script SHALL check the SHA-256 of both model files and stop on a mismatch before the files are put in place.

## DEPLOY-6 Public repository

- DEPLOY-6.1 NO file under `deploy/` SHALL contain a key-shaped string, an IPv4 address other than `127.0.0.1` and `0.0.0.0`, or a path under a developer's home on macOS.
- DEPLOY-6.2 `.dockerignore` SHALL exclude `node_modules`, `dist`, `.git`, `.env*` and `web/public/audio`.

## DEPLOY-7 Docs and tests

- DEPLOY-7.1 `docs/OPS.md` SHALL describe what runs, the environment variables (names and meaning only), deploy, rollback, the kill switches, where state lives, the expected host warning, memory, and how to read logs. It SHALL NOT name the brand of the 1978 talking spelling toy or the server address.
- DEPLOY-7.2 `deploy/deploy-files.test.ts` SHALL check DEPLOY-2.2, 2.3, 3.1 (partly), 3.2 (partly) and 6.1 against the files.
