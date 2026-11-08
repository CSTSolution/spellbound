// @vitest-environment happy-dom
/**
 * Tests for ProgressSection (PV-1 to PV-7, PV-10; properties PV-P10, PV-P11).
 * Fake store, fake clock, fixed `now`. No network, no real timers, no randomness.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import {
  PROGRESS_MSG,
  countText,
  mountProgressSection,
  moreText,
  resetConfirmText,
  weekText,
  type ProgressSectionDeps,
} from './ProgressSection.js';
import { createMemoryCardStore, type CardStore } from '../lib/card-store.js';
import { packLabel } from '../lib/packs.js';
import type { SrsCard, WordPack } from '../../../shared/types/index.js';

const NOW = 1_700_000_000_000;
const DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Fixtures and fakes
// ---------------------------------------------------------------------------

function pack(id: string, title: string, words: string[], kind: 'built-in' | 'custom' = 'built-in'): WordPack {
  return { id, title, ageRange: { min: 6, max: 10 }, words: words.map((word) => ({ word })), kind };
}

const L1 = pack('level-1', 'Level 1', ['cat', 'dog', 'sun']);
const L2 = pack('level-2', 'Level 2', ['apple', 'pear']);
const CUSTOM_ID = 'custom-aaaaaaaaaaaa';
const MINE = pack(CUSTOM_ID, 'My list', ['zed', 'yak'], 'custom');

function card(packId: string, word: string, over: Partial<SrsCard> = {}): SrsCard {
  return { packId, word, intervalDays: 3, easeFactor: 2.5, dueAt: NOW + DAY, streak: 1, ...over };
}

function fakeClock() {
  let next = 0;
  const timers = new Map<number, () => void>();
  return {
    setTimeout(fn: () => void): unknown {
      next += 1;
      timers.set(next, fn);
      return next;
    },
    clearTimeout(handle: unknown): void {
      timers.delete(handle as number);
    },
    /** Fire every pending timer (the load limit passes). */
    fire(): void {
      for (const [k, fn] of [...timers]) {
        timers.delete(k);
        fn();
      }
    },
    pending: () => timers.size,
  };
}

type Pending = {
  id: string;
  settled: boolean;
  resolve(cards: SrsCard[]): void;
  reject(): void;
};

/** A store whose loads are held until the test settles them. */
function heldStore() {
  const loads: Pending[] = [];
  const deletes: Array<{ id: string; resolve(): void; reject(): void }> = [];
  const store: Pick<CardStore, 'loadPack' | 'deletePack'> = {
    loadPack: vi.fn(
      (id: string) =>
        new Promise<SrsCard[]>((resolve, reject) => {
          const p: Pending = {
            id,
            settled: false,
            resolve: (cards) => {
              p.settled = true;
              resolve(cards);
            },
            reject: () => {
              p.settled = true;
              reject(new Error('x'));
            },
          };
          loads.push(p);
        }),
    ),
    deletePack: vi.fn(
      (id: string) =>
        new Promise<void>((resolve, reject) => {
          deletes.push({ id, resolve: () => resolve(), reject: () => reject(new Error('x')) });
        }),
    ),
  };
  return { store, loads, deletes };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 25; i++) await Promise.resolve();
}

type Setup = {
  container: HTMLElement;
  deps: ProgressSectionDeps;
  clock: ReturnType<typeof fakeClock>;
  forgetPack: ReturnType<typeof vi.fn>;
  confirm: ReturnType<typeof vi.fn>;
  packs: { list: WordPack[] };
  notify: () => void;
  teardown: () => void;
};

const mounted: Array<() => void> = [];

afterEach(() => {
  for (const fn of mounted.splice(0)) fn();
  document.body.replaceChildren();
});

function setup(opts: {
  store: Pick<CardStore, 'loadPack' | 'deletePack'>;
  packs?: WordPack[];
  last?: string;
  confirm?: boolean;
}): Setup {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const clock = fakeClock();
  const packs = { list: opts.packs ?? [L1, L2, MINE] };
  const listeners = new Set<() => void>();
  const forgetPack = vi.fn();
  const confirm = vi.fn(() => opts.confirm ?? true);
  const deps: ProgressSectionDeps = {
    cards: opts.store,
    listPacks: () => packs.list,
    subscribePacks: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    lastPackId: () => opts.last ?? 'level-1',
    now: () => NOW,
    clock,
    forgetPack,
    confirm,
  };
  const teardown = mountProgressSection(container, deps);
  mounted.push(teardown);
  return {
    container,
    deps,
    clock,
    forgetPack,
    confirm,
    packs,
    notify: () => listeners.forEach((l) => l()),
    teardown,
  };
}

