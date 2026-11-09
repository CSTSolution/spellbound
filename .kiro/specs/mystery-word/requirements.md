# Requirements: mystery-word

A third mode. A word is hidden on the LCD as one blank per letter. The child guesses one letter at a time. A letter that is in the word appears in all its places. A letter that is not in the word makes the friendly ghost appear a little more, in steps. When the word is found, or when the ghost is fully there, the toy says the word and the next word starts.

This spec covers:
- the rules of one Mystery round, as a pure reducer in `shared/logic/`,
- the texts the LCD and the screen reader show (pure, in `shared/logic/`),
- the word choice for this mode: a shuffled bag (pure, in `shared/logic/`),
- the web store, the audio wiring, the keypad and key states, the Hear it button, the mode selector and the LCD,
- how this mode switches in and out, and how it is torn down.

It does not cover: any change to spaced repetition, the practice engine, cards, or the parent view; server code; new word packs; scores, stars or streaks. See MYST-17.

Conventions: EARS keywords (WHEN, WHILE, IF, WHERE, THE system SHALL) in capitals. IDs are `MYST-n.m`.
- *Round*: one hidden word, from the start until the next word starts.
- *Cell*: one character of the word, shown as one box on the LCD.
- *Letter*: one of `a` to `z`. Upper and lower case are the same letter (MYST-1.5).
- *Fixed cell*: a cell whose character is not a letter (for example `'` or `-`). It is shown from the start.
- *Guess*: one letter the child presses. *Hit*: a guess that is in the word. *Miss*: a guess that is not in the word.
- *Wrong count*: the number of distinct guessed letters that are not in the word. *Tries left*: 6 minus the wrong count.
- *Ghost stage*: a number from 0 to 6 equal to the wrong count (MYST-4.2).
- *Solved*: all letters of the word were found before the 6th miss. *Not solved*: the 6th miss happened.
- *Hear it*: the Replay button, as it is called and works in this mode (MYST-8).

Related: `docs/BRIEF.md` item 4; `.kiro/steering/product.md` (v1 scope 5, tone, kid-safety rules); `.kiro/steering/design.md` (sound rules, motion rules, accessibility rules 1 to 9); `.kiro/steering/tech.md`; `.kiro/specs/toy-core` (REQ-9.2: a mode change applies at the next round; changed by `.kiro/specs/mode-switch-now/`: it now applies at once while a word is heard or typed); `.kiro/specs/practice-engine` (PRAC-9.1 leaves Mystery Word to this spec); `.kiro/specs/mobile-keypad-contrast` (keypad layout); `.kiro/specs/toy-lifecycle` (destroy paths); `.kiro/specs/voice` (`speakEntry`).

---

## MYST-1 The hidden word

**MYST-1.1** WHEN a round starts, THE LCD SHALL show one cell for each character of the word. A cell for a letter SHALL be a blank. A fixed cell SHALL show its character.

**MYST-1.2** WHEN a round starts, THE toy SHALL NOT say the word and SHALL NOT play any letter clip.

**MYST-1.3** WHEN a round starts, THE wrong count SHALL be 0, THE ghost stage SHALL be 0, and THE tries left SHALL be 6.

**MYST-1.4** A word that has no letter at all SHALL NOT be played in this mode: it SHALL NOT enter the word bag (MYST-9.6), and a `START` for it SHALL change nothing.

**MYST-1.5** Upper and lower case SHALL be the same: a guess of `a` and a guess of `A` are the same guess, and a word is matched without regard to case. Letters on the LCD SHALL be shown in capitals.

**MYST-1.6** "Letter" SHALL mean exactly the 26 ASCII letters. A character such as the Kelvin sign (U+212A) or an accented letter SHALL be a fixed cell, not a letter.

## MYST-2 Guessing

**MYST-2.1** THE child SHALL guess by pressing one letter key, on the on-screen keypad or on a physical keyboard. One press SHALL be one guess. There SHALL be no typing of a whole word and no attempt line.

