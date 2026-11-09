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
  phase: 'idle' | 'listening' | 'typing' | 'feedback-correct' | 'feedback-miss' | 'reveal';
  target: WordEntry | null;  // null when idle
  attempt: string;           // always /^[a-z]{0,20}$/
  misses: 0 | 1 | 2;
  mode: 'spell' | 'say-it';
  pendingMode: 'spell' | 'say-it' | null; // queued by SET_MODE while an outcome shows (REQ-9.2, changed by mode-switch-now)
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

## Web app shell

`web/index.html` is a minimal HTML page that imports `web/src/main.ts` as a module. `main.ts` is the composition root: it creates the `AudioEngine` (via `getDefaultEngine()`), sets up the `RoundStore` (via `createRoundStore`) wiring audio engine methods and `setTimeout`-based timers as effect handlers, then calls `mountToyScreen(document.body, store, engine)` to attach the DOM.

Vite configuration (`web/vite.config.ts`) sets `root: 'web'` so `index.html` resolves from `web/`. The workspace `package.json` gains three scripts: `dev` (`vite`), `build` (`vite build`), and `preview` (`vite preview`). `vite` and `happy-dom` (current stable) are added to `devDependencies`.

## Component tree (web/)

```
ToyScreen
├── ToyShell                  # orange plastic wrapper
│   ├── GhostDisplay          # LCD strip: ghost SVG + text message
│   ├── AttemptDisplay        # current typed letters on LCD
│   ├── ReplayButton          # always visible during typing phase
│   └── Keypad
│       ├── LetterKey × 26
│       ├── BackspaceKey
│       └── SubmitKey
└── ModeSelector              # Spell | Say It toggle
```

Each component is a plain TypeScript function that accepts a configuration object (including a reference to the `RoundStore`) and returns an `HTMLElement`. It subscribes to the store's `subscribe()` to react to state changes and updates its own DOM nodes in place. No framework is used. Component files live in `web/src/components/`. Styles are CSS custom properties in `web/src/styles/*.css`, imported by `main.ts` (Vite bundles them).

## Speech fallback (`web/src/audio/speech-fallback.ts`)

When a word or letter MP3 is missing or fails to fetch, the `AudioEngine` falls back to the Web Speech API:

```ts
// Called by AudioEngine when fetch/decode fails:
export function speakWithFallback(text: string, rate?: number): Promise<void>
export function speakLettersWithFallback(word: string, gapMs?: number): Promise<void>
```

`speakWithFallback` creates a `SpeechSynthesisUtterance` with `rate ≈ 0.8`, `lang = 'en-US'`, and resolves the returned `Promise` on the `end` event (or rejects on `error`). If `speechSynthesis` is unavailable it resolves immediately. `speakLettersWithFallback` calls `speakWithFallback` for each letter with a `gapMs` (default 400 ms) pause between letters (REQ-1.4). The module is a thin wrapper around `globalThis.speechSynthesis` to keep it testable with a fake.

---

## Round state machine

### Reducer: `shared/logic/round.ts`

The round logic lives in a **pure reducer** — no timers, no audio, no I/O:

```ts
roundReducer(state: RoundState, event: RoundEvent): { state: RoundState; effects: RoundEffect[] }
```

#### Events

| Event | Payload | When fired |
|-------|---------|-----------|
| `START` | `{ entry: WordEntry; mode }` | Host starts a new round |
| `AUDIO_DONE` | — | Audio engine signals playback complete |
| `LETTER` | `{ letter: string }` | A–Z key pressed |
| `BACKSPACE` | — | Backspace key pressed |
| `SUBMIT` | — | Enter/Submit pressed |
| `FEEDBACK_DONE` | — | Timer fired after correct/miss feedback |
| `REVEAL_DONE` | — | Timer fired after reveal pause |
| `SET_MODE` | `{ mode }` | Mode toggle pressed |

#### Effects (plain data)

```ts
type RoundEffect =
  | { type: 'sfx'; name: 'key-click' | 'correct' | 'miss' | 'reveal' }
  | { type: 'speakWord'; word: string }
  | { type: 'spellLetters'; word: string }
  | { type: 'srs'; word: string; outcome: 'correct' | 'missed' }
  | { type: 'timer'; ms: number; event: RoundEvent }
  | { type: 'drop' };  // added by mode-switch-now: forget the old round (timers, audio, voice)
```

#### State machine transitions

