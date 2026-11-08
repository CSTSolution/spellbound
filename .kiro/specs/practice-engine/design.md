# Design: practice-engine

Refs use `PRAC-n.m` from `requirements.md`. Property IDs (`P1`…`P14`) are the properties the fast-check tests must implement (section 8).

## 1. Overview

```
 round.ts (shared, pure)         web/
 ───────────────────────   ┌──────────────────────────────────────────────────┐
 effect {type:'srs',       │ store/round.ts ── recordSrs(word, outcome) ──┐    │
   word, outcome}  ───────►│                                              ▼    │
                           │ screens/ToyScreen ── next(words,last) ──► store/practice.ts (engine)
                           │                                              │  │ │
                           │   shared/logic/practice.ts  ◄── pure calls ──┘  │ │
                           │   shared/logic/mastery.ts      (choose, record)  │ │
                           │                                                  ▼ │
                           │   lib/card-store.ts (interface + memory) ◄── CardStore
                           │   lib/card-store-idb.ts   ("spellbound"/"cards")   │
                           │   lib/card-store-fallback.ts (IDB → memory)        │
                           └──────────────────────────────────────────────────┘
```

Import rule (tech.md): `web/` imports `shared/`; `shared/` imports nothing from `web/` or `server/`. `server/` is not touched.

## 2. Decisions

| # | Decision | Why |
|---|----------|-----|
| D1 | Pure logic goes in two new files, `shared/logic/practice.ts` and `shared/logic/mastery.ts`. `srs.ts` is not changed. | `srs.ts` already has required property tests. New behaviour gets its own file and tests. The mastery function is for the later parent view, so it is not tied to the engine. |
| D2 | Add `lastMissedAt?: number` to `SrsCard`. | The mastery rule "missed in the last 7 days" (PRAC-4.3) cannot be answered from `dueAt` or `streak`. Optional, so existing code and tests compile. Absent means never missed. |
| D3 | The session is a plain value: `{ pickCount, returns[] }`. All changes are pure functions that return a new value. | Easy to test and to reason about. No class, no hidden state. The engine holds the one current value. |
| D4 | The session counts picks, not time. A return is "due" when `pickCount >= atPick`. | The brief says "after 2 to 4 other words". Counting picks is exact and needs no clock. |
| D5 | Never-seen words (rule c): pack order first, with a random choice among the first 3 never-seen words. | Keeps a list in roughly the order the parent wrote it, but not exactly the same every time. Window size 3 is a constant (`NEW_WORD_WINDOW`). |
| D6 | A word is "never seen" when it has **no card**. A card is created only by an answer. | No write on pick. A child who leaves after a pick leaves no trace. |
| D7 | Due-by-clock cards (b) come before never-seen words (c), as the brief orders them. | Old mistakes get fixed first. Within one session a miss is due a day later, so (b) only holds cards from earlier days and cannot crowd out new words forever. |
| D8 | Late result after the 500 ms load limit is ignored (PRAC-5.8). | Merging a late result changes picks in the middle of play. The cost is small: a few cards may be rewritten from defaults. |
| D9 | One store open attempt per session. After the first failure (including a 500 ms open timeout) the fallback store uses memory for the rest of the session. | Predictable. Avoids a half-and-half state where some writes reach IndexedDB and some do not. |
| D10 | The engine ignores a result whose word is not the last pick (PRAC-6.5). | A late timer after a pack change must not write into the wrong pack. |
| D11 | IndexedDB uses a compound key `[packId, word]` and a key range to load and delete a pack. No separate index. | Fewer moving parts. Strings compare in order inside arrays, so `[packId, '']` to `[packId, '\uffff']` covers every word of the pack. |
| D12 | The IndexedDB factory is injected (`createIdbCardStore({ factory })`). | Tests pass a fresh `IDBFactory` from `fake-indexeddb` per test. Production passes `globalThis.indexedDB`. No global patching, no `fake-indexeddb/auto` needed. |

## 3. Data model

### 3.1 Types

In `shared/types/index.ts` (the only change to existing types):

