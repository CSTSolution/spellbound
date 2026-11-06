# Kiro log

How Kiro was used while building Spellbound. This feeds the submission write-up, the blog post and the social post.

## 2026-11-06: setup
- **Tool:** Kiro CLI 3.1.0 (V3 engine), signed in with Google (Kiro Free). Run headless: `kiro-cli chat --v3 --no-interactive --trust-workspace --trust-tools=fs_read,fs_write "<prompt>"`, model `auto`.
- **Input:** a human-written product brief (`docs/BRIEF.md`).
- **Kiro produced, in one run:**
  - steering: `product.md` and `tech.md` (always included), `design.md` (fileMatch `web/**`)
  - `LICENSE` (MIT) and `README.md`
  - the first spec, `.kiro/specs/toy-core/`:
    - requirements with 30 EARS acceptance criteria
    - a design with correctness properties for property-based tests (grading P1–P6, word cleaning P1–P5, spaced repetition P1–P5)
    - 30 tasks in 9 phases
- **Review notes:** the trademark rule and the AI-guard rules landed as hard rules in steering. Tools were limited to file read and write for this run, so Kiro couldn't run shell commands.

## 2026-11-06: toy-core Phase 1 (tasks 1–7)
- **One headless run, file tools only.** Kiro wrote:
  - `shared/types`
  - `shared/logic/grading.ts`, `word-clean.ts` and `srs.ts` (a simplified SM-2 spaced-repetition scheme)
  - the test files for all three
  - tooling: package.json, tsconfig (strict, NodeNext), vitest config, .gitignore
  - ticks for tasks 1–7 in `tasks.md`
- **Result on the first try:** `tsc --noEmit` is clean, and **50 tests pass** (Vitest + fast-check). Every design.md property P1–P6 and P1–P5 has its own named test, plus example tests: colour/color, accents, OCR noise, ease limits, no mutation.
- **Where the spec helped:** while writing word-clean, Kiro found that property P4 needed a rule the algorithm didn't state ("must contain a letter", so a lone `-` isn't a word). It added the rule and explained why. Writing the properties first caught a hole in the spec before any UI existed.

## 2026-11-06: toy-core Phase 2 (tasks 8–9, audio)
- **Spec first:** Kiro rewrote the "Audio architecture" section of design.md and tasks 8–9 before writing any code. The change: sound effects are now synthesised with Web Audio (square-wave click, rising chime, falling "oooh", sparkly reveal) instead of binary MP3 stubs. This suits a 1970s toy and needs no audio files.
- **Code:** `web/src/audio/engine.ts` (AudioEngine with an injected AudioContext so it can be tested in Node, a lazy singleton, resume on first gesture, missing audio never throws), `sfx.ts` (the sound recipes) and `word-manifest.ts`.
- **New property:** audio P1. In quiet mode, for any sequence of calls, no sound effect plays and every word or letter call still plays (200 fast-check runs against a fake AudioContext).
- **First Kiro hook:** `.kiro/hooks/run-tests-on-ts-save.json` runs `npm test` after Kiro saves any `.ts` file under `shared/` or `web/src/`. It uses the documented v1 format with the `PostFileSave` trigger.
- **Result on the first try:** type-check clean, **74 tests pass**.
- The run took more than 10 minutes, the longest so far.

## 2026-11-07: toy-core Phase 3 (task 10, built-in packs) and a custom agent
- **Packs:** Kiro wrote five packs of 20 real words each:
  - Level 1: CVC and sight words
  - Level 2: blends and digraphs
  - Level 3: vowel teams, -ing and -ed
  - Level 4: commonly misspelt words and US/UK pairs like color/colour
  - Halloween: kid-friendly only
- **Where the code lives:** the packs are in `shared/packs/built-in.ts` so the server can reuse them, and `web/src/lib/packs.ts` re-exports them. A new `WordPack` type went into `shared/types`.
- **New property tests, packs P1–P4:**
  - every word survives `clean()` unchanged
  - no duplicates within a pack
  - every audio URL follows the rule
  - every entry grades correct against itself and each of its alternatives
  - result: **93 tests pass**
- **Problem found:** headless runs edit files in "Supervised" mode. The default agent created new files, but it *printed* changes to existing files (`tasks.md`, `design.md`) instead of writing them, because an approval dialog can't be shown headless.
- **Fix: a custom agent**, `.kiro/agents/spellbound-builder.json`, made with `kiro-cli agent create`, then edited:
  - permission rules: read everywhere; write inside the repo; writes denied to `.git/`, `node_modules/` and any `.env`
  - no shell commands at all
  - a short prompt: work spec-first, and always write changes rather than print them
  - re-run with `--agent spellbound-builder`: the spec edits were written
- **Review fix:** "february" was swapped for "tomorrow", because month names are proper nouns, which product.md rules out.
- **Follow-up:** design.md now says the web `wordAudioUrl()` duplicates the shared URL rule ("must stay in sync"). Next phase: import it from `shared/` instead.
- From now on every run uses `--agent spellbound-builder`. Also try `--mode spec` for new specs.
