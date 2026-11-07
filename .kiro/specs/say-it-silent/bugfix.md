# Bugfix spec: Say It mode is silent

## Current behaviour

When the game enters Say It mode (`spellLetters` callback), the LCD correctly
shows "TYPE IT!" but no letter is spoken and no error is surfaced to the
player. The round is playable (the child can still type) but the core feature
— hearing each letter spelled out — is completely absent.

## Expected behaviour

Each letter of the target word is spoken aloud in order with a 400 ms gap
between letters (REQ-1.4). If a pre-recorded MP3 exists for a letter it plays
from the Web Audio API; if it does not, the Web Speech API fallback is used for
that letter. No letter should be silently skipped.

The same fallback applies to the Spell-mode `speakWord` path: if the word MP3
is missing, `speakWithFallback(word)` is used rather than resolving silently.

## Reproduction steps

1. Open the app in any browser (letter MP3s are not yet deployed to
   `/audio/letters/`).
2. Switch mode to **Say It**.
3. Start a round. Observe "TYPE IT!" on the LCD — no audio plays.

## Root cause

`AudioEngine.#playUrl` swallows any fetch/decode error and resolves `void`
(no return value). `playLetter` calls `#playUrl` and inherits that silent
`void` return. `playLetterSequence` therefore cannot distinguish "letter
played" from "letter silently failed". The `main.ts` comment
`// falls back to speech internally` was never true — `AudioEngine` never
called `speech-fallback.ts`. `speakWord` in `main.ts` already bypassed the
engine and called `speakWithFallback` directly, but `spellLetters` delegated
entirely to `engine.playLetterSequence` with no fallback path.

The smoke test E3 (`ToyScreen`) did not catch this because it uses a fake
engine whose `playLetterSequence` always resolves successfully.

## Fix

### 1 — AudioEngine: boolean return from `playWord` / `playLetter`

`playWord(word): Promise<boolean>` — resolves `true` if the MP3 played,
`false` if the fetch/decode failed. `onError` still fires on failure so
non-fatal error logging is preserved.

`playLetter(letter): Promise<boolean>` — same contract.

`#playUrl` is updated to return `Promise<boolean>` accordingly.

`playLetterSequence` is updated to call `playLetter` and, when it returns
`false`, call `speakWithFallback(letter.toUpperCase())` before sleeping.
The 400 ms gap (REQ-1.4) is preserved.

The misleading comment `// falls back to speech internally` is removed.

### 2 — main.ts: `speakWord` and `spellLetters` with explicit fallback

`speakWord` is updated to call `engine.playWord(word)` first; if it returns
`false`, it falls back to `speakWithFallback(word)`.

`spellLetters` delegates to `engine.playLetterSequence` which now handles the
per-letter fallback internally; the misleading comment is removed.

### 3 — No change to quiet-mode semantics

Quiet mode suppresses SFX only. Both MP3 playback and speech fallback are
unaffected by quiet mode (REQ-5.1). `speakWithFallback` does not check quiet
mode and must not be changed to do so.

## Regression tests added

All new tests live in `web/src/audio/engine.test.ts`.

| Test | Verifies |
|------|----------|
| `playLetter` returns `false` when fetch 404s | Boolean sentinel |
| `playLetter` returns `true` when fetch succeeds | Boolean sentinel |
| `playWord` returns `false` when fetch fails | Boolean sentinel |
| `playWord` returns `true` when fetch succeeds | Boolean sentinel |
| `playLetterSequence` with all-404 fetch calls speech for each letter of "cat" in order with gaps | Say It silent fix |
| `playLetterSequence` with successful fetch does NOT call speech | No double-speak |
| Spell-mode path: `speakWord` in main.ts uses speech when MP3 fails | Spell mode fallback |

Tests use a fake fetch that returns HTTP 404 and a fake `speechSynthesis`
injected via `setSpeechSynthOverride`. No real network calls.

## Files changed

- `.kiro/specs/say-it-silent/bugfix.md` — this document
- `web/src/audio/engine.ts` — `#playUrl`, `playWord`, `playLetter` return
  `boolean`; `playLetterSequence` invokes speech fallback per missing letter
- `web/src/main.ts` — `speakWord` uses `engine.playWord` with fallback;
  misleading comment removed from `spellLetters`
- `web/src/audio/engine.test.ts` — regression tests added
- `.kiro/hooks/run-tests-on-ts-save.json` — command updated to
  `npm run typecheck && npm test`