```
idle ──[START]──► listening  (emit speakWord or spellLetters)
listening ──[AUDIO_DONE]──► typing
typing ──[SUBMIT, correct]──► feedback-correct
  effects: sfx:correct, srs:correct, timer 2000→FEEDBACK_DONE
typing ──[SUBMIT, miss 1]──► feedback-miss
  effects: sfx:miss, timer 200→FEEDBACK_DONE
feedback-miss ──[FEEDBACK_DONE]──► typing  (attempt cleared; misses stays 1)
typing ──[SUBMIT, miss 2]──► reveal
  effects: sfx:reveal, srs:missed, timer 2000→REVEAL_DONE
feedback-correct ──[FEEDBACK_DONE]──► idle
reveal ──[REVEAL_DONE]──► idle
```

#### Input rules

- `LETTER`/`BACKSPACE`/`SUBMIT` are ignored outside `typing` phase.
- Letters are validated A–Z only; stored lowercase; max 20 chars.
- `BACKSPACE` on empty attempt: same state returned, **no effects** (REQ-2.6).
- `SUBMIT` on empty attempt: same state returned, **no effects** (REQ-2.7).
- `SET_MODE` (changed by `.kiro/specs/mode-switch-now/`, which replaces the older "sets `pendingMode` in every phase" rule, REQ-9.1, REQ-9.2):
  - the mode already shown (`pendingMode ?? mode`): same state object, no effects;
  - `idle`: applied at once;
  - `feedback-correct`, `reveal`: sets `pendingMode`; the outcome finishes and `START` applies it;
  - `listening`, `typing`, `feedback-miss` to `spell` / `say-it`: same target, `listening`, empty attempt, 0 misses, new mode; effects `drop`, then `speakWord` or `spellLetters`;
  - `listening`, `typing`, `feedback-miss` to `mystery`: `idle`, no target, `mode` 'mystery'; effect `drop`. The host sees `idle` and starts the Mystery round.
  - No `SET_MODE` emits `srs`: a dropped word is not a result.
- The `drop` effect means "forget the old round": the store cancels its timers, ignores the `AUDIO_DONE` of its audio (an epoch counter) and stops the voice. It runs before listeners are told.
- `START` applies `pendingMode` if set, then resets it to `null`.
- `START` in `spell` mode emits `speakWord`; in `say-it` mode emits `spellLetters` (REQ-7.1, REQ-8.1).

### Property-based test specification (fast-check) — round reducer

| # | Property | What it checks |
|---|----------|---------------|
| P1 | Misses never exceed 2 and never decrease within a round | Arbitrary event sequences from START |
| P2 | After correct or reveal, LETTER/BACKSPACE/SUBMIT change nothing until next START | Run to terminal state then send input events |
| P3 | `attempt` always matches `/^[a-z]{0,20}$/` | Arbitrary event sequences |
| P4 | Every finished round emits exactly one `srs` effect total | Arbitrary sequences that reach `idle` after START |
| P5 | *(Changed by `mode-switch-now`; was "`SET_MODE` during a round never changes the current round `mode`".)* `SET_MODE` while the word is heard or typed switches at once: the mode shown is always the mode of the running round, `attempt` stays valid, and a dropped word never emits `srs`. `SET_MODE` during `feedback-correct` or `reveal` queues and changes nothing until the next `START`. | Random round events mixed with mode taps (`shared/logic/round.test.ts`) |
| P6 | `BACKSPACE` on an empty attempt returns the same state and no effects | Fixed state with `attempt: ''` |
| P7 | `SUBMIT` on an empty attempt returns the same state and no effects | Fixed typing state with `attempt: ''` |

### Store: `web/src/store/round.ts`

A tiny framework-free observable store wrapping `roundReducer`:

```ts
interface RoundStore {
  getState(): RoundState;
  dispatch(event: RoundEvent): void;
  subscribe(listener: () => void): () => void; // returns unsubscribe fn
}
```

Effect handlers (audio engine, SRS recorder, scheduler) are injected at construction time so the store is testable with fakes.

