# Requirements: practice-engine

Practice that adapts. Words the child misses come back sooner. Words the child has mastered slow down. All progress stays on the device in IndexedDB. Nothing about the child leaves the device.

This spec covers:
- the card for each word in each pack, and how an answer changes it,
- the order in which the toy offers words (pure, in `shared/`),
- the in-session return of missed words,
- the mastery label of a card (pure function, no UI),
- the on-device card store (IndexedDB, with an in-memory fallback),
- the wiring into `main.ts`, `ToyScreen` and custom pack deletion.

It does not cover: the parent progress view (it will use the mastery function from PRAC-4), sharing a list, server or network code, new sounds or visuals, accounts, or analytics. See PRAC-9.

Conventions: EARS keywords (WHEN, WHILE, IF, WHERE, THE system SHALL) in capitals. "Engine" means the practice engine in `web/src/store/practice.ts`. "Session" means one page load. "Pick" means one word chosen for the toy to say. "Other words" means words other than the missed word. "Now" always means the injected clock, never `Date.now()` inside logic. IDs are `PRAC-n.m`.

Related: `docs/BRIEF.md` item 3; `.kiro/steering/product.md` (v1 scope 4, kid-safety rules 1 and 3); `.kiro/steering/tech.md` (folder layout, import rule, property-based tests for `srs.ts`); `.kiro/specs/toy-core` (REQ-4.5: a reveal counts as missed); `.kiro/specs/snap-a-list` (custom packs, SNAP-6).

---

## PRAC-1 Cards and scheduling

**PRAC-1.1** THE engine SHALL keep at most one card for each pair (`packId`, `word`). The same word in two packs SHALL have two separate cards.

**PRAC-1.2** A word that has no stored card SHALL be treated as a new card with `intervalDays` 0, `easeFactor` 2.5, `dueAt` 0 and `streak` 0.

**PRAC-1.3** WHEN the round reports `correct` for a word, THE engine SHALL replace its card with `scheduleCorrect(card, now)`.

**PRAC-1.4** WHEN the round reports `missed` for a word, THE engine SHALL replace its card with `scheduleIncorrect(card, now)` and SHALL set `lastMissedAt` to now. A reveal is reported as `missed` (REQ-4.5).

**PRAC-1.5** THE `SrsCard` type SHALL gain an optional field `lastMissedAt` (Unix ms; absent or 0 means never missed). `scheduleCorrect` and `scheduleIncorrect` SHALL stay unchanged and SHALL keep any `lastMissedAt` they receive.

**PRAC-1.6** FOR every sequence of answers, a card SHALL keep `easeFactor` within [1.3, 2.5], `intervalDays` as an integer of at least 0, and `streak` as an integer of at least 0.

**PRAC-1.7** THE time for every scheduling decision SHALL come from an injected clock. Tests SHALL use a fake clock.

**PRAC-1.8** A missed word SHALL have `dueAt` at most one day (86 400 000 ms) after now. A word answered correctly again and again SHALL get intervals that never get shorter, and its `streak` SHALL grow by 1 each time.

## PRAC-2 Return within the session

**PRAC-2.1** Day-based intervals do not help inside one session, so WHEN a word is missed, THE engine SHALL also schedule an in-session return for it.

**PRAC-2.2** THE in-session return SHALL offer the missed word again after a gap of 2 to 4 other words, chosen with the injected random source.

**PRAC-2.3** WHERE the pack has fewer than 6 words, THE gap SHALL be the smaller of the chosen gap and the number of other words in the pack, and at least 1 when the pack has two or more words. A pack of one word has no gap (PRAC-3.6).

**PRAC-2.4** WHEN a word that already has an in-session return is missed again, THE engine SHALL replace the old return with a new one. A word SHALL have at most one in-session return.

**PRAC-2.5** WHEN a word is answered correctly, THE engine SHALL clear its in-session return.

**PRAC-2.6** THE in-session returns SHALL be kept in memory only, SHALL NOT be stored, and SHALL be cleared when the pack changes and when the page loads. The same holds for the pick index of each word (PRAC-3.9).