```ts
export type SrsCard = {
  word: string;
  packId: string;
  intervalDays: number;
  easeFactor: number;      // [1.3, 2.5]
  dueAt: number;           // Unix ms
  streak: number;
  /** Unix ms of the last miss. Absent or 0 = never missed. */
  lastMissedAt?: number;
};
```

In `shared/logic/practice.ts`:

```ts
export type PracticeOutcome = 'correct' | 'missed';

/** In-session memory. Never stored. */
export type SrsSession = {
  /** Picks made so far in this session for this pack. The next pick has this index. */
  readonly pickCount: number;
  /** At most one entry per word. */
  readonly returns: readonly SessionReturn[];
};
export type SessionReturn = { readonly word: string; readonly atPick: number };

export const SESSION_GAP_MIN = 2;
export const SESSION_GAP_MAX = 4;
export const NEW_WORD_WINDOW = 3;
```

In `shared/logic/mastery.ts`:

```ts
export type Mastery = 'new' | 'learning' | 'tricky' | 'mastered';
export const TRICKY_WINDOW_DAYS = 7;
export const TRICKY_EASE = 2.0;
export const MASTERED_STREAK = 3;
```

### 3.2 Stored record

One object in the `cards` store is exactly an `SrsCard`: `packId`, `word`, `intervalDays`, `easeFactor`, `dueAt`, `streak`, and `lastMissedAt` when set. Nothing else (PRAC-5.10). The word comes from the pack, which is the parent-approved list. The child's typed answers are never stored.

### 3.3 IndexedDB layout

- Database `spellbound`, version 1.
- Object store `cards`, `keyPath: ['packId', 'word']`.
- Upgrade handler creates `cards` if missing. Any other store in the same database (a later spec may add one) is not touched.

## 4. Pure logic

### 4.1 `shared/logic/practice.ts`

```ts
export function newCard(packId: string, word: string): SrsCard
// { packId, word, intervalDays: 0, easeFactor: 2.5, dueAt: 0, streak: 0 }

export function applyOutcome(
  card: SrsCard | undefined, packId: string, word: string,
  outcome: PracticeOutcome, now: number,
): SrsCard
// base = card ?? newCard(...)
// correct → scheduleCorrect(base, now)
// missed  → { ...scheduleIncorrect(base, now), lastMissedAt: now }

export function emptySession(): SrsSession

export function afterPick(s: SrsSession): SrsSession
// pickCount + 1

export function afterMiss(
  s: SrsSession, word: string, packSize: number, random: () => number,
): SrsSession
// gap = returnGap(packSize, random); replaces any entry for `word`;
// new entry { word, atPick: s.pickCount + gap }

export function afterCorrect(s: SrsSession, word: string): SrsSession
// removes the entry for `word`

export function returnGap(packSize: number, random: () => number): number
// g = SESSION_GAP_MIN + floor(random() * 3)        → 2..4
// packSize >= 2: min(g, max(1, packSize - 1))
// packSize <= 1: 0 (not used; a one-word pack repeats)

export function chooseNextWord(
  words: readonly string[],
  cards: ReadonlyMap<string, SrsCard>,   // this pack's cards, keyed by word
  session: SrsSession,
  now: number,
  last: string | null,
  random: () => number,
): string | null
```

How the gap gives "2 to 4 other words": the missed word was pick `pickCount - 1`. The next `gap` picks (indices `pickCount` to `pickCount + gap - 1`) are other words. The return is due at `pickCount + gap`. With `gap` at most 4, the word is offered again at the 5th pick after the miss at the latest (PRAC-2.7).

`chooseNextWord` steps:

