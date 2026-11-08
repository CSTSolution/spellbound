/**
 * ProgressSection.ts — the "Progress" section of the grown-ups area.
 *
 * A parent picks a word pack and sees how practice is going on this device:
 * four counts, the tricky words, and how many words were practised this
 * week. Reset progress forgets the cards of one pack.
 *
 * The section only displays what `summarisePack` returns. It reads cards
 * from the one shared `CardStore`; the only write is Reset (a whole-pack
 * delete). Every async result is guarded by a token, so a late result for
 * an earlier pack, an earlier load or a screen that was left changes nothing.
 *
 * Pack titles and words come from storage and are written as plain text only
 * (SNAP-7.1). No network, no browser storage of its own.
 *
 * Refs: PV-1 to PV-7, PV-10; design section 5.
 */

import type { SrsCard, WordPack } from '../../../shared/types/index.js';
import type { Mastery } from '../../../shared/logic/mastery.js';
import { summarisePack, type PackSummary } from '../../../shared/logic/pack-summary.js';
import type { CardStore } from '../lib/card-store.js';
import type { Clock } from '../lib/clock.js';
import { packLabel } from '../lib/packs.js';
import { setText, textEl } from '../lib/dom-text.js';

export const PROGRESS_LOAD_TIMEOUT_MS = 2000;

export const PROGRESS_MSG = {
  title: 'Progress',
  stays: 'Progress stays on this device.',
  chooser: 'Word list',
  loading: 'Looking at progress…',
  unavailable: 'Progress is not available on this device right now.',
  noWords: 'This list has no words yet.',
  countsTitle: 'How it is going',
  practiseTitle: 'Words to practise',
  noTricky: 'No tricky words right now.',
  weekTitle: 'Practised this week',
  reset: 'Reset progress',
  resetDone: 'Progress was reset.',
  resetNotSaved: 'Reset for now, but this device could not save the change.',
} as const;

/** Words shown to the parent for each label, in row order (design 3.3). */
export const MASTERY_LABEL: Readonly<Record<Mastery, string>> = {
  mastered: 'Mastered',
  learning: 'Learning',
  tricky: 'Still tricky',
  new: 'Not tried yet',
};

const ROW_ORDER: readonly Mastery[] = ['mastered', 'learning', 'tricky', 'new'];

export function countText(label: string, n: number, total: number): string {
  return `${label}: ${n} of ${total}`;
}

export function moreText(n: number): string {
  return `and ${n} more`;
}

export function weekText(n: number, total: number): string {
  return `${n} of ${total} ${total === 1 ? 'word' : 'words'}`;
}

export function resetConfirmText(title: string): string {
  return `Start "${title}" again? The toy will forget which words were easy or hard in this list. Your list stays.`;
}

export type ProgressSectionDeps = {
  /** One store instance, shared with the practice engine. */
  cards: Pick<CardStore, 'loadPack' | 'deletePack'>;
  /** Built-in packs, then custom packs, as the toy's picker lists them. */
  listPacks: () => readonly WordPack[];
  /** Called when the custom packs change (add/delete). Returns an unsubscribe. */
  subscribePacks: (listener: () => void) => () => void;
  /** The pack the toy used last in this page load. */
  lastPackId: () => string;
  now: () => number;
  /** Timers only (the existing `Clock`): used for the load limit. */
  clock: Clock;
  /** Tell the practice engine to forget a pack. Never throws. */
  forgetPack: (packId: string) => void;
  confirm?: (message: string) => boolean;
  /** Default PROGRESS_LOAD_TIMEOUT_MS (2000). */
  loadTimeoutMs?: number;
};

function percent(n: number, total: number): string {
  if (total <= 0) return '0%';
  return `${Math.round((n / total) * 10000) / 100}%`;
}