**MYST-2.2** A key that is not one of the 26 letters SHALL be ignored with no sound and no change.

**MYST-2.3** WHEN Backspace or Enter is pressed (physical key, or the on-screen ⌫ and ↵ keys), THE system SHALL do nothing in this mode: no state change, no sound, no message. WHILE a Mystery round is active the on-screen ⌫ and ↵ keys SHALL be marked `aria-disabled="true"` and SHALL stay the same size.

**MYST-2.4** WHEN the child guesses a letter that was already guessed, THE round SHALL not change: same state, no sound, no effect, no cost, no new announcement.

**MYST-2.5** WHEN a guess arrives while the round is solved, not solved (revealing) or idle, THE round SHALL not change and SHALL make no sound.

**MYST-2.6** WHILE a Mystery round is active, THE on-screen key click (`key-click`) SHALL NOT be played by the keypad or the keyboard handler. Every accepted guess SHALL give its own sound (MYST-3.2, MYST-4.1); an ignored press SHALL give none.

## MYST-3 A letter that is in the word

**MYST-3.1** WHEN the child guesses a letter that is in the word, THE LCD SHALL show that letter in every cell where it occurs, at once.

**MYST-3.2** THE toy SHALL play a soft sound (`found`) and SHALL say that letter with the static letter clip (`engine.playLetter`). IF the clip does not play, THE toy SHALL use the browser voice for that letter (`speakWithFallback`), as Say It does.

**MYST-3.3** A hit SHALL NOT change the wrong count or the ghost stage.

**MYST-3.4** WHEN the hit finds the last missing letter, THE round SHALL be solved (MYST-5) and THE toy SHALL NOT also say that letter (it says the word).

**MYST-3.5** Quiet mode SHALL suppress the `found` sound. It SHALL NOT suppress the letter clip, because the clip answers the child's own key press (MYST-8.4).

## MYST-4 A letter that is not in the word

**MYST-4.1** WHEN the child guesses a letter that is not in the word, THE wrong count SHALL go up by 1, THE ghost SHALL go to the next stage, THE toy SHALL play a gentle sound (`spook`), and THE letter SHALL be added to the list of letters that are not in the word. THE toy SHALL NOT say the letter.

**MYST-4.2** THE ghost stage SHALL always equal the wrong count. There SHALL be 6 steps from the first stage (0) to the last (6): each miss moves the ghost one stage up. The ghost SHALL be a little more visible and a little more spooky at each stage, and fully visible at stage 6.

**MYST-4.3** THE ghost SHALL stay friendly at every stage (steering: kind, a little silly, never scary for a 6-year-old). The look SHALL NOT use red, sharp teeth, blood, dark eyes with no pupils, or any image that frightens a young child.

**MYST-4.4** THERE SHALL NOT be a gallows, a figure being hanged, a falling or dying figure, a body, a bone or any other image or text of death or harm, anywhere in this mode: not on the LCD, in the keys, in the sounds' names, in the code identifiers or in the tests. (The only places such words may appear are the lists that forbid them: this spec and the wording test, P14.) The ghost is only *appearing*.

**MYST-4.5** THE list of letters that are not in the word SHALL show the letters in the order they were guessed, and THE tries left SHALL be shown as text on the LCD.

**MYST-4.6** THE wrong count SHALL never be above 6, and SHALL equal the number of distinct guessed letters that are not in the word.

## MYST-5 Solved

**MYST-5.1** A round SHALL be solved exactly when every letter of the word was guessed and the wrong count is below 6 at that moment.

**MYST-5.2** WHEN the round is solved, THE toy SHALL play the cheer sound (`correct`), THE ghost SHALL cheer (shown fully visible), THE LCD SHALL say `YOU FOUND IT!` with the whole word, and THE toy SHALL say the word (MYST-8.4 for quiet mode).

**MYST-5.3** A round SHALL never be both solved and not solved. FOR every sequence of guesses, a round that has ended SHALL have exactly one of the two results.

## MYST-6 Not solved: the gentle reveal

