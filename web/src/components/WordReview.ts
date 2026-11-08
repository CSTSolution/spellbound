/**
 * WordReview.ts — the parent checks and edits the word list before saving.
 *
 * Editable rows (edit with Enter or on leaving the field), a delete button
 * per row (44 px, aria-label names the word), an add field (Enter adds),
 * a title field (1..30 characters, default "My list"), Save (disabled while
 * the list is empty) and Cancel (asks first if there are unsaved changes).
 *
 * All list rules come from `shared/logic/review-list.ts`. Every word, title
 * and message is written with `setText` or as a form `value`, never as
 * HTML (SNAP-7.1).
 *
 * Refs: SNAP-5.1 to SNAP-5.8, SNAP-7.1. Tests: WordReview.test.ts.
 */

import { addWord, editWord, removeWord, type ReviewStatus } from '../../../shared/logic/review-list.js';
import { MAX_WORDS } from '../../../shared/logic/word-list.js';
import { DEFAULT_TITLE, MAX_TITLE, normaliseTitle } from '../lib/custom-packs.js';
import { setText, textEl } from '../lib/dom-text.js';

export type WordReviewOptions = {
  words: readonly string[];
  onSave: (title: string, words: string[]) => void;
  onCancel: () => void;
  /** Ask the parent to confirm; injected for tests (default `window.confirm`). */
  confirm?: (message: string) => boolean;
};

export type WordReviewHandle = {
  element: HTMLElement;
  getWords: () => string[];
  /** Show a fixed message on the review status line (e.g. the pack limit). */
  showMessage: (text: string) => void;
};

export const REVIEW_MSG = {
  empty: 'Use letters only.',
  duplicate: 'Already in the list.',
  full: `The list is full (${MAX_WORDS} words). Delete a word to add another.`,
  title: `Give the list a name (1 to ${MAX_TITLE} letters).`,
  intro: 'Check the words. Delete any word that is not a spelling word, for example a name.',
  noWords: 'No words yet. Add a word below.',
  discard: 'Throw away this list?',
} as const;

function messageFor(status: ReviewStatus): string {
  switch (status) {
    case 'empty':
      return REVIEW_MSG.empty;
    case 'duplicate':
      return REVIEW_MSG.duplicate;
    case 'full':
      return REVIEW_MSG.full;
    default:
      return '';
  }
}

let idCounter = 0;

