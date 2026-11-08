/**
 * PackPicker.ts — choose the word pack the toy plays.
 *
 * One native <select> (keyboard and screen-reader friendly) with two
 * groups: built-in "Word packs" and the parent's "My lists". Custom packs
 * also carry a text marker in the option text, so they can be told apart
 * without colour (SNAP-6.3). Titles come from storage and are written with
 * textContent only (SNAP-7.1).
 *
 * Refs: SNAP-6.3, SNAP-6.4, SNAP-7.1; design 4.4.
 */

import type { WordPack } from '../../../shared/types/index.js';
import { packLabel } from '../lib/packs.js';
import { setText } from '../lib/dom-text.js';

export type PackPickerOptions = {
  packs: readonly WordPack[];
  selectedId: string;
  onChange: (packId: string) => void;
};

export function createPackPicker(opts: PackPickerOptions): HTMLElement {
  const root = document.createElement('div');
  root.className = 'pack-picker';

  const id = 'pack-picker-select';
  const label = document.createElement('label');
  label.className = 'pack-picker__label';
  label.htmlFor = id;
  setText(label, 'Word pack');

  const select = document.createElement('select');
  select.id = id;
  select.className = 'pack-picker__select';

  const builtIn = opts.packs.filter((p) => p.kind !== 'custom');
  const custom = opts.packs.filter((p) => p.kind === 'custom');

  function group(title: string, packs: readonly WordPack[]): HTMLOptGroupElement {
    const g = document.createElement('optgroup');
    g.label = title; // fixed string
    for (const p of packs) {
      const o = document.createElement('option');
      o.value = p.id;
      setText(o, packLabel(p));
      if (p.id === opts.selectedId) o.selected = true;
      g.appendChild(o);
    }
    return g;
  }

  select.appendChild(group('Word packs', builtIn));
  if (custom.length > 0) select.appendChild(group('My lists', custom));

  select.addEventListener('change', () => {
    opts.onChange(select.value);
  });

  root.append(label, select);
  return root;
}