**MYST-6.1** WHEN the 6th miss happens, THE ghost SHALL be at stage 6 (fully there), THE toy SHALL play the reveal sound (`reveal`), and THE LCD SHALL say `THE WORD WAS`.

**MYST-6.2** THE toy SHALL then show the missing cells one at a time, from left to right, 120 ms apart (the same pace as the existing reveal). After the last one, THE toy SHALL say the word.

**MYST-6.3** WHERE reduced motion is on (OS setting or the in-app switch), THE missing cells SHALL all appear at once, with no stagger.

**MYST-6.4** A cell shown by the reveal SHALL look different from a cell the child found, by more than colour (for example an underline), so the child can see what was missing.

**MYST-6.5** THE wording SHALL be kind (MYST-13.5). THE system SHALL NOT use "you lost", "game over" or similar anywhere.

## MYST-7 The next round and timing

**MYST-7.1** AFTER a round ends (solved, or the last missing cell is shown), THE next round SHALL start when both are finished: (a) a hold of 2000 ms, counted from the moment the round is solved or the last missing cell is shown; (b) the voice of the word is done, has failed, or was skipped (quiet mode). This is the same 2000 ms the existing correct and reveal phases use.

**MYST-7.2** THE wait for the voice SHALL end by itself: `speakEntry` is limited by the voice spec (a custom word has a 6 s limit and then the browser voice). A voice that fails or is replaced SHALL count as done.

**MYST-7.3** WHEN the next round starts, THE system SHALL take the next word from the bag (MYST-9), clear the guessed letters and the key states, and set the ghost back to stage 0.

**MYST-7.4** A timer or a voice result that arrives for a round that is no longer the current one SHALL be ignored.

## MYST-8 Hear it

**MYST-8.1** WHILE a Mystery round is being guessed, THE Replay button SHALL be visible and SHALL be called "Hear it" (accessible name: `Hear the word (Space)`). In Spell and Say It it SHALL keep its current name and behaviour. In this mode it SHALL be hidden when the round has ended.

**MYST-8.2** WHEN Hear it is pressed, or Space is pressed on the physical keyboard, THE toy SHALL say the whole word through `engine.speakEntry` (the recorded clip for a built-in word, the existing voice path for a custom word). THE latest request wins, as in `speakEntry`.

**MYST-8.3** Hear it SHALL cost nothing: no change to the guessed letters, the wrong count, the ghost, the tries left or the timers, and no limit on how often it is pressed.

**MYST-8.4** Quiet mode (steering design.md, sound rules): THE system SHALL suppress all sounds except the voice, and SHALL NOT start the voice of the word by itself. So in quiet mode THE end-of-round word SHALL NOT be spoken by itself (the word is on the LCD, and the voice counts as done, MYST-7.1); Hear it, Space and the letter clip of a key press are taps by the child and SHALL still play. Spell and Say It follow the same rule since the `quiet-autoplay` bugfix (see MYST-17.2).

## MYST-9 Word choice: the shuffled bag

**MYST-9.1** THE choice of the next word SHALL be a pure function in `shared/logic/word-bag.ts`, with the random source passed in. It SHALL NOT call the practice engine's `next` (MYST-10.1).

**MYST-9.2** A bag SHALL hold each distinct word of the pack once. EVERY word SHALL be drawn once before any word is drawn again.

**MYST-9.3** WHEN a bag is used up, THE next bag SHALL be a new shuffle. WHEN the pack has 2 or more distinct words, THE first word of a new bag SHALL NOT be the word drawn last. So the same word is never drawn twice in a row.

**MYST-9.4** A pack with one distinct word SHALL give that word every time. An empty pack SHALL give `null` and SHALL NOT throw.

**MYST-9.5** WHEN the child changes pack, THE system SHALL use a new bag for that pack. (The toy screen is built again for a new pack, so the bag belongs to the screen; see design D7.)

