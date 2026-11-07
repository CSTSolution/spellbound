/**
 * ToyScreen.ts — Top-level toy screen.
 *
 * Responsibilities:
 *  1. Manages the splash screen (audio-unlock before first round).
 *  2. Picks the next word from the selected pack, avoiding repeats.
 *  3. Attaches the window keydown listener (A–Z, Backspace, Enter, Space).
 *  4. Wires the correct, miss, and reveal feedback flows (Phase 6).
 *  5. Manages reveal letter-by-letter stagger (120 ms apart).
 *  6. Composes ToyShell + ModeSelector.
 *  7. Delegates settings (reducedMotion, quietMode, dyslexiaFont) to SettingsStore.
 *
 * ─── Physical keyboard map ────────────────────────────────────────────────
 *   A–Z (case-insensitive)  →  LETTER event (same as on-screen keypad)
 *   Backspace               →  BACKSPACE event
 *   Enter                   →  SUBMIT event
 *   Space                   →  Replay: speaks full word (Spell) or
 *                               letter-by-letter sequence (Say It)
 *   Any key (on splash)     →  Dismiss splash and start first round
 *
 * Tab order during active play:
 *   Replay button → Submit key → ModeSelector tabs
 *   Letter keys respond to keydown, not focus.
 * ─────────────────────────────────────────────────────────────────────────
 *
 * Refs: REQ-2.2, REQ-2.3, REQ-2.4, REQ-1.2, REQ-1.3, REQ-1.4, REQ-9.1,
 *       REQ-4.2, REQ-4.3, REQ-5.1–REQ-5.4, REQ-6.1–REQ-6.3, REQ-8.1, REQ-8.3.
 */

import type { RoundStore } from '../store/round.js';
import type { AudioEngine } from '../audio/engine.js';
import type { SettingsStore } from '../store/settings.js';
import type { WordEntry, WordPack } from '../../../shared/types/index.js';
import { createToyShell } from '../components/ToyShell.js';
import type { ToyShellHandle } from '../components/ToyShell.js';
import { createModeSelector } from '../components/ModeSelector.js';
import { speakWithFallback, speakLettersWithFallback } from '../audio/speech-fallback.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Pick a random element from `arr`, avoiding `last` if possible. */
function pickNextWord(arr: readonly WordEntry[], last: WordEntry | null): WordEntry {
  if (arr.length === 0) throw new Error('Word pack is empty');
  if (arr.length === 1) return arr[0] as WordEntry;
  const candidates = last !== null
    ? arr.filter((e) => e.word !== last.word)
    : [...arr];
  const pool = candidates.length > 0 ? candidates : [...arr];
  const idx = Math.floor(Math.random() * pool.length);
  return pool[idx] as WordEntry;
}

// ---------------------------------------------------------------------------
// ToyScreen options
// ---------------------------------------------------------------------------

export type ToyScreenOptions = {
  store: RoundStore;
  engine: AudioEngine;
  pack: WordPack;
  settings: SettingsStore;
};

// ---------------------------------------------------------------------------
// Mount function
// ---------------------------------------------------------------------------

/**
 * Creates the ToyScreen DOM tree, mounts it into `container`, and
 * returns a teardown function that removes event listeners.
 */
