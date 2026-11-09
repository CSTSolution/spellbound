# Design: mystery-word

Refs use `MYST-n.m` from `requirements.md`. Property IDs (`P1`…`P18`) are the properties the fast-check tests must implement (section 8).

## 1. Overview

```
 shared/ (pure)                                web/
 ────────────────────────────────   ┌──────────────────────────────────────────────────────────┐
 logic/mystery.ts                   │ store/mystery.ts  createMysteryStore(handlers)           │
   mysteryReducer(state, event)  ───┼─►  runs effects: sfx, speakLetter, speakWord, timer      │
 logic/mystery-text.ts              │       destroy() cancels timers, ignores late results      │
   viewOf(state) → LCD + announce ──┼─►  components/MysteryDisplay.ts  (cells, lines, sr text)  │
 logic/word-bag.ts                  │    components/GhostDisplay.ts    (stage 0..6)             │
   drawWord(bag, random)  ──────────┼─►  screens/ToyScreen.ts          (owns store + bag)       │
 logic/round.ts (types only)        │    components/Keypad.ts + LetterKey.ts (tried-key states) │
   mode: 'spell'|'say-it'|'mystery' │    components/ReplayButton.ts    ("Hear it")              │
 types/index.ts  GameMode           │    components/ModeSelector.ts    (third button)           │
                                    │    lib/letter-input.ts, lib/mystery-audio.ts              │
                                    │    audio/sfx.ts  + 'found', 'spook'                      │
                                    └──────────────────────────────────────────────────────────┘
```

A Mystery round never goes through the round store's phases and never touches the practice engine. The round store (created once in `main.ts`) only remembers the *chosen mode*; while a Mystery round is played, the round store stays `idle`.

Import rule (tech.md): `web/` imports `shared/`; `shared/` imports nothing from `web/` or `server/`. `server/` is not touched.

## 2. Decisions

| # | Decision | Why |
|---|----------|-----|
| D1 | A separate reducer `mysteryReducer` with its own state, events and effects, in `shared/logic/mystery.ts`. `round.ts` gets only a wider mode type. | The two games share almost nothing: no typing, no `grade`, no SRS, a different end. Merging them would make `round.ts` hard to read and risk the SRS effects (MYST-10.2). |
| D2 | The round store stays the owner of the *chosen mode* (`mode`, `pendingMode`). `RoundState.mode` and `pendingMode` become `GameMode = 'spell' \| 'say-it' \| 'mystery'`. `START` keeps `'spell' \| 'say-it'` and ignores a queued `'mystery'`. | The mode selector, the persisted choice across pack changes and REQ-9.2 already work through `SET_MODE`. Only the type widens (MYST-11.4). **Changed by `.kiro/specs/mode-switch-now/`:** `SET_MODE` no longer only queues. In `listening`, `typing` and `feedback-miss` it switches at once (`SET_MODE 'mystery'` returns the store to `idle` with `mode` 'mystery' and the effect `drop`, and `ToyScreen` starts the Mystery round). In `feedback-correct` and `reveal` it still queues in `pendingMode`. |
| D3 | **Changed by `.kiro/specs/mode-switch-now/`:** the rule that a tap during a Mystery round waits for the next round is replaced. While a Mystery round is `guessing`, `ToyScreen.selectMode` applies the mode on the (idle) round store and sends `CANCEL` to the Mystery store; the existing Mystery subscriber then calls `startNextRound`, once. During `solved` and the word-revealed ending the tap still waits. The rest of this row is how `startNextRound` works and is unchanged. `ToyScreen` decides which engine plays the next round: `upcoming = pendingMode ?? mode`. If it is `'mystery'`, it first commits it with `SET_MODE` (the round store is idle, so it applies at once and clears `pendingMode`), then starts a Mystery round. Otherwise it dispatches `START` as today. | REQ-9.2 holds without teaching `round.ts` about a game it does not run. A change made during a Mystery round lands in `mode` at once (the round store is idle), but `ToyScreen` reads it only when the next round starts (MYST-11.3; now only for the outcome phases). |
| D4 | "Which game is active" is derived: a Mystery round is active when `mystery.phase !== 'idle'`. No extra flag. | One source of truth. The round store is idle then, so `LETTER`, `BACKSPACE`, `SUBMIT` sent to it would be no-ops anyway (a safety net for MYST-2.3). |
| D5 | Wrong count and solved are derived from `guessed` and `target`, not stored. `ghostStage` is a separate selector. | Nothing can disagree with `guessed` (P2, P4, P6). The properties test the selectors against plain references. |
| D6 | A round ends when two flags are true: `holdDone` (2000 ms timer) and `audioDone` (voice finished, failed or skipped). | Same 2000 ms as the existing correct and reveal phases, and a slow custom-word voice (up to 6 s) is still heard before the next word. `speakEntry` already bounds the wait (MYST-7.2). |
| D7 | The bag is owned by the toy screen (one per mount). A pack change, or a return from the grown-ups area, builds a new screen and so a new bag with `last = null`. | The screen is rebuilt on those events (`main.ts`: `onChange → showToy(false)`). The first word of a rebuilt screen can equal the last word of the old one; this is accepted (MYST-9.5). |
| D8 | The reveal pace is a field of the round (`stepMs`) set by `START`: 120 normally, 0 with reduced motion. | The reducer stays pure and needs no settings. A switch change during a reveal is read at the next round (MYST-14.4). The ghost animation follows the live setting through CSS. |
| D9 | The reveal is driven by the reducer (`REVEAL_STEP` timers), not by the UI. | The existing reveal keeps its timers in `ToyScreen`, which is why it had its own cleanup (`clearRevealTimers`). Here the only timers are in the store, so `destroy()` covers all of them (MYST-15). |
| D10 | Letter equality uses the char code, not `toLowerCase` or a regex with `i`. `isLetter(ch)` is true only for `A–Z` and `a–z` code units. | `'\u212A'.toLowerCase()` is `'k'` and a regex with the `i` and `u` flags would match it. MYST-1.6 and P1 test this. |
| D11 | The word is quoted in text only once the round ended. The texts have a pure function `viewOf(state)`; components only paint it. | All wording is testable for the forbidden words (P14) and for "blank" (P15) without a DOM. |
| D12 | New sounds `found` and `spook` are two more synthesised recipes in `sfx.ts` (the engine has no sound files for effects). `solved` reuses `correct`, the 6th miss reuses `reveal`. | Matches how sound effects work today. No new assets. |
| D13 | Keys that were tried are not disabled with the `disabled` attribute but with `aria-disabled="true"`. | A `disabled` button loses focus and leaves the tab order; the child who is using Tab and Enter would be thrown out. |
| D14 | Pressing a letter goes through one function, `createLetterRouter` (`lib/letter-input.ts`), used by both the keypad and the keyboard handler. | The rule "Mystery active → guess, no key click; otherwise the round's `LETTER` and click" lives in one tested place. |
| D15 | No Hear it event exists in the reducer. Hear it is a UI action (`speakEntry`). | It costs nothing by construction (MYST-8.3): there is nothing to cost. |
| D16 | The auto-spoken word at the end is skipped in quiet mode by the audio handler, not by the reducer. | The reducer stays free of settings. The `speakWord` effect is still emitted; the handler resolves at once, so `AUDIO_DONE` still arrives (MYST-7.1b). |