1. `pool` = `words` without duplicates, keeping pack order. If `pool` is empty, return `null`. If `pool` has one word, return it (PRAC-3.6).
2. `candidates` = `pool` without `last` (when `pool` has 2+ words). All steps below look only at `candidates`.
3. (a) Among `session.returns` whose word is in `candidates` and whose `atPick <= session.pickCount`, take the lowest `atPick`; ties by pack order.
4. (b) Among candidates that have a card with `dueAt <= now`, take the largest `now - dueAt`; ties by pack order.
5. (c) Let `unseen` be the candidates with no card, in pack order. If not empty, take the first `NEW_WORD_WINDOW` and choose one with `floor(random() * n)`. This is the **only** place `random` is read, so the function is deterministic for a given random source.
6. (d) Among the remaining candidates (all have cards, none due), take the smallest `dueAt`; ties by pack order.

Step 6 always finds a word, because after steps 3 to 5 every candidate has a card. So the function returns a word of the pack for every non-empty pack.

Why no word starves (PRAC-3.8): every pick that ends in an answer moves the card's `dueAt` to at least one day ahead of now. A word that is due by the clock is served most-overdue-first, so served words go to the back. Never-seen words get a card when answered. When nothing is due and nothing is new, step 6 serves the card that has waited longest. A returning word only appears at its own `atPick`, so it cannot hold the other words back for more than one pick per miss.

Known limit: if two words are missed close together, their returns can fall on the same pick. The earlier one wins and the other comes one pick later. PRAC-2.7 covers the case of one miss with no other return pending.

### 4.2 `shared/logic/mastery.ts`

```ts
export function classifyCard(card: SrsCard | undefined, now: number): Mastery
```

Order of the checks:

1. `card === undefined` → `new`.
2. Tricky: `(card.lastMissedAt ?? 0) > 0 && now - card.lastMissedAt < 7 * DAY_MS` or `card.easeFactor < 2.0` → `tricky`. (A last miss in the future gives a negative difference, so it counts as recent. The function stays total.)
3. `card.intervalDays === 0` → `new`. (A card that was never scheduled.)
4. `card.streak >= 3` → `mastered`.
5. Otherwise `learning`.

Tricky is checked before new on purpose: PRAC-4.2 says `new` unless tricky. In practice a card with `intervalDays` 0 is a default card, which has ease 2.5 and no miss, so it is not tricky.

## 5. Engine (`web/src/store/practice.ts`)

```ts
export type PracticeEngine = {
  /** Make `packId` current: reset session, load cards (≤ 500 ms). Never rejects. */
  loadPack(packId: string): Promise<void>;
  /** Next word of the current pack, or null for an empty list. Never throws. */
  next(words: readonly string[], last: string | null): string | null;
  /** Called by recordSrs. Never throws. */
  record(word: string, outcome: PracticeOutcome): void;
  /** Delete all cards of a pack; clears state if it is the current pack. Never throws. */
  deletePack(packId: string): void;
};

export function createPracticeEngine(deps: {
  store: CardStore;
  clock: Clock;                 // existing web/src/lib/clock.ts
  random: () => number;
  loadTimeoutMs?: number;       // default 500
}): PracticeEngine
```

State: `packId`, `cards: Map<string, SrsCard>`, `session: SrsSession`, `lastPick: { packId, word } | null`, `loadToken: number`.

- `loadPack`: `loadToken++`; set `packId`; `cards = new Map()`; `session = emptySession()`; `lastPick = null`. Then race `store.loadPack(packId)` against a timer (`deps.clock`-independent `setTimeout`, injected through `loadTimeoutMs`). If the store wins and the token still matches, fill `cards`. If the timer wins, the store throws, or the token changed, leave `cards` empty (D8). The promise always resolves.
- `next`: if no pack is loaded, treat `cards` as empty. `word = chooseNextWord(words, cards, session, clock.now(), last, random)`. If not null: `session = afterPick(session)`; `lastPick = { packId, word }`.
- `record`: ignore unless `lastPick` exists and `lastPick.word === word` and `lastPick.packId === packId` (PRAC-6.5). `card = applyOutcome(cards.get(word), packId, word, outcome, now)`. Put it in `cards`. Update the session with `afterMiss` (pack size = number of distinct words from the last `next` call) or `afterCorrect`. Then `void store.saveCard(card)` wrapped so a sync throw and a rejection are both swallowed (PRAC-5.7). `lastPick` is cleared after the result so a repeated event for the same pick does nothing.
- `deletePack`: `void store.deletePack(id)` (errors swallowed). If `id` is the current pack: clear `cards`, `session`, `lastPick`, and bump `loadToken` so a pending load is ignored.

