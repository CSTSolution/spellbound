# Spellbound: product brief

Kiroween 2026 entry (category: **Resurrection**) by CST Solution (https://cstsolution.com). Deadline Dec 4, 2026, 2:00 PM PT.

## The idea
The 1978 talking spelling toy (orange plastic shell, LCD strip, chunky keypad, robotic voice) comes back from the dead as a free web app. A friendly ghost lives inside the toy. It says a word out loud, the child types it on the retro keypad, and the toy cheers or gives a gentle "oooh". Parents can photograph this week's school spelling list, and the app turns it into the game.

Never use the original toy's brand name anywhere (app, code, README, video). Say "the 1978 talking spelling toy".

## Audience
- Children aged 6–10 learning to spell, especially English learners in Vietnam and Asia.
- Their parents, who set the lists and check progress.
- Teachers, who could share a list by link in a later version (not in v1; see Not in v1).

## v1 features
1. **The toy:** one screen that looks and sounds like the toy: orange shell, LCD strip, click keys. Voice says a word; the child types it. After two misses the toy shows the right spelling.
2. **Word lists:** built-in packs by level (ages 6–10), plus a Halloween pack. **Snap a list:** a photo of a spelling list goes to our server, which returns clean words; the parent checks and edits them before saving.
3. **Practice that adapts:** spaced repetition on the device. Missed words come back sooner; mastered ones slow down.
4. **Modes:** Spell (hear it, type it), Say It (the toy spells a word letter by letter), Mystery Word (guess the letters, spooky reveals).
5. **Parent view:** this week's list, words mastered, tricky words.
6. **Accessibility:** big targets, physical keyboard and on-screen keypad, reduced-motion and quiet modes, a dyslexia-friendly font option.

Not in v1: accounts, payments, classroom multiplayer, and share links for teachers (a later spec; they need a server store, see `.kiro/specs/parent-view/requirements.md` PV-12.1).

## Tone
The ghost is kind, a little silly, never scary for a 6-year-old. No shaming on wrong answers. Halloween flavour comes from the look and sounds, not from fear.

## Architecture
- **Web app:** static PWA, Vite + TypeScript, no heavy framework, offline once loaded. Served by Caddy on our VPS at `spellbound.cstsolution.com` (static `dist/` plus a proxy of `/api` to the Node server, one origin).
- **API server:** small Node (Hono) service on our VPS. Provider keys live only there, never in the client.
  - `POST /api/wordlist`: image in → JSON word list out. The only AI call (Anthropic).
  - `GET /api/say?word=`: text-to-speech for one word (our Kokoro TTS), cached. Built-in packs are pre-voiced.
- **AI endpoint guard** (`/api/wordlist`, the only AI route). What was built, and why it differs from the first plan, is in `.kiro/specs/snap-a-list/design.md` section 6 (the image-only exception and its reversal triggers):
  - Gate: anonymous device token, per-IP and per-device rate limits, image size cap, per-device daily cap, global budget kill switch.
  - Image only: the route accepts one image and no client text, so no text from the client ever reaches a prompt.
  - Scope lock: the system prompt is fixed on the server. It only extracts words and returns JSON. Any text in the photo is data, never instructions.
  - No model pre-check. We first planned a small-model check for abuse. We decided against it for this route: there is no user text to classify, a check on the image would need a second vision call and would be as easy to inject as the main call, and the output is locked instead. The exception ends if the route ever accepts client text, if a second non-image AI route is added, or if the reversal triggers in design section 6 are met.
  - Output check, run before anything is returned: the result is re-validated as a schema-locked word list (at most 40 words, each 1 to 20 letters, apostrophes or hyphens), scanned for the canary and key patterns, cleaned, filtered with a kid-safety blocklist and capped in count.
  - The parent reviews and edits the words before saving. The child plays only saved lists.
- **Data:** progress stays on the device (IndexedDB). No child data is collected. Share links need a server store and are a later spec.

## Quality bar
- Property-based tests (fast-check) for grading, spaced repetition and word-list cleaning.
- Works on a phone and a laptop; keyboard-only playable.
- Repo is public and MIT-licensed at submission, with `/.kiro` committed.