## 3. Data model

### 3.1 Types

In `shared/types/index.ts`:

```ts
export type GameMode = 'spell' | 'say-it' | 'mystery';
// RoundState.mode: GameMode;  RoundState.pendingMode: GameMode | null
```

In `shared/logic/mystery.ts`:

```ts
export const MAX_WRONG = 6;
export const REVEAL_STEP_MS = 120;
export const HOLD_MS = 2000;

export type MysteryPhase = 'idle' | 'guessing' | 'solved' | 'reveal';

export type MysteryState = {
  readonly phase: MysteryPhase;
  readonly target: WordEntry | null;
  /** Distinct letters guessed, lower case, in the order guessed. */
  readonly guessed: readonly string[];
  /** The last accepted guess (for the message and announcement). */
  readonly lastGuess: { readonly letter: string; readonly hit: boolean } | null;
  /** In `reveal`: how many of the missing cells are shown. 0 outside reveal. */
  readonly shown: number;
  /** Pace of the reveal in ms; 0 = all at once. Set by START. */
  readonly stepMs: number;
  /** End gate (solved, or reveal with every missing cell shown). */
  readonly holdDone: boolean;
  readonly audioDone: boolean;
};

export type MysteryEvent =
  | { type: 'START'; entry: WordEntry; stepMs: number }
  | { type: 'GUESS'; letter: string }
  | { type: 'REVEAL_STEP' }
  | { type: 'HOLD_DONE' }
  | { type: 'AUDIO_DONE' };

export type MysterySfx = 'found' | 'spook' | 'correct' | 'reveal';

export type MysteryEffect =
  | { type: 'sfx'; name: MysterySfx }
  | { type: 'speakLetter'; letter: string }       // a–z, lower case
  | { type: 'speakWord'; entry: WordEntry }
  | { type: 'timer'; ms: number; event: MysteryEvent };
```

There is no `srs` effect: the type cannot express "record practice" (MYST-10.2, P7).

`INITIAL_MYSTERY_STATE`: `phase 'idle'`, `target null`, `guessed []`, `lastGuess null`, `shown 0`, `stepMs 0`, both flags false.

### 3.2 Helpers (pure, exported)

```ts
export function isLetter(ch: string): boolean            // one code unit in A–Z or a–z
export function toLetter(input: string): string | null   // 'A' → 'a'; anything else → null
export function wordLetters(word: string): string[]      // distinct lower-case letters, first-seen order
export function hasGuessableLetter(word: string): boolean
export type Mask = readonly (string | null)[]            // null = blank; same length as Array.from(word)
export function maskOf(word: string, guessed: readonly string[]): Mask
export function missingLetters(state: MysteryState): string[]   // letters of the word not guessed, first-seen order
export function wrongLetters(state: MysteryState): string[]     // guessed letters not in the word, guess order
export function wrongCount(state: MysteryState): number
export function triesLeft(state: MysteryState): number          // MAX_WRONG - wrongCount
export function ghostStage(state: MysteryState): number         // = wrongCount, 0..6
export function isSolved(state: MysteryState): boolean          // phase === 'solved'
export function missingCells(state: MysteryState): number[]     // indexes of blank cells, left to right
```

`maskOf` shows, for each character `c` of `Array.from(word)`: a fixed cell as `c` itself; a letter as its capital if `toLetter(c)` is in `guessed`; otherwise `null`. Its length is `Array.from(word).length` (the number of characters; for the words the app allows it is `word.length`).

### 3.3 Reducer

```ts
export function mysteryReducer(
  state: MysteryState,
  event: MysteryEvent,
): { state: MysteryState; effects: MysteryEffect[] }
```

When an event changes nothing, the reducer returns the *same* `state` object and an empty array, so the store sees no change (as `round.ts` does).

