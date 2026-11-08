// @vitest-environment happy-dom
/**
 * Tests for ParentScreen with the Progress section (PV-1.1, PV-6.5, PV-9.6).
 * Fake stores and a fake clock; no network, no real timers.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PARENT_MSG, mountParentScreen, type ParentScreenDeps } from './ParentScreen.js';
import { PROGRESS_MSG, type ProgressSectionDeps } from './ProgressSection.js';
import type { CustomPackStore } from '../lib/custom-packs.js';
import type { SrsCard, WordPack } from '../../../shared/types/index.js';

const NOW = 1_700_000_000_000;

const L1: WordPack = {
  id: 'level-1',
  title: 'Level 1',
  ageRange: { min: 6, max: 7 },
  words: [{ word: 'cat' }, { word: 'dog' }],
  kind: 'built-in',
};
const MINE: WordPack = {
  id: 'custom-aaaaaaaaaaaa',
  title: 'My list',
  ageRange: { min: 6, max: 10 },
  words: [{ word: 'zed' }],
  kind: 'custom',
};

async function flush(): Promise<void> {
  for (let i = 0; i < 25; i++) await Promise.resolve();
}

function fakePackStore(initial: WordPack[]) {
  let packs = [...initial];
  const listeners = new Set<() => void>();
  const remove = vi.fn((id: string) => {
    packs = packs.filter((p) => p.id !== id);
    listeners.forEach((l) => l());
    return true;
  });
  const store: CustomPackStore = {
    list: () => [...packs],
    save: () => 'saved',
    remove,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return { store, remove };
}

type Load = { resolve(cards: SrsCard[]): void };

function setup(over: { progress?: Partial<ProgressSectionDeps>; packs?: WordPack[]; pass?: boolean } = {}) {
  const loads: Load[] = [];
  const loadPack = vi.fn(
    () =>
      new Promise<SrsCard[]>((resolve) => {
        loads.push({ resolve });
      }),
  );
  const progress: ProgressSectionDeps = {
    cards: { loadPack, deletePack: () => Promise.resolve() },
    listPacks: () => [L1],
    subscribePacks: () => () => undefined,
    lastPackId: () => 'level-1',
    now: () => NOW,
    clock: { setTimeout: () => 0, clearTimeout: () => undefined },
    forgetPack: () => undefined,
    confirm: () => true,
    ...over.progress,
  };
  const fake = fakePackStore(over.packs ?? [MINE]);
  const packs = { remove: fake.remove };
  const exits: Array<() => void> = [];
  const mountSnap = vi.fn((container: HTMLElement, onExit: () => void) => {
    container.appendChild(document.createTextNode('SNAP'));
    exits.push(onExit);
    return () => undefined;
  });
  const onBack = vi.fn();
  const confirm = vi.fn(() => true);
  const deps: ParentScreenDeps = { packs: fake.store, mountSnap, progress, onBack, confirm, reducedMotion: () => false };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const teardown = mountParentScreen(container, deps);
  if (over.pass !== false) passGate(container);
  return { container, teardown, loads, loadPack, packs, mountSnap, onBack, confirm, exits, deps };
}

function startHold(c: HTMLElement): void {
  const hold = c.querySelector<HTMLButtonElement>('.parent-gate__hold');
  if (hold === null) throw new Error('no gate');
  hold.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
}

function passGate(c: HTMLElement): void {
  startHold(c);
  vi.advanceTimersByTime(2000);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function buttonByText(c: HTMLElement, text: string): HTMLButtonElement {
  const b = [...c.querySelectorAll('button')].find((x) => x.textContent?.includes(text));
  if (b === undefined) throw new Error(`no button ${text}`);
  return b;
}

describe('ParentScreen — gate for the whole area (grown-ups-gate)', () => {
  it('shows only the gate on entry: no Progress, Your lists or Snap a list, and no progress load', async () => {
    const t = setup({ pass: false });
    await flush();
    expect(t.container.querySelector('.parent-gate')).not.toBeNull();
    expect(t.container.querySelector('.progress')).toBeNull();
    expect(t.container.querySelector('.pack-list')).toBeNull();
    expect(t.container.textContent).not.toContain(PROGRESS_MSG.title);
    expect(t.container.textContent).not.toContain(PARENT_MSG.listsTitle);
    expect(t.container.textContent).not.toContain('Snap a list');
    expect(t.container.textContent).not.toContain('Delete');
    expect(t.loadPack).not.toHaveBeenCalled();
    expect(t.mountSnap).not.toHaveBeenCalled();
  });

  it('a released early hold does not pass', async () => {
    const t = setup({ pass: false });
    startHold(t.container);
    vi.advanceTimersByTime(1500);
    t.container
      .querySelector('.parent-gate__hold')
      ?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    vi.advanceTimersByTime(1000);
    expect(t.container.querySelector('.parent-gate')).not.toBeNull();
    expect(t.loadPack).not.toHaveBeenCalled();
  });

  it('passing shows Progress, Your lists and Snap a list, and loads progress', async () => {
    const t = setup({ pass: false });
    passGate(t.container);
    await flush();
    expect(t.container.querySelector('.parent-gate')).toBeNull();
    expect(t.container.textContent).toContain(PROGRESS_MSG.title);
    expect(t.container.textContent).toContain(PARENT_MSG.listsTitle);
    expect(buttonByText(t.container, 'Snap a list')).toBeDefined();
    expect(t.loadPack).toHaveBeenCalledTimes(1);
  });

  it('Snap a list after passing opens capture directly: no second gate', () => {
    const t = setup({ pass: false });
    passGate(t.container);
    buttonByText(t.container, 'Snap a list').click();
    expect(t.mountSnap).toHaveBeenCalledTimes(1);
    expect(t.container.querySelector('.parent-gate')).toBeNull();
    t.exits[0]?.();
    expect(t.container.querySelector('.parent-gate')).toBeNull();
    expect(t.container.textContent).toContain(PARENT_MSG.title);
  });

  it('Back to the toy on the gate returns to the toy', () => {
    const t = setup({ pass: false });
    buttonByText(t.container, 'Back to the toy').click();
    expect(t.onBack).toHaveBeenCalledTimes(1);
  });

  it('leave and re-enter asks again', () => {
    const t = setup({ pass: false });
    passGate(t.container);
    t.teardown();
    const again = document.createElement('div');
    document.body.appendChild(again);
    const teardown2 = mountParentScreen(again, t.deps);
    expect(again.querySelector('.parent-gate')).not.toBeNull();
    expect(again.textContent).not.toContain(PARENT_MSG.listsTitle);
    teardown2();
  });

  it('destroying during the gate (hold in progress) leaves no timers', () => {
    const t = setup({ pass: false });
    startHold(t.container);
    vi.advanceTimersByTime(700);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    t.teardown();
    expect(vi.getTimerCount()).toBe(0);
    expect(t.container.querySelector('.parent-panel')).toBeNull();
  });
});

describe('ParentScreen — Progress section', () => {
  it('shows the Progress section between the actions and the lists', () => {
    const t = setup();
    const headings = [...t.container.querySelectorAll('h1, h2')].map((h) => h.textContent);
    expect(headings).toEqual([PARENT_MSG.title, PROGRESS_MSG.title, PARENT_MSG.listsTitle]);
  });

  it('a section whose load never answers does not stop Snap a list, Delete or Back', async () => {
    const t = setup();
    await flush();
    expect(t.loadPack).toHaveBeenCalledTimes(1);

    buttonByText(t.container, 'Delete').click();
    expect(t.packs.remove).toHaveBeenCalledWith(MINE.id);
    expect(t.confirm).toHaveBeenCalledTimes(1);

    buttonByText(t.container, 'Back to the toy').click();
    expect(t.onBack).toHaveBeenCalledTimes(1);

    buttonByText(t.container, 'Snap a list').click();
    expect(t.mountSnap).toHaveBeenCalledTimes(1);
  });

  it('a section that cannot be built shows the message and the rest still works', () => {
    const t = setup({
      progress: {
        subscribePacks: () => {
          throw new Error('x');
        },
      },
    });
    expect(t.container.textContent).toContain(PROGRESS_MSG.unavailable);
    expect(t.container.textContent).toContain(PARENT_MSG.listsTitle);
    buttonByText(t.container, 'Snap a list').click();
    expect(t.mountSnap).toHaveBeenCalledTimes(1);
  });

  it('after Snap a list and back, the section loads again', async () => {
    const t = setup();
    await flush();
    buttonByText(t.container, 'Snap a list').click();
    expect(t.container.querySelector('.progress')).toBeNull();
    t.exits[0]?.();
    await flush();
    expect(t.container.querySelector('.progress')).not.toBeNull();
    expect(t.loadPack).toHaveBeenCalledTimes(2);
  });

  it('the Progress section is gone while Snap a list is open', () => {
    const t = setup();
    buttonByText(t.container, 'Snap a list').click();
    expect(t.container.textContent).toBe('SNAP');
  });

  it('leaving the area tears the section down, and a late load changes nothing', async () => {
    const t = setup();
    await flush();
    const shell = t.container.querySelector('.parent-panel');
    t.teardown();
    expect(t.container.querySelector('.parent-panel')).toBeNull();
    const before = shell?.innerHTML ?? '';
    t.loads[0]?.resolve([]);
    await flush();
    expect(shell?.innerHTML ?? '').toBe(before);
  });

  it('keeps Delete with confirmation: cancel keeps the list', () => {
    const t = setup();
    t.confirm.mockReturnValueOnce(false);
    buttonByText(t.container, 'Delete').click();
    expect(t.packs.remove).not.toHaveBeenCalled();
  });
});