const status = (c: HTMLElement): string => c.querySelector('[role="status"]')?.textContent ?? '';
const rows = (c: HTMLElement): string[] =>
  [...c.querySelectorAll('.progress__label')].map((e) => e.textContent ?? '');
const select = (c: HTMLElement): HTMLSelectElement => c.querySelector('select') as HTMLSelectElement;
const resetBtn = (c: HTMLElement): HTMLButtonElement | null => c.querySelector('.progress__reset');
const optionTexts = (c: HTMLElement): string[] =>
  [...c.querySelectorAll('option')].map((e) => e.textContent ?? '');

function choose(c: HTMLElement, id: string): void {
  const s = select(c);
  s.value = id;
  s.dispatchEvent(new Event('change'));
}

async function memoryWith(cards: SrsCard[]): Promise<CardStore> {
  const store = createMemoryCardStore();
  for (const c of cards) await store.saveCard(c);
  return store;
}

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

describe('text helpers', () => {
  it('build the lines the parent reads', () => {
    expect(countText('Still tricky', 2, 10)).toBe('Still tricky: 2 of 10');
    expect(moreText(3)).toBe('and 3 more');
    expect(weekText(3, 10)).toBe('3 of 10 words');
    expect(weekText(1, 1)).toBe('1 of 1 word');
    expect(resetConfirmText('Level 1')).toContain('forget which words were easy or hard');
    expect(resetConfirmText('Level 1')).toContain('Your list stays');
  });
});

describe('ProgressSection — choosing the pack', () => {
  it('starts with the pack the toy used last', async () => {
    const t = setup({ store: await memoryWith([]), last: 'level-2' });
    expect(select(t.container).value).toBe('level-2');
    await flush();
    expect(rows(t.container)[0]).toBe('Mastered: 0 of 2');
  });

  it('an unknown last pack gives Level 1; without Level 1 the first pack', async () => {
    const a = setup({ store: await memoryWith([]), last: 'nope' });
    expect(select(a.container).value).toBe('level-1');
    const b = setup({ store: await memoryWith([]), packs: [L2, MINE], last: 'nope' });
    expect(select(b.container).value).toBe('level-2');
  });

  it('lists the packs in the toy picker order with the same labels', async () => {
    const t = setup({ store: await memoryWith([]) });
    expect(optionTexts(t.container)).toEqual([L1, L2, MINE].map(packLabel));
  });

  it('has a visible label for the chooser and keeps the toy pack unchanged', async () => {
    const t = setup({ store: await memoryWith([]) });
    const label = t.container.querySelector('label');
    expect(label?.textContent).toBe('Word list');
    expect(label?.htmlFor).toBe(select(t.container).id);
    choose(t.container, 'level-2');
    expect(t.deps.lastPackId()).toBe('level-1');
  });

  it('says that progress stays on this device', async () => {
    const t = setup({ store: await memoryWith([]) });
    expect(t.container.textContent).toContain(PROGRESS_MSG.stays);
  });

  it('a custom pack deleted while chosen switches to the default and loads it', async () => {
    const t = setup({ store: await memoryWith([]), last: CUSTOM_ID });
    await flush();
    expect(select(t.container).value).toBe(CUSTOM_ID);
    t.packs.list = [L1, L2];
    t.notify();
    await flush();
    expect(select(t.container).value).toBe('level-1');
    expect(optionTexts(t.container)).toEqual([L1, L2].map(packLabel));
    expect(rows(t.container)[0]).toBe('Mastered: 0 of 3');
  });

  it('a custom pack added while shown updates the chooser and keeps the choice', async () => {
    const t = setup({ store: await memoryWith([]), packs: [L1, L2] });
    await flush();
    t.packs.list = [L1, L2, MINE];
    t.notify();
    await flush();
    expect(optionTexts(t.container)).toHaveLength(3);
    expect(select(t.container).value).toBe('level-1');
  });
});

