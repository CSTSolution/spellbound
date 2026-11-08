// @vitest-environment happy-dom
/**
 * ParentGate.test.ts — hold timing, keyboard hold and the sum fallback
 * (SNAP-1.3 to SNAP-1.6). Fake timers; Date is faked too, so `now` follows.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createParentGate, type ParentGateHandle } from './ParentGate.js';

let gate: ParentGateHandle | null = null;

function mount(reducedMotion = false, rng: () => number = () => 0): { onPass: ReturnType<typeof vi.fn>; root: HTMLElement } {
  const onPass = vi.fn();
  gate = createParentGate({ onPass, reducedMotion: () => reducedMotion, rng });
  document.body.appendChild(gate.element);
  return { onPass, root: gate.element };
}

function holdBtn(root: HTMLElement): HTMLButtonElement {
  const b = root.querySelector<HTMLButtonElement>('.parent-gate__hold');
  if (b === null) throw new Error('no hold button');
  return b;
}

function pointer(el: HTMLElement, type: string): void {
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1 }));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-08T12:00:00Z'));
});

afterEach(() => {
  gate?.destroy();
  gate = null;
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('ParentGate — hold', () => {
  it('release at 1999 ms does not pass and resets', () => {
    const { onPass, root } = mount();
    const b = holdBtn(root);
    pointer(b, 'pointerdown');
    vi.advanceTimersByTime(1999);
    pointer(b, 'pointerup');
    expect(onPass).not.toHaveBeenCalled();
    expect(root.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('0');
    vi.advanceTimersByTime(5000);
    expect(onPass).not.toHaveBeenCalled();
  });

  it('holding for 2000 ms passes once', () => {
    const { onPass, root } = mount();
    const b = holdBtn(root);
    pointer(b, 'pointerdown');
    vi.advanceTimersByTime(1000);
    expect(root.querySelector('.parent-gate__progress')?.textContent).toBe('Keep holding… 50%');
    expect(root.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('50');
    vi.advanceTimersByTime(1000);
    expect(onPass).toHaveBeenCalledTimes(1);
    pointer(b, 'pointerup');
    expect(onPass).toHaveBeenCalledTimes(1);
  });

  it('pointer cancel resets the hold', () => {
    const { onPass, root } = mount();
    const b = holdBtn(root);
    pointer(b, 'pointerdown');
    vi.advanceTimersByTime(1500);
    pointer(b, 'pointercancel');
    pointer(b, 'pointerdown');
    vi.advanceTimersByTime(1500);
    expect(onPass).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(onPass).toHaveBeenCalledTimes(1);
  });

  it('keyboard: holding Enter for 2000 ms passes; key repeat does not restart the hold', () => {
    const { onPass, root } = mount();
    const b = holdBtn(root);
    b.focus();
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    vi.advanceTimersByTime(1000);
    b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
    vi.advanceTimersByTime(1000);
    expect(onPass).toHaveBeenCalledTimes(1);
  });

  it('keyboard: releasing Space early does not pass', () => {
    const { onPass, root } = mount();
    const b = holdBtn(root);
    b.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    vi.advanceTimersByTime(1999);
    b.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
    vi.advanceTimersByTime(3000);
    expect(onPass).not.toHaveBeenCalled();
  });

  it('reduced motion: the bar moves in 25 % steps', () => {
    const { root } = mount(true);
    pointer(holdBtn(root), 'pointerdown');
    vi.advanceTimersByTime(900); // 45 %
    const fill = root.querySelector<HTMLElement>('.parent-gate__fill');
    expect(fill?.style.width).toBe('25%');
    expect(fill?.classList.contains('parent-gate__fill--steps')).toBe(true);
  });
});

describe('ParentGate — sum fallback', () => {
  function openSum(root: HTMLElement): { input: HTMLInputElement; form: HTMLFormElement; label: HTMLElement } {
    root.querySelector<HTMLButtonElement>('.parent-gate__sum-toggle')?.click();
    const form = root.querySelector<HTMLFormElement>('.parent-gate__sum');
    const input = root.querySelector<HTMLInputElement>('#parent-gate-answer');
    const label = root.querySelector<HTMLElement>('.parent-gate__sum-label');
    if (form === null || input === null || label === null) throw new Error('no sum form');
    return { input, form, label };
  }

  it('the right answer passes', () => {
    const { onPass, root } = mount(false, () => 0); // 12 + 12
    const { input, form, label } = openSum(root);
    expect(form.hidden).toBe(false);
    expect(label.textContent).toBe('What is 12 + 12?');
    input.value = ' 24 ';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onPass).toHaveBeenCalledTimes(1);
  });

  it('a wrong answer shows a new sum and does not pass', () => {
    const values = [0, 0, 0.99, 0.99];
    let i = 0;
    const { onPass, root } = mount(false, () => values[i++] ?? 0);
    const { input, form, label } = openSum(root);
    expect(label.textContent).toBe('What is 12 + 12?');
    input.value = '23';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onPass).not.toHaveBeenCalled();
    expect(label.textContent).toBe('What is 29 + 29?');
    expect(input.value).toBe('');
    expect(root.querySelector('.parent-gate__sum-msg')?.textContent).toBe('Not quite. Here is a new one.');
  });
});
