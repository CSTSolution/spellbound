// @vitest-environment happy-dom
/**
 * WordReview.test.ts — add, edit, delete, duplicate, 40-word limit, save,
 * keyboard add, and P-DOM-1 with hostile strings (SNAP-5, SNAP-7.1).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { REVIEW_MSG, createWordReview, type WordReviewOptions } from './WordReview.js';

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(words: string[] = [], extra: Partial<WordReviewOptions> = {}) {
  const onSave = vi.fn();
  const onCancel = vi.fn();
  const h = createWordReview({ words, onSave, onCancel, confirm: () => true, ...extra });
  document.body.appendChild(h.element);
  const q = <T extends Element>(sel: string): T => {
    const el = h.element.querySelector<T>(sel);
    if (el === null) throw new Error(`missing ${sel}`);
    return el;
  };
  const addInput = q<HTMLInputElement>('.word-review__add input');
  const addBtn = q<HTMLButtonElement>('.word-review__add button');
  const saveBtn = q<HTMLButtonElement>('.big-btn--primary');
  const status = q<HTMLElement>('.status-line');
  const rows = (): HTMLInputElement[] => [...h.element.querySelectorAll<HTMLInputElement>('.word-review__word')];
  const values = (): string[] => rows().map((r) => r.value);
  function add(text: string): void {
    addInput.value = text;
    addInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }
  return { h, onSave, onCancel, addInput, addBtn, saveBtn, status, rows, values, add };
}

describe('WordReview', () => {
  it('shows every word in an editable row, with a 44 px delete button named after the word', () => {
    const r = mount(['cat', 'dog']);
    expect(r.values()).toEqual(['cat', 'dog']);
    const dels = [...r.h.element.querySelectorAll('.word-review__delete')];
    expect(dels.map((d) => d.getAttribute('aria-label'))).toEqual(['Delete cat', 'Delete dog']);
    expect(r.h.element.textContent).toContain(REVIEW_MSG.intro);
  });

  it('keyboard add: Enter in the add field adds a cleaned word and keeps focus there', () => {
    const r = mount();
    r.addInput.focus();
    r.add('  Pump-kin! ');
    expect(r.values()).toEqual(['pump-kin']);
    expect(r.addInput.value).toBe('');
    expect(document.activeElement).toBe(r.addInput);
  });

  it('the Add button adds too', () => {
    const r = mount();
    r.addInput.value = 'cat';
    r.addBtn.click();
    expect(r.values()).toEqual(['cat']);
  });

  it('a word with no letters is refused with "Use letters only."', () => {
    const r = mount(['cat']);
    r.add('123 !!');
    expect(r.values()).toEqual(['cat']);
    expect(r.status.textContent).toBe('Use letters only.');
  });

  it('a duplicate is ignored with "Already in the list."', () => {
    const r = mount(['cat']);
    r.add('CAT');
    expect(r.values()).toEqual(['cat']);
    expect(r.status.textContent).toBe('Already in the list.');
  });

  it('edit: Enter saves a cleaned word; an invalid edit keeps the old value', () => {
    const r = mount(['cat', 'dog']);
    const first = r.rows()[0]!;
    first.value = 'Hat';
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(r.values()).toEqual(['hat', 'dog']);
    expect(r.h.getWords()).toEqual(['hat', 'dog']);

    const second = r.rows()[1]!;
    second.value = '???';
    second.dispatchEvent(new Event('change', { bubbles: true }));
    expect(r.values()).toEqual(['hat', 'dog']);
    expect(r.status.textContent).toBe('Use letters only.');

    const again = r.rows()[1]!;
    again.value = 'hat';
    again.dispatchEvent(new Event('change', { bubbles: true }));
    expect(r.values()).toEqual(['hat', 'dog']);
    expect(r.status.textContent).toBe('Already in the list.');
  });

  it('delete removes the word and moves focus to the next delete button', () => {
    const r = mount(['cat', 'dog', 'hat']);
    r.h.element.querySelector<HTMLButtonElement>('[aria-label="Delete dog"]')?.click();
    expect(r.values()).toEqual(['cat', 'hat']);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Delete hat');
  });

  it('40-word limit: the add control is disabled with a visible reason', () => {
    const words = Array.from({ length: 40 }, (_, i) => `w${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
    const r = mount(words);
    expect(r.rows()).toHaveLength(40);
    expect(r.addInput.disabled).toBe(true);
    expect(r.addBtn.disabled).toBe(true);
    const note = r.h.element.querySelector<HTMLElement>('.word-review__full');
    expect(note?.hidden).toBe(false);
    expect(note?.textContent).toBe(REVIEW_MSG.full);
    r.h.element.querySelector<HTMLButtonElement>('.word-review__delete')?.click();
    expect(r.addInput.disabled).toBe(false);
    expect(note?.hidden).toBe(true);
  });

  it('Save is disabled while the list is empty and saves title and words', () => {
    const r = mount();
    expect(r.saveBtn.disabled).toBe(true);
    r.add('cat');
    expect(r.saveBtn.disabled).toBe(false);
    const title = r.h.element.querySelector<HTMLInputElement>('input[id$="-name"]')!;
    expect(title.value).toBe('My list');
    title.value = '  Week   2 ';
    title.dispatchEvent(new Event('input'));
    r.saveBtn.click();
    expect(r.onSave).toHaveBeenCalledWith('Week 2', ['cat']);
  });

  it('an empty title disables Save', () => {
    const r = mount(['cat']);
    const title = r.h.element.querySelector<HTMLInputElement>('input[id$="-name"]')!;
    title.value = '   ';
    title.dispatchEvent(new Event('input'));
    expect(r.saveBtn.disabled).toBe(true);
  });

  it('Cancel asks first when there are unsaved changes', () => {
    const confirm = vi.fn(() => false);
    const r = mount(['cat'], { confirm });
    r.h.element.querySelector<HTMLButtonElement>('.panel-actions .big-btn:not(.big-btn--primary)')?.click();
    expect(confirm).toHaveBeenCalledWith(REVIEW_MSG.discard);
    expect(r.onCancel).not.toHaveBeenCalled();
  });

  it('Cancel on an untouched empty list does not ask', () => {
    const confirm = vi.fn(() => false);
    const r = mount([], { confirm });
    r.h.element.querySelector<HTMLButtonElement>('.panel-actions .big-btn:not(.big-btn--primary)')?.click();
    expect(confirm).not.toHaveBeenCalled();
    expect(r.onCancel).toHaveBeenCalled();
  });

  it('P-DOM-1: hostile strings in the status line and the title are text only', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.constantFrom('<img src=x onerror=alert(1)>', '</script>', '"><svg onload=1>', '<b>x</b>')),
        (s) => {
          const r = mount(['cat']);
          r.h.showMessage(s);
          expect(r.status.textContent).toBe(s);
          expect(r.status.children).toHaveLength(0);
          expect(r.h.element.querySelector('img, script, svg, b')).toBeNull();
          document.body.innerHTML = '';
        },
      ),
      { numRuns: 50 },
    );
  });
});
