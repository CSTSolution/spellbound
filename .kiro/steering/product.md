---
inclusion: always
---

# Product steering: Spellbound

## What it is
A free web app that resurrects the spirit of the 1978 talking spelling toy — orange shell, LCD strip, chunky keypad, robotic voice — as a PWA. A friendly ghost lives inside. The toy says a word; the child types it. Correct: cheers. Wrong twice: the toy reveals the answer gently.

Kiroween 2026 entry, category **Resurrection**, by CST Solution.

## Audience
| Who | Their goal |
|-----|-----------|
| Children 6–10 | Practise spelling through play, not drill |
| Parents | Upload this week's school list, check progress |
| Teachers | Share a list by link (a later version; not in v1) |

Primary locale: Vietnam and Asia; English learners are first-class users.

## Tone
- The ghost is **kind, a little silly, never scary** for a 6-year-old.
- No shaming on wrong answers. "Oooh, nearly!" not "WRONG!".
- Halloween flavour lives in the look and sounds, not in fear.
- Text is simple; avoid idioms that confuse EFL learners.

## Kid-safety rules
1. No child personal data is collected, stored, or transmitted — ever.
2. No ads, no upsells, no third-party trackers in the client bundle.
3. Progress lives on the device (IndexedDB). Shared lists contain no personal data.
4. The AI endpoint must never be invoked with anything other than an image payload from the word-list photo feature.
5. No social features; no user-generated content is shown to other users.

## Trademark rule
**Never** use the original 1978 toy's brand name anywhere — not in the app UI, code identifiers, README, comments, commit messages, or the submission video. Always say "the 1978 talking spelling toy".

## v1 scope
1. The toy screen (orange shell, LCD, keypad), with voice and feedback sounds.
2. Built-in word packs by level (ages 6–10) and a Halloween pack. All pre-voiced.
3. Snap-a-list: photo → server → clean word list → parent review → save.
4. Spaced repetition on-device. Missed words return sooner; mastered ones slow down.
5. Modes: **Spell** (hear it, type it), **Say It** (toy spells letter by letter), **Mystery Word** (guess the letters of a hidden word; the ghost slowly appears). Mystery Word never changes spaced repetition or the parent view. See `.kiro/specs/mystery-word/`.
6. Parent view: this week's list, words mastered, tricky words.
7. Accessibility: big targets, keyboard-only playable, reduced-motion mode, quiet mode, dyslexia-friendly font option.

## Non-goals for v1
- User accounts or sign-in
- Payments or premium tiers
- Classroom multiplayer
- Analytics beyond on-device progress
- Share links for teachers (a later spec; needs a server store)
