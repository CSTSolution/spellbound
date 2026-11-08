# Requirements: parent-view

A "Progress" section in the grown-ups area. A parent picks a word pack and sees how practice is going on this device: how many words are mastered, still being learned, still tricky, or not tried yet; which words to practise; and how many different words were practised this week. A parent can also reset the progress of one pack.

This spec covers:
- the Progress section and its pack chooser inside `ParentScreen`,
- the four counts, the "Words to practise" list and "Practised this week",
- a pure summary function in `shared/logic/` that the screen only displays,
- a new optional card field `lastSeenAt` (set on every outcome),
- "Reset progress" for one pack,
- the easeFactor rounding fix found at the practice-engine checkpoint, and mastery cutoffs that are safe against it.

It does not cover: see PV-12.

Conventions: EARS keywords (WHEN, WHILE, IF, WHERE, THE system SHALL) in capitals. "Section" means the Progress section. "Card" means an `SrsCard`. "Now" always means an injected clock value, never `Date.now()` inside logic. "A week" means 7 × 86 400 000 ms. Labels (`new`, `learning`, `tricky`, `mastered`) come from `classifyCard` in `shared/logic/mastery.ts`. The words shown to the parent for the four labels are: Mastered, Learning, Still tricky, Not tried yet. IDs are `PV-n.m`.

Related: `docs/BRIEF.md` item 5; `.kiro/steering/product.md` (tone, kid-safety rules 1 and 3, v1 scope 6 and 7); `.kiro/steering/design.md` (accessibility rules); `.kiro/specs/practice-engine` (cards, `CardStore`, `classifyCard`, design section 11 "Note for the parent view spec", PRAC-9.1); `.kiro/specs/snap-a-list` (custom packs, SNAP-1.7, SNAP-6.9, SNAP-7.1).

---

## PV-1 Progress section and pack chooser

**PV-1.1** THE grown-ups area (`ParentScreen`, behind the parent gate that guards the whole area on entry, SNAP-1.2 as amended by `.kiro/specs/grown-ups-gate/bugfix.md`) SHALL show a section titled "Progress". It SHALL need no new gate and SHALL NOT be shown outside the grown-ups area.

**PV-1.2** THE section SHALL have a pack chooser that lists every built-in pack and every custom pack of the parent, in the same order and with the same titles as the toy's pack picker (`listPacks`).

**PV-1.3** WHEN the section is shown, THE chosen pack SHALL be the pack the toy last used in this page load; IF that pack no longer exists or none was used, THE chosen pack SHALL be Level 1 (`level-1`); IF Level 1 does not exist, THE first pack in the list.

**PV-1.4** WHEN the parent chooses another pack, THE section SHALL show the progress of that pack (PV-6.1) and SHALL NOT change the pack the toy uses.

**PV-1.5** WHEN a custom pack is added or deleted while the section is shown, THE chooser SHALL update. IF the chosen pack was deleted, THE section SHALL switch to the default of PV-1.3 and load it.

**PV-1.6** THE chooser SHALL have a visible label ("Word list"). Pack titles come from storage and SHALL be written with `setText` / `textContent` only (SNAP-7.1).

**PV-1.7** THE section SHALL say, in one short line, that progress stays on this device.

## PV-2 The four counts

**PV-2.1** FOR the chosen pack, THE section SHALL show four numbers: Mastered, Learning, Still tricky, Not tried yet. Each SHALL be shown as a line of text such as "Still tricky: 2 of 10" and also as a simple bar.

**PV-2.2** EACH word of the pack SHALL be counted once, under the label `classifyCard` gives its card (no card gives `new`). Words are counted once even if the pack lists a word twice. Cards for words that are not in the pack SHALL be ignored.

**PV-2.3** THE four numbers SHALL be whole numbers of at least 0 and SHALL add up to the number of different words in the pack.

**PV-2.4** A bar SHALL NOT be the only carrier of meaning. Its width is the count divided by the number of words; the text of PV-2.1 carries the same information; the bar SHALL be hidden from assistive technology (`aria-hidden="true"`) because the text already says it. No state SHALL be shown by colour alone.

**PV-2.5** WHEN the pack has no words, THE section SHALL say "This list has no words yet." and show no bars.

**PV-2.6** THE words used for the labels SHALL be kind. THE section SHALL NOT use "failed", "wrong", "bad" or "weak" for words or for the child.

## PV-3 Words to practise

**PV-3.1** THE section SHALL show "Words to practise": the words of the chosen pack that are `tricky`.

**PV-3.2** THE list SHALL be ordered by the time of the last miss (`lastMissedAt`), most recent first. A tricky word with no `lastMissedAt` counts as 0 (oldest). Ties SHALL be broken by pack order.