describe('ProgressSection — counts, list and week', () => {
  it('shows loading, then the four counts, tricky words and the week line', async () => {
    const h = heldStore();
    const t = setup({ store: h.store });
    expect(status(t.container)).toBe(PROGRESS_MSG.loading);
    expect(rows(t.container)).toEqual([]);
    expect(h.store.loadPack).toHaveBeenCalledWith('level-1');

    h.loads[0]?.resolve([
      card('level-1', 'cat', { streak: 5, lastSeenAt: NOW - DAY }),
      card('level-1', 'dog', { streak: 0, lastMissedAt: NOW - 1000, lastSeenAt: NOW - 1000 }),
    ]);
    await flush();

    expect(status(t.container)).toBe('');
    expect(rows(t.container)).toEqual([
      'Mastered: 1 of 3',
      'Learning: 0 of 3',
      'Still tricky: 1 of 3',
      'Not tried yet: 1 of 3',
    ]);
    expect([...t.container.querySelectorAll('.progress__words li')].map((e) => e.textContent)).toEqual(['dog']);
    expect(t.container.textContent).toContain('2 of 3 words');
    expect(h.store.deletePack).not.toHaveBeenCalled();
  });

  it('bars are hidden from assistive technology and sized from the numbers', async () => {
    const t = setup({ store: await memoryWith([card('level-1', 'cat', { streak: 5 })]) });
    await flush();
    const bars = [...t.container.querySelectorAll('.progress__bar')];
    expect(bars).toHaveLength(4);
    for (const b of bars) expect(b.getAttribute('aria-hidden')).toBe('true');
    const fills = [...t.container.querySelectorAll<HTMLElement>('.progress__fill')].map((f) => f.style.width);
    expect(fills[0]).toBe('33.33%');
    expect(fills[1]).toBe('0%');
  });

  it('shows "No tricky words right now." when nothing is tricky', async () => {
    const t = setup({ store: await memoryWith([]) });
    await flush();
    expect(t.container.textContent).toContain(PROGRESS_MSG.noTricky);
  });

  it('lists at most 10 tricky words and "and N more"', async () => {
    const words = Array.from({ length: 12 }, (_, i) => `w${i}`);
    const big = pack('level-1', 'Level 1', words);
    const cards = words.map((w, i) => card('level-1', w, { streak: 0, lastMissedAt: NOW - (i + 1) * 1000 }));
    const t = setup({ store: await memoryWith(cards), packs: [big] });
    await flush();
    const items = [...t.container.querySelectorAll('.progress__words li')].map((e) => e.textContent);
    expect(items).toHaveLength(11);
    expect(items[0]).toBe('w0');
    expect(items[9]).toBe('w9');
    expect(items[10]).toBe('and 2 more');
  });

  it('a pack with no words says so and shows no bars', async () => {
    const t = setup({ store: await memoryWith([]), packs: [pack('level-1', 'Level 1', [])] });
    await flush();
    expect(t.container.textContent).toContain(PROGRESS_MSG.noWords);
    expect(t.container.querySelectorAll('.progress__bar')).toHaveLength(0);
  });

  it('uses a heading order of h2 for the section and h3 for its parts', async () => {
    const t = setup({ store: await memoryWith([]) });
    await flush();
    expect(t.container.querySelector('h2')?.textContent).toBe('Progress');
    expect([...t.container.querySelectorAll('h3')].map((e) => e.textContent)).toEqual([
      'How it is going',
      'Words to practise',
      'Practised this week',
    ]);
    expect(t.container.querySelector('h1')).toBeNull();
  });

  it('the controls carry the classes that make them at least 44 px', async () => {
    const t = setup({ store: await memoryWith([]) });
    await flush();
    expect(resetBtn(t.container)?.classList.contains('big-btn')).toBe(true);
    expect(select(t.container).classList.contains('pack-picker__select')).toBe(true);
  });

  it('uses one polite status region', async () => {
    const t = setup({ store: await memoryWith([]) });
    const regions = t.container.querySelectorAll('[role="status"]');
    expect(regions).toHaveLength(1);
    expect(regions[0]?.getAttribute('aria-live')).toBe('polite');
  });
});