*(Added by `mode-switch-now`.)* The store keeps an `epoch`. `START` and every `drop` effect add one, and an `AUDIO_DONE` that comes from the end of a speech is sent only when the epoch is still the one the speech started in, so a clip of a dropped round cannot move the new round. A `drop` is run before listeners are told. The handler `stopVoice` is optional.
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
- `web/src/audio/word-manifest.ts` re-exports `packWordAudioUrl` from `shared/packs/built-in.ts` as `wordAudioUrl(word: string): string`. This is the single source of truth for the URL formula. The real MP3s are generated by the TTS server and dropped into `web/public/audio/words/`; a `README.md` there explains the naming convention.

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
- **Quiet mode:** suppresses all SFX (`play`), but `playWord` and `playLetter` still work — a voice the child asks for is never suppressed (REQ-2.5, REQ-5.1). A voice the round would start by itself is skipped by its caller (`lib/round-audio.ts`), and switching quiet mode on stops the voice that is playing (`stopVoice`). See `.kiro/specs/quiet-autoplay/`.
- **Missing audio:** if a word or letter MP3 is missing or the fetch fails, the promise resolves quietly and calls `onError` if set; it never rejects or throws.

### Property-based test for audio (fast-check)

| # | Property | Generator |
|---|----------|-----------|
| Audio P1 | In quiet mode, for any sequence of `play`, `playWord`, and `playLetter` calls, **no SFX reaches the output** and **every `playWord`/`playLetter` call completes without throwing** | arbitrary arrays of `{ type: 'sfx' \| 'word' \| 'letter', arg: string }` |

---

## Settings store (`web/src/store/settings.ts`)

A small, framework-free observable store that holds the three user preferences:
`reducedMotion`, `quietMode`, and `dyslexiaFont`. It is the single source of
truth for these flags, replacing the ad-hoc `localStorage` reads scattered
across `ToyScreen` and `ToyShell`.

```ts
type SettingsState = {
  reducedMotion: boolean;
  quietMode: boolean;
  dyslexiaFont: boolean;
};

interface SettingsStore {
  getState(): SettingsState;
  setReducedMotion(on: boolean): void;
  setQuietMode(on: boolean): void;
  setDyslexiaFont(on: boolean): void;
  subscribe(listener: () => void): () => void;
}
```

Initialisation order:
1. Read `localStorage` for each key (try/catch; fall through to defaults).
2. If no localStorage value for `reducedMotion`, fall back to
   `matchMedia('(prefers-reduced-motion: reduce)').matches` (try/catch).
3. Defaults: all `false`.

Every setter persists to localStorage (try/catch) and calls subscribers.

Side-effects applied by setters (outside the store itself, wired in
`ToyScreen`/`ToyShell`):
- `setReducedMotion`: `document.documentElement.dataset.reducedMotion = …`
- `setDyslexiaFont`: `document.documentElement.dataset.dyslexiaFont = …`
- `setQuietMode`: `engine.setQuiet(…)`

### Test specification (`web/src/store/settings.test.ts`)

| # | Test | What it checks |
|---|------|----------------|
| S1 | Defaults | `reducedMotion=false`, `quietMode=false`, `dyslexiaFont=false` when localStorage is empty and matchMedia is unavailable |
| S2 | Reads reducedMotion from localStorage | `createSettingsStore` with stubbed localStorage containing `'true'` returns `reducedMotion: true` |
| S3 | Reads OS preference when no localStorage | `createSettingsStore` with fake matchMedia `matches: true` returns `reducedMotion: true` |
| S4 | Setter notifies subscribers | `subscribe` listener called once after `setQuietMode` |
| S5 | Setter persists to localStorage | `localStorage.setItem` called with correct key after `setDyslexiaFont` |
| S6 | localStorage errors are swallowed | Passing a broken `localStorage` (throws) does not throw on init or set |

---

## AudioEngine — `playLetterSequence`

```ts
async playLetterSequence(word: string): Promise<void>
```

Plays `playLetter(letter)` for each character of `word` in order, inserting a
400 ms pause between letters. Quiet mode does NOT suppress letter audio.
Errors inside `playLetter` are already swallowed internally (never throws).

Implementation sketch:

```ts
async playLetterSequence(word: string): Promise<void> {
  const letters = word.split('');
  for (let i = 0; i < letters.length; i++) {
    await this.playLetter(letters[i] as string);
    if (i < letters.length - 1) {
      await sleep(400);
    }
  }
}
```

Where `sleep` is a module-level `(ms: number) => Promise<void>` using
`setTimeout`. An injectable `sleepFn` parameter may be used for tests.

---

## End-to-end smoke test design (`web/src/screens/ToyScreen.test.ts`)

Test environment: `@vitest-environment happy-dom`.

### Fake helpers used in all tests

```ts
function makeFakeHandlers(): EffectHandlers {
  // scheduleTimer returns a cancel fn; stores pending callbacks for vi.runAllTimers()
}
function makeFakeEngine(): /* partial AudioEngine */ {
  // playSfx: vi.fn(), playWord: vi.fn → resolved promise,
  // playLetterSequence: vi.fn → resolved promise, setQuiet: vi.fn
}
```

