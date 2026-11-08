// @vitest-environment happy-dom
/**
 * dom-safety.test.ts — P-DOM-1 across every place that renders model,
 * server or stored text: WordReview (rows, delete labels, status line), the
 * pack picker, the parent area's list of packs, and the busy/error line.
 * Asserts text only: no element is ever created from the string.
 * Refs: SNAP-7.1, SNAP-7.2; design section 5.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import type { WordPack } from '../../../shared/types/index.js';
import { createWordReview } from './WordReview.js';
import { createPackPicker } from './PackPicker.js';
import { mountParentScreen } from '../screens/ParentScreen.js';
import { listPacks, packLabel } from '../lib/packs.js';
import type { CustomPackStore } from '../lib/custom-packs.js';
import { setText } from '../lib/dom-text.js';

const HOSTILE = [
  '<img src=x onerror=alert(1)>',
  '</script>',
  '"><svg onload=1>',
  '<script>alert(1)</script>',
  "'><iframe src=javascript:alert(1)>",
  '&lt;b&gt;bold&lt;/b&gt;',
];
const hostileArb = fc.oneof(fc.constantFrom(...HOSTILE), fc.string(), fc.string().map((s) => `<b>${s}</b>`));

const DANGEROUS = 'img, script, svg, iframe, b, object, embed, a';

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

function fakeStore(packs: WordPack[]): CustomPackStore {
  return {
    list: () => packs,
    save: () => 'saved',
    remove: () => true,
    subscribe: () => () => undefined,
  };
}

function hostilePack(title: string): WordPack {
  // Built directly (not via parseStoredPacks) to prove the renderers are safe on their own.
  return { id: 'custom-0123456789ab', title, ageRange: { min: 6, max: 10 }, words: [{ word: 'cat' }], kind: 'custom' };
}

describe('P-DOM-1: hostile text renders as text only', () => {
  it('setText never creates elements', () => {
    fc.assert(
      fc.property(hostileArb, (s) => {
        const p = document.createElement('p');
        setText(p, s);
        expect(p.textContent).toBe(s);
        expect(p.children).toHaveLength(0);
      }),
    );
  });

  it('WordReview: hostile words are cleaned into plain values; the status line is text', () => {
    fc.assert(
      fc.property(fc.array(hostileArb, { maxLength: 8 }), hostileArb, (words, msg) => {
        const h = createWordReview({ words, onSave: () => undefined, onCancel: () => undefined, confirm: () => true });
        document.body.appendChild(h.element);
        h.showMessage(msg);
        expect(h.element.querySelector(DANGEROUS)).toBeNull();
        for (const input of h.element.querySelectorAll<HTMLInputElement>('.word-review__word')) {
          expect(input.value).toMatch(/^[a-z'-]+$/);
        }
        for (const del of h.element.querySelectorAll('.word-review__delete')) {
          expect(del.getAttribute('aria-label')).toMatch(/^Delete [a-z'-]+$/);
        }
        const status = h.element.querySelector('.status-line');
        expect(status?.textContent).toBe(msg);
        expect(status?.children).toHaveLength(0);
        document.body.innerHTML = '';
      }),
      { numRuns: 60 },
    );
  });

  it('pack picker: hostile titles are option text only', () => {
    fc.assert(
      fc.property(hostileArb, (title) => {
        const packs = listPacks([hostilePack(title)]);
        const el = createPackPicker({ packs, selectedId: 'level-1', onChange: () => undefined });
        document.body.appendChild(el);
        const custom = el.querySelector<HTMLOptionElement>('option[value="custom-0123456789ab"]');
        expect(custom?.textContent).toBe(packLabel({ ...hostilePack(title), kind: 'custom' }));
        expect(custom?.children).toHaveLength(0);
        expect(el.querySelector(DANGEROUS)).toBeNull();
        document.body.innerHTML = '';
      }),
      { numRuns: 60 },
    );
  });

  it('parent area: hostile titles in the list and the delete label are text only', () => {
    vi.useFakeTimers();
    for (const title of HOSTILE) {
      const root = document.createElement('div');
      document.body.appendChild(root);
      const teardown = mountParentScreen(root, {
        packs: fakeStore([hostilePack(title)]),
        mountSnap: () => () => undefined,
        // In-memory fakes: loads never settle, no IndexedDB.
        progress: {
          cards: { loadPack: () => new Promise<never>(() => undefined), deletePack: () => Promise.resolve() },
          listPacks: () => [],
          subscribePacks: () => () => undefined,
          lastPackId: () => 'level-1',
          now: () => 0,
          clock: { setTimeout: () => 0, clearTimeout: () => undefined },
          forgetPack: () => undefined,
          confirm: () => true,
        },
        onBack: () => undefined,
        reducedMotion: () => false,
        confirm: () => false,
      });
      // Pass the area gate (hold 2 s; fake timers).
      root.querySelector<HTMLButtonElement>('.parent-gate__hold')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
      vi.advanceTimersByTime(2000);
      const name = root.querySelector('.pack-list__name');
      expect(name?.textContent).toBe(title);
      expect(name?.children).toHaveLength(0);
      expect(root.querySelector('.pack-list__delete')?.getAttribute('aria-label')).toBe(`Delete the list ${title}`);
      expect(root.querySelector(DANGEROUS)).toBeNull();
      teardown();
      document.body.innerHTML = '';
    }
  });
});
