// @vitest-environment happy-dom
/**
 * LetterKey.test.ts — Unit tests for the LetterKey component.
 */
import { describe, it, expect, vi } from 'vitest';
import { createLetterKey, setLetterKeyState } from './LetterKey.js';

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

describe('setLetterKeyState (Mystery Word tried keys)', () => {
  it('hit: class, aria-disabled, name with the state, a check mark; text unchanged', () => {
    const btn = createLetterKey({ letter: 'c', onPress: () => {} });
    setLetterKeyState(btn, 'hit');
    expect(btn.classList.contains('key--hit')).toBe(true);
    expect(btn.classList.contains('key--miss')).toBe(false);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.getAttribute('aria-label')).toBe('letter C, in the word');
    const mark = btn.querySelector('.key__mark');
    expect(mark?.textContent).toBe('✓');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    expect(btn.firstChild?.textContent).toBe('C'); // the key text is not replaced
    expect(btn.disabled).toBe(false);
  });

  it('miss: class, aria-disabled, name with the state, a cross mark', () => {
    const btn = createLetterKey({ letter: 'b', onPress: () => {} });
    setLetterKeyState(btn, 'miss');
    expect(btn.classList.contains('key--miss')).toBe(true);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.getAttribute('aria-label')).toBe('letter B, not in the word');
    expect(btn.querySelector('.key__mark')?.textContent).toBe('✕');
    expect(btn.firstChild?.textContent).toBe('B');
  });

  it('new: back to the plain state, no mark, no aria-disabled', () => {
    const btn = createLetterKey({ letter: 'd', onPress: () => {} });
    setLetterKeyState(btn, 'miss');
    setLetterKeyState(btn, 'new');
    expect(btn.classList.contains('key--hit')).toBe(false);
    expect(btn.classList.contains('key--miss')).toBe(false);
    expect(btn.hasAttribute('aria-disabled')).toBe(false);
    expect(btn.getAttribute('aria-label')).toBe('letter D');
    expect(btn.querySelector('.key__mark')).toBeNull();
    expect(btn.textContent).toBe('D');
  });

  it('setting the same state twice leaves one mark', () => {
    const btn = createLetterKey({ letter: 'e', onPress: () => {} });
    setLetterKeyState(btn, 'hit');
    setLetterKeyState(btn, 'hit');
    expect(btn.querySelectorAll('.key__mark')).toHaveLength(1);
  });

  it('a tried key still calls onPress (the store ignores the repeat)', () => {
    const handler = vi.fn();
    const btn = createLetterKey({ letter: 'f', onPress: handler });
    setLetterKeyState(btn, 'hit');
    btn.click();
    expect(handler).toHaveBeenCalledWith('F');
  });
});
