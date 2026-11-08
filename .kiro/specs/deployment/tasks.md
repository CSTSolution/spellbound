# Tasks: deployment

The agent cannot run commands. The human runs `npm run typecheck` and `npx vitest --run` and sends back failures. Refs are `DEPLOY-n.m`.

- [x] **1. Spec** — `requirements.md`, `design.md`, `tasks.md`.
- [x] **2. `.dockerignore`** at the repository root. → DEPLOY-6.2, 1.2
- [x] **3. `deploy/Dockerfile.api`** (pinned node slim, `npm ci` of the server workspace, tsx check, user `node`). → DEPLOY-1.1, 1.2, 1.4
- [x] **4. `deploy/Dockerfile.voice`** (pinned python slim, ffmpeg, requirements, uid 1000). → DEPLOY-1.3
- [x] **5. `deploy/docker-compose.yml`** (net owner, API, voice; limits; no ports; healthchecks; read-only API). → DEPLOY-2
- [x] **6. `deploy/Caddyfile.spellbound`** (proxy, headers, CSP, static rules). → DEPLOY-3
- [x] **7. `deploy/deploy.sh`**. → DEPLOY-4
- [x] **8. `deploy/make-env.sh`**. → DEPLOY-5.1, 5.2
- [x] **9. `deploy/fetch-model.sh`**. → DEPLOY-5.3
- [x] **10. `docs/OPS.md`** and snap-a-list task 40. → DEPLOY-7.1
- [x] **11. `deploy/deploy-files.test.ts`**, wired into `vitest.config.ts` and the root `tsconfig.json`. → DEPLOY-7.2, 6.1
- [ ] **12. Checkpoint (human):** `npm run typecheck` and `npx vitest --run`; fix failures with the agent.
- [ ] **13. Human: check the image tags** in `Dockerfile.api`, `Dockerfile.voice` and the compose file (design D2).
- [ ] **14. Human: shared Caddy.** Check version 2.7 or later and no global `trusted_proxies` (D9); add the site block; validate; reload.
- [ ] **15. Human: first deploy.** `make-env.sh`, `fetch-model.sh`, `deploy.sh` (use `--no-smoke` until DNS points at the VPS). Then the manual checks in OPS.md.
- [ ] **16. Human: browser check of the CSP** (design D8) on the live site, and Lighthouse installability.
