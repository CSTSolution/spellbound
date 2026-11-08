/**
 * ParentGate.ts — "grown-ups only" speed bump before the grown-ups area.
 *
 * Press and hold the button for 2 seconds (pointer, or hold Enter / Space).
 * Releasing early resets the hold. A sum is offered for parents who cannot
 * press and hold. The gate state lives in memory only; it is a speed bump
 * for young children, not a security control (SNAP-1.7).
 *
 * Accessibility: 48 × 48 px minimum targets, visible focus ring (CSS),
 * progress as text and as a `role="progressbar"` bar; with reduced motion
 * the bar moves in 25 % steps and never animates.
 *
 * Refs: SNAP-1.2 to SNAP-1.7; design 4.2. Tests: ParentGate.test.ts.
 */

import { checkSum, holdState, makeSum, type Sum } from '../lib/parent-gate.js';
import { setText, textEl } from '../lib/dom-text.js';

export type ParentGateOptions = {
  onPass: () => void;
  reducedMotion: () => boolean;
  now?: () => number;
  rng?: () => number;
};

export type ParentGateHandle = {
  element: HTMLElement;
  destroy: () => void;
};

const TICK_MS = 50;

export function createParentGate(opts: ParentGateOptions): ParentGateHandle {
  const now = opts.now ?? (() => Date.now());
  const rng = opts.rng ?? Math.random;

  let pressedAt: number | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let done = false;

  const root = document.createElement('section');
  root.className = 'parent-gate';
  root.setAttribute('aria-labelledby', 'parent-gate-title');

  const title = textEl('h2', 'parent-gate__title', 'Grown-ups only');
  title.id = 'parent-gate-title';
  const intro = textEl('p', 'parent-gate__intro', 'Press and hold the button for 2 seconds.');

  // ── Hold button ────────────────────────────────────────────────────────
  const holdBtn = textEl('button', 'big-btn parent-gate__hold', 'Press and hold');
  holdBtn.type = 'button';

  const bar = document.createElement('div');
  bar.className = 'parent-gate__bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-label', 'Hold progress');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  const fill = document.createElement('div');
  fill.className = 'parent-gate__fill';
  bar.appendChild(fill);

  const progressText = textEl('p', 'parent-gate__progress', '');
  progressText.setAttribute('aria-live', 'polite');

  // ── Sum fallback ───────────────────────────────────────────────────────
  const sumToggle = textEl('button', 'link-btn parent-gate__sum-toggle', "I can't press and hold");
  sumToggle.type = 'button';
  sumToggle.setAttribute('aria-expanded', 'false');

  const sumForm = document.createElement('form');
  sumForm.className = 'parent-gate__sum';
  sumForm.hidden = true;
  sumForm.noValidate = true;
  const sumLabel = document.createElement('label');
  sumLabel.className = 'parent-gate__sum-label';
  sumLabel.htmlFor = 'parent-gate-answer';
  const sumInput = document.createElement('input');
  sumInput.id = 'parent-gate-answer';
  sumInput.className = 'text-input';
  sumInput.type = 'text';
  sumInput.inputMode = 'numeric';
  sumInput.autocomplete = 'off';
  sumInput.maxLength = 4;
  const sumBtn = textEl('button', 'big-btn', 'Check');
  sumBtn.type = 'submit';
  const sumMsg = textEl('p', 'parent-gate__sum-msg', '');
  sumMsg.setAttribute('aria-live', 'polite');
  sumForm.append(sumLabel, sumInput, sumBtn, sumMsg);

  let sum: Sum = makeSum(rng);
  function renderSum(): void {
    setText(sumLabel, `What is ${sum.a} + ${sum.b}?`);
  }
  renderSum();

  root.append(title, intro, holdBtn, bar, progressText, sumToggle, sumForm);

  // ── Hold logic ─────────────────────────────────────────────────────────
  function render(progress: number): void {
    const pct = Math.round(progress * 100);
    const shown = opts.reducedMotion() ? Math.floor(progress * 4) * 25 : pct;
    fill.style.width = `${shown}%`;
    fill.classList.toggle('parent-gate__fill--steps', opts.reducedMotion());
    bar.setAttribute('aria-valuenow', String(pct));
    setText(progressText, pressedAt === null ? '' : `Keep holding… ${pct}%`);
  }

  function stopTimer(): void {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  function pass(): void {
    if (done) return;
    done = true;
    stopTimer();
    pressedAt = null;
    render(1);
    setText(progressText, 'Done!');
    opts.onPass();
  }

  function tick(): void {
    const s = holdState(pressedAt, now());
    if (s.passed) pass();
    else render(s.progress);
  }

  function press(): void {
    if (done || pressedAt !== null) return;
    pressedAt = now();
    holdBtn.classList.add('is-held');
    render(0);
    stopTimer();
    timer = setInterval(tick, TICK_MS);
  }

  function release(): void {
    if (pressedAt === null) return;
    // A release at or after 2000 ms still counts (the last tick may be late).
    if (holdState(pressedAt, now()).passed) {
      pass();
      return;
    }
    pressedAt = null;
    holdBtn.classList.remove('is-held');
    stopTimer();
    render(0);
  }

  holdBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try {
      holdBtn.setPointerCapture(e.pointerId);
    } catch {
      // not supported: pointerleave still resets
    }
    press();
  });
  holdBtn.addEventListener('pointerup', release);
  holdBtn.addEventListener('pointercancel', release);
  holdBtn.addEventListener('pointerleave', release);
  holdBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  holdBtn.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (!e.repeat) press();
  });
  holdBtn.addEventListener('keyup', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    release();
  });
  holdBtn.addEventListener('blur', release);

  // ── Sum logic ──────────────────────────────────────────────────────────
  sumToggle.addEventListener('click', () => {
    sumForm.hidden = !sumForm.hidden;
    sumToggle.setAttribute('aria-expanded', String(!sumForm.hidden));
    if (!sumForm.hidden) sumInput.focus();
  });

  sumForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (done) return;
    if (checkSum(sum, sumInput.value)) {
      pass();
      return;
    }
    sum = makeSum(rng);
    renderSum();
    sumInput.value = '';
    setText(sumMsg, 'Not quite. Here is a new one.');
    sumInput.focus();
  });

  render(0);

  return {
    element: root,
    destroy: () => {
      stopTimer();
      pressedAt = null;
    },
  };
}