**MYST-9.6** Words SHALL be the same word when they differ only by case; the first spelling in the pack wins. Words with no letter SHALL be left out (MYST-1.4). IF no word is left, THEN no round SHALL start and nothing SHALL throw.

**MYST-9.7** THE bag SHALL be deterministic for a given random source. `shared/` SHALL NOT call `Math.random`. A random value that is not a finite number in [0, 1) SHALL be treated as 0.

## MYST-10 Progress is not touched

**MYST-10.1** A Mystery round SHALL NOT call the practice engine's `record` or `next`, SHALL NOT create or change a card, and SHALL NOT write to IndexedDB or `localStorage`. The numbers in the parent view SHALL be the same before and after any number of Mystery rounds.

**MYST-10.2** THE Mystery reducer SHALL NOT have an effect that records practice. Its effects SHALL be only `sfx`, `speakLetter`, `speakWord` and `timer`.

**MYST-10.3** NO guess, word or result of a Mystery round SHALL be stored, put in a URL, logged, or sent over the network. The only network use SHALL be the existing voice path for a custom word (`/api/say`), exactly as in Spell mode.

## MYST-11 Mode selection

**MYST-11.1** *(Changed by `.kiro/specs/mode-switch-now/`: the last sentence is new.)* THE mode selector SHALL have three choices: Spell, Say It and Mystery. The Mystery button SHALL be labelled "Mystery" and SHALL have an accessible name that says what it does (`Mystery mode: guess the letters of a hidden word`). The pressed choice SHALL be the mode shown now: it switches the game at once (MYST-11.3), or, while an outcome is showing, the one that applies next. Tapping the pressed choice SHALL do nothing.

**MYST-11.2** Mystery SHALL be available for built-in packs and for custom packs.

**MYST-11.3** *(Changed by `.kiro/specs/mode-switch-now/`; it used to say that every change applies at the next round, for every pair of modes, including from a Mystery round.)* WHEN the mode is changed while a word is being heard or typed (`listening`, `typing`, `feedback-miss`) or while a Mystery round is `guessing`, THE change SHALL apply at once: into Mystery the current word is dropped and a Mystery round starts with a word from the bag; out of Mystery the round is dropped and a round chosen by the practice engine starts. WHEN the outcome of a round is showing (`feedback-correct`, `reveal`, Mystery `solved`, or the word revealed), THE outcome SHALL finish and the change SHALL apply at the next round (REQ-9.2). A dropped Mystery round SHALL record nothing and SHALL NOT touch the practice engine (MYST-10).

**MYST-11.4** *(Changed by `.kiro/specs/mode-switch-now/`.)* THE round reducer in `shared/logic/round.ts` SHALL change only as far as switching needs: the `mode` and `pendingMode` types and `SET_MODE` accept `'mystery'`, and `SET_MODE` follows REQ-9.1 and REQ-9.2 as changed by `mode-switch-now` (a switch to Mystery sends the round store to `idle` with `mode` 'mystery' and the effect `drop`). `START` SHALL NOT start a Mystery round and SHALL never make `mode` become `'mystery'`. The Mystery reducer gets one event, `CANCEL`, that returns a `guessing` round to `idle` without finishing it. All other existing round behaviour and tests SHALL stay the same.

**MYST-11.5** The chosen mode SHALL stay when the child changes pack or comes back from the grown-ups area, as today.

## MYST-12 Keys and keypad

**MYST-12.1** WHILE a Mystery round is active, A key for a letter that was already guessed SHALL show its state by more than colour: a mark on the key (a check for a hit, a cross for a miss) and a different surface pattern. The same SHALL be exposed to assistive technology: `aria-disabled="true"` and an accessible name that says the state (`letter C, in the word` / `letter B, not in the word`). Keys SHALL stay focusable.

**MYST-12.2** WHEN a new round starts, and WHEN no Mystery round is active, ALL keys SHALL be back to the plain state (`letter C`, no mark, no `aria-disabled`).

**MYST-12.3** Pressing a key that was already guessed SHALL do nothing (MYST-2.4).

