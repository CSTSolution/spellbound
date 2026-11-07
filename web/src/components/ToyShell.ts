/**
 * ToyShell.ts — Orange plastic toy-shell wrapper component.
 *
 * Composes GhostDisplay, AttemptDisplay, ReplayButton, and Keypad inside
 * the styled orange-shell <div>. Also renders the settings row (quiet mode,
 * reduced-motion toggles).
 *
 * Does NOT hold any round state itself — all state lives in the RoundStore.
 *
 * Refs: REQ-1.1, REQ-1.3, design.md visual language.
 */

import type { RoundStore } from '../store/round.js';
import type { AudioEngine } from '../audio/engine.js';
import { createGhostDisplay } from './GhostDisplay.js';
import { createAttemptDisplay } from './AttemptDisplay.js';
import { createReplayButton } from './ReplayButton.js';
import { createKeypad } from './Keypad.js';

export type ToyShellOptions = {
  store: RoundStore;
  engine: AudioEngine;
  getReducedMotion: () => boolean;
  setReducedMotion: (on: boolean) => void;
  getQuietMode: () => boolean;
  setQuietMode: (on: boolean) => void;
  /** Callback to replay the word/letters — wired by ToyScreen. */
  onReplay: () => void;
  /** Staggered reveal letters for reveal phase. */
  getRevealLetters: () => string[];
};

export type ToyShellHandle = {
  element: HTMLElement;
  triggerRevealUpdate: () => void;
};

/**
 * Creates the ToyShell element with all sub-components mounted.
 * Returns a handle with the root element and a reveal updater.
 */
export function createToyShell(opts: ToyShellOptions): ToyShellHandle {
  const {
    store,
    engine,
    getReducedMotion,
    setReducedMotion,
    getQuietMode,
    setQuietMode,
    onReplay,
    getRevealLetters,
  } = opts;

  // ── Shell wrapper ──────────────────────────────────────────────────────
  const shell = document.createElement('div');
  shell.className = 'toy-shell';

  // ── Settings row ───────────────────────────────────────────────────────
  const settingsRow = document.createElement('div');
  settingsRow.className = 'shell-settings';

  // Quiet mode button
  const quietBtn = document.createElement('button');
  quietBtn.type = 'button';
  quietBtn.className = 'shell-icon-btn';
  quietBtn.setAttribute('aria-label', 'Toggle quiet mode');
  quietBtn.setAttribute('title', 'Quiet mode');
  quietBtn.textContent = '🔇';

  // Reduced-motion button
  const motionBtn = document.createElement('button');
  motionBtn.type = 'button';
  motionBtn.className = 'shell-icon-btn';
  motionBtn.setAttribute('aria-label', 'Toggle reduced motion');
  motionBtn.setAttribute('title', 'Reduced motion');
  motionBtn.textContent = '🏃';

  function updateSettingButtons(): void {
    quietBtn.setAttribute('aria-pressed', String(getQuietMode()));
    motionBtn.setAttribute('aria-pressed', String(getReducedMotion()));
    // Update icon to reflect state
    quietBtn.textContent = getQuietMode() ? '🔕' : '🔇';
    motionBtn.textContent = getReducedMotion() ? '🚶' : '🏃';
  }

  quietBtn.addEventListener('click', () => {
    const next = !getQuietMode();
    setQuietMode(next);
    engine.setQuiet(next);
    localStorage.setItem('spellbound-quiet', String(next));
    updateSettingButtons();
  });

  motionBtn.addEventListener('click', () => {
    const next = !getReducedMotion();
    setReducedMotion(next);
    document.documentElement.dataset['reducedMotion'] = String(next);
    localStorage.setItem('spellbound-reduced-motion', String(next));
    updateSettingButtons();
  });

  settingsRow.append(quietBtn, motionBtn);

  // ── Sub-components ─────────────────────────────────────────────────────
  // Create attempt display first so it can be mounted inside the LCD strip
  // (GhostDisplay root = .lcd-strip). This is the contrast fix: the attempt
  // element lives on the black LCD background instead of the orange shell.
  const attemptDisplay = createAttemptDisplay({ store, getReducedMotion });

  const ghostHandle = createGhostDisplay({
    store,
    getReducedMotion,
    getRevealLetters,
    attemptEl: attemptDisplay,
  });

  const replayBtn = createReplayButton({ store, onReplay });

  const keypad = createKeypad({
    store,
    onAnyPress: () => {
      engine.play('key-click');
    },
  });

  // ── Assemble ───────────────────────────────────────────────────────────
  // attemptDisplay is already inside ghostHandle.element (.lcd-strip).
  // Do not append it again at the shell level.
  shell.append(settingsRow, ghostHandle.element, replayBtn, keypad);

  updateSettingButtons();

  return {
    element: shell,
    triggerRevealUpdate: ghostHandle.triggerRevealUpdate,
  };
}