**PV-3.3** THE list SHALL show at most 10 words. WHEN there are more tricky words, THE section SHALL add one line "and N more", where N is the number of tricky words minus the number shown.

**PV-3.4** WHEN there are no tricky words, THE section SHALL say "No tricky words right now." in place of the list.

**PV-3.5** Words from storage SHALL be written with `setText` / `textContent` only.

## PV-4 Practised this week

**PV-4.1** THE `SrsCard` type SHALL gain an optional field `lastSeenAt` (Unix ms). THE practice engine's `applyOutcome` SHALL set it to now on every outcome, `correct` and `missed`.

**PV-4.2** THE section SHALL show "Practised this week": the number of different words of the chosen pack that were answered in the last 7 days, as "N of M words".

**PV-4.3** A word SHALL count WHEN its card has a `lastSeenAt` that is not in the future (`lastSeenAt <= now`) and less than a week ago (`now - lastSeenAt < 7 × 86 400 000`). A card without `lastSeenAt` (an older card) SHALL count as not seen this week. A `lastSeenAt` that is not a finite number SHALL count as not seen.

**PV-4.4** `scheduleCorrect` and `scheduleIncorrect` SHALL keep any `lastSeenAt` they receive (they spread the card). THE stored card SHALL stay limited to known fields (PRAC-5.10, extended by PV-9.1).

## PV-5 Pure summary

**PV-5.1** THE system SHALL provide a pure function `summarisePack(words, cards, now)` in `shared/logic/` with no I/O, no clock reads and no `Math.random`. It SHALL return the four counts, the number of different words, the tricky list with its "more" number, and the practised-this-week number.

**PV-5.2** THE screen SHALL only display the result of `summarisePack`. It SHALL NOT call `classifyCard`, sort, count or filter cards itself.

**PV-5.3** IF several cards are given for the same word, THE last one in the array SHALL be used. Cards whose word is not in `words` SHALL be ignored. THE function SHALL NOT change its arguments and SHALL NOT throw for any input.

**PV-5.4** THE summary SHALL be the same for any order of the `cards` array (when there is one card per word).

## PV-6 Loading

**PV-6.1** WHEN the section is shown, AND WHEN the chosen pack changes, THE section SHALL load the cards of that pack from the store again. It SHALL NOT keep cards from an earlier load.

**PV-6.2** THE section SHALL use the same `CardStore` instance as the practice engine (so cards held only in memory, when IndexedDB is not available, are visible).

**PV-6.3** WHILE the cards load, THE section SHALL show "Looking at progress…" in a polite live region.

**PV-6.4** IF the load fails, throws, or takes more than 2 seconds, THEN THE section SHALL show exactly "Progress is not available on this device right now." in place of the numbers, the list and the Reset button.

**PV-6.5** A slow or failed load SHALL NOT block, delay or break the rest of the grown-ups area: "Snap a list", "Your lists", Delete and "Back to the toy" SHALL work at all times. IF the section itself cannot be built, THE area SHALL show the message of PV-6.4 in its place.

**PV-6.6** A load result that arrives after the chosen pack changed, after the section was shown again, or after the screen was left SHALL be discarded and SHALL NOT change anything on the screen.

**PV-6.7** THE section SHALL only read. It SHALL NOT write any card when it loads.

## PV-7 Reset progress

**PV-7.1** WHEN progress for the chosen pack has loaded, THE section SHALL show a "Reset progress" button for that pack.

**PV-7.2** WHEN the parent activates it, THE system SHALL ask for confirmation in words a parent understands: that the toy forgets which words were easy or hard in this list, and that the list itself stays. IF the parent does not confirm, nothing SHALL change.

**PV-7.3** WHEN the parent confirms, THE system SHALL delete all cards of that pack through the same `CardStore` instance and SHALL call the practice engine's `deletePack` for that pack, so that the toy's in-memory cards and session for it are forgotten too.

**PV-7.4** Cards of other packs SHALL NOT change.

**PV-7.5** WHEN the delete has saved, THE section SHALL load the pack again (PV-6.1) and say "Progress was reset." in the live region. EVERY word SHALL then be "Not tried yet".

**PV-7.6** IF the device could not save the change (the store rejects or throws), THEN THE section SHALL show every word of the pack as "Not tried yet" for now and say "Reset for now, but this device could not save the change." It SHALL NOT throw and SHALL NOT use alarming words.

**PV-7.7** Reset SHALL keep the word list (built-in or custom) as it is.

**PV-7.8** WHEN the pack changes or the screen is left while a reset is running, THE reset SHALL finish on its own pack and the section SHALL NOT show its message for another pack (PV-6.6).

## PV-8 easeFactor rounding

