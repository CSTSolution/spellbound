# Spellbound

A free web app that brings back the spirit of the 1978 talking spelling toy. A friendly ghost lives inside — it says a word out loud, the child types it on a retro keypad, and the toy cheers or gives a gentle "oooh, nearly!".

Built for children aged 6–10, especially English learners. Parents can photograph a school spelling list and the app turns it into a game. Progress stays on the device; no accounts needed.

**Kiroween 2026 — Resurrection entry** by [CST Solution](https://cstsolution.com).

## Repo layout

```
spellbound/
├── web/        # Vite + TypeScript PWA (Cloudflare Pages)
├── server/     # Node + Hono API (our VPS)
├── shared/     # Shared types and pure logic
├── voice-worker/ # Python Kokoro worker (loopback only)
├── scripts/voice/ # Build-time generator for pre-voiced clips
├── docs/       # Brief and design notes
└── .kiro/      # Kiro specs, steering, and hooks
```

## Credits

Voice generated with Kokoro-82M (Apache-2.0), https://hf.co/hexgrad/Kokoro-82M

## Built with Kiro

This project was designed and implemented using [Kiro](https://kiro.dev), an AI-powered IDE. The `.kiro/` directory contains the steering rules, specs, and hooks that guided development — see `.kiro/` for the full picture.

## License

MIT © 2026 CST Solution