describe('ProgressSection — loading problems', () => {
  it('a rejected load shows the message and no numbers, list or Reset', async () => {
    const h = heldStore();
    const t = setup({ store: h.store });
    h.loads[0]?.reject();
    await flush();
    expect(status(t.container)).toBe(PROGRESS_MSG.unavailable);
    expect(rows(t.container)).toEqual([]);
    expect(resetBtn(t.container)).toBeNull();
    expect(t.container.querySelector('.progress__words')).toBeNull();
  });

  it('a load that throws at once shows the message', async () => {
    const t = setup({
      store: {
        loadPack: () => {
          throw new Error('x');
        },
        deletePack: () => Promise.resolve(),
      },
    });
    await flush();
    expect(status(t.container)).toBe(PROGRESS_MSG.unavailable);
    expect(resetBtn(t.container)).toBeNull();
  });

  it('a load that takes too long shows the message, and a late result is ignored', async () => {
    const h = heldStore();
    const t = setup({ store: h.store });
    t.clock.fire();
    await flush();
    expect(status(t.container)).toBe(PROGRESS_MSG.unavailable);
    h.loads[0]?.resolve([card('level-1', 'cat', { streak: 5 })]);
    await flush();
    expect(status(t.container)).toBe(PROGRESS_MSG.unavailable);
    expect(rows(t.container)).toEqual([]);
  });

  it('clears the timer when the load answers in time', async () => {
    const t = setup({ store: await memoryWith([]) });
    await flush();
    expect(t.clock.pending()).toBe(0);
  });

  it('with no packs at all it shows the message', () => {
    const t = setup({ store: { loadPack: () => Promise.resolve([]), deletePack: () => Promise.resolve() }, packs: [] });
    expect(status(t.container)).toBe(PROGRESS_MSG.unavailable);
  });

  it('a pack list that throws does not throw out of mount', () => {
    const container = document.createElement('div');
    const deps: ProgressSectionDeps = {
      cards: { loadPack: () => Promise.resolve([]), deletePack: () => Promise.resolve() },
      listPacks: () => {
        throw new Error('x');
      },
      subscribePacks: () => () => undefined,
      lastPackId: () => 'level-1',
      now: () => NOW,
      clock: fakeClock(),
      forgetPack: () => undefined,
    };
    expect(() => mountProgressSection(container, deps)()).not.toThrow();
  });
});

describe('ProgressSection — stale results', () => {
  it('a late result for an earlier pack does not replace the chosen pack', async () => {
    const h = heldStore();
    const t = setup({ store: h.store });
    choose(t.container, 'level-2');
    h.loads[1]?.resolve([]);
    await flush();
    expect(rows(t.container)[0]).toBe('Mastered: 0 of 2');
    h.loads[0]?.resolve([card('level-1', 'cat', { streak: 5 })]);
    await flush();
    expect(rows(t.container)[0]).toBe('Mastered: 0 of 2');
  });

  it('going back to a pack loads its cards again', async () => {
    const h = heldStore();
    const t = setup({ store: h.store });
    h.loads[0]?.resolve([]);
    await flush();
    choose(t.container, 'level-2');
    choose(t.container, 'level-1');
    expect(h.store.loadPack).toHaveBeenCalledTimes(3);
  });

  it('after teardown a late result changes nothing and does not throw', async () => {
    const h = heldStore();
    const t = setup({ store: h.store });
    t.teardown();
    const root = t.container.querySelector('.progress');
    expect(root).toBeNull();
    h.loads[0]?.resolve([card('level-1', 'cat', { streak: 5 })]);
    await flush();
    expect(t.container.querySelector('.progress')).toBeNull();
    expect(t.container.innerHTML).toBe('');
  });
});

