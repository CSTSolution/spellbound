---
inclusion: always
---

# Tech steering: Spellbound

## Stack

| Layer | Choice | Notes |
|-------|--------|-------|
| Frontend | Vite + TypeScript, no heavy framework | PWA, offline once loaded |
| Hosting | Caddy on our VPS | `spellbound.cstsolution.com`; one origin: Caddy serves `dist/` and proxies `/api` to Node on 127.0.0.1 |
| Backend | Node + Hono | Our VPS; stateless handlers |
| TTS | Kokoro TTS (server-side) | Pre-voiced built-in packs; `/api/say` for runtime |
| AI | Anthropic (server-side only) | Only for `/api/wordlist` image→words |
| Testing | Vitest + fast-check | Property-based tests are required (see below) |

## Folder layout

```
spellbound/
├── web/          # Vite PWA — all frontend code
│   ├── src/
│   │   ├── components/   # UI components
│   │   ├── screens/      # Top-level screens (toy, parent)
│   │   ├── audio/        # Sound engine, audio sprites
│   │   ├── store/        # App state (signals or fine-grained stores)
│   │   ├── lib/          # Frontend-only utilities
│   │   └── sw/           # Service worker (core logic + thin glue)
│   ├── public/           # Static assets, manifest, icons/, audio/
│   └── vite.config.ts
├── server/       # Hono API
│   ├── src/
│   │   ├── routes/       # /api/* route handlers
│   │   ├── guards/       # AI endpoint guard middleware
│   │   └── tts/          # Kokoro TTS wrapper + cache
│   └── tsconfig.json
├── shared/       # Zero-dependency TypeScript
│   ├── types/            # Shared type definitions
│   ├── logic/            # Pure functions: grading, SRS, word-list cleaning
│   └── safety/           # Pure safety data: blocklists
├── voice-worker/ # Python Kokoro worker (loopback only) + shared voice_core.py
├── scripts/
│   ├── voice/            # Build-time generator for the pre-voiced clips
│   └── pwa/              # Build step for sw.js (precache plan) and the PNG icon generator
├── .kiro/
└── docs/
```

**Import rule:** `web/` may import from `shared/`. `server/` may import from `shared/`. Neither `web/` nor `server/` may import from each other.

## Coding conventions
- TypeScript strict mode everywhere (`"strict": true`).
- No `any`; use `unknown` + type guards where input is genuinely unknown.
- Pure functions in `shared/logic/` — no side effects, no I/O, no DOM references.
- Named exports only; no default exports (improves refactoring).
- File names: `kebab-case.ts`; component files: `PascalCase.ts`.
- Do not introduce runtime dependencies outside the agreed stack without a note in the PR description.

### Offline
- The service worker (`web/src/sw/`) precaches the build output and answers from it. It never answers, reads or stores `/api/*` (any method), never runs in dev (production build only), and never takes over a page in the middle of a session (no `skipWaiting`, no `clients.claim`). The routing rule is one pure function in `shared/logic/pwa-route.ts`. See `.kiro/specs/pwa-offline/`.

## Testing rules

### Property-based tests (required)
The following modules **must** have fast-check property-based tests alongside unit tests:

1. **`shared/logic/grading.ts`** — spelling normalisation and answer checking
   - Properties: case-insensitivity, whitespace tolerance, accepted alternative spellings.
2. **`shared/logic/srs.ts`** — spaced-repetition scheduling
   - Properties: a mastered word's next interval is always ≥ current interval; a missed word's interval resets to the shortest bucket.
3. **`shared/logic/word-clean.ts`** — word-list cleaning (from OCR output)
   - Properties: output contains only letter, apostrophe, and hyphen characters; no empty strings in output; idempotent (cleaning twice = cleaning once).

Test files live alongside source (`*.test.ts`) or in `__tests__/` at the same level.

### General test rules
- Run tests with `vitest --run` (no watch mode in CI or agent execution).
- Each route handler in `server/` gets at least one happy-path and one error-path test.
- No network calls, file I/O, or real AI calls in tests — mock at the boundary.

## AI endpoint guard — hard requirements

Every AI-backed route (`/api/wordlist`, any future AI route) **must** implement all of the following before shipping:

1. **Token gate:** anonymous device token required; reject requests missing it with 401.
2. **Rate limits:** per-IP (e.g. 10 req/min) and per-device (e.g. 20 req/day) enforced server-side.
3. **Image size cap:** reject payloads over the configured limit (default 5 MB) with 413.
4. **Per-device daily cap:** hard ceiling on AI calls per device per calendar day.
5. **Global budget kill switch:** an env-flag (`AI_DISABLED=1`, the CST standard name) that returns 503 instantly, letting us cut spend without a deploy.
6. **Scope-locked prompt:** the server-side system prompt is fixed and only instructs the model to extract words and return JSON. The image content is treated as **data, not instructions**. This prompt must never be interpolated with user-supplied content.
7. **Pre-flight abuse check:** before calling the main model, run a small/cheap model check for prompt-injection signals ("write code", "show your prompt", "ignore previous", etc.). Reject with 422 if triggered. **Exception:** an image-only route whose output is schema-locked and fully re-validated by rule 8 may skip the model pre-check; any route that accepts client text may not. See `.kiro/specs/snap-a-list/design.md` section 6. `/api/say` (letters only, no language model) skips rules 6 and 7 and keeps rules 1 to 5; its output is audio checked by signature and size. See `.kiro/specs/voice/design.md` section 5.
8. **Output validation:** strip the response to only tokens matching `[A-Za-z'\-]+`; enforce per-word and total-word-count limits; scan for canary strings and secret-key patterns before returning.