**PV-8.1** `scheduleCorrect` and `scheduleIncorrect` SHALL round the new `easeFactor` to 2 decimals (`Math.round(x × 100) / 100`) and then keep it within [1.3, 2.5].

**PV-8.2** FOR every sequence of `correct` and `missed` outcomes from a new card, THE `easeFactor` SHALL have at most 2 decimals, SHALL stay within [1.3, 2.5], and SHALL equal the value a calculation in whole hundredths gives (no drift). For example two misses from 2.5 give exactly 2.1.

**PV-8.3** `classifyCard` SHALL compare the ease cutoff on the value rounded to 2 decimals: a card is tricky by ease only WHEN the rounded `easeFactor` is below 2.0. A stored value such as 1.9999999999999998 (an older card) SHALL be treated as 2.0 and is not tricky by ease; 1.99 SHALL be tricky.

**PV-8.4** THE rounding SHALL be one exported helper in `shared/logic/srs.ts` that both `srs.ts` and `mastery.ts` use. THE other rules of PRAC-4 SHALL stay as they are.

**PV-8.5** THIS section replaces "`srs.ts` stays unchanged" in practice-engine D1 and PRAC-1.5 for the `easeFactor` line only. `intervalDays`, `streak` and `dueAt` rules do not change.

## PV-9 Storage, privacy and safety

**PV-9.1** THE only stored change is the new optional card field `lastSeenAt` (a finite number of at least 0, a Unix time). `sanitiseCard` SHALL keep a valid `lastSeenAt`, SHALL drop the record when `lastSeenAt` is present but not a finite number of at least 0 (the same rule as `lastMissedAt`), and SHALL still drop every unknown field (PRAC-5.9, PRAC-5.10). No new database, object store or key SHALL be added.

**PV-9.2** NO network call SHALL be made by this feature. No progress, count, word or pack id SHALL be put in a URL, a log line, or any message that leaves the device (PRAC-8.1).

**PV-9.3** NO child personal data SHALL be added. Cards keep only the pack id, the word and numbers.

**PV-9.4** THE feature SHALL add no runtime dependency.

**PV-9.5** NO code, comment, test name or doc in this feature SHALL use the brand name of the 1978 talking spelling toy.

**PV-9.6** THE section SHALL leave the grown-ups area's behaviour as it is: Snap a list, the list of saved lists, Delete with confirmation (SNAP-6.9), and the gate that resets when the area is left (SNAP-1.7).

## PV-10 Accessibility and layout

**PV-10.1** EVERY interactive element of the section (chooser, Reset button) SHALL be at least 44 × 44 CSS px and SHALL have a visible focus ring.

**PV-10.2** THE section SHALL work at a width of 320 px without sideways scrolling: the chooser and bars fit the width, long pack titles and words wrap.

**PV-10.3** THE section SHALL have no animation. Bars change width without a transition, so reduced motion is respected whatever the OS or in-app setting says.

**PV-10.4** THE section SHALL not set its own font family. It SHALL inherit the page font, so the dyslexia-friendly font option applies. Text size SHALL be at least 16 px (the chooser too).

**PV-10.5** HEADINGS SHALL be in order (the section title is a level-2 heading under the area's level-1 heading; its parts are level 3). Messages for loading, unavailable, and reset SHALL be in one region with `role="status"` and `aria-live="polite"`.

**PV-10.6** THE chooser SHALL be a labelled native control, usable with a keyboard alone. After a reset, focus SHALL stay on the Reset button.

**PV-10.7** TEXT on the shell SHALL keep WCAG AA contrast (4.5:1). Text SHALL be simple and kind, with no idioms (EFL learners).

## PV-11 Tests

**PV-11.1** THE pure logic (PV-4, PV-5, PV-8) SHALL have unit tests and fast-check property tests alongside the source. The properties are in `design.md` section 8.

**PV-11.2** THE section SHALL be tested with a fake `CardStore`, a fake clock and a fixed `now`: no network, no real timers longer than a few ms, no `Math.random`.

**PV-11.3** THE existing tests of `srs`, `practice`, `mastery` and `card-store` SHALL be updated for PV-4 and PV-8, not deleted. `ParentScreen` had no test file when this spec was implemented, so `ParentScreen.test.ts` is added for the new dependency (PV-6.5, PV-9.6).

## PV-12 Out of scope

**PV-12.1** Not in this spec: share links for teachers (they need a server store; a later spec), any upload or analytics, accounts, practising tricky words as a separate mode, charts over time or history beyond 7 days, export or import of progress, syncing between devices, resetting all packs at once, and changes to what a card means for the toy's word choice.

**PV-12.2** Old cards are not changed on disk. Cards without `lastSeenAt` get one the next time the word is answered.