The engine keeps the pack size from the last `next` call (`packSize`) because `record` does not get the word list.

The engine never touches the DOM, `localStorage`, or the network.

## 6. Storage

### 6.1 Interface (`web/src/lib/card-store.ts`)

```ts
export type CardStore = {
  loadPack(packId: string): Promise<SrsCard[]>;
  saveCard(card: SrsCard): Promise<void>;
  deletePack(packId: string): Promise<void>;
};

export function createMemoryCardStore(): CardStore
export function sanitiseCard(raw: unknown, packId: string): SrsCard | null
```

The memory store is a `Map<packId, Map<word, SrsCard>>`. `saveCard` stores a copy. `loadPack` returns copies in word order (by string compare), so results match IndexedDB key order. Both stores pass loaded records through `sanitiseCard`.

`sanitiseCard` rules (PRAC-5.9): `raw` must be an object; `packId` equals the requested one; `word` is a string of 1 to 40 chars; `intervalDays` is a finite integer ≥ 0; `streak` is a finite integer ≥ 0; `dueAt` is a finite number ≥ 0; `easeFactor` is a finite number, clamped to [1.3, 2.5]; `lastMissedAt`, if present, is a finite number ≥ 0 (otherwise the record is dropped). Output has exactly the known fields, so unknown fields in storage never travel on (PRAC-5.10).

### 6.2 IndexedDB (`web/src/lib/card-store-idb.ts`)

```ts
export function createIdbCardStore(opts: {
  factory: IDBFactory;
  openTimeoutMs?: number;   // default 500
}): CardStore
```

- `keyRange` (optional, default `globalThis.IDBKeyRange`): the key range constructor, injected like the factory because Node has no global `IDBKeyRange`; tests pass the one from `fake-indexeddb`.
- Opens lazily on the first call and shares the open promise. A rejected open (error, `onblocked`, throw, or no `onsuccess` within `openTimeoutMs`) rejects every operation with a single error type (`CardStoreUnavailable`), so the fallback can switch.
- `loadPack`: one `readonly` transaction, `getAll(IDBKeyRange.bound([packId, ''], [packId, '\uffff']))`, then `sanitiseCard` on each.
- `saveCard`: one `readwrite` transaction, `put(card)`; resolves on `transaction.oncomplete`.
- `deletePack`: one `readwrite` transaction, `delete(range)`.
- Closes on `versionchange` (so another tab can upgrade later).

### 6.3 Fallback (`web/src/lib/card-store-fallback.ts`)

```ts
export function createFallbackCardStore(
  primary: CardStore | null,   // null when IndexedDB is missing
  memory: CardStore,
): CardStore
```

Uses `primary` until its first rejection. Then it uses `memory` for every later call (D9). The failed call is repeated once on `memory`, so the engine gets an answer. `indexedDB` missing or a throw while reading the global gives `primary = null` at start. `main.ts` builds it with `createIdbCardStore({ factory: indexedDB })` inside a try/catch.

## 7. Wiring

| Place | Change |
|-------|--------|
| `web/src/main.ts` | Create the store, the engine (`defaultClock`, `Math.random`), replace the `recordSrs` stub with `engine.record`. Pass `engine` to `ToyScreen`. Wrap `customPacks.remove(id)` (the object passed to the parent area) so it also calls `engine.deletePack(id)`. |
| `web/src/screens/ToyScreen.ts` | Take the engine in its deps. On start and on pack change: `await engine.loadPack(pack.id)` before the first pick, with the usual "waiting" look kept to at most 500 ms. Replace `pickNextWord(...)` with `engine.next(...)` and map the returned word back to its `WordEntry`. Delete `pickNextWord`. |
| `shared/types/index.ts` | Add `lastMissedAt?`. |