describe('ProgressSection — Reset progress', () => {
  async function playedSetup(confirm = true) {
    const store = await memoryWith([
      card('level-1', 'cat', { streak: 5, lastSeenAt: NOW - 1000 }),
      card('level-1', 'dog', { streak: 0, lastMissedAt: NOW - 1000, lastSeenAt: NOW - 1000 }),
      card('level-2', 'apple', { streak: 5 }),
    ]);
    const t = setup({ store, confirm });
    await flush();
    return { store, t };
  }

  it('shows the Reset button once progress has loaded', async () => {
    const { t } = await playedSetup();
    expect(resetBtn(t.container)?.textContent).toBe('Reset progress');
  });

  it('cancel changes nothing', async () => {
    const { store, t } = await playedSetup(false);
    resetBtn(t.container)?.click();
    await flush();
    expect(t.confirm).toHaveBeenCalledTimes(1);
    expect(t.confirm.mock.calls[0]?.[0]).toBe(resetConfirmText('Level 1'));
    expect(t.forgetPack).not.toHaveBeenCalled();
    expect(await store.loadPack('level-1')).toHaveLength(2);
    expect(rows(t.container)[0]).toBe('Mastered: 1 of 3');
  });

  it('confirm forgets the pack once, shows every word as "Not tried yet", and leaves other packs', async () => {
    const { store, t } = await playedSetup();
    resetBtn(t.container)?.click();
    await flush();
    expect(t.forgetPack).toHaveBeenCalledTimes(1);
    expect(t.forgetPack).toHaveBeenCalledWith('level-1');
    expect(await store.loadPack('level-1')).toEqual([]);
    expect(await store.loadPack('level-2')).toHaveLength(1);
    expect(status(t.container)).toBe(PROGRESS_MSG.resetDone);
    expect(rows(t.container)).toEqual([
      'Mastered: 0 of 3',
      'Learning: 0 of 3',
      'Still tricky: 0 of 3',
      'Not tried yet: 3 of 3',
    ]);
    expect(t.container.textContent).toContain('0 of 3 words');
    expect(optionTexts(t.container)).toHaveLength(3);
  });

  it('calls the store delete exactly once', async () => {
    const store = await memoryWith([card('level-1', 'cat')]);
    const spy = vi.spyOn(store, 'deletePack');
    const t = setup({ store });
    await flush();
    resetBtn(t.container)?.click();
    await flush();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('level-1');
  });

  it('focus stays on the Reset button', async () => {
    const { t } = await playedSetup();
    const btn = resetBtn(t.container);
    btn?.focus();
    expect(document.activeElement).toBe(btn);
    btn?.click();
    await flush();
    expect(document.activeElement).toBe(resetBtn(t.container));
  });

  it('a store that cannot save shows every word as "Not tried yet" with the kind message', async () => {
    const mem = await memoryWith([card('level-1', 'cat', { streak: 5 })]);
    const t = setup({
      store: { loadPack: (id) => mem.loadPack(id), deletePack: () => Promise.reject(new Error('x')) },
    });
    await flush();
    resetBtn(t.container)?.click();
    await flush();
    expect(status(t.container)).toBe(PROGRESS_MSG.resetNotSaved);
    expect(rows(t.container)[3]).toBe('Not tried yet: 3 of 3');
  });

  it('a store whose delete throws at once is handled the same way', async () => {
    const mem = await memoryWith([card('level-1', 'cat', { streak: 5 })]);
    const t = setup({
      store: {
        loadPack: (id) => mem.loadPack(id),
        deletePack: () => {
          throw new Error('x');
        },
      },
    });
    await flush();
    resetBtn(t.container)?.click();
    await flush();
    expect(status(t.container)).toBe(PROGRESS_MSG.resetNotSaved);
  });

  it('forgetPack that throws does not stop the store delete', async () => {
    const store = await memoryWith([card('level-1', 'cat', { streak: 5 })]);
    const t = setup({ store });
    t.forgetPack.mockImplementation(() => {
      throw new Error('x');
    });
    await flush();
    resetBtn(t.container)?.click();
    await flush();
    expect(await store.loadPack('level-1')).toEqual([]);
    expect(status(t.container)).toBe(PROGRESS_MSG.resetDone);
  });

  it('a second click while the reset runs does nothing', async () => {
    const h = heldStore();
    const t = setup({ store: h.store });
    h.loads[0]?.resolve([]);
    await flush();
    resetBtn(t.container)?.click();
    resetBtn(t.container)?.click();
    await flush();
    expect(t.confirm).toHaveBeenCalledTimes(1);
    expect(h.deletes).toHaveLength(1);
  });

  it('when the pack changes during a reset, its message is not shown for the other pack', async () => {
    const h = heldStore();
    const t = setup({ store: h.store });
    h.loads[0]?.resolve([]);
    await flush();
    resetBtn(t.container)?.click();
    await flush();
    choose(t.container, 'level-2');
    h.loads[1]?.resolve([]);
    await flush();
    h.deletes[0]?.resolve();
    await flush();
    expect(h.deletes[0]?.id).toBe('level-1');
    expect(status(t.container)).toBe('');
    expect(rows(t.container)[0]).toBe('Mastered: 0 of 2');
    expect(h.store.loadPack).toHaveBeenCalledTimes(2);
  });

  it('when the screen is left during a reset nothing changes afterwards', async () => {
    const h = heldStore();
    const t = setup({ store: h.store });
    h.loads[0]?.resolve([]);
    await flush();
    resetBtn(t.container)?.click();
    await flush();
    t.teardown();
    const before = t.container.innerHTML;
    h.deletes[0]?.resolve();
    await flush();
    expect(t.container.innerHTML).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// PV-P10: stale loads are discarded
// ---------------------------------------------------------------------------

describe('ProgressSection — PV-P10 stale loads', () => {
  type Op = 'A' | 'B' | 'resolveOldest' | 'resolveNewest' | 'rejectOldest' | 'fire' | 'teardown';
  const opArb = fc.constantFrom<Op>('A', 'B', 'resolveOldest', 'resolveNewest', 'rejectOldest', 'fire', 'teardown');

  it('the screen never shows a pack other than the chosen one; nothing changes after teardown', async () => {
    const A = pack('level-1', 'A', ['a1', 'a2', 'a3']);
    const B = pack('level-2', 'B', ['b1', 'b2']);
    const totalOf: Record<string, number> = { 'level-1': 3, 'level-2': 2 };

    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 25 }), async (ops) => {
        const h = heldStore();
        const t = setup({ store: h.store, packs: [A, B] });
        let chosen = 'level-1';
        let torn = false;
        let frozen: string | null = null;
        const root = t.container.querySelector('.progress');

        for (const op of ops) {
          const open = h.loads.filter((l) => !l.settled);
          if (op === 'A' || op === 'B') {
            if (!torn) {
              chosen = op === 'A' ? 'level-1' : 'level-2';
              choose(t.container, chosen);
            }
          } else if (op === 'resolveOldest') open[0]?.resolve([]);
          else if (op === 'resolveNewest') open[open.length - 1]?.resolve([]);
          else if (op === 'rejectOldest') open[0]?.reject();
          else if (op === 'fire') t.clock.fire();
          else if (op === 'teardown' && !torn) {
            t.teardown();
            torn = true;
            frozen = root?.innerHTML ?? null;
          }
          await flush();

          if (torn) {
            expect(root?.innerHTML ?? null).toBe(frozen);
          } else {
            for (const r of rows(t.container)) {
              expect(r.endsWith(`of ${totalOf[chosen]}`)).toBe(true);
            }
          }
        }
        t.teardown();
      }),
      { numRuns: 60 },
    );
  });
});

