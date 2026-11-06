// @vitest-environment happy-dom
/**
 * LetterKey.test.ts — Unit tests for the LetterKey component.
 */
import { describe, it, expect, vi } from 'vitest';
import { createLetterKey } from './LetterKey.js';

describe('createLetterKey', () => {
  it('renders a button element', () => {
    const btn = createLetterKey({ letter: 'A', onPress: () => {} });
    expect(btn.tagName).toBe('BUTTON');
  });

  it('displays the uppercase letter', () => {
    const btn = createLetterKey({ letter: 'b', onPress: () => {} });
    expect(btn.textContent).toBe('B');
  });

  it('has aria-label="letter X"', () => {
    const btn = createLetterKey({ letter: 'Q', onPress: () => {} });
    expect(btn.getAttribute('aria-label')).toBe('letter Q');
  });

  it('calls onPress with the uppercase letter on click', () => {
    const handler = vi.fn();
    const btn = createLetterKey({ letter: 'z', onPress: handler });
    btn.click();
    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith('Z');
  });

  it('adds pressed class on pointerdown and removes on pointerup', () => {
    const btn = createLetterKey({ letter: 'A', onPress: () => {} });

    const downEvent = new PointerEvent('pointerdown', { isPrimary: true, bubbles: true });
    btn.dispatchEvent(downEvent);
    expect(btn.classList.contains('pressed')).toBe(true);

    const upEvent = new PointerEvent('pointerup', { bubbles: true });
    btn.dispatchEvent(upEvent);
    expect(btn.classList.contains('pressed')).toBe(false);
  });

  it('removes pressed class on pointerleave', () => {
    const btn = createLetterKey({ letter: 'A', onPress: () => {} });

    const downEvent = new PointerEvent('pointerdown', { isPrimary: true, bubbles: true });
    btn.dispatchEvent(downEvent);
    expect(btn.classList.contains('pressed')).toBe(true);

    const leaveEvent = new PointerEvent('pointerleave', { bubbles: true });
    btn.dispatchEvent(leaveEvent);
    expect(btn.classList.contains('pressed')).toBe(false);
  });

  it('has type="button" (not submit)', () => {
    const btn = createLetterKey({ letter: 'A', onPress: () => {} });
    expect(btn.type).toBe('button');
  });

  it('has key--letter CSS class', () => {
    const btn = createLetterKey({ letter: 'M', onPress: () => {} });
    expect(btn.classList.contains('key--letter')).toBe(true);
  });
});
