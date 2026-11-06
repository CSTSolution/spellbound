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
 *
 * Physical keyboard map:
 *   A–Z         → LETTER event (same as on-screen keypad)
 *   Backspace   → BACKSPACE event
 *   Enter       → SUBMIT event
 *   Space       → replay word / letter sequence
 *
 * Refs: REQ-2.2, REQ-2.3, REQ-2.4, REQ-1.2, REQ-1.3, REQ-9.1,
 *       REQ-4.2, REQ-4.3, REQ-5.1–REQ-5.4, REQ-6.1–REQ-6.3.
 */

import type { RoundStore } from '../store/round.js';
import type { AudioEngine } from '../audio/engine.js';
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
): () => void {
  // ── Persistent UI state ───────────────────────────────────────────────
  let reducedMotion = readBoolPref('spellbound-reduced-motion') ??
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let quietMode = readBoolPref('spellbound-quiet') ?? false;

  // Sync html data attributes on load
  document.documentElement.dataset['reducedMotion'] = String(reducedMotion);

  if (quietMode) engine.setQuiet(true);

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

    if (reducedMotion) {
      // Instant: show full word right away
      revealLetters = word.toUpperCase().split('');
      return;
    }

    // Stagger: one letter every 120 ms
    const letters = word.toUpperCase().split('');
    letters.forEach((letter, i) => {
      const t = setTimeout(() => {
        revealLetters.push(letter);
        // Trigger a re-render by notifying subscribers
        // We piggyback on the existing store subscription by dispatching
        // a no-op that changes nothing, but since we can't do that cleanly,
        // we call the renderReveal callback directly.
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
      // Use speech synthesis fallback (MP3s come in a later phase)
      await speakWithFallback(target.word);
    } else {
      // Say It mode: spell letter by letter with 400 ms gaps (REQ-1.4, REQ-8.3)
      await speakLettersWithFallback(target.word);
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

  // ── Audio effect handlers are already wired in createRoundStore ─────────
  // The store's speakWord / spellLetters effects call the handlers we injected.
  // Those handlers fall back to speechSynthesis if MP3 is missing.

  // ── Build DOM ──────────────────────────────────────────────────────────
  const screenEl = document.createElement('div');
  screenEl.className = 'toy-screen';

  const shellHandle: ToyShellHandle = createToyShell({
    store,
    engine,
    getReducedMotion: () => reducedMotion,
    setReducedMotion: (on) => { reducedMotion = on; },
    getQuietMode: () => quietMode,
    setQuietMode: (on) => { quietMode = on; },
    onReplay: () => { void doReplay(); },
    getRevealLetters: () => revealLetters,
  });

  // Wire the reveal renderer — ToyShell exposes triggerRevealUpdate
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
  // Physical keyboard map (documented here per task 24 requirement):
  //   A–Z       → LETTER  (case-insensitive)
  //   Backspace → BACKSPACE
  //   Enter     → SUBMIT
  //   Space     → replay word / letter sequence

  function handleKeyDown(e: KeyboardEvent): void {
    // Ignore if focus is in an input or the splash is shown
    if (!started) {
      handleStart();
      return;
    }

    // Don't intercept keys when a settings button has focus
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
    clearRevealTimers();
    screenEl.remove();
    splash.remove();
    bgParticles.remove();
  }

  return teardown;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function readBoolPref(key: string): boolean | null {
  try {
    const v = localStorage.getItem(key);
    if (v === 'true') return true;
    if (v === 'false') return false;
  } catch {
    // localStorage may be unavailable (private browsing, etc.)
  }
  return null;
}
