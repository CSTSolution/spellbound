/**
 * ToyShell.ts — Orange plastic toy-shell wrapper component.
 *
 * Composes GhostDisplay, AttemptDisplay, ReplayButton, and Keypad inside
 * the styled orange-shell <div>. Also renders the settings row:
 *   - Quiet mode toggle (🔇 / 🔕)
 *   - Reduced-motion toggle (🏃 / 🚶)
 *   - Dyslexia-friendly font toggle (Aa)
 *
 * All three settings delegate to the injected SettingsStore.
 * Side-effects on the DOM (data attributes) and AudioEngine are applied by
 * ToyScreen via settings.subscribe() — ToyShell only calls the store setters.
 *
 * Refs: REQ-1.1, REQ-1.3, design.md visual language, typography.
 */

import type { RoundStore } from '../store/round.js';
import type { MysteryStore } from '../store/mystery.js';
import type { LetterRouter } from '../lib/letter-input.js';
import type { AudioEngine } from '../audio/engine.js';
import type { SettingsStore } from '../store/settings.js';
import { createGhostDisplay } from './GhostDisplay.js';
import { createAttemptDisplay } from './AttemptDisplay.js';
import { createMysteryDisplay } from './MysteryDisplay.js';
import { createReplayButton } from './ReplayButton.js';
import { createKeypad } from './Keypad.js';

export type ToyShellOptions = {
  store: RoundStore;
  /** The Mystery round store. */
  mystery: MysteryStore;
  /** Sends a letter press to the right game (guess, or click plus LETTER). */
  router: LetterRouter;
  engine: AudioEngine;
  settings: SettingsStore;
  /** Callback to replay the word/letters — wired by ToyScreen. */
  onReplay: () => void;
  /** Staggered reveal letters for reveal phase. */
  getRevealLetters: () => string[];
};

export type ToyShellHandle = {
  element: HTMLElement;
  triggerRevealUpdate: () => void;
  /** Remove every store/settings subscription and DOM listener the shell owns. */
  destroy: () => void;
};

/**
 * Creates the ToyShell element with all sub-components mounted.
 * Returns a handle with the root element and a reveal updater.
 */
export function createToyShell(opts: ToyShellOptions): ToyShellHandle {
  const { store, mystery, router, engine, settings, onReplay, getRevealLetters } = opts;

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

  // Reduced-motion button
  const motionBtn = document.createElement('button');
  motionBtn.type = 'button';
  motionBtn.className = 'shell-icon-btn';
  motionBtn.setAttribute('aria-label', 'Toggle reduced motion');
  motionBtn.setAttribute('title', 'Reduced motion');

  // Dyslexia-friendly font button (icon: "Aa")
  const dyslexiaBtn = document.createElement('button');
  dyslexiaBtn.type = 'button';
  dyslexiaBtn.className = 'shell-icon-btn';
  dyslexiaBtn.setAttribute('aria-label', 'Toggle dyslexia-friendly font');
  dyslexiaBtn.setAttribute('title', 'Dyslexia-friendly font');

  function updateSettingButtons(): void {
    const s = settings.getState();
    quietBtn.setAttribute('aria-pressed', String(s.quietMode));
    motionBtn.setAttribute('aria-pressed', String(s.reducedMotion));
    dyslexiaBtn.setAttribute('aria-pressed', String(s.dyslexiaFont));
    // Update icons to reflect state
    quietBtn.textContent = s.quietMode ? '🔕' : '🔇';
    motionBtn.textContent = s.reducedMotion ? '🚶' : '🏃';
    dyslexiaBtn.textContent = 'Aa';
    // Visual indicator for dyslexia font: underline when active
    dyslexiaBtn.style.textDecoration = s.dyslexiaFont ? 'underline' : 'none';
  }

  function onQuiet(): void {
    settings.setQuietMode(!settings.getState().quietMode);
    // Note: engine.setQuiet() and DOM updates are applied by ToyScreen
    // via settings.subscribe(). We call updateSettingButtons() here only
    // for immediate button-state feedback (the subscription fires too, which
    // is a no-op re-render — harmless).
    updateSettingButtons();
  }

  function onMotion(): void {
    settings.setReducedMotion(!settings.getState().reducedMotion);
    updateSettingButtons();
  }

  function onDyslexia(): void {
    settings.setDyslexiaFont(!settings.getState().dyslexiaFont);
    updateSettingButtons();
  }

  quietBtn.addEventListener('click', onQuiet);
  motionBtn.addEventListener('click', onMotion);
  dyslexiaBtn.addEventListener('click', onDyslexia);

  settingsRow.append(quietBtn, motionBtn, dyslexiaBtn);

  // ── Sub-components ─────────────────────────────────────────────────────
  // Create attempt display first so it can be mounted inside the LCD strip.
  const attemptDisplay = createAttemptDisplay({
    store,
    getReducedMotion: () => settings.getState().reducedMotion,
  });

  const mysteryDisplay = createMysteryDisplay({ mystery });

  const ghostHandle = createGhostDisplay({
    store,
    mystery,
    mysteryEl: mysteryDisplay,
    getReducedMotion: () => settings.getState().reducedMotion,
    getRevealLetters,
    getQuiet: () => settings.getState().quietMode,
    attemptEl: attemptDisplay,
  });

  const replayBtn = createReplayButton({ store, mystery, onReplay });

  const keypad = createKeypad({
    store,
    mystery,
    router,
    onAnyPress: () => {
      engine.play('key-click');
    },
  });

  // ── Assemble ───────────────────────────────────────────────────────────
  shell.append(settingsRow, ghostHandle.element, replayBtn, keypad);

  updateSettingButtons();

  // Keep buttons in sync when settings change externally (e.g. from ToyScreen
  // reading the OS preference on init).
  const unsubSettings = settings.subscribe(updateSettingButtons);

  let destroyed = false;
  return {
    element: shell,
    triggerRevealUpdate: ghostHandle.triggerRevealUpdate,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      unsubSettings();
      quietBtn.removeEventListener('click', onQuiet);
      motionBtn.removeEventListener('click', onMotion);
      dyslexiaBtn.removeEventListener('click', onDyslexia);
      ghostHandle.destroy();
      mysteryDisplay.destroy();
      attemptDisplay.destroy();
      replayBtn.destroy();
      keypad.destroy();
    },
  };
}
