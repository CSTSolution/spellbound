# Design: toy-core

## Key types (`shared/types/`)

```ts
// A single entry in a word pack
type WordEntry = {
  word: string;           // canonical spelling
  alternatives?: string[]; // accepted alternative spellings
  audioUrl?: string;      // pre-bundled audio path (built-in packs)
};

// One round's grading result
type GradeResult =
  | { outcome: 'correct'; normalised: string }
  | { outcome: 'incorrect'; normalised: string };

// SRS card stored in IndexedDB
type SrsCard = {
  word: string;
  packId: string;
  intervalDays: number;   // days until next review
  easeFactor: number;     // SM-2-like ease multiplier
  dueAt: number;          // Unix ms timestamp
  streak: number;         // consecutive correct answers
};

// Round state (frontend store)
type RoundState = {
  target: WordEntry;
  attempt: string;
  misses: number;         // 0 | 1 | 2
  phase: 'listening' | 'typing' | 'feedback-correct' | 'feedback-miss' | 'reveal';
  mode: 'spell' | 'say-it';
};
```

---

## Module: `shared/logic/grading.ts`

### Responsibilities
Normalise an attempt string and compare it to a target and its alternatives.

### Algorithm
1. `normalise(s)`: trim, collapse runs of whitespace to single space, lowercase.
2. `grade(attempt, entry)`: normalise attempt; compare to `normalise(entry.word)` and each `normalise(alt)` in `entry.alternatives`. Return `GradeResult`.

### Property-based test specification (fast-check)

| # | Property | Generators |
|---|----------|-----------|
| P1 | `grade` is case-insensitive: `grade(word.toUpperCase(), entry)` === correct for any `word` that matches `entry.word` | arbitrary string matching word alphabet |
| P2 | Surrounding whitespace is ignored: `grade(' ' + word + ' ', entry)` === correct when `word` matches | pad with 1–5 spaces each side |
| P3 | Internal single-space normalisation: `grade('h e l l o', {word:'hello'})` is incorrect (normalise collapses but does NOT strip internal spaces — they differ) | verify normalise output equality |
| P4 | An alternative spelling is accepted: for any `alt` in `entry.alternatives`, `grade(alt, entry)` === correct | pick arbitrary element from alternatives array |
| P5 | A string that is neither `word` nor any alternative returns incorrect | generate strings that differ by ≥ 1 char from all targets |
| P6 | `normalise` is idempotent: `normalise(normalise(s)) === normalise(s)` | arbitrary string |

---

## Module: `shared/logic/word-clean.ts`

### Responsibilities
Take raw OCR/AI output (array of strings) and return a clean array of valid spelling-list words.

### Algorithm
1. Trim each string.
2. Remove strings that are empty after trim.
3. Strip characters that are not `[A-Za-z'\-]`.
4. Remove strings that are empty after stripping.
5. Deduplicate (case-insensitive, preserve first occurrence).
6. Return lowercased canonical forms.

### Property-based test specification (fast-check)

| # | Property | Generator |
|---|----------|-----------|
| P1 | Every string in output matches `/^[a-z'\-]+$/` | arbitrary string arrays |
| P2 | No empty strings in output | arbitrary string arrays including empty strings |
| P3 | Idempotent: `clean(clean(input))` deep-equals `clean(input)` | arbitrary string arrays |
| P4 | If input contains only strings with no letter characters, output is empty | generate strings of digits/symbols only |
| P5 | Output length ≤ input length (cleaning never adds words) | arbitrary string arrays |

---

## Module: `shared/logic/srs.ts`

### Responsibilities
Schedule the next review time for a word after a correct or incorrect answer, using a simplified SM-2 algorithm.

### Algorithm
- Correct: `newInterval = max(1, round(card.intervalDays * card.easeFactor))`. Increase `easeFactor` by 0.1, cap at 2.5. Set `dueAt = now + newInterval * DAY_MS`.
- Incorrect: `newInterval = 1`. `easeFactor = max(1.3, easeFactor - 0.2)`. `streak = 0`. `dueAt = now + DAY_MS`.

### Property-based test specification (fast-check)

| # | Property | Generator |
|---|----------|-----------|
| P1 | After a correct answer, `newCard.intervalDays >= card.intervalDays` for any valid card with `intervalDays >= 1` | arbitrary valid SrsCard |
| P2 | After an incorrect answer, `newCard.intervalDays === 1` regardless of prior interval | arbitrary valid SrsCard |
| P3 | `easeFactor` stays in range [1.3, 2.5] after any sequence of correct/incorrect answers | arbitrary sequence of boolean (correct/incorrect) |
| P4 | `dueAt` is always strictly greater than `now` | fixed `now`, arbitrary card |
| P5 | After a correct answer, `streak` increases by 1; after incorrect, `streak` resets to 0 | arbitrary card + outcome |