If `engine.next` returns a word that is not found in the entries (cannot happen if `words` came from the entries), ToyScreen falls back to the first entry. This keeps play going.

## 8. Correctness properties (fast-check)

Each is a test in the file named in tasks.md. "Fake clock" means a plain `number` for `now`.

**P1 — A missed word never vanishes.** For a pack of 6 to 20 distinct words, a random session position and a random `random` source: pick words and answer correctly until the first pick, answer it `missed`, then keep picking (answering correctly). The missed word is chosen again within at most 5 picks after the miss, and its card has `dueAt - now === DAY_MS` (so at most one day ahead). (PRAC-1.8, PRAC-2.7)

**P2 — Repeated correct answers.** For any starting card and 1 to 30 correct answers at increasing times: `intervalDays` never decreases, `streak` increases by exactly 1 each time, and `dueAt === now + intervalDays * DAY_MS`. (PRAC-1.8)

**P3 — Choice is valid and deterministic.** For any non-empty `words` (distinct), any cards (for some or all words, plus cards of words not in the pack), any session, any `now`, any `last`: the result is in `words`; when `words.length >= 2` it differs from `last`; two calls with the same arguments and a re-seeded identical random source return the same word. For an empty `words` the result is `null`. For one word the result is that word. (PRAC-3.3 to 3.7)

**P4 — No starvation.** Simulate a child on a pack of 2 to 12 words: each pick is answered `correct` or `missed` at random (seeded), the clock advances by a random amount between 0 and 3 days per pick, and the session is updated as the engine does. Over `30 × words.length` picks, every word is chosen at least once. A second variant uses a child who always misses one fixed word: all other words are still chosen. (PRAC-3.8)

**P5 — Bounds.** For any sequence of 1 to 100 outcomes at non-decreasing times from `newCard`: `easeFactor` stays in [1.3, 2.5]; `intervalDays` is an integer ≥ 0; `streak` is an integer ≥ 0; after a `missed`, `intervalDays` is 1 and `streak` is 0 and `lastMissedAt === now`; after a `correct`, `lastMissedAt` is unchanged. (PRAC-1.3 to 1.6)

**P6 — Session gap.** For `afterMiss` with any pack size ≥ 2 and any random source: the new entry's `atPick - pickCount` is in [2, 4] when `packSize >= 6`; it is `min(g, max(1, packSize - 1))` otherwise; the session has at most one entry per word; `afterCorrect` removes the entry for that word and keeps all others; `afterPick` adds 1 to `pickCount` and changes nothing else. (PRAC-2.2 to 2.5)

**P7 — Preference order.** A simple reference model (written in the test as four plain filters) and `chooseNextWord` agree on random cases in which `random` is fixed to 0 (so the window pick is the first never-seen word): due returns beat due cards, due cards beat never-seen words, never-seen words beat the soonest-due card; within each rule the tie-break is as in PRAC-3.2. Also checked with `random` fixed at values near 1 to confirm the window is at most 3 words wide and is in pack order. (PRAC-3.2)

**P8 — Mastery is total and matches its definition.** For any card (including `lastMissedAt` absent, 0, in the past, in the future; `easeFactor` any in [1.3, 2.5]; `streak` 0 to 50; `intervalDays` 0 to 400) and any `now`, and for `undefined`: `classifyCard` returns exactly one of the four labels, equals a reference implementation written from PRAC-4.2 to 4.5, and `mastered` implies `streak >= 3` and not tricky. Boundary examples: exactly 7 days since the miss is not recent; `easeFactor` 2.0 is not tricky; 1.99 is. (PRAC-4)

**P9 — Store round-trip.** For any list of valid cards, saving each into a fresh store and loading each pack returns the same cards (deep equal; order by word); saving a card for the same key twice keeps only the second. Run for the memory store and for the IndexedDB store (`fake-indexeddb`, fresh `IDBFactory` per run). (PRAC-5.5)

**P10 — Pack isolation.** For any set of cards across 1 to 4 packs and any one pack to delete: after `deletePack`, that pack loads empty and every other pack loads exactly what it had before. Memory and IndexedDB. (PRAC-5.6)