### Test cases

| # | Name | Setup | Action | Assert |
|---|------|-------|--------|--------|
| E1 | Correct answer advances | Store in typing phase, attempt = word | dispatch SUBMIT | Phase → `feedback-correct`; after FEEDBACK_DONE timer → idle → new round (phase → listening) |
| E2 | Two misses trigger reveal | Store in typing phase | dispatch SUBMIT twice with wrong attempt | Phase → reveal after 2nd miss |
| E3 | Say It mode emits spellLetters | Start with mode='say-it' | dispatch START | `spellLetters` effect handler called (not `speakWord`) |
| E4 | Keyboard-only: letters | Mount ToyScreen, dismiss splash via keydown | Synthesise keydown events for 'c','a','t' | store.getState().attempt === 'cat' |
| E5 | Keyboard-only: Enter submits | Attempt = word | Synthesise Enter keydown | Phase → `feedback-correct` |
| E6 | Quiet mode: SFX suppressed | Settings quietMode=true | dispatch LETTER | `playSfx` not called |
| E7 | Reduced motion: no animation classes | Settings reducedMotion=true, phase=feedback-correct | Trigger feedback-correct | `.ghost--bounce` class NOT present on ghost wrapper |
| E8 | Quiet mode does not suppress letters | Settings quietMode=true, mode=say-it | dispatch START | `spellLetters` handler IS called |

- `GhostDisplay` / `AttemptDisplay` wrapped in `<div role="status" aria-live="polite">` — screen reader announces each phase change.
- Every `LetterKey` has `aria-label="letter A"` etc.
- Physical keyboard handler attached to `window` on mount, removed on unmount.
- Focus is trapped inside `ToyScreen` during active play; Tab cycles through Replay → Submit → ModeSelector only (letter keys respond to `keydown`, not focus).

---

## Module: `shared/packs/built-in.ts`

### Why pack data lives in `shared/`

Both `web/` and `server/` need access to the canonical word list (the frontend uses it for gameplay; the server may use it for TTS pre-generation and pack metadata endpoints). Placing the data in `shared/` satisfies the import rule — neither side imports from the other.

### `WordPack` type

```ts
type WordPack = {
  id: string;            // stable identifier used in SRS IndexedDB records
  title: string;         // display name (e.g. "Level 1 · Ages 6–7")
  ageRange: { min: number; max: number };
  words: WordEntry[];
};
```

`WordEntry` is defined in `shared/types/index.ts` (see Key types section above).

### Audio URL rule

Every built-in `WordEntry` carries a pre-computed `audioUrl` generated by `packWordAudioUrl()`:

```
/audio/words/<lowercase-word>.mp3
```

Example: `packWordAudioUrl('Castle')` → `/audio/words/castle.mp3`

`web/src/audio/word-manifest.ts` re-exports `packWordAudioUrl` from `shared/packs/built-in.ts` as `wordAudioUrl`, so the URL formula has a single source of truth. The frontend never imports from `shared/packs/` directly for type reasons, but the underlying function is shared.

### Built-in packs

| Pack | ID | Age range | Words |
|------|----|-----------|-------|
| Level 1 | `level-1` | 6–7 | 20 CVC and high-frequency sight words |
| Level 2 | `level-2` | 7–8 | 20 initial blends, digraphs, common sight words |
| Level 3 | `level-3` | 8–9 | 20 vowel teams, -ing/-ed inflections, two-syllable words |
| Level 4 | `level-4` | 9–10 | 20 multi-syllable and commonly misspelt words; British spellings as alternatives |
| Halloween | `halloween` | 6–10 | 20 kid-friendly Halloween words |

### Property-based test specification (fast-check)

| # | Property | What it checks |
|---|----------|---------------|
| P1 | Every `word` in every pack survives `clean()` unchanged | Words are lowercase letters only (or include valid apostrophe/hyphen); `clean([word])` returns `[word]` |
| P2 | No duplicate `word` values within a single pack | Deduplication: `new Set(pack.words.map(e => e.word)).size === pack.words.length` |
| P3 | `audioUrl` equals the URL rule | `entry.audioUrl === packWordAudioUrl(entry.word)` for every entry in every pack |
| P4 | Every entry grades correct against itself and each alternative | `grade(entry.word, entry).outcome === 'correct'`; same for each `alt` in `entry.alternatives` |