---

## Component tree (web/)

```
ToyScreen
├── ToyShell                  # orange plastic wrapper
│   ├── GhostDisplay          # LCD strip: ghost sprite + text
│   ├── AttemptDisplay        # current typed letters on LCD
│   ├── FeedbackOverlay       # correct/miss/reveal states
│   ├── ReplayButton          # always visible during typing phase
│   └── Keypad
│       ├── LetterKey × 26
│       ├── BackspaceKey
│       └── SubmitKey
└── ModeSelector              # Spell | Say It toggle
```

---

## Round state machine

```
IDLE ──[start round]──► LISTENING
LISTENING ──[audio done / quiet mode]──► TYPING
TYPING ──[correct]──► FEEDBACK_CORRECT ──[2 s]──► IDLE (next word)
TYPING ──[miss, misses < 2]──► FEEDBACK_MISS ──[clear]──► TYPING
TYPING ──[miss, misses === 2]──► REVEAL ──[2 s]──► IDLE (next word)
```

Transitions triggered by: audio end event, grader result, timers.

---

## Audio architecture

### Sound effects: synthesised, no binary assets

All SFX (`key-click`, `correct`, `miss`, `reveal`) are **synthesised at runtime** with the Web Audio API — oscillators, gain envelopes, and frequency schedules. There are no MP3/OGG files for SFX. This gives a retro 1970s-toy feel and keeps the PWA bundle tiny.

Recipes live in `web/src/audio/sfx.ts`, exported as pure functions that accept an `AudioContext` and return `void` (fire-and-forget):

| Name | Waveform | Feel |
|------|----------|------|
| `key-click` | Square, 1 200 Hz, 40 ms decay | Satisfying mechanical blip |
| `correct` | Triangle, rising C4→E4→G4→C5 arpeggio, 80 ms per note | Cheerful chime |
| `miss` | Sine, falling 440→220 Hz, 400 ms | Soft "oooh, nearly" |
| `reveal` | Sawtooth, sparkly C4→E4→G4→B4→C5 arpeggio, 60 ms per note | Magical reveal |

### Word and letter audio: MP3 files via manifest

TTS audio for words and individual letters is served as MP3s:

- Words: `web/public/audio/words/<word>.mp3` (pre-voiced by the TTS server).
- Letters: `web/public/audio/letters/<letter>.mp3` (pre-voiced, A–Z).
- `web/src/audio/word-manifest.ts` exports `wordAudioUrl(word: string): string` — maps a word to its MP3 path. The real MP3s are generated by the TTS server and dropped into `web/public/audio/words/`; a `README.md` there explains the naming convention.

### AudioEngine API (`web/src/audio/engine.ts`)

```ts
class AudioEngine {
  constructor(contextFactory: () => AudioContext) { … }

  play(name: SfxName): void              // Synthesise SFX (suppressed in quiet mode)
  playWord(word: string): Promise<void>  // Fetch + play word MP3; never throws
  playLetter(letter: string): Promise<void> // Fetch + play letter MP3; never throws
  setQuiet(on: boolean): void            // Quiet mode: suppress SFX only
  preload(manifest: Record<string, string>): Promise<void> // Pre-fetch audio into buffer cache

  onError?: (err: unknown) => void       // Optional error callback
}
```

- **Dependency injection:** the `AudioContext` factory is injected into the constructor, making the engine fully testable in Node with a fake.
- **Lazy singleton:** `web/src/audio/engine.ts` also exports a `getDefaultEngine()` helper that creates (once) an `AudioEngine` backed by the real browser `AudioContext`, resuming it on first user gesture.
- **Quiet mode:** suppresses all SFX (`play`), but `playWord` and `playLetter` still work — TTS speech is never suppressed (REQ-2.5, REQ-5.1).
- **Missing audio:** if a word or letter MP3 is missing or the fetch fails, the promise resolves quietly and calls `onError` if set; it never rejects or throws.

### Property-based test for audio (fast-check)

| # | Property | Generator |
|---|----------|-----------|
| Audio P1 | In quiet mode, for any sequence of `play`, `playWord`, and `playLetter` calls, **no SFX reaches the output** and **every `playWord`/`playLetter` call completes without throwing** | arbitrary arrays of `{ type: 'sfx' \| 'word' \| 'letter', arg: string }` |

---

## Accessibility implementation notes

- `GhostDisplay` / `AttemptDisplay` wrapped in `<div role="status" aria-live="polite">` — screen reader announces each phase change.
- Every `LetterKey` has `aria-label="letter A"` etc.
- Physical keyboard handler attached to `window` on mount, removed on unmount.
- Focus is trapped inside `ToyScreen` during active play; Tab cycles through Replay → Submit → ModeSelector only (letter keys respond to `keydown`, not focus).