**MYST-12.4** Every key SHALL stay at least 44 × 44 CSS px (48 px from 480 px wide, as today), in every key state. THE keypad layout from `mobile-keypad-contrast` (7 per row, 6 per row below 360 px) SHALL not change, and SHALL work from 320 px wide with no sideways scroll.

**MYST-12.5** The key label SHALL keep a contrast of at least 4.5:1 in every key state; the marks and patterns SHALL not lower it. Focus rings SHALL work in every state.

## MYST-13 LCD, announcements and wording

**MYST-13.1** THE LCD SHALL show, while a round is guessed: a short message, the cells, the list of letters that are not in the word (when there is at least one), and the tries left (`TRIES LEFT: n`). AFTER the round ends, THE LCD SHALL show the result message and the whole word (MYST-5.2, MYST-6.1).

**MYST-13.2** THE LCD live region (`role="status"`, `aria-live="polite"`) SHALL announce progress in simple words: the letters found so far, the letters that are not in the word, the tries left, and the result.

**MYST-13.3** A blank SHALL be announced as "blank", never as "underscore" or read as a symbol. The visible cells SHALL be hidden from assistive technology (`aria-hidden="true"`) and a text with the announcement SHALL carry the same information. An apostrophe SHALL be announced as "apostrophe" and a hyphen as "hyphen".

**MYST-13.4** THE announcement SHALL change only when the round changes. A repeated guess SHALL cause no announcement.

**MYST-13.5** THE texts SHALL be kind and simple (steering tone): short sentences, no idioms, no shaming. NO text of this mode SHALL contain, as a whole word and in any case, any of: `lost`, `lose`, `game over`, `dead`, `die`, `hang`. (The fixed texts and the texts made for any state are checked in tests; words that themselves match are left out of the generated words.)

**MYST-13.6** Words of up to 20 letters SHALL fit the LCD at 320 px wide with no sideways scroll of the LCD or the page. Cells SHALL wrap onto more than one row when needed. THE LCD text SHALL stay at the size in the steering (24 px or more for the cells).

**MYST-13.7** Colour SHALL never be the only sign of a hit, a miss or the result (steering accessibility rule 9): each has text, and each guess has a sound (or, in quiet mode, the text and the mark).

## MYST-18 The keys do not move

Found by playing the mode by hand (task 22): the top of the keypad moved by 28 px after the first miss, by about 107 px when the round ended, and by about 77 px at the next word. A child who taps quickly hits a different key.

**MYST-18.1** FROM the moment a Mystery word starts UNTIL the next word starts, THE keys SHALL NOT move: the top of the keypad SHALL stay at the same position through every state of that word: start, first miss, found letters, solved, reveal, and the hold before the next word. It MAY differ between two words whose cells wrap to a different number of rows, and when the mode changes.

**MYST-18.2** WHILE a Mystery round is active (any phase except idle), THE wrong-letters line and the tries-left line SHALL keep their place in the layout, with their text empty or not shown with `visibility: hidden`. They SHALL NOT use the `hidden` attribute or `display: none`. Their screen-reader behaviour SHALL NOT change: they stay `aria-hidden="true"` and the announcement is the only text read.

**MYST-18.3** THE message line SHALL keep its height between all states, and a cell SHALL have the same height with or without a letter and in every kind (blank, found, fixed, shown). Where a long message or a full wrong-letters line can need a second row on a narrow screen, THE line SHALL reserve that row in every state. The cells SHALL still wrap for a word of 20 letters at 320 px, with no sideways scroll (MYST-13.6).

**MYST-18.4** THE time between two Mystery rounds, when the Mystery view is hidden (idle), SHALL NOT be painted: the next word SHALL start in the same task as the end of the round.

**MYST-18.5** WHEN a Mystery round has ended, THE Hear it button SHALL keep its place in the layout. It SHALL NOT be seen, clicked, focused or read (`visibility: hidden`), and it SHALL NOT use the `hidden` attribute or `display: none`. (MYST-8.1 still holds.) The Replay button in Spell and Say It SHALL NOT change.