**PRAC-2.7** FOR a pack of 6 or more words and one miss with no other return pending, THE missed word SHALL be chosen again within at most 5 picks after the miss, plus one pick for each pick that PRAC-3.8 requires first. A pick that PRAC-3.8 requires is a fairness pick. In every case the missed word SHALL be chosen again within at most n + 4 picks after the miss (n = number of words in the pack), because fairness picks come in a row for at most n - 1 picks. WHEN no fairness pick comes before the return, the bound is exactly 5.

## PRAC-3 Choosing the next word

**PRAC-3.1** THE choice of the next word SHALL be a pure function in `shared/logic/` with no I/O, no clock reads and no `Math.random`. Time and randomness SHALL be passed in.

**PRAC-3.2** THE function SHALL prefer, in this order:
(0) a fairness pick (PRAC-3.8): the overdue word with the oldest last pick,
(a) an in-session return that is due now (its pick number has been reached); if several are due, the one due earliest,
(b) a card whose `dueAt` is at or before now; if several, the most overdue,
(c) a word with no card ("never seen"), in pack order, with a random tie-break among the first 3 never-seen words,
(d) the card with the soonest `dueAt`.
Ties in (0), (a), (b) and (d) SHALL be broken by pack order. Rule (0) outranks (a) to (d) so that the guarantee in PRAC-3.8 never depends on the answers or on the clock.

**PRAC-3.3** WHEN the pack has more than one word, THE function SHALL NOT return the word that was picked last.

**PRAC-3.4** THE function SHALL always return a word that is in the pack. Cards for words that are not in the pack SHALL be ignored.

**PRAC-3.5** FOR the same arguments and the same random source, THE function SHALL return the same word.

**PRAC-3.6** WHEN the pack has exactly one word, THE function SHALL return that word, even if it was picked last.

**PRAC-3.7** FOR an empty pack, THE function SHALL return `null`. THE engine SHALL pass `null` on without throwing.

**PRAC-3.8** THE function SHALL NOT starve a word. Let n be the number of distinct words in the pack and K = 3n + 4. FOR every sequence of answers and every sequence of clock values, IN any window of K consecutive picks in one session, every word of the pack SHALL be chosen at least once. (For a pack of one word this holds trivially.)

**PRAC-3.9** TO give PRAC-3.8, THE session SHALL record the index of the latest pick of each word (a plain value, like the returns; PRAC-2.6). A word is *overdue* when its age (the number of the next pick minus the index of its latest pick) is at least K, which means it was not chosen in the previous K - 1 picks. A word that has not been picked in this session counts as if it was picked once just before the session, in pack order (so no two words have the same age). WHEN a word is overdue, THE function SHALL return the overdue word with the oldest latest pick, before it looks at returns, cards or new words (PRAC-3.2 rule 0). The word picked last SHALL never be chosen by this rule (its age is 1).

**PRAC-3.10** THE fairness rule SHALL be pure and SHALL NOT read the random source. IN a session built only with the session helpers, at most one word is overdue at any pick, because no two words have the same age; this is why serving the oldest overdue word at once is enough for PRAC-3.8.

## PRAC-4 Mastery label

**PRAC-4.1** THE system SHALL provide a pure function in `shared/logic/` that labels a card (or no card) as `new`, `learning`, `tricky` or `mastered`, given now.

**PRAC-4.2** A word with no card, or a card with `intervalDays` 0, SHALL be `new`, unless PRAC-4.3 applies.

**PRAC-4.3** A card SHALL be `tricky` WHEN it was missed less than 7 days ago (`lastMissedAt` set and `now - lastMissedAt` less than 7 × 86 400 000 ms) OR its `easeFactor` is below 2.0.

**PRAC-4.4** A card that is not tricky and has `streak` of 3 or more SHALL be `mastered`.

**PRAC-4.5** Every other card SHALL be `learning`.

**PRAC-4.6** THE function SHALL give exactly one label for every input, including `lastMissedAt` in the future, and SHALL never throw.

**PRAC-4.7** THIS spec SHALL NOT add any UI for the labels.

## PRAC-5 Storage

**PRAC-5.1** THE system SHALL define a `CardStore` interface with three async operations: load all cards of one pack, save one card, delete all cards of one pack.