**P11 — Memory and IndexedDB agree.** For any sequence of 1 to 40 operations (`save`, `loadPack`, `deletePack`) over 3 packs and a small word set, the sequence of results from the memory store and the IndexedDB store is identical. (PRAC-5.3)

**P12 — Fallback never blocks play.** For a store whose every operation fails, hangs, or throws in a random pattern (a fake wrapped around the memory store) and any sequence of `loadPack`, `next`, `record`, `deletePack` calls on the engine (fake timers advance 500 ms where needed): no call throws or rejects; `loadPack` resolves within the limit; `next` returns a pack word for every non-empty pack; `record` never throws. A fallback store whose `primary` fails on the first call serves the rest from memory and returns the same results as a plain memory store from then on. (PRAC-5.4, 5.7, 5.8)

**P13 — Load sanitising.** For arbitrary stored values (`fc.anything()`-style records, wrong types, NaN, Infinity, negative, fractional, extra fields, wrong `packId`, very long words): `sanitiseCard` never throws; every non-null result has finite non-negative integers where required, `easeFactor` in [1.3, 2.5], only the known fields, and the requested `packId`; for a valid card it returns an equal card. (PRAC-5.9, 5.10)

**P14 — Stale results are ignored.** For any interleaving of `loadPack(A)`, `next`, `record`, `loadPack(B)`, `record(wordFromA)`: after `loadPack(B)`, no card for pack A is created or changed by a late `record`, and a slow `loadPack(A)` result that arrives after `loadPack(B)` does not fill pack B's cards. (PRAC-6.5, D8, D10)

## 9. Error handling

| Situation | Behaviour | Ref |
|-----------|-----------|-----|
| `indexedDB` is undefined, or reading it throws | `primary = null`; memory store; no message | PRAC-5.4 |
| Open fails, is blocked, or takes more than 500 ms | Fallback switches to memory for the session | PRAC-5.4, D9 |
| Load slower than 500 ms, rejects or throws | Play starts with no cards; late result ignored | PRAC-5.8, D8 |
| Save rejects or throws | Swallowed; the in-memory card is still used this session | PRAC-5.7 |
| Delete rejects or throws | Swallowed; cards of the deleted pack may stay on disk but are unreachable because the pack id is gone | PRAC-6.4 |
| Stored record is invalid | Dropped (ease clamped) | PRAC-5.9 |
| Quota exceeded | Same as a failed save | PRAC-5.7 |
| `next` called with an empty list | Returns `null`; ToyScreen keeps its existing empty-pack behaviour | PRAC-3.7 |
| Round event for a word that is not the last pick | Ignored | PRAC-6.5 |
| Private mode in some browsers (IndexedDB present but throws on open) | Same as "open fails" | PRAC-5.4 |

No error text is shown to the child in any case. Errors are not logged with card data. A `console.debug` line with a fixed message (no word, no pack) is allowed once per session when the fallback switches, to help the parent debug.

## 10. Privacy check

- Stored fields: `packId`, `word`, `intervalDays`, `easeFactor`, `dueAt`, `streak`, `lastMissedAt`. No names, no free text, no child answers, no device id.
- Nothing is sent over the network. The engine has no `fetch`. Custom pack words already live on the device (SNAP-6).
- `sanitiseCard` is an allow-list, so extra fields found in storage are never written back.
- Deleting a custom pack deletes its cards (PRAC-6.4). Built-in pack cards stay until a later "reset progress" feature (PRAC-9.1).

## 11. Open questions

1. The 500 ms wait before the first word of a pack: is a short "waiting" look on the LCD enough, or should the first word be offered at once and cards merged later? This design chooses the wait (D8) for simplicity.
2. Words that appear in a pack with different case (for example "Monday" and "monday") are two cards. Packs from snap-a-list are lowercased by `clean()`, and built-in packs are written once, so this is not expected to happen. Normalising the key is left for later.
3. A "reset progress" action for built-in packs is needed in the parent view spec.
