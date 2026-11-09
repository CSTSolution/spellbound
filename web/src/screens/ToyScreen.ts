/**
 * ToyScreen.ts — Top-level toy screen.
 *
 * Responsibilities:
 *  1. Manages the splash screen (audio-unlock before first round).
 *  2. Asks the practice engine for the next word of the selected pack
 *     (missed words come back soon; the pack's cards are loaded first).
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
 *                               letter-by-letter sequence (Say It);
 *                               Mystery: "Hear it" (whole word, while guessing)
 *   Any key (on splash)     →  Dismiss splash and start first round
 *
 * In a Mystery round a letter is a guess; Backspace and Enter do nothing.
 * A tap on a mode button switches at once while a word is heard or typed (or
 * a Mystery round is being guessed); while an outcome shows, the tap waits and
 * applies at the next round. `selectMode` is the one owner of that decision
 * (`.kiro/specs/mode-switch-now/`). A Mystery round never touches the
 * practice engine, and neither does a dropped word.
 *
 * Quiet mode: no voice starts by itself in any mode (the Spell and Say It
 * handlers are `lib/round-audio.ts`, Mystery's are `lib/mystery-audio.ts`).
 * Replay and Space are requests by the child and always speak. The LCD says
 * `TAP REPLAY TO HEAR!`. See `.kiro/specs/quiet-autoplay/`.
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
import type { PracticeEngine } from '../store/practice.js';
import type { AudioEngine } from '../audio/engine.js';
import type { SettingsStore } from '../store/settings.js';
import type { WordEntry, WordPack, GameMode } from '../../../shared/types/index.js';
import { createToyShell } from '../components/ToyShell.js';
import type { ToyShellHandle } from '../components/ToyShell.js';
import { createModeSelector } from '../components/ModeSelector.js';
import { speakWithFallback, speakLettersWithFallback, hasSpeechVoice } from '../audio/speech-fallback.js';
import { createMysteryStore } from '../store/mystery.js';
import { createMysteryAudio } from '../lib/mystery-audio.js';
import { createLetterRouter } from '../lib/letter-input.js';
import { createBag, drawWord } from '../../../shared/logic/word-bag.js';
import { REVEAL_STEP_MS, hasGuessableLetter } from '../../../shared/logic/mystery.js';
import { planModeSwitch } from '../../../shared/logic/mode-switch.js';

// ---------------------------------------------------------------------------
// ToyScreen options
// ---------------------------------------------------------------------------

export type ToyScreenOptions = {
  store: RoundStore;
  engine: AudioEngine;
  pack: WordPack;
  settings: SettingsStore;
  practice: PracticeEngine;
};

/** Optional mount settings. */
export type ToyScreenMountOptions = {
  /** Show the "press any key" splash first (default true). False when returning from the parent area. */
  showSplash?: boolean;
  /** Random source for the Mystery word bag (default `Math.random`). Injected in tests. */
  random?: () => number;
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
  practice: PracticeEngine,
  mountOptions: ToyScreenMountOptions = {},
): () => void {
  const showSplash = mountOptions.showSplash ?? true;
  const random = mountOptions.random ?? Math.random;

  // ── Apply initial settings side-effects ───────────────────────────────
  const initialSettings = settings.getState();
  document.documentElement.dataset['reducedMotion'] = String(initialSettings.reducedMotion);
  document.documentElement.dataset['dyslexiaFont'] = String(initialSettings.dyslexiaFont);
  if (initialSettings.quietMode) engine.setQuiet(true);

  // ── Subscribe to settings changes for side-effects ────────────────────
  // Quiet mode (quiet-autoplay): turning it on stops the voice that is playing
  // (the engine does that in setQuiet). If the round is still waiting for that
  // voice (`listening`), it goes on to typing at once; a late AUDIO_DONE from
  // the stopped effect is ignored by the reducer. Turning it off starts
  // nothing. The LCD message is drawn again from the new setting.
  let wasQuiet = initialSettings.quietMode;
  const unsubSettings = settings.subscribe(() => {
    const s = settings.getState();
    document.documentElement.dataset['reducedMotion'] = String(s.reducedMotion);
    document.documentElement.dataset['dyslexiaFont'] = String(s.dyslexiaFont);
    engine.setQuiet(s.quietMode);
    const switchedOn = s.quietMode && !wasQuiet;
    wasQuiet = s.quietMode;
    if (switchedOn && store.getState().phase === 'listening') {
      store.dispatch({ type: 'AUDIO_DONE' });
    }
    renderReveal();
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

  // ── Mystery Word: its own store, voice, word bag and letter router ─────
  // The bag belongs to this screen: a pack change or a return from the
  // grown-ups area builds a new screen, and so a new bag (MYST-9.5).
  const mysteryAudio = createMysteryAudio({
    engine,
    isQuiet: () => settings.getState().quietMode,
    speakFallback: (text) => speakWithFallback(text),
  });
  const mystery = createMysteryStore({
    playSfx: (name) => engine.play(name),
    speakLetter: mysteryAudio.speakLetter,
    speakWord: mysteryAudio.speakWord,
    // A dropped Mystery round stops its letter and word audio (mode-switch-now MS-8).
    stopVoice: () => engine.stopVoice(),
    scheduleTimer: (ms, event, dispatch) => {
      const id = setTimeout(() => dispatch(event), ms);
      return () => clearTimeout(id);
    },
  });
  let bag = createBag(pack.words.map((e) => e.word).filter(hasGuessableLetter));
  const router = createLetterRouter({
    round: store,
    mystery,
    playClick: () => engine.play('key-click'),
  });

  // ── Replay logic ───────────────────────────────────────────────────────
  async function doReplay(): Promise<void> {
    // Mystery Word: Hear it says the whole word while the round is being
    // guessed, and costs nothing. After the round it does nothing (MYST-8).
    const mysteryState = mystery.getState();
    if (mysteryState.phase !== 'idle') {
      if (mysteryState.phase === 'guessing' && mysteryState.target !== null) {
        await mysteryAudio.hearIt(mysteryState.target);
      }
      return;
    }

    const state = store.getState();
    const target = state.target;
    if (target === null) return;

    if (state.mode === 'spell') {
      // Recorded MP3 first; browser voice only when it did not play, like the
      // round's speakWord path. Custom words have no recording, so they skip
      // the fetch (SNAP-6.10: no guessed URLs).
      const played = target.audioUrl !== undefined && (await engine.playWord(target.word));
      if (!played) await speakWithFallback(target.word);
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
    // The chosen mode applies at the start of a round: a tap while an outcome
    // shows waits in `pendingMode` (REQ-9.2), and the round store stays idle
    // during a Mystery round, so both cases are read here. A tap while a word
    // is heard or typed does not wait: `selectMode` switches at once and this
    // function starts the new round (mode-switch-now).
    const rs = store.getState();
    const upcoming = rs.pendingMode ?? rs.mode;

    if (upcoming === 'mystery') {
      revealLetters = [];
      clearRevealTimers();
      // Commit the choice (the round store is idle, so it applies at once).
      if (rs.mode !== 'mystery' || rs.pendingMode !== null) {
        store.dispatch({ type: 'SET_MODE', mode: 'mystery' });
      }
      const drawn = drawWord(bag, random);
      bag = drawn.bag;
      if (drawn.word === null) return; // no playable word: no round, no throw
      const entry = pack.words.find((e) => e.word === drawn.word);
      if (entry === undefined) return;
      // This branch never calls practice.next or practice.record (MYST-10.1).
      mystery.dispatch({
        type: 'START',
        entry,
        stepMs: settings.getState().reducedMotion ? 0 : REVEAL_STEP_MS,
      });
      return;
    }

    // The practice engine chooses the word (returns, due cards, new words).
    // `null` means an empty list: there is no round to start.
    const word = practice.next(
      pack.words.map((e) => e.word),
      lastWord?.word ?? null,
    );
    if (word === null) return;
    const entry = pack.words.find((e) => e.word === word) ?? pack.words[0];
    if (entry === undefined) return;
    lastWord = entry;
    revealLetters = [];
    clearRevealTimers();
    store.dispatch({ type: 'START', entry, mode: upcoming });
  }

  // ── Subscribe to store for phase transitions ───────────────────────────
  let prevPhase = store.getState().phase;

  function onStoreChange(): void {
    const state = store.getState();
    // Remember the phase first: starting the next round dispatches to this
    // store again, and that nested call must see the new phase.
    const wasPhase = prevPhase;
    prevPhase = state.phase;

    if (state.phase === 'reveal' && wasPhase !== 'reveal' && state.target !== null) {
      startReveal(state.target.word);
    }

    if (state.phase === 'idle' && wasPhase !== 'idle') {
      // Auto-advance to next word
      startNextRound();
    }
  }

  const unsubStore = store.subscribe(onStoreChange);

  // A Mystery round that ends starts the next round, like the round store does.
  let prevMysteryPhase = mystery.getState().phase;
  const unsubMystery = mystery.subscribe(() => {
    const phase = mystery.getState().phase;
    const wasActive = prevMysteryPhase !== 'idle';
    prevMysteryPhase = phase;
    if (wasActive && phase === 'idle') startNextRound();
  });

  // ── Mode taps (mode-switch-now) ────────────────────────────────────────
  // The one owner of "a mode button was tapped". It reads both stores.
  //  - the mode already shown: nothing at all;
  //  - a Mystery round being guessed: apply the mode on the (idle) round store,
  //    then CANCEL it. The Mystery subscriber above sees active -> idle and
  //    starts exactly one round;
  //  - otherwise SET_MODE reaches the round store, which decides: restart the
  //    same word (Spell <-> Say It), go idle so onStoreChange starts a Mystery
  //    round, queue while an outcome shows, or just choose the mode when idle.
  // A switch is never a result, so nothing is recorded.
  let roundBegun = false; // the first round has been asked for (after the splash)

  function selectMode(mode: GameMode): void {
    if (tornDown) return;
    const plan = planModeSwitch(store.getState(), mystery.getState().phase, mode);
    if (plan === 'ignore') return;

    store.dispatch({ type: 'SET_MODE', mode });
    if (plan === 'drop-mystery') {
      mystery.dispatch({ type: 'CANCEL' });
      return;
    }

    // Nothing is running after the first round was asked for (for example a
    // pack with no playable Mystery word): a tap must not leave the toy with
    // no round, so start one. Never while any round or outcome is running.
    if (roundBegun && store.getState().phase === 'idle' && mystery.getState().phase === 'idle') {
      startNextRound();
    }
  }

  // ── Build DOM ──────────────────────────────────────────────────────────
  const screenEl = document.createElement('div');
  screenEl.className = 'toy-screen';

  const shellHandle: ToyShellHandle = createToyShell({
    store,
    mystery,
    router,
    engine,
    settings,
    onReplay: () => { void doReplay(); },
    getRevealLetters: () => revealLetters,
  });

  // Wire the reveal renderer
  renderReveal = (): void => {
    shellHandle.triggerRevealUpdate();
  };

  // ── No-voice hint (SNAP-6.10) ──────────────────────────────────────────
  // A custom word has no pre-voiced audio. If the browser has no voice API
  // either, show the word on the LCD so the child can still read it.
  const voiceHint = document.createElement('div');
  voiceHint.className = 'lcd-text lcd-hint';
  voiceHint.hidden = true;
  shellHandle.element.querySelector('.lcd-strip')?.appendChild(voiceHint);

  function renderVoiceHint(): void {
    const { phase, target } = store.getState();
    const show =
      (phase === 'listening' || phase === 'typing') &&
      target !== null &&
      target.audioUrl === undefined &&
      !hasSpeechVoice();
    voiceHint.hidden = !show;
    voiceHint.textContent = show && target !== null ? `WORD: ${target.word.toUpperCase()}` : '';
  }
  const unsubVoiceHint = store.subscribe(renderVoiceHint);
  renderVoiceHint();

  const modeSelector = createModeSelector({ store, onSelect: selectMode });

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
  if (showSplash) container.appendChild(splash);

  // ── Audio unlock + first round ─────────────────────────────────────────
  let started = false;
  let tornDown = false;

  function handleStart(): void {
    if (started) return;
    started = true;
    splash.remove();
    // Load this pack's cards (at most 500 ms, never rejects) before the first pick.
    void practice
      .loadPack(pack.id)
      .catch(() => undefined)
      .then(() => {
        if (tornDown) return;
        startNextRound();
        roundBegun = true;
      });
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

    // Don't intercept keys when a form control has focus (the pack picker is a SELECT)
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const key = e.key;

    if (key === ' ' || key === 'Spacebar') {
      e.preventDefault();
      void doReplay();
      return;
    }

    if (key === 'Backspace') {
      e.preventDefault();
      // Mystery Word: Backspace does nothing, no sound (MYST-2.3).
      if (router.isMysteryActive()) return;
      engine.play('key-click');
      store.dispatch({ type: 'BACKSPACE' });
      return;
    }

    if (key === 'Enter') {
      e.preventDefault();
      if (router.isMysteryActive()) return;
      store.dispatch({ type: 'SUBMIT' });
      return;
    }

    if (/^[a-zA-Z]$/.test(key)) {
      e.preventDefault();
      // A guess in a Mystery round, otherwise the key click plus LETTER.
      router.letter(key.toUpperCase());
      return;
    }
  }

  // Touch / click on splash
  splash.addEventListener('click', handleStart);
  function handleSplashKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') handleStart();
  }
  splash.addEventListener('keydown', handleSplashKey);

  window.addEventListener('keydown', handleKeyDown);

  // Without the splash, start the first round straight away.
  if (!showSplash) handleStart();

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
    if (tornDown) return;
    tornDown = true;
    // The engine is shared by every screen. Stop this screen's voice (the rest
    // of a Say It letter sequence, a late clip, a late /api/say result) now:
    // the screen switcher runs this before it mounts the next screen, so the
    // new screen's first word is never cut off (mode-switch-now MS-15).
    engine.stopVoice();
    window.removeEventListener('keydown', handleKeyDown);
    splash.removeEventListener('click', handleStart);
    splash.removeEventListener('keydown', handleSplashKey);
    unsubStore();
    unsubMystery();
    unsubVoiceHint();
    unsubSettings();
    shellHandle.destroy();
    modeSelector.destroy();
    mystery.destroy();
    clearRevealTimers();
    screenEl.remove();
    splash.remove();
    bgParticles.remove();
  }

  return teardown;
}