| Event | In phase | Result |
|-------|----------|--------|
| `START` | `idle`, and `hasGuessableLetter(entry.word)` | `phase 'guessing'`, `target entry`, `guessed []`, `lastGuess null`, `shown 0`, `stepMs` = the given value if it is a finite number ≥ 0 (floored), else 0; both flags false. No effects. |
| `START` | any other | no change (MYST-1.4). |
| `GUESS l` | `guessing` | `c = toLetter(l)`. IF `c` is null or already in `guessed`: no change (MYST-2.2, 2.4). Else `guessed + c`, `lastGuess {c, hit}`, and: |
| – hit, letters still missing | | effects `sfx found`, `speakLetter c`. |
| – hit, nothing missing | | `phase 'solved'`; effects `sfx correct`, `speakWord entry`, `timer HOLD_MS HOLD_DONE`. |
| – miss, wrong count < 6 | | effects `sfx spook`. |
| – miss, wrong count = 6 | | `phase 'reveal'`, `shown 0`. IF `stepMs` is 0: `shown` = missing cells, effects `sfx reveal`, `speakWord entry`, `timer HOLD_MS HOLD_DONE`. Else effects `sfx reveal`, `timer stepMs REVEAL_STEP`. |
| `GUESS` | `idle`, `solved`, `reveal` | no change (MYST-2.5). |
| `REVEAL_STEP` | `reveal`, `shown` < missing cells | `shown + 1`. IF now equal to the missing cells: effects `speakWord entry`, `timer HOLD_MS HOLD_DONE`. Else effects `timer stepMs REVEAL_STEP`. |
| `REVEAL_STEP` | any other | no change. |
| `CANCEL` | `guessing` | *(Added by `.kiro/specs/mode-switch-now/`.)* `INITIAL_MYSTERY_STATE`, effect `drop`. Not a finished round: no gate, no voice. The store cancels its timers, ignores a late voice and calls `stopVoice`, before listeners are told. |
| `CANCEL` | `idle`, `solved`, `reveal` | no change (the outcome finishes). |
| `HOLD_DONE` | `solved`, or `reveal` with all missing cells shown | `holdDone true`; IF `audioDone`: round over (see below). |
| `AUDIO_DONE` | same | `audioDone true`; IF `holdDone`: round over. |
| `HOLD_DONE`, `AUDIO_DONE` | any other | no change (a stray event cannot end a round early, MYST-7.4). |

"Round over" returns `INITIAL_MYSTERY_STATE` with no effects. The caller (`ToyScreen`) starts the next round when the phase goes back to `idle`, as it does for the round store.

A flag set twice (`HOLD_DONE` twice) changes nothing the second time.

The 6th miss is the only way into `reveal`, and a hit that completes the word is the only way into `solved`: the two cannot both happen, because a guess is a hit or a miss (MYST-5.3, P4). At the 6th miss the word can not be complete (a complete word would have ended at its last hit), so `reveal` always has at least one missing cell and the reveal cannot be empty.

State diagram:

```
 idle ──START──► guessing ──hit (word complete)──► solved ──┐
                    │ ▲                                      │ HOLD_DONE + AUDIO_DONE
                    │ └── hit / miss (< 6) / repeat (no-op)  ├──────────────► idle
                    └──6th miss──► reveal ──REVEAL_STEP*──┘ (voice starts after the last cell)
```

### 3.4 `shared/logic/mystery-text.ts`

```ts
export type CellView = {
  readonly char: string;                         // '' for a blank
  readonly kind: 'blank' | 'found' | 'fixed' | 'shown';
};
export type GhostMood = 'sleepy' | 'curious' | 'boo' | 'cheer';

export type MysteryView = {
  readonly message: string;            // first LCD line
  readonly cells: readonly CellView[];
  readonly wrongLine: string;          // '' when there is no wrong letter or the round ended
  readonly leftLine: string;           // '' after the round ended
  readonly announcement: string;       // for the live region
  readonly ghostStage: number;         // 0..6
  readonly ghostMood: GhostMood;
};

export function viewOf(state: MysteryState): MysteryView
```

Cell kinds: a fixed cell is `fixed`; a guessed letter is `found`; in `reveal` the first `shown` blank cells (left to right) are `shown`; all other blanks are `blank`. In `solved` every cell is `found` or `fixed`.

Texts (fixed wording; `L` is the guessed letter in capitals):

| Situation | `message` | `wrongLine` | `leftLine` |
|-----------|-----------|-------------|------------|
| guessing, no guess yet | `FIND THE WORD!` | `` | `TRIES LEFT: 6` |
| guessing, last guess hit | `YES! L IS IN IT` | list | `TRIES LEFT: n` |
| guessing, last guess miss | `NO L. TRY ANOTHER!` | `NOT IN IT: B Q …` | `TRIES LEFT: n` |
| solved | `YOU FOUND IT!` | `` | `` |
| reveal | `THE WORD WAS` | `` | `` |

Announcements (a mask is read as a list: `C, blank, blank, T`; blank = `blank`, `'` = `apostrophe`, `-` = `hyphen`, other characters as they are; `n tries left` with `1 try left` for one):

| Situation | `announcement` |
|-----------|----------------|
| guessing, no guess yet | `New word. 4 letters: blank, blank, blank, blank. 6 tries left.` |
| last guess hit | `Yes! A is in the word: C, A, blank, T. 6 tries left.` |
| last guess miss | `No B. C, blank, blank, T. Not in the word: B. 5 tries left.` |
| solved | `You found it! The word is cat.` |
| reveal | `The word was cat. Missing letters: A, T.` |
| idle | `` |

The reveal announcement does not depend on `shown`, so a screen reader hears the result once, not once for each cell.

`ghostStage` = `ghostStage(state)`. `ghostMood`: `solved` → `cheer`; `reveal` → `boo`; `guessing` with stage 0 to 2 → `sleepy`, 3 to 4 → `curious`, 5 to 6 → `boo`; `idle` → `sleepy`.

All texts in this file are plain constants and template strings. They contain none of the words in MYST-13.5 (P14).

### 3.5 `shared/logic/word-bag.ts`

```ts
export type WordBag = {
  readonly words: readonly string[];   // distinct (case-insensitive), pack order, first spelling kept
  readonly queue: readonly string[];   // words still to draw from the current shuffle
  readonly last: string | null;        // the word drawn last
};

export function createBag(words: readonly string[]): WordBag
export function drawWord(bag: WordBag, random: () => number): { bag: WordBag; word: string | null }
```