export function createWordReview(opts: WordReviewOptions): WordReviewHandle {
  const confirmFn = opts.confirm ?? ((m: string) => window.confirm(m));
  const uid = `wr${(idCounter += 1)}`;

  let words: string[] = [];
  for (const w of opts.words) words = addWord(words, w).list;
  // A list from the photo is unsaved work, so Cancel asks first (SNAP-5.6).
  let dirty = words.length > 0;

  const root = document.createElement('section');
  root.className = 'word-review';
  root.setAttribute('aria-labelledby', `${uid}-title`);

  const heading = textEl('h2', 'panel-title', 'Check the words');
  heading.id = `${uid}-title`;
  const intro = textEl('p', 'panel-text', REVIEW_MSG.intro);

  // ── Title field ────────────────────────────────────────────────────────
  const titleLabel = textEl('label', 'field-label', 'List name');
  titleLabel.htmlFor = `${uid}-name`;
  const titleInput = document.createElement('input');
  titleInput.id = `${uid}-name`;
  titleInput.className = 'text-input';
  titleInput.type = 'text';
  titleInput.maxLength = MAX_TITLE;
  titleInput.autocomplete = 'off';
  titleInput.value = DEFAULT_TITLE;

  // ── Rows ───────────────────────────────────────────────────────────────
  const countLine = textEl('p', 'panel-text word-review__count', '');
  const list = document.createElement('ul');
  list.className = 'word-review__list';
  list.setAttribute('aria-label', 'Words');

  // ── Add field ──────────────────────────────────────────────────────────
  const addLabel = textEl('label', 'field-label', 'Add a word');
  addLabel.htmlFor = `${uid}-add`;
  const addRow = document.createElement('div');
  addRow.className = 'word-review__add';
  const addInput = document.createElement('input');
  addInput.id = `${uid}-add`;
  addInput.className = 'text-input';
  addInput.type = 'text';
  addInput.autocomplete = 'off';
  addInput.autocapitalize = 'none';
  addInput.spellcheck = false;
  addInput.maxLength = 40;
  const addBtn = textEl('button', 'big-btn', 'Add');
  addBtn.type = 'button';
  addRow.append(addInput, addBtn);
  const fullNote = textEl('p', 'panel-text word-review__full', REVIEW_MSG.full);
  fullNote.id = `${uid}-full`;

  // ── Status line and actions ────────────────────────────────────────────
  const status = textEl('p', 'status-line', '');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  const actions = document.createElement('div');
  actions.className = 'panel-actions';
  const saveBtn = textEl('button', 'big-btn big-btn--primary', 'Save list');
  saveBtn.type = 'button';
  const cancelBtn = textEl('button', 'big-btn', 'Cancel');
  cancelBtn.type = 'button';
  actions.append(saveBtn, cancelBtn);

  root.append(heading, intro, titleLabel, titleInput, countLine, list, addLabel, addRow, fullNote, status, actions);

  function say(text: string): void {
    setText(status, text);
  }

  function buildRow(word: string, index: number): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'word-review__row';

    const input = document.createElement('input');
    input.className = 'text-input word-review__word';
    input.type = 'text';
    input.autocomplete = 'off';
    input.autocapitalize = 'none';
    input.spellcheck = false;
    input.maxLength = 40;
    input.value = word;
    input.setAttribute('aria-label', `Word ${index + 1}`);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn word-review__delete';
    del.setAttribute('aria-label', `Delete ${word}`);
    const icon = textEl('span', '', '✕');
    icon.setAttribute('aria-hidden', 'true');
    del.appendChild(icon);

    function commit(): void {
      if (input.value === words[index]) return;
      const r = editWord(words, index, input.value);
      if (r.status !== 'ok') {
        input.value = words[index] ?? '';
        say(messageFor(r.status));
        return;
      }
      words = r.list;
      dirty = true;
      say('');
      render(index, 'word');
    }

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        input.value = words[index] ?? '';
      }
    });
    input.addEventListener('change', commit);

    del.addEventListener('click', () => {
      const r = removeWord(words, index);
      if (r.status !== 'ok') return;
      words = r.list;
      dirty = true;
      say('');
      render(Math.min(index, words.length - 1), 'delete');
    });

    li.append(input, del);
    return li;
  }

  /** Re-render rows; optionally move focus to a row's word or delete button. */
  function render(focusIndex?: number, focusPart?: 'word' | 'delete'): void {
    list.replaceChildren(...words.map((w, i) => buildRow(w, i)));
    if (words.length === 0) {
      setText(countLine, REVIEW_MSG.noWords);
    } else {
      setText(countLine, words.length === 1 ? '1 word' : `${words.length} words`);
    }

    const full = words.length >= MAX_WORDS;
    addInput.disabled = full;
    addBtn.disabled = full;
    fullNote.hidden = !full;
    if (full) addInput.setAttribute('aria-describedby', fullNote.id);
    else addInput.removeAttribute('aria-describedby');

    updateSave();

    if (focusIndex !== undefined) {
      if (focusIndex < 0 || words.length === 0) {
        (full ? saveBtn : addInput).focus();
      } else {
        const row = list.children[focusIndex];
        const target = row?.querySelector<HTMLElement>(focusPart === 'delete' ? '.word-review__delete' : '.word-review__word');
        target?.focus();
      }
    }
  }

  function updateSave(): void {
    saveBtn.disabled = words.length === 0 || normaliseTitle(titleInput.value) === null;
  }

  function doAdd(): void {
    const r = addWord(words, addInput.value);
    if (r.status !== 'ok') {
      say(messageFor(r.status));
      return;
    }
    words = r.list;
    dirty = true;
    addInput.value = '';
    say('');
    render();
    if (!addInput.disabled) addInput.focus();
    else saveBtn.focus();
  }

  addInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doAdd();
    }
  });
  addBtn.addEventListener('click', doAdd);

  titleInput.addEventListener('input', () => {
    dirty = true;
    updateSave();
  });

  saveBtn.addEventListener('click', () => {
    const title = normaliseTitle(titleInput.value);
    if (title === null) {
      say(REVIEW_MSG.title);
      return;
    }
    if (words.length === 0) return;
    opts.onSave(title, [...words]);
  });

  cancelBtn.addEventListener('click', () => {
    if (dirty && !confirmFn(REVIEW_MSG.discard)) return;
    opts.onCancel();
  });

  render();

  return {
    element: root,
    getWords: () => [...words],
    showMessage: say,
  };
}