export function mountProgressSection(container: HTMLElement, deps: ProgressSectionDeps): () => void {
  const confirmFn = deps.confirm ?? ((m: string) => window.confirm(m));
  const limitMs = deps.loadTimeoutMs ?? PROGRESS_LOAD_TIMEOUT_MS;

  let token = 0;
  let torn = false;
  let selectedId: string | null = null;
  let resetting = false;

  // ── Fixed structure ─────────────────────────────────────────────────────
  const root = document.createElement('section');
  root.className = 'progress';
  root.setAttribute('aria-labelledby', 'progress-title');

  const title = textEl('h2', 'panel-subtitle', PROGRESS_MSG.title);
  title.id = 'progress-title';
  const stays = textEl('p', 'panel-text', PROGRESS_MSG.stays);

  const label = textEl('label', 'field-label', PROGRESS_MSG.chooser);
  label.htmlFor = 'progress-pack';
  const select = document.createElement('select');
  select.id = 'progress-pack';
  select.className = 'pack-picker__select progress__select';

  const status = textEl('p', 'status-line', '');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const body = document.createElement('div');
  body.className = 'progress__body';

  // The Reset button is created once and re-used, so focus can stay on it (design 5.5).
  const resetBtn = textEl('button', 'big-btn progress__reset', PROGRESS_MSG.reset);
  resetBtn.type = 'button';

  root.append(title, stays, label, select, status, body);
  container.appendChild(root);

  // ── Helpers ─────────────────────────────────────────────────────────────
  function say(text: string): void {
    setText(status, text);
  }

  function setBusy(busy: boolean): void {
    resetting = busy;
    // Not `disabled`: a disabled button loses keyboard focus.
    if (busy) resetBtn.setAttribute('aria-disabled', 'true');
    else resetBtn.removeAttribute('aria-disabled');
  }

  function packs(): readonly WordPack[] {
    try {
      return deps.listPacks();
    } catch {
      return [];
    }
  }

  function packById(id: string): WordPack | undefined {
    return packs().find((p) => p.id === id);
  }

  function wordsOf(id: string): string[] {
    return packById(id)?.words.map((w) => w.word) ?? [];
  }

  function defaultId(): string | null {
    const list = packs();
    let last = '';
    try {
      last = deps.lastPackId();
    } catch {
      last = '';
    }
    if (list.some((p) => p.id === last)) return last;
    if (list.some((p) => p.id === 'level-1')) return 'level-1';
    return list[0]?.id ?? null;
  }

  function buildOptions(): void {
    const options = packs().map((p) => {
      const o = document.createElement('option');
      o.value = p.id;
      setText(o, packLabel(p));
      return o;
    });
    select.replaceChildren(...options);
    if (selectedId !== null) select.value = selectedId;
  }

  function renderSummary(summary: PackSummary): void {
    const hadFocus = document.activeElement === resetBtn;
    const parts: Node[] = [];

    if (summary.total === 0) {
      parts.push(textEl('p', 'panel-text', PROGRESS_MSG.noWords));
    } else {
      parts.push(textEl('h3', 'progress__heading', PROGRESS_MSG.countsTitle));
      const rows = document.createElement('ul');
      rows.className = 'progress__rows';
      for (const key of ROW_ORDER) {
        const n = summary.counts[key];
        const li = document.createElement('li');
        li.className = 'progress__row';
        const text = textEl('span', 'progress__label', countText(MASTERY_LABEL[key], n, summary.total));
        const bar = document.createElement('span');
        bar.className = 'progress__bar';
        bar.setAttribute('aria-hidden', 'true');
        const fill = document.createElement('span');
        fill.className = `progress__fill progress__fill--${key}`;
        fill.style.width = percent(n, summary.total);
        bar.appendChild(fill);
        li.append(text, bar);
        rows.appendChild(li);
      }
      parts.push(rows);

      parts.push(textEl('h3', 'progress__heading', PROGRESS_MSG.practiseTitle));
      if (summary.tricky.length === 0) {
        parts.push(textEl('p', 'panel-text', PROGRESS_MSG.noTricky));
      } else {
        const list = document.createElement('ul');
        list.className = 'progress__words';
        for (const w of summary.tricky) list.appendChild(textEl('li', '', w));
        if (summary.trickyMore > 0) list.appendChild(textEl('li', 'progress__more', moreText(summary.trickyMore)));
        parts.push(list);
      }

      parts.push(textEl('h3', 'progress__heading', PROGRESS_MSG.weekTitle));
      parts.push(textEl('p', 'panel-text', weekText(summary.practisedThisWeek, summary.total)));
    }

    parts.push(resetBtn);
    body.replaceChildren(...parts);
    if (hadFocus) resetBtn.focus();
  }

  function renderUnavailable(): void {
    body.replaceChildren();
    say(PROGRESS_MSG.unavailable);
  }

  // ── Loading ─────────────────────────────────────────────────────────────
  /** Read the cards of `id` (at most `limitMs`). Resolves `null` on any problem. */
  async function readCards(id: string): Promise<SrsCard[] | null> {
    let timer: unknown = null;
    try {
      const timeout = new Promise<null>((resolve) => {
        timer = deps.clock.setTimeout(() => resolve(null), limitMs);
      });
      let read: Promise<SrsCard[]>;
      try {
        read = deps.cards.loadPack(id);
      } catch {
        read = Promise.reject(new Error('load'));
      }
      const result = await Promise.race([read, timeout]);
      return Array.isArray(result) ? result : null;
    } catch {
      return null;
    } finally {
      if (timer !== null) deps.clock.clearTimeout(timer);
    }
  }

  /** Load a pack and show it, unless the token moved on while waiting (PV-6.6). */
  async function load(my: number, id: string, doneMessage: string): Promise<void> {
    const cards = await readCards(id);
    if (my !== token || torn) return;
    if (cards === null) {
      renderUnavailable();
      return;
    }
    try {
      renderSummary(summarisePack(wordsOf(id), cards, deps.now()));
      say(doneMessage);
    } catch {
      renderUnavailable();
    }
  }

  function show(id: string | null): void {
    token += 1;
    const my = token;
    setBusy(false);
    selectedId = id;
    body.replaceChildren();
    if (id === null) {
      say(PROGRESS_MSG.unavailable);
      return;
    }
    select.value = id;
    say(PROGRESS_MSG.loading);
    void load(my, id, '');
  }

  // ── Reset ───────────────────────────────────────────────────────────────
  async function reset(): Promise<void> {
    if (resetting || selectedId === null || torn) return;
    const id = selectedId;
    const pack = packById(id);
    if (pack === undefined) return;
    if (!confirmFn(resetConfirmText(pack.title))) return;

    token += 1; // also drops a load that is still running
    const my = token;
    setBusy(true);

    try {
      deps.forgetPack(id);
    } catch {
      // The store delete below still runs.
    }

    let saved = true;
    try {
      await deps.cards.deletePack(id);
    } catch {
      saved = false;
    }
    if (my !== token || torn) return;

    setBusy(false);
    if (saved) {
      say(PROGRESS_MSG.loading);
      await load(my, id, PROGRESS_MSG.resetDone);
    } else {
      renderSummary(summarisePack(wordsOf(id), [], deps.now()));
      say(PROGRESS_MSG.resetNotSaved);
    }
  }

  resetBtn.addEventListener('click', () => {
    void reset();
  });

  select.addEventListener('change', () => {
    show(select.value);
  });

  // ── Custom packs added or deleted ───────────────────────────────────────
  const unsubscribe = deps.subscribePacks(() => {
    if (torn) return;
    const keep = selectedId !== null && packById(selectedId) !== undefined;
    if (keep) {
      buildOptions();
      return;
    }
    const next = defaultId();
    selectedId = next;
    buildOptions();
    show(next);
  });

  // ── Start ───────────────────────────────────────────────────────────────
  selectedId = defaultId();
  buildOptions();
  show(selectedId);

  return () => {
    torn = true;
    token += 1;
    try {
      unsubscribe();
    } catch {
      // nothing to do
    }
    root.remove();
  };
}