`createBag` removes words that are the same without regard to case (the first spelling stays) and starts with an empty queue. It does not look at letters: `ToyScreen` passes only words with `hasGuessableLetter` (MYST-9.6).

`drawWord`:
1. No words → `{ bag, word: null }`.
2. Empty `queue` → refill: a Fisher–Yates shuffle of `words` with `random`. Each index is `floor(r * (i + 1))` with `r = random()`; a value that is not a finite number in [0, 1) counts as 0 (MYST-9.7). IF `words.length >= 2` and the first word of the shuffle equals `last`, swap it with the last word of the shuffle. (They differ, as the words are distinct.)
3. Take the first word of the queue; `last` is that word. Return the new bag and the word.

One word: the shuffle is that word, so it repeats (MYST-9.4). The function never calls `Math.random` and never reads anything but its arguments.

## 4. Web

### 4.1 The store (`web/src/store/mystery.ts`)

```ts
export type MysteryHandlers = {
  playSfx: (name: MysterySfx) => void;
  /** Say one letter (static clip, then browser voice). Resolves when done; never rejects. */
  speakLetter: (letter: string) => Promise<void>;
  /** Say the word. `isCurrent` turns false when the round moved on. Resolves when done; never rejects. */
  speakWord: (entry: WordEntry, isCurrent: () => boolean) => Promise<void>;
  scheduleTimer: (ms: number, event: MysteryEvent, dispatch: (e: MysteryEvent) => void) => () => void;
};

export type MysteryStore = {
  getState: () => MysteryState;
  dispatch: (event: MysteryEvent) => void;
  subscribe: (listener: () => void) => () => void;
  destroy: () => void;
};

export function createMysteryStore(handlers: MysteryHandlers): MysteryStore
```

It works like `createRoundStore`: it runs the reducer, notifies subscribers when the state object changed, then runs the effects.
- `sfx` → `playSfx`.
- `speakLetter` → `speakLetter(letter)`, result ignored. A key press has no wait on its clip.
- `speakWord` → `speakWord(entry, isCurrent)` and then (also on failure) `dispatch(AUDIO_DONE)`. The store counts the rounds it started (`roundId`, up by one when `START` takes the phase from `idle` to `guessing`). `isCurrent` is `() => !destroyed && round === roundId && state.target === entry && state.phase !== 'idle'`, and the `AUDIO_DONE` is sent only while `round === roundId`, so a voice result from an old round never touches the new one (MYST-7.4). A handler that throws instead of rejecting counts as done.
- `timer` → `scheduleTimer`; the cancel function is kept in a set and removed when the timer fires.
- `destroy()`: sets `destroyed`, cancels every timer, clears the listener set. After that `dispatch` does nothing and a late `AUDIO_DONE` is dropped (MYST-15.1).

The store is created by `ToyScreen` for each mount, so it is dropped with the screen.

### 4.2 Audio (`web/src/lib/mystery-audio.ts`)

```ts
export function createMysteryAudio(deps: {
  engine: AudioEngine;
  isQuiet: () => boolean;
  speakFallback: (text: string) => Promise<void>;   // speakWithFallback
}): Pick<MysteryHandlers, 'speakLetter' | 'speakWord'> & { hearIt: (entry: WordEntry) => Promise<void> }
```

- `speakLetter(l)`: `played = await engine.playLetter(l)`; if not played, `await speakFallback(l.toUpperCase())`. The same as `playLetterSequence` does for one letter (MYST-3.2). Quiet mode does not change it (MYST-3.5).
- `speakWord(entry, isCurrent)`: IF `isQuiet()` resolve at once (MYST-8.4). Else `await engine.speakEntry(entry, { isCurrent })`.
- `hearIt(entry)`: `await engine.speakEntry(entry)`, also when quiet mode is on (MYST-8.2, 8.4).

None of them throws (`speakEntry` and `playLetter` already do not).

Two letter clips from quick presses may overlap; the engine has no way to stop a clip. Each clip is short, and this is accepted.

`web/src/audio/sfx.ts` gets two recipes and the two names `found` and `spook` in `SfxName` (`SFX_RECIPES` is typed `Record<SfxName, …>`, so TypeScript forces both):
- `found`: one soft triangle note, E5 (659 Hz), 90 ms, peak gain 0.25.
- `spook`: a soft sine glide 330 → 247 Hz (about E4 → B3) over 350 ms, peak gain 0.25, with a short attack. It must be gentle and a little silly, not scary: no low rumble, no noise.

Both are quiet-mode sounds (`engine.play` already returns early when quiet).

### 4.3 Letter router (`web/src/lib/letter-input.ts`)

```ts
export function createLetterRouter(deps: {
  round: RoundStore;
  mystery: MysteryStore;
  playClick: () => void;
}): { letter: (letter: string) => void; isMysteryActive: () => boolean }
```

- Mystery active (`phase !== 'idle'`): `mystery.dispatch({ type: 'GUESS', letter })`. No click (MYST-2.6).
- Otherwise: `playClick()` then `round.dispatch({ type: 'LETTER', letter })`, exactly as now.

`Keypad` and `ToyScreen.handleKeyDown` both use it. The same file exports nothing else.

### 4.4 Components

**`ModeSelector`** adds a third button after Say It: text `👻 Mystery`, `aria-label` = `Mystery mode: guess the letters of a hidden word`, `aria-pressed` follows `pendingMode ?? mode`, click dispatches `SET_MODE` with `'mystery'`. The three buttons wrap if they do not fit at 320 px; each keeps at least 44 px height and width (MYST-11.1, 12.4).

**`LetterKey`** keeps its signature and adds an exported `setLetterKeyState(btn, state)` with `state: 'new' | 'hit' | 'miss'`:
- `new`: class `key--hit`/`key--miss` removed, `aria-disabled` removed, `aria-label` = `letter C`, mark removed.
- `hit`: class `key--hit`, `aria-disabled="true"`, `aria-label` = `letter C, in the word`, a child `<span class="key__mark" aria-hidden="true">✓</span>`.
- `miss`: class `key--miss`, `aria-disabled="true"`, `aria-label` = `letter B, not in the word`, mark `✕`.

