// @vitest-environment happy-dom
/**
 * MysteryDisplay.test.ts — Cells, lines and the hidden announcement
 * (MYST-6.4, MYST-13.1 to MYST-13.4).
 */
import { describe, it, expect } from 'vitest';
import { createMysteryDisplay } from './MysteryDisplay.js';
import { createMysteryStore } from '../store/mystery.js';
import { viewOf } from '../../../shared/logic/mystery-text.js';

function rig() {
  const mystery = createMysteryStore({
    playSfx: () => undefined,
    speakLetter: () => Promise.resolve(),
    speakWord: () => new Promise<void>(() => undefined),
    scheduleTimer: () => () => undefined,
  });
  const el = createMysteryDisplay({ mystery });
  document.body.appendChild(el);
  const cells = (): HTMLElement[] => Array.from(el.querySelectorAll<HTMLElement>('.mystery-cell'));
  const begin = (word: string): void => mystery.dispatch({ type: 'START', entry: { word }, stepMs: 120 });
  const guess = (letters: string): void => {
    for (const l of letters) mystery.dispatch({ type: 'GUESS', letter: l });
  };
  return { mystery, el, cells, begin, guess };
}

describe('MysteryDisplay', () => {
  it('is hidden and empty while idle', () => {
    const { el, cells } = rig();
    expect(el.hidden).toBe(true);
    expect(cells()).toHaveLength(0);
    expect(el.querySelector('.mystery-announcement')?.textContent).toBe('');
  });

  it('shows blanks, found, fixed and shown cells with their classes', () => {
    const { el, cells, begin, guess, mystery } = rig();
    begin("it's");
    expect(el.hidden).toBe(false);
    expect(cells().map((c) => c.className)).toEqual([
      'mystery-cell mystery-cell--blank',
      'mystery-cell mystery-cell--blank',
      'mystery-cell mystery-cell--fixed',
      'mystery-cell mystery-cell--blank',
    ]);
    expect(cells().map((c) => c.textContent)).toEqual(['', '', "'", '']);

    guess('i');
    expect(cells()[0]?.className).toBe('mystery-cell mystery-cell--found');
    expect(cells()[0]?.textContent).toBe('I');

    // Six misses, then two reveal steps.
    guess('qxzwvj');
    mystery.dispatch({ type: 'REVEAL_STEP' });
    mystery.dispatch({ type: 'REVEAL_STEP' });
    expect(cells().map((c) => c.className.replace('mystery-cell mystery-cell--', ''))).toEqual([
      'found',
      'shown',
      'fixed',
      'shown',
    ]);
    expect(cells().map((c) => c.textContent)).toEqual(['I', 'T', "'", 'S']);
  });

  it('a shown cell differs from a found cell by class (not only colour)', () => {
    const { cells, begin, guess, mystery } = rig();
    begin('ab');
    guess('a');
    guess('qxzwvj');
    mystery.dispatch({ type: 'REVEAL_STEP' });
    const [a, b] = cells();
    expect(a?.classList.contains('mystery-cell--found')).toBe(true);
    expect(b?.classList.contains('mystery-cell--shown')).toBe(true);
  });

  it('the visible parts are aria-hidden; the hidden announcement equals the view', () => {
    const { el, begin, guess, mystery } = rig();
    begin('cat');
    guess('cq');
    const announce = el.querySelector('.mystery-announcement');
    expect(announce?.textContent).toBe(viewOf(mystery.getState()).announcement);
    expect(announce?.getAttribute('aria-hidden')).toBeNull();
    for (const part of ['.mystery-message', '.mystery-word', '.mystery-wrong', '.mystery-left']) {
      expect(el.querySelector(part)?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('a blank has no underscore in any text or attribute', () => {
    const { el, begin } = rig();
    begin('cat');
    expect(el.innerHTML).not.toContain('_');
    expect(el.textContent).not.toContain('_');
    expect(el.innerHTML).toContain('blank');
  });

  it('shows the message, the wrong letters in guess order and the tries left', () => {
    const { el, begin, guess } = rig();
    begin('cat');
    guess('bq');
    expect(el.querySelector('.mystery-message')?.textContent).toBe('NO Q. TRY ANOTHER!');
    expect(el.querySelector('.mystery-wrong')?.textContent).toBe('NOT IN IT: B Q');
    expect(el.querySelector('.mystery-left')?.textContent).toBe('TRIES LEFT: 4');
    expect((el.querySelector('.mystery-wrong') as HTMLElement).hidden).toBe(false);
    expect(el.querySelector('.mystery-wrong')?.classList.contains('no-show')).toBe(false);
  });

  it('while a round is active the lines stay attached, are never hidden, and empty ones use no-show', () => {
    const { el, begin, guess, mystery } = rig();
    const lines = (): HTMLElement[] =>
      ['.mystery-message', '.mystery-wrong', '.mystery-left'].map(
        (s) => el.querySelector(s) as HTMLElement,
      );
    const check = (): void => {
      for (const l of lines()) {
        expect(l.isConnected).toBe(true);
        expect(l.parentElement).toBe(el);
        expect(l.hidden).toBe(false);
        expect(l.hasAttribute('hidden')).toBe(false);
        expect(l.getAttribute('aria-hidden')).toBe('true');
        expect(l.classList.contains('no-show')).toBe(l.textContent === '');
      }
    };
    begin('cat');
    check();
    expect(lines()[1]?.classList.contains('no-show')).toBe(true); // no wrong letter yet
    guess('q');
    check();
    guess('c');
    check();
    guess('at'); // solved
    expect(mystery.getState().phase).toBe('solved');
    check();
    expect(lines()[1]?.classList.contains('no-show')).toBe(true);
    expect(lines()[2]?.classList.contains('no-show')).toBe(true);
  });

  it('the reveal phase also keeps the lines in place', () => {
    const { el, begin, guess, mystery } = rig();
    begin('ab');
    guess('qxzwvj');
    expect(mystery.getState().phase).toBe('reveal');
    for (const s of ['.mystery-wrong', '.mystery-left']) {
      const l = el.querySelector(s) as HTMLElement;
      expect(l.isConnected).toBe(true);
      expect(l.hidden).toBe(false);
      expect(l.classList.contains('no-show')).toBe(true);
    }
  });

  it('hides nothing but the no-show class when there is no wrong letter, and after the round ends', () => {
    const { el, begin, guess } = rig();
    begin('cat');
    expect((el.querySelector('.mystery-wrong') as HTMLElement).hidden).toBe(false);
    expect(el.querySelector('.mystery-wrong')?.classList.contains('no-show')).toBe(true);
    guess('cat');
    expect(el.querySelector('.mystery-message')?.textContent).toBe('YOU FOUND IT!');
    expect((el.querySelector('.mystery-left') as HTMLElement).hidden).toBe(false);
    expect(el.querySelector('.mystery-left')?.classList.contains('no-show')).toBe(true);
    expect(el.querySelectorAll('.mystery-cell--found')).toHaveLength(3);
  });

  it('hostile words are shown as text only', () => {
    const { el, begin } = rig();
    begin('a<img src=x onerror=1>');
    expect(el.querySelector('img')).toBeNull();
  });

  it('destroy() removes the subscription and is safe twice', () => {
    const { el, begin } = rig();
    el.destroy();
    begin('cat');
    expect(el.hidden).toBe(true);
    expect(() => el.destroy()).not.toThrow();
  });
});