// ---------------------------------------------------------------------------
// PV-P11: text from storage is text
// ---------------------------------------------------------------------------

describe('ProgressSection — PV-P11 text from storage is text', () => {
  const hostile = [
    '<img src=x onerror=alert(1)>',
    '</select><script>alert(1)</script>',
    '"><svg onload=alert(1)>',
    'a'.repeat(40),
  ];

  it('titles and words are shown as text only', async () => {
    const textArb = fc.oneof(fc.constantFrom(...hostile), fc.string({ minLength: 1, maxLength: 40 }));
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 30 }),
        fc.uniqueArray(textArb, { minLength: 1, maxLength: 8 }),
        async (title, words) => {
          const evil = pack(CUSTOM_ID, title, words, 'custom');
          const cards = words.map((w, i) =>
            card(CUSTOM_ID, w, { streak: 0, lastMissedAt: NOW - (i + 1) * 1000 }),
          );
          const store = createMemoryCardStore();
          for (const c of cards) await store.saveCard(c);
          const t = setup({ store, packs: [L1, evil], last: CUSTOM_ID });
          await flush();

          expect(t.container.querySelectorAll('img, script, svg').length).toBe(0);
          const opts = optionTexts(t.container);
          expect(opts).toEqual([L1, evil].map(packLabel));
          const items = [...t.container.querySelectorAll('.progress__words li')].map((e) => e.textContent);
          expect(items).toEqual(words);
          t.teardown();
          t.container.remove();
        },
      ),
      { numRuns: 40 },
    );
  });
});
