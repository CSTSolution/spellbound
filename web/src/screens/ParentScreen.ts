/**
 * ParentScreen.ts — the grown-ups area.
 *
 * Holds the "Snap a list" entry (it is not on the toy screen, SNAP-1.1),
 * the list of saved custom packs with Delete (after a confirmation,
 * SNAP-6.9), and "Back to the toy". The parent gate is shown once on entry,
 * before any other content is created (SNAP-1.2, bugfix grown-ups-gate).
 * "Snap a list" then mounts SnapListScreen in place with no second gate;
 * leaving the parent area tears everything down, so the gate resets
 * (SNAP-1.7).
 *
 * The Progress section (parent-view) sits between the actions and the lists.
 *
 * Pack titles come from storage and are written with setText only (SNAP-7.1).
 *
 * Refs: SNAP-1.1, SNAP-1.2, SNAP-1.7, SNAP-6.9; design 4.4.
 */

import type { CustomPackStore } from '../lib/custom-packs.js';
import { setText, textEl } from '../lib/dom-text.js';
import { createParentGate, type ParentGateHandle } from '../components/ParentGate.js';
import { PROGRESS_MSG, mountProgressSection, type ProgressSectionDeps } from './ProgressSection.js';

export type ParentScreenDeps = {
  packs: CustomPackStore;
  /** Mount Snap a list into `container`; call `onExit` to come back. Returns a teardown. */
  mountSnap: (container: HTMLElement, onExit: () => void) => () => void;
  /** Dependencies of the Progress section (parent-view). */
  progress: ProgressSectionDeps;
  onBack: () => void;
  /** Used by the parent gate bar (reduced motion). */
  reducedMotion: () => boolean;
  /** Injected for tests; defaults are Date.now and Math.random. */
  now?: () => number;
  random?: () => number;
  confirm?: (message: string) => boolean;
};

export const PARENT_MSG = {
  title: 'Grown-ups area',
  intro: "Make a word list from your child's school spelling list.",
  listsTitle: 'Your lists',
  none: 'No lists yet.',
  deleteNotSaved: 'Deleted for now, but this device could not save the change.',
} as const;

export function mountParentScreen(container: HTMLElement, deps: ParentScreenDeps): () => void {
  const confirmFn = deps.confirm ?? ((m: string) => window.confirm(m));

  const shell = document.createElement('div');
  shell.className = 'toy-shell parent-panel';
  const card = document.createElement('div');
  card.className = 'panel-card';
  shell.appendChild(card);
  container.appendChild(shell);

  let snapTeardown: (() => void) | null = null;
  let unsubPacks: (() => void) | null = null;
  let progressTeardown: (() => void) | null = null;
  let gate: ParentGateHandle | null = null;

  function closeGate(): void {
    gate?.destroy();
    gate = null;
  }

  /** The gate is the first and only thing created on entry (SNAP-1.2). */
  function showGate(): void {
    const handle = createParentGate({
      onPass: () => showHome(),
      reducedMotion: deps.reducedMotion,
      ...(deps.random !== undefined ? { rng: deps.random } : {}),
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    });
    const back = textEl('button', 'big-btn', 'Back to the toy');
    back.type = 'button';
    back.addEventListener('click', () => deps.onBack());
    const actions = document.createElement('div');
    actions.className = 'panel-actions';
    actions.append(back);
    card.replaceChildren(handle.element, actions);
    gate = handle;
  }

  function closeSnap(): void {
    snapTeardown?.();
    snapTeardown = null;
  }

  function closeProgress(): void {
    try {
      progressTeardown?.();
    } catch {
      // Leaving the area must always work.
    }
    progressTeardown = null;
  }

  function showHome(): void {
    closeGate();
    closeSnap();
    closeProgress();
    unsubPacks?.();

    const heading = textEl('h1', 'panel-title', PARENT_MSG.title);
    heading.tabIndex = -1;
    const intro = textEl('p', 'panel-text', PARENT_MSG.intro);

    const snapBtn = document.createElement('button');
    snapBtn.type = 'button';
    snapBtn.className = 'big-btn big-btn--primary';
    const icon = textEl('span', 'btn-icon', '📷');
    icon.setAttribute('aria-hidden', 'true');
    snapBtn.append(icon, textEl('span', '', 'Snap a list'));
    snapBtn.addEventListener('click', showSnap);

    const listsTitle = textEl('h2', 'panel-subtitle', PARENT_MSG.listsTitle);
    const list = document.createElement('ul');
    list.className = 'pack-list';
    const status = textEl('p', 'status-line', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    const back = textEl('button', 'big-btn', 'Back to the toy');
    back.type = 'button';
    back.addEventListener('click', () => deps.onBack());

    const actions = document.createElement('div');
    actions.className = 'panel-actions';
    actions.append(snapBtn, back);

    function renderList(): void {
      const packs = deps.packs.list();
      if (packs.length === 0) {
        list.replaceChildren(textEl('li', 'pack-list__empty', PARENT_MSG.none));
        return;
      }
      list.replaceChildren(
        ...packs.map((p) => {
          const li = document.createElement('li');
          li.className = 'pack-list__row';
          const name = textEl('span', 'pack-list__name', p.title);
          const count = textEl('span', 'pack-list__count', p.words.length === 1 ? '1 word' : `${p.words.length} words`);
          const del = textEl('button', 'big-btn pack-list__delete', 'Delete');
          del.type = 'button';
          del.setAttribute('aria-label', `Delete the list ${p.title}`);
          del.addEventListener('click', () => {
            if (!confirmFn(`Delete the list "${p.title}"?`)) return;
            const ok = deps.packs.remove(p.id);
            setText(status, ok ? '' : PARENT_MSG.deleteNotSaved);
            heading.focus();
          });
          li.append(name, count, del);
          return li;
        }),
      );
    }

    renderList();
    unsubPacks = deps.packs.subscribe(renderList);

    // The Progress section sits between the actions and the lists. If it cannot
    // be built, the rest of the area still works (PV-6.5).
    const progressHost = document.createElement('div');
    try {
      progressTeardown = mountProgressSection(progressHost, deps.progress);
    } catch {
      progressTeardown = null;
      progressHost.replaceChildren(textEl('p', 'panel-text', PROGRESS_MSG.unavailable));
    }

    card.replaceChildren(heading, intro, actions, progressHost, listsTitle, list, status);
    heading.focus();
  }

  function showSnap(): void {
    unsubPacks?.();
    unsubPacks = null;
    closeProgress();
    card.replaceChildren();
    snapTeardown = deps.mountSnap(card, showHome);
  }

  showGate();

  return () => {
    closeGate();
    closeSnap();
    closeProgress();
    unsubPacks?.();
    shell.remove();
  };
}