## MYST-14 Motion and fonts

**MYST-14.1** WHERE reduced motion is on, THE ghost SHALL change in steps with no animation (no fade, no bounce, no shake), and THE reveal SHALL be instant (MYST-6.3).

**MYST-14.2** WHERE reduced motion is off, THE ghost MAY change stage with an opacity fade of at most 150 ms, and the cheering ghost bounces as it does today. THERE SHALL be no shake in this mode.

**MYST-14.3** THE dyslexia-friendly font SHALL apply to the non-LCD text of this mode (the Hear it label, the Mystery button), as elsewhere. LCD text keeps the LCD font (steering).

**MYST-14.4** A change of the reduced-motion switch during a round SHALL change the ghost at once; the pace of a reveal that has not started yet SHALL be taken from the setting at the start of that round.

## MYST-15 Lifecycle

**MYST-15.1** THE Mystery store SHALL have a `destroy()` that cancels every timer it started, removes its listeners, and makes later events (late voice results, late timers) do nothing. Calling it twice SHALL be harmless.

**MYST-15.2** The teardown of the toy screen SHALL call it, and SHALL call the `destroy()` of every new component (MYST-16.2). Mounting and unmounting the toy screen 5 times SHALL leave the listener counts of the round store, the settings store and the Mystery store unchanged, and SHALL leave no timer pending (as in `toy-lifecycle`).

**MYST-15.3** A pack change and a return from the grown-ups area (which build the toy screen again) SHALL not leave a Mystery timer, voice result or key handler from the old screen.

## MYST-16 Structure and tests

**MYST-16.1** THE pure parts SHALL be in `shared/logic/`: `mystery.ts` (reducer and helpers), `mystery-text.ts` (LCD view and announcements), `word-bag.ts` (the bag). They SHALL have no I/O, no timers, no audio, no DOM, no clock and no `Math.random`, and SHALL import nothing from `web/` or `server/`. `round.ts` SHALL only change as in MYST-11.4.

**MYST-16.2** THE web parts SHALL be in `web/src/`: `store/mystery.ts`, `lib/letter-input.ts`, `lib/mystery-audio.ts`, `components/MysteryDisplay.ts`, and changes to `GhostDisplay`, `ReplayButton`, `ModeSelector`, `Keypad`, `LetterKey`, `ToyShell`, `ToyScreen`, `audio/sfx.ts` and the styles.

**MYST-16.3** THE pure logic SHALL have unit tests and fast-check property tests alongside the source. The properties are in `design.md` section 8.

**MYST-16.4** No test SHALL use the network, real timers longer than a few ms, or `Math.random`. Audio, timers and random SHALL be injected.

**MYST-16.5** NO code, comment, test name or doc in this feature SHALL use the brand name of the 1978 talking spelling toy. No runtime dependency SHALL be added.

**MYST-16.6** TypeScript strict, no `any`, named exports only, `kebab-case.ts` for files and `PascalCase.ts` for components.

## MYST-17 Out of scope

**MYST-17.1** Not in this spec: any change to the practice engine, cards, mastery labels or the parent view; scores, stars, streaks or "words found" counts; a different number of tries; hints that cost tries; spoken spelling of the missing letters; difficulty levels; sharing; new built-in words; server changes; changes to the `.env` files, `.git`, `server/` or `docs/KIRO-LOG.md`.

**MYST-17.2** This spec does not change Spell and Say It. (The steering says the word is not played by itself in quiet mode. Mystery follows it, MYST-8.4. Spell and Say It were brought in line later by the separate bugfix `.kiro/specs/quiet-autoplay/`.)

**MYST-17.3** `.kiro/steering/design.md` accessibility rule 3 names the Spell, Say It and Mystery Word flows (updated together with this spec, at the request of the human). Mystery meets the same rule (MYST-2.1, MYST-8.2): each letter key is one guess, Space is Hear it, and Backspace and Enter do nothing (MYST-2.3).
