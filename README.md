# Spellbound

A free web app that brings back the spirit of the 1978 talking spelling toy. A friendly ghost lives inside. It says a word out loud, the child types it on a retro keypad, and the toy cheers or gives a gentle "oooh, nearly!". There are three modes: Spell, Say It and Mystery Word.

Built for children aged 6–10, especially English learners. Parents can photograph a school spelling list and the app turns it into a game. Progress stays on the device; no accounts needed.

**Kiroween 2026, Resurrection entry** by [CST Solution](https://cstsolution.com).

## Try it

Open https://spellbound.cstsolution.com. There is no login.

- Snap a list is in the Grown-ups area. Tap the Grown-ups button. A gate opens. On the gate, press and hold the "Press and hold" button for 2 seconds.
- The built-in word packs work offline after the first visit.

## Run it locally

Use the Node version in `.nvmrc`:

```
nvm use
npm ci
```

If npm 10 fails on this repo, use `npx npm@11 ci` (`docs/OPS.md` has the background).

Web app (needs no key and no server for the built-in packs, which are pre-voiced and committed under `web/public/audio/`):

```
npm run dev
```

Checks:

```
npm test
npm run typecheck
npm run build
```

API server (only needed for Snap a list and runtime voice):

```
cp server/.env.example .env
npm run dev:server
```

`.env` goes at the repo root and is never committed. What each variable means is in `docs/OPS.md`.

- Without a provider key the server still starts. It logs a startup error and answers 503 on `/api/wordlist`, so Snap a list is unavailable. Everything else in the toy works.
- Snap a list needs `ANTHROPIC_API_KEY`, `DEVICE_TOKEN_SECRET`, `AI_DAILY_BUDGET_USD` and the two `AI_PRICE_*` values. They are listed in `server/.env.example`.
- The web dev server proxies `/api` to the API server at `http://127.0.0.1:3001` (see `web/vite.config.ts`), so run both in two terminals.

### Voice worker (optional)

The voice worker (`voice-worker/`) is a small Python server around Kokoro. It listens on loopback only. The API server calls it for `/api/say` (runtime voice for words outside the built-in packs). You do not need it to play the built-in packs.

- Install: `pip install -r voice-worker/requirements.txt` (Python 3.12), and download the Kokoro model files.
- Run: set `KOKORO_MODEL_DIR` to the folder with the model files, then `python voice-worker/worker.py`. Point the API server at it with `VOICE_WORKER_URL` in `.env`.
- To regenerate the pre-voiced clips: `npm run voice:generate` (uses `VOICE_PYTHON` and `KOKORO_MODEL_DIR`; see the header of `scripts/voice/generate.ts`).

## Repo layout

```
spellbound/
├── web/        # Vite + TypeScript PWA (static)
├── server/     # Node + Hono API
├── shared/     # Shared types and pure logic
├── voice-worker/ # Python Kokoro worker (loopback only)
├── scripts/voice/ # Build-time generator for pre-voiced clips
├── docs/       # Brief and design notes
└── .kiro/      # Kiro specs, steering, and hooks
```

## Docs

- [`docs/BRIEF.md`](docs/BRIEF.md): the product brief
- [`docs/KIRO-WRITEUP.md`](docs/KIRO-WRITEUP.md): how Kiro was used
- [`docs/KIRO-LOG.md`](docs/KIRO-LOG.md): the Kiro log
- [`docs/OPS.md`](docs/OPS.md): running the site, environment variables, npm notes
- [`docs/DEMO-VIDEO.md`](docs/DEMO-VIDEO.md): the demo video plan
- [`.kiro/`](.kiro/): steering rules, specs and hooks

## Credits

Voice generated with Kokoro-82M (Apache-2.0), https://hf.co/hexgrad/Kokoro-82M

Fonts, all under the SIL Open Font License 1.1 and served from our own origin (no third-party font host): VT323, Nunito, and OpenDyslexic. The OpenDyslexic files are the author's own and are unmodified. Licence texts and sources are in `web/src/assets/fonts/`.

## Built with Kiro

This project was designed and implemented with the [Kiro](https://kiro.dev) CLI. `docs/KIRO-WRITEUP.md` explains how. The `.kiro/` directory contains the steering rules, specs, and hooks that guided development — see `.kiro/` for the full picture.

## License

MIT © 2026 CST Solution