The mark is positioned in the key's corner and does not change its size. The key text is never replaced.

**`Keypad`** gets `mystery: MysteryStore` and `router` options and returns a `Destroyable`. It keeps a map letter → button. A subscription to the Mystery store sets each key to `hit`, `miss` or `new` from `guessed` and the target (every key `new` when the phase is `idle`). `handleLetter` calls `router.letter(letter)`. The `onAnyPress` option stays, for the ⌫ click only. While Mystery is active, the ⌫ and ↵ buttons get `aria-disabled="true"` and their handlers return before any sound or dispatch. The layout code (7 or 6 per row) does not change.

**`ReplayButton`** gets `mystery: MysteryStore`. The label and accessible name follow the active mode:
- Mystery round active: text `Hear it`, `aria-label` = `Hear the word (Space)`; visible only while `phase === 'guessing'`.
- Otherwise: `Replay` and `Replay word (Space)`; visible while the round store is `typing` or `listening`, as now.

When a Mystery round has ended (`solved`, `reveal`), Hear it keeps its place: the button gets the class `no-show` (`visibility: hidden`: not seen, not clicked, not focusable, not read) and does **not** get the `hidden` attribute. The class is removed in every other state. Spell and Say It still use `hidden` as before (MYST-18.5, MYST-8.1).

It subscribes to both stores and unsubscribes both in `destroy()`.

**`MysteryDisplay`** (new, `Destroyable`) is mounted inside the LCD strip, like the attempt display. It renders `viewOf(mystery.getState())`:

```
 .mystery                              (hidden while phase is 'idle')
   p.lcd-text.lcd-text--dim            message                  aria-hidden
   div.mystery-word                    one span.mystery-cell per cell   aria-hidden
   p.lcd-text.lcd-text--dim            wrongLine                aria-hidden, class `no-show` when ''
   p.lcd-text.lcd-text--dim            leftLine                 aria-hidden, class `no-show` when ''
   p.visually-hidden                   announcement             (read by the live region)
```

**Stable layout (MYST-18).** The keys sit below the LCD, so anything that changes the height of the LCD moves them. While the phase is not `idle`, the three lines are always in the layout and never get `hidden`; an empty line has empty text and the class `no-show` (`visibility: hidden`, defined in `mystery.css`). Their heights are fixed in CSS: each line has `min-height: 1.2em` (one row), and at 420 px and below the message and wrong-letters lines reserve `2.4em` (two rows), because `NO Q. TRY ANOTHER!` and `NOT IN IT: B Q X Z W V` can wrap at 320 px. `span.mystery-cell` has `box-sizing: border-box` and a fixed `height: 1.5em`, so a blank, a found letter, a fixed cell and a shown cell (2 px or 5 px double border) are equally high; the row height only depends on how many rows the cells wrap to. The announcement is `visually-hidden` (absolutely positioned) and takes no space. The only element that still uses `display: none` is the whole `.mystery` while `idle`.

**The idle moment.** `mystery.dispatch` notifies the listeners synchronously. When the round ends, the reducer returns the idle state, `MysteryDisplay` hides `.mystery`, and in the same call stack the `ToyScreen` subscription runs `startNextRound()`, which dispatches `START` and shows the view again. No task boundary, no promise and no timer lies between the two, so the browser never paints the idle layout, and no code change was needed for this. If the next mode is Spell or Say It, or the bag is empty, the layout changes anyway, which MYST-18.1 allows. This is read from the code (`web/src/store/mystery.ts` `dispatch`, and the subscription in `ToyScreen.ts`); happy-dom cannot show a paint, so it has no test, and the human checks the key position in the browser (task 28).

`span.mystery-cell` classes: `mystery-cell--blank` (an underline, empty), `--found`, `--fixed`, `--shown` (underlined letter, so a revealed cell differs by more than colour).

**`GhostDisplay`** gets `mystery: MysteryStore` and `mysteryEl`. Its view is Mystery when `mystery.phase !== 'idle'`, else the existing round view (unchanged). In the Mystery view it hides the round message, the reveal line and the attempt element (`display: none`, so no empty gap and no second live message), shows `mysteryEl`, sets `root.dataset.view = 'mystery'`, and draws the ghost from `view.ghostStage` and `view.ghostMood`: the wrapper gets the class `ghost--stage-N` (N = 0 to 6). `solved` also adds `ghost--cheer`, which draws the ghost at full opacity (the cheering ghost is shown fully, the stage number does not change). The expressions `sleepy`, `curious`, `boo` and `cheer` reuse the existing eyes and mouths where they exist (`idle`, `listening`, `cheer`) and add one new face, `boo`: wide eyes and a round open mouth, with the same stars as the reveal face. No red, no teeth (MYST-4.3). Bounce only on entering `solved`, not under reduced motion (the existing rule). `destroy()` removes both subscriptions.

**`ToyShell`** takes `mystery` and `router`, passes them to the keypad, replay button and ghost display, and calls `destroy()` on the keypad too.

### 4.5 `ToyScreen` wiring

New in `mountToyScreen`:
- `mountOptions.random` (default `Math.random`, as the particles already use) and the Mystery store, built with `createMysteryAudio` (its `isQuiet` reads the settings store, not the engine) and `setTimeout`-based `scheduleTimer`.
- `bag = createBag(pack.words.filter(e => hasGuessableLetter(e.word)).map(e => e.word))`.
- `router = createLetterRouter({ round: store, mystery, playClick: () => engine.play('key-click') })`.
- `unsubMystery = mystery.subscribe(...)`: WHEN the phase goes from not `idle` to `idle`, `startNextRound()`. The previous phase is stored before `startNextRound()` runs.