export function mountToyScreen(
  container: HTMLElement,
  store: RoundStore,
  engine: AudioEngine,
  pack: WordPack,
  settings: SettingsStore,
): () => void {

  // ── Apply initial settings side-effects ───────────────────────────────
  const initialSettings = settings.getState();
  document.documentElement.dataset['reducedMotion'] = String(initialSettings.reducedMotion);
  document.documentElement.dataset['dyslexiaFont'] = String(initialSettings.dyslexiaFont);
  if (initialSettings.quietMode) engine.setQuiet(true);

  // ── Subscribe to settings changes for side-effects ────────────────────
  const unsubSettings = settings.subscribe(() => {
    const s = settings.getState();
    document.documentElement.dataset['reducedMotion'] = String(s.reducedMotion);
    document.documentElement.dataset['dyslexiaFont'] = String(s.dyslexiaFont);
    engine.setQuiet(s.quietMode);
  });

  // ── Reveal state ───────────────────────────────────────────────────────
  let revealLetters: string[] = [];
  let revealTimers: ReturnType<typeof setTimeout>[] = [];

  function clearRevealTimers(): void {
    for (const t of revealTimers) clearTimeout(t);
    revealTimers = [];
  }

  function startReveal(word: string): void {
    clearRevealTimers();
    revealLetters = [];

    if (settings.getState().reducedMotion) {
      // Instant: show full word right away
      revealLetters = word.toUpperCase().split('');
      return;
    }

    // Stagger: one letter every 120 ms
    const letters = word.toUpperCase().split('');
    letters.forEach((letter, i) => {
      const t = setTimeout(() => {
        revealLetters.push(letter);
        renderReveal();
      }, i * 120);
      revealTimers.push(t);
    });
  }

  // renderReveal is set below after shell is created
  let renderReveal: () => void = () => {};

  // ── Last word tracker (avoid repeat) ───────────────────────────────────
  let lastWord: WordEntry | null = null;

  // ── Replay logic ───────────────────────────────────────────────────────
  async function doReplay(): Promise<void> {
    const state = store.getState();
    const target = state.target;
    if (target === null) return;

    if (state.mode === 'spell') {
      // Try AudioEngine playWord first; falls back to speech internally
      await speakWithFallback(target.word);
    } else {
      // Say It mode: letter-by-letter with 400 ms gaps (REQ-1.4, REQ-8.3)
      // Use AudioEngine.playLetterSequence if available, else fallback
      if (typeof engine.playLetterSequence === 'function') {
        await engine.playLetterSequence(target.word);
      } else {
        await speakLettersWithFallback(target.word);
      }
    }
  }

  // ── Start a new round ──────────────────────────────────────────────────
  function startNextRound(): void {
    const entry = pickNextWord(pack.words, lastWord);
    lastWord = entry;
    revealLetters = [];
    clearRevealTimers();
    store.dispatch({ type: 'START', entry, mode: store.getState().mode });
  }

  // ── Subscribe to store for phase transitions ───────────────────────────
  let prevPhase = store.getState().phase;

  function onStoreChange(): void {
    const state = store.getState();

    if (state.phase === 'reveal' && prevPhase !== 'reveal' && state.target !== null) {
      startReveal(state.target.word);
    }

    if (state.phase === 'idle' && prevPhase !== 'idle') {
      // Auto-advance to next word
      startNextRound();
    }

    prevPhase = state.phase;
  }

  const unsubStore = store.subscribe(onStoreChange);

  // ── Build DOM ──────────────────────────────────────────────────────────
  const screenEl = document.createElement('div');
  screenEl.className = 'toy-screen';

  const shellHandle: ToyShellHandle = createToyShell({
    store,
    engine,
    settings,
    onReplay: () => { void doReplay(); },
    getRevealLetters: () => revealLetters,
  });

  // Wire the reveal renderer
  renderReveal = (): void => {
    shellHandle.triggerRevealUpdate();
  };

  const modeSelector = createModeSelector({ store });

  screenEl.append(shellHandle.element, modeSelector);

  // ── Splash screen ──────────────────────────────────────────────────────
  const splash = document.createElement('div');
  splash.className = 'splash';
  splash.setAttribute('role', 'dialog');
  splash.setAttribute('aria-modal', 'true');
  splash.setAttribute('aria-label', 'Press any key or tap to start');

  const splashTitle = document.createElement('div');
  splashTitle.className = 'splash__title';
  splashTitle.textContent = 'SPELLBOUND';

  const splashGhost = document.createElement('div');
  splashGhost.className = 'splash__ghost';
  splashGhost.textContent = '👻';
  splashGhost.setAttribute('aria-hidden', 'true');

  const splashPrompt = document.createElement('div');
  splashPrompt.className = 'splash__prompt';
  splashPrompt.textContent = 'Press any key or tap to start';

  splash.append(splashTitle, splashGhost, splashPrompt);

  // ── Mount ──────────────────────────────────────────────────────────────
  container.appendChild(screenEl);
  container.appendChild(splash);

  // ── Audio unlock + first round ─────────────────────────────────────────
  let started = false;

  function handleStart(): void {
    if (started) return;
    started = true;
    splash.remove();
    startNextRound();
  }

  // ── Global keyboard listener ───────────────────────────────────────────
  // Physical keyboard map (REQ-2.2, design.md keyboard-only play):
  //
  //   A–Z (case-insensitive) → LETTER event (same as on-screen keypad)
  //   Backspace              → BACKSPACE event
  //   Enter                  → SUBMIT event
  //   Space                  → replay word (Spell) or letter sequence (Say It)
  //   Any key on splash      → dismiss splash, start first round
  //
  // Tab order: Replay button → Submit key → ModeSelector tabs.
  // Letter keys respond to keydown events, not focus state.

  function handleKeyDown(e: KeyboardEvent): void {
    if (!started) {
      handleStart();
      return;
    }

    // Don't intercept keys when an input element has focus
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    const key = e.key;

    if (key === ' ' || key === 'Spacebar') {
      e.preventDefault();
      void doReplay();
      return;
    }

    if (key === 'Backspace') {
      e.preventDefault();
      engine.play('key-click');
      store.dispatch({ type: 'BACKSPACE' });
      return;
    }

    if (key === 'Enter') {
      e.preventDefault();
      store.dispatch({ type: 'SUBMIT' });
      return;
    }

    if (/^[a-zA-Z]$/.test(key)) {
      e.preventDefault();
      engine.play('key-click');
      store.dispatch({ type: 'LETTER', letter: key.toUpperCase() });
      return;
    }
  }

  // Touch / click on splash
  splash.addEventListener('click', handleStart);
  splash.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') handleStart();
  });

  window.addEventListener('keydown', handleKeyDown);

  // ── Background floating particles ─────────────────────────────────────
  const bgParticles = document.createElement('div');
  bgParticles.className = 'bg-particles';
  bgParticles.setAttribute('aria-hidden', 'true');

  for (let i = 0; i < 12; i++) {
    const dot = document.createElement('div');
    dot.className = 'bg-particles__dot';
    dot.style.setProperty('--float-dur', `${6 + Math.random() * 8}s`);
    dot.style.setProperty('--float-delay', `${Math.random() * 4}s`);
    dot.style.left = `${Math.random() * 100}%`;
    dot.style.top = `${Math.random() * 100}%`;
    bgParticles.appendChild(dot);
  }
  container.appendChild(bgParticles);

  // ── Teardown ───────────────────────────────────────────────────────────
  function teardown(): void {
    window.removeEventListener('keydown', handleKeyDown);
    unsubStore();
    unsubSettings();
    clearRevealTimers();
    screenEl.remove();
    splash.remove();
    bgParticles.remove();
  }

  return teardown;
}