**PRAC-5.2** THE IndexedDB implementation SHALL use the database `spellbound`, the object store `cards`, and the key path `[packId, word]`.

**PRAC-5.3** THE system SHALL provide an in-memory implementation of `CardStore` with the same behaviour as the IndexedDB one for the same sequence of operations.

**PRAC-5.4** IF IndexedDB is missing, throws, is blocked, or does not open within 500 ms, THEN THE system SHALL use the in-memory store for the rest of the session and SHALL NOT show an error to the child.

**PRAC-5.5** WHEN a card is saved and its pack is loaded back, THE loaded card SHALL be equal to the saved card. A later save of the same (`packId`, `word`) SHALL replace the earlier one.

**PRAC-5.6** WHEN the cards of one pack are deleted, THE cards of other packs SHALL stay.

**PRAC-5.7** Writes SHALL be fire-and-forget. A failed or slow write SHALL NOT block, delay or break a round, and SHALL NOT reach the child.

**PRAC-5.8** Loading the cards of a pack SHALL be limited to 500 ms. IF it is slower, fails, or throws, THEN play SHALL start with no cards and SHALL keep working. A result that arrives after the limit SHALL be ignored.

**PRAC-5.9** THE store SHALL check every record it loads. A record that is not a valid card for the requested pack SHALL be dropped. `easeFactor` outside [1.3, 2.5] SHALL be clamped; other invalid numbers SHALL drop the record. Loading SHALL never throw.

**PRAC-5.10** THE store SHALL keep only `packId`, `word`, numbers and timestamps (`intervalDays`, `easeFactor`, `dueAt`, `streak`, `lastMissedAt`). It SHALL NOT keep names, free text, device ids or answers typed by the child.

## PRAC-6 Wiring

**PRAC-6.1** WHEN the round store calls `recordSrs(word, outcome)`, THE app SHALL pass it to the engine. The `console.debug` stub in `main.ts` SHALL go.

**PRAC-6.2** `ToyScreen` SHALL ask the engine for the next word instead of using `pickNextWord`. The old random pick SHALL be removed.

**PRAC-6.3** WHEN the child changes pack, THE engine SHALL load that pack's cards (PRAC-5.8) and SHALL reset the session (PRAC-2.6) before the first word of that pack is picked.

**PRAC-6.4** WHEN a custom pack is deleted, THE app SHALL delete that pack's cards from the store, and SHALL clear the engine state if that pack is the current one.

**PRAC-6.5** WHEN the engine gets a result for a word that is not the word it picked last in the current pack (for example a late event after a pack change), THE engine SHALL ignore it.

**PRAC-6.6** THE card stores SHALL be frontend-only (`web/`). THE pure logic SHALL be in `shared/` and SHALL NOT import from `web/`.

## PRAC-7 Tests

**PRAC-7.1** THE pure logic (PRAC-1 to PRAC-4) SHALL have unit tests and fast-check property tests alongside the source. The properties are in `design.md` section 8.

**PRAC-7.2** THE IndexedDB implementation SHALL be tested with the dev dependency `fake-indexeddb` at exact version 6.2.6. Tests SHALL import it in test files only, and SHALL give each test a fresh database.

**PRAC-7.3** EVERYTHING else SHALL be tested with the in-memory store, fake clocks and seeded random sources. No test SHALL use the network, real timers longer than a few ms, or `Math.random`.

**PRAC-7.4** `fake-indexeddb` SHALL NOT be imported by any file that is in the production bundle.

## PRAC-8 Privacy and safety

**PRAC-8.1** NO card, session or mastery data SHALL be sent over the network or put in a URL, a share link, or a log line that leaves the device.

**PRAC-8.2** THE engine SHALL NOT add any dependency to the production bundle. IndexedDB is used through the browser API directly.

**PRAC-8.3** NO code, comment, test name or doc in this feature SHALL use the brand name of the 1978 talking spelling toy.

## PRAC-9 Out of scope

**PRAC-9.1** Not in this spec: the parent view, a "reset progress" button, export or import of progress, syncing between devices, migration from any older store, Mystery Word, and changes to `scheduleCorrect` / `scheduleIncorrect`.

**PRAC-9.2** Say It mode is unchanged: the engine records only the `srs` events the round already emits.
