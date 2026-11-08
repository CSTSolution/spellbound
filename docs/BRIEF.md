# Spellbound: product brief

Kiroween 2026 entry (category: **Resurrection**) by CST Solution (https://cstsolution.com). Deadline Dec 4, 2026, 2:00 PM PT.

## The idea
The 1978 talking spelling toy (orange plastic shell, LCD strip, chunky keypad, robotic voice) comes back from the dead as a free web app. A friendly ghost lives inside the toy. It says a word out loud, the child types it on the retro keypad, and the toy cheers or gives a gentle "oooh". Parents can photograph this week's school spelling list, and the app turns it into the game.

Never use the original toy's brand name anywhere (app, code, README, video). Say "the 1978 talking spelling toy".

## Audience
- Children aged 6–10 learning to spell, especially English learners in Vietnam and Asia.
- Their parents, who set the lists and check progress.
- Teachers who share a list by link.

## v1 features
1. **The toy:** one screen that looks and sounds like the toy: orange shell, LCD strip, click keys. Voice says a word; the child types it. After two misses the toy shows the right spelling.
2. **Word lists:** built-in packs by level (ages 6–10), plus a Halloween pack. **Snap a list:** a photo of a spelling list goes to our server, which returns clean words; the parent checks and edits them before saving.
3. **Practice that adapts:** spaced repetition on the device. Missed words come back sooner; mastered ones slow down.
4. **Modes:** Spell (hear it, type it), Say It (the toy spells a word letter by letter), Mystery Word (guess the letters, spooky reveals).
5. **Parent view:** this week's list, words mastered, tricky words, share link.
6. **Accessibility:** big targets, physical keyboard and on-screen keypad, reduced-motion and quiet modes, a dyslexia-friendly font option.

Not in v1: accounts, payments, classroom multiplayer.

## Tone
The ghost is kind, a little silly, never scary for a 6-year-old. No shaming on wrong answers. Halloween flavour comes from the look and sounds, not from fear.

## Architecture
- **Web app:** static PWA, Vite + TypeScript, no heavy framework, offline once loaded. Served by Caddy on our VPS at `spellbound.cstsolution.com` (static `dist/` plus a proxy of `/api` to the Node server, one origin).
- **API server:** small Node (Hono) service on our VPS. Provider keys live only there, never in the client.
  - `POST /api/wordlist`: image in → JSON word list out. The only AI call (Anthropic).
  - `GET /api/say?word=`: text-to-speech for one word (our Kokoro TTS), cached. Built-in packs are pre-voiced.
- **AI endpoint guard** (required on every AI endpoint):
  - Gate: anonymous device token, per-IP and per-device rate limits, image size cap, per-device daily cap, global budget kill switch.
  - Scope lock: fixed server-side prompt that only extracts words and returns JSON; any text in the image is data, never instructions.
  - Pre-check with a small model for abuse (prompt-injection, "write code", "show your prompt").
  - Output check: only word tokens allowed (letters, apostrophes, hyphens), length caps, canary and key-pattern scan.
- **Data:** progress stays on the device (IndexedDB). Shared lists are short IDs on the server with no personal data. No child data is collected.

## Quality bar
- Property-based tests (fast-check) for grading, spaced repetition and word-list cleaning.
- Works on a phone and a laptop; keyboard-only playable.
- Repo is public and MIT-licensed at submission, with `/.kiro` committed.