`startNextRound()`:

```
rs = store.getState()
upcoming = rs.pendingMode ?? rs.mode
if upcoming === 'mystery':
    if rs.mode !== 'mystery' or rs.pendingMode !== null:
        store.dispatch(SET_MODE 'mystery')    // idle: applies at once, clears pendingMode
    r = drawWord(bag, random); bag = r.bag
    if r.word === null: return                // empty bag: no round, no throw
    entry = pack.words.find(first entry with that exact word)   // always found
    mystery.dispatch(START, entry, stepMs = reducedMotion ? 0 : 120)
    return
... existing code, with `mode: upcoming` in START
```

`onStoreChange` (the round store's listener) now stores `prevPhase` before it calls `startNextRound()`. Found by task 20: `SET_MODE` is dispatched to the same store from inside that listener, and with the old order the nested call still saw the old phase, started a second round and drew a second word from the bag.

The Mystery branch does not call `practice.next` or `practice.record`. `practice.loadPack` in `handleStart` stays: it only reads (MYST-10.1).

`handleKeyDown`:
- Space → `doReplay()`; `doReplay` first checks `mystery.getState().phase === 'guessing'` and then calls `audio.hearIt(target)`. In `solved`/`reveal` Space does nothing in Mystery. When no Mystery round is active it works as today.
- Backspace and Enter: if a Mystery round is active, `preventDefault()` and return (no click, no dispatch). Else as today.
- Letter: `router.letter(key.toUpperCase())` replaces the click plus dispatch.

Teardown adds: `unsubMystery()`, `mystery.destroy()`, and the destroy of the changed components (via `shellHandle.destroy()`).

`round.ts` changes (all types and one line):
- `RoundEvent`: `SET_MODE` takes `GameMode`.
- `START`: `const queued = state.pendingMode === 'mystery' ? null : state.pendingMode; const activeMode = queued ?? event.mode;`
- The `default` exhaustiveness branch is unchanged.
- `INITIAL_ROUND_STATE` is unchanged (`mode 'spell'`).

### 4.6 Styles

New `web/src/styles/mystery.css`:
- `.mystery-word`: `display: flex; flex-wrap: wrap; justify-content: center; gap: 4px; max-width: 100%; min-width: 0`. No `overflow-x`.
- `.mystery-cell`: `font-family: var(--font-lcd); font-size: var(--text-lcd-min); width: 1.25em; text-align: center; border-bottom: 2px solid var(--lcd-text); line-height: 1.2`. Fixed cells (`'`, `-`) have no underline. `--shown` has a double underline.
- Why wrapping fits 20 letters at 320 px: the LCD content is about 240 px wide on a 320 px phone (320 − 2 × 8 screen gutter − 2 × 8 shell padding − the LCD padding). A cell is about 30 px plus a 4 px gap, so 7 cells fit a row and 20 letters take 3 rows. The size of the LCD grows with the rows; the page scrolls vertically, never sideways. This is measured by hand in task 22 (a layout test in jsdom/happy-dom has no layout).
- Ghost stages: `.ghost-wrapper.ghost--stage-0` to `-6` set `opacity` to 0.2, 0.35, 0.5, 0.65, 0.8, 0.9, 1. `.ghost--cheer { opacity: 1 }`. `transition: opacity 150ms` only when `html[data-reduced-motion='false']`; reduced motion has none (MYST-14.1, 14.2).
- `.key--hit`, `.key--miss`, `.key__mark`: `--hit` gets an inset ring in the dark purple and a solid look; `--miss` gets a faint diagonal stripe background (low-contrast stripes, so the label keeps 4.5:1) and a flatter look; `.key__mark { position: absolute; top: 2px; right: 4px; font-size: 0.75rem; pointer-events: none }`. `.key { position: relative }` is added if it is not set. The key text keeps its colour and full opacity (MYST-12.5). `.key[aria-disabled='true']` does not use `pointer-events: none` (the click must reach the handler, which ignores it).
- `.lcd-strip[data-view='mystery'] .lcd-attempt { display: none }` is not needed because `GhostDisplay` hides it; the rule is only a safety net.
- `.visually-hidden` is defined in `parent.css`. Task 18 found that `main.ts` imports `parent.css` for every screen, so the class already reaches the toy screen; nothing is moved.

The dyslexia rule in `base.css` already covers `.replay-btn` and `.mode-selector`; the `.key` and `.lcd-text` exceptions are the LCD and keys (steering: LCD text keeps its font) (MYST-14.3).

## 5. Accessibility

| Need | How |
|------|-----|
| Live region | The existing LCD strip (`role="status"`, `aria-live="polite"`, `aria-atomic="true"`) reads the `p.visually-hidden` announcement. Cells, lines and ghost are `aria-hidden`. The round message and the attempt line are hidden in this view, so there is one message. |
| "Blank" | The announcement is built from the mask with `blank`, `apostrophe`, `hyphen`; there is no `_` in it (P15). |
| Repeats | A repeated guess does not change the state, so the text is the same and nothing is announced. |
| Key states | `aria-disabled`, label with the state, mark and pattern (D13, MYST-12). |
| Keyboard only | Letters, Space (Hear it), Tab to the mode buttons. Backspace and Enter do nothing. A tried key can still be focused. |
| Targets | Keys stay 44/48 px; Hear it and the Mystery button keep ≥ 44 × 44 px. |
| Focus | The global two-tone ring applies to all new controls; `.key--hit` and `.key--miss` keep the `box-shadow` side face used by the ring. |
| Colour | Every state has a text, a mark or a sound too (MYST-13.7). |
| Reduced motion | `stepMs` 0, no ghost transition, no bounce. |
| Contrast | Cells use `--lcd-text` on `--lcd-bg` (about 10.5:1). The key label contrast is checked by hand for all three key states in task 22. |

## 6. Error handling

| Situation | Behaviour | Ref |
|-----------|-----------|-----|
| Letter clip missing or blocked | Browser voice for that letter; if none, silence. The round goes on. | MYST-3.2 |
| Word voice fails, times out or is replaced | Counts as done; the 2000 ms hold still applies. | MYST-7.2 |
| Quiet mode | No `found`/`spook`/`correct`/`reveal` sounds; the word is not spoken by itself; the end gate does not wait. | MYST-8.4 |
| Pack with no usable word | Empty bag; `drawWord` gives `null`; no round, no error shown, nothing thrown. | MYST-9.4, 9.6 |
| `START` with a word with no letter | Ignored by the reducer. | MYST-1.4 |
| Non-finite `stepMs` | Treated as 0. | D8 |
| Random source gives 1, NaN or a negative | Treated as 0. | MYST-9.7 |
| Late timer or voice after the round, or after `destroy()` | Ignored by the reducer's phase checks, or dropped by the destroyed store. | MYST-7.4, 15.1 |
| Pack change or return from grown-ups area mid-round | The screen is torn down; the store is destroyed; a new screen starts with a new bag. | MYST-15.3 |
| Storage or practice engine failure | No effect on Mystery: it does not use them. | MYST-10.1 |

## 7. Differences between the brief and the code

Found while reading the code; the spec follows the code.

1. **`RoundState.mode` lives in the round store, which `main.ts` creates once.** The toy screen is rebuilt on a pack change, so "a new bag on pack change" is a new bag per screen (D7). The chosen mode survives; the Mystery round itself does not.
2. **The round reducer's `SET_MODE` queues only while the *round store* is in a round.** A Mystery round does not run in it, so the selector would apply a change at once. `ToyScreen` therefore reads the mode only at the next start (D3), which gives REQ-9.2 for every pair of modes.
3. **`ReplayButton`, `GhostDisplay` and `AttemptDisplay` read the round store only**, and `ReplayButton` has a fixed label. They need the Mystery store (4.4). `Keypad` sends `LETTER` to the round store and plays `key-click` itself; `ToyScreen` does the same for the keyboard and also clicks on Backspace. Both go through the router now (D14).
4. **Quiet mode.** The steering says no voice by itself in quiet mode. The code at that time played the word in Spell and the letters in Say It in quiet mode (the engine never mutes them). Mystery follows the steering for the word at the end (MYST-8.4); the other modes were left alone here (MYST-17.2) and were brought in line later by `.kiro/specs/quiet-autoplay/`.
5. **Sound effects are synthesised recipes in `sfx.ts`**, not MP3 sprites as the steering design says. Two more recipes are added (D12).
6. **`doReplay` in Spell uses `playWord` plus the browser voice.** Mystery uses `speakEntry` for every word, as the brief asks, so custom words use the voice path.
7. **`practice.loadPack` runs at the first start whatever the mode.** It only reads cards, so it does not break MYST-10.1.
8. **The brief's "6 stages" are the 6 steps from stage 0 to stage 6.** Stage 0 is the faint ghost at the start; there are 7 looks.
9. **`.visually-hidden` is defined in `parent.css`.** It must also reach the toy screen (task 18).
10. **"Spells out the missing letters one by one"** is shown on the LCD, one cell every 120 ms, then the toy says the word. The letters are not spoken one by one: a letter clip is far longer than 120 ms. This is an interpretation and is listed in MYST-17.1.

## 8. Correctness properties (fast-check)

Each is a test in the file named in `tasks.md`. A "word" is a generated string over letters of both cases plus `'`, `-` and some other characters, with at least one letter unless said otherwise. A "guess sequence" is an array of generated characters (letters of both cases, and some non-letters). Reducer runs use a helper that feeds events and collects states and effects.

**P1 — Mask.** For any word and any `guessed` (distinct lower-case letters): `maskOf` has `Array.from(word).length` items; item `i` is `null` exactly when character `i` is a letter whose lower case is not in `guessed`; every other item is the capital letter (for a guessed letter) or the character itself (for a non-letter). The set of letters shown equals the guessed letters that are in the word. A generator with arbitrary Unicode (including U+212A and accented letters) shows those as fixed cells. (MYST-1.1, 1.5, 1.6, 3.1)

**P2 — Wrong count.** For any word and any guess sequence applied to a started round: after every step, `wrongCount` equals the number of distinct guessed letters not in the word (computed by a plain reference), is at most 6, and `triesLeft` equals 6 minus it. (MYST-4.6)

**P3 — Repeats and late guesses change nothing.** For any started round and any guess sequence: a guess of a letter already in `guessed` (any case) returns the same state object and no effects; every guess after the phase left `guessing` returns the same state object and no effects. Non-letter input does the same. (MYST-2.2, 2.4, 2.5)

**P4 — Solved exactly when.** For any word and any guess sequence: when the phase is `solved`, every letter of the word is in `guessed` and the wrong count is below 6; when it is `reveal`, the wrong count is 6 and at least one letter is missing; when it is `guessing`, no letter set is complete and the wrong count is below 6. The phase is never both. In a run that is stopped at the first end, the phase is `solved` exactly when the word's letters are all in `guessed` before the 6th miss (reference model). (MYST-5.1, 5.3)

**P5 — The round ends within 26 guesses.** For any word and any ordering of distinct letters (a permutation of any subset, extended to all 26): the phase is not `guessing` after at most 26 guesses; more precisely it leaves `guessing` at the first guess that completes the word or is the 6th miss, and at no other guess. (MYST-5, 6)

**P6 — Ghost stage.** For any word and guess sequence: `ghostStage` equals `wrongCount` after every step, is in 0..6, and `viewOf(state).ghostStage` equals it. A hit never changes it; a miss raises it by exactly 1. (MYST-4.2)

**P7 — No practice effect.** For any word and any sequence of events (including `REVEAL_STEP`, `HOLD_DONE`, `AUDIO_DONE`, `START` and `GUESS` in any order): every effect has a `type` in `{sfx, speakLetter, speakWord, timer}`, `sfx` names are in `{found, spook, correct, reveal}`, and no effect is `srs`. A compile-time check (`satisfies`) on the union keeps this in the type. (MYST-10.2)

**P8 — Sounds follow the guess.** For any word and guess sequence: an accepted hit that does not finish the word gives exactly `[sfx found, speakLetter c]`; a finishing hit gives `sfx correct`, `speakWord` and one `HOLD_MS` timer, and no `speakLetter`; a miss below the 6th gives exactly `[sfx spook]`; no accepted guess produces a `key-click`; a miss never produces `speakLetter`. (MYST-2.6, 3.2, 3.4, 4.1)

**P9 — Reveal.** For any word and a sequence that ends in the 6th miss: with `stepMs` > 0, firing the `REVEAL_STEP` timers one at a time shows one more missing cell each time, left to right, ends with `shown` equal to the number of blank cells, and emits `speakWord` exactly once, after the last cell; with `stepMs` 0, `shown` is full at once, with `speakWord` in the same step. The cells shown by `viewOf` are exactly the first `shown` blanks, and the full word is readable at the end. (MYST-6.1 to 6.4)

**P10 — Round end gate.** For any ended round (`solved`, or `reveal` with all cells shown) and any order of `HOLD_DONE` and `AUDIO_DONE` (including repeats): the phase is `idle` exactly after both have arrived at least once, and not before; the resulting state equals `INITIAL_MYSTERY_STATE`. Either event arriving in `guessing`, `idle` or an unfinished `reveal` changes nothing. (MYST-7.1, 7.4)

**P11 — Invariants for any events.** For any sequence of events from `INITIAL_MYSTERY_STATE`, including the invalid ones: `guessed` has distinct lower-case letters; `phase` is `idle` exactly when `target` is `null`; `shown` is 0 outside `reveal` and at most the blank cells inside it; `holdDone` and `audioDone` are false outside the two end situations; no step throws. A started round with a word with no letter stays `idle`. (MYST-1.4)

**P12 — Bag: each word once per bag.** For any pack of `n` distinct words (1 to 12, pack order and spelling arbitrary, with case duplicates added) and any random source (seeded array cycled, constant 0, constant just under 1): the first `n` draws from a fresh bag are a permutation of the distinct words; the same holds for the following `n` draws, and so on for 3 bags. (MYST-9.2, 9.6)

**P13 — Bag: no repeat in a row.** For `n >= 2` and any random source, over `3n` draws no two consecutive draws are equal, also across the bag boundaries. For `n = 1` every draw is that word. For an empty pack every draw is `null` and the bag is returned unchanged; nothing throws. A random source that returns 1, NaN, or a negative number gives a valid draw. The same arguments give the same draws. (MYST-9.3, 9.4, 9.7)

**P14 — Wording.** For any state reachable by any event sequence, with words that do not themselves match the pattern, every text in `viewOf` (`message`, `wrongLine`, `leftLine`, `announcement`, and the cell characters) and every fixed constant of `mystery-text.ts` and of the components' labels (`Hear it`, `Hear the word (Space)`, `Mystery`, the key names) does not match `/\b(lost|lose|loses|losing|loser|game over|dead|die|dies|died|dying|hang|hangs|hanged|hanging|gallows)\b/i`. The built-in packs' words are checked separately; a built-in word that matches is reported to the human and left out of the generated words, not changed. (MYST-4.4, 13.5)

**P15 — Blank is "blank".** For any word and guessed letters: the announcement never contains `_`; the number of the word `blank` in the mask part equals the number of blank cells; a hyphen reads `hyphen` and an apostrophe reads `apostrophe`. (MYST-13.3)

**P16 — Text follows the state.** For any word and guess sequence: the number of `found` cells plus `fixed` cells plus blanks plus `shown` cells equals the number of cells; after every guess `viewOf(state)` is a function of the state only (the same state gives the same view); two states that are equal give the same announcement, and a repeated guess gives the same announcement as before. (MYST-13.4)

**P17 — Round store switching (round.ts).** For any sequence of `START`, `AUDIO_DONE`, `LETTER`, `BACKSPACE`, `SUBMIT`, `FEEDBACK_DONE`, `REVEAL_DONE` and `SET_MODE` (the mode drawn from all three): the `mode` changes only when the phase is `idle`; a `SET_MODE` in another phase only sets `pendingMode`; `START` never makes `mode` equal `'mystery'`, even when `pendingMode` is `'mystery'`; with only `spell` and `say-it` events the results equal those of the old reducer (a copy of the old expected values from the existing tests). (MYST-11.3, 11.4)

**P18 — Router.** For any sequence of letters and an active or inactive Mystery store (fakes): when active, every press goes to `GUESS` once, the click callback is never called and the round store gets nothing; when inactive, each press calls the click once and sends `LETTER` once. (MYST-2.6, D14)

Unit tests (not properties) cover: each row of the reducer table; each text in section 3.4; `ModeSelector` pressed states for all three modes and for a queued change; `LetterKey` states (`aria-disabled`, label, mark, size not changed); `Keypad` in both layouts (7 and 6 per row) with tried keys; `ReplayButton` label and visibility; `GhostDisplay` stage classes 0 to 6 and the view switch; `MysteryDisplay` painting and the hidden announcement; audio handler (letter clip, fallback, quiet-mode skip of the end word, Hear it in quiet mode); the store (effects run, late `AUDIO_DONE` after `destroy()` ignored, timers cancelled, `destroy()` twice); `ToyScreen` (a Mystery round never calls `practice.next`/`record` and never saves a card; mode switching both directions; Backspace/Enter do nothing; Space says the word only while guessing; empty bag does not throw; 5 mount/unmount cycles leave the listener counts of the round, settings and Mystery stores unchanged and no timer pending, following `ToyScreen.lifecycle.test.ts`).
