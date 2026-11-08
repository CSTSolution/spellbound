// @vitest-environment happy-dom
/**
 * PackPicker.test.ts — phone-fit hides the "Word pack" label on phones by
 * clipping it (it is not removed), so the label must stay bound to the select
 * for screen readers (FIT-2.2).
 */
import { describe, expect, it, vi } from 'vitest';
import { createPackPicker } from './PackPicker.js';
import type { WordPack } from '../../../shared/types/index.js';

const PACKS: WordPack[] = [
  { id: 'a', title: 'Level A', ageRange: { min: 6, max: 7 }, words: [{ word: 'cat' }] },
  { id: 'b', title: 'Level B', ageRange: { min: 8, max: 10 }, words: [{ word: 'dog' }] },
];

describe('createPackPicker — label and select', () => {
  it('has a label with the text "Word pack" bound to the select by for/id', () => {
    const el = createPackPicker({ packs: PACKS, selectedId: 'a', onChange: () => undefined });
    const label = el.querySelector<HTMLLabelElement>('label.pack-picker__label');
    const select = el.querySelector<HTMLSelectElement>('select.pack-picker__select');
    expect(label?.textContent).toBe('Word pack');
    expect(select).not.toBeNull();
    expect(label?.htmlFor).toBe(select?.id);
    expect(select?.id).not.toBe('');
  });

  it('keeps the label a real element (not hidden by the hidden attribute)', () => {
    const el = createPackPicker({ packs: PACKS, selectedId: 'a', onChange: () => undefined });
    const label = el.querySelector<HTMLLabelElement>('label.pack-picker__label');
    expect(label?.hidden).toBe(false);
    expect(label?.hasAttribute('aria-hidden')).toBe(false);
  });

  it('selects the given pack and reports a change', () => {
    const onChange = vi.fn();
    const el = createPackPicker({ packs: PACKS, selectedId: 'b', onChange });
    const select = el.querySelector<HTMLSelectElement>('select');
    expect(select?.value).toBe('b');
    if (select === null) throw new Error('no select');
    select.value = 'a';
    select.dispatchEvent(new Event('change'));
    expect(onChange).toHaveBeenCalledWith('a');
  });
});
