/**
 * main.ts — Composition root for the Spellbound web app.
 *
 * Creates the AudioEngine, wires it into the RoundStore effect handlers,
 * selects the starting word pack (Level 1), and mounts ToyScreen.
 *
 * Import order: styles first so Vite bundles them into the CSS output.
 */

import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/keypad.css';

import { getDefaultEngine } from './audio/engine.js';
import { createRoundStore } from './store/round.js';
import { getDefaultSettings } from './store/settings.js';
import { BUILT_IN_PACKS } from '../../shared/packs/built-in.js';
import { mountToyScreen } from './screens/ToyScreen.js';
import { speakWithFallback } from './audio/speech-fallback.js';

// ---------------------------------------------------------------------------
// Settings store (reducedMotion, quietMode, dyslexiaFont)
// ---------------------------------------------------------------------------

const settings = getDefaultSettings();

// ---------------------------------------------------------------------------
// Audio engine
// ---------------------------------------------------------------------------

const engine = getDefaultEngine();

// Register a global error handler for audio failures (non-fatal logging)
engine.onError = (err) => {
  console.warn('[Spellbound AudioEngine]', err);
};

// Apply initial quiet mode from settings
if (settings.getState().quietMode) {
  engine.setQuiet(true);
}

// ---------------------------------------------------------------------------
// Round store
// ---------------------------------------------------------------------------

const store = createRoundStore({
  playSfx: (name) => {
    engine.play(name);
  },

  speakWord: async (word) => {
    // Try the pre-voiced MP3 first; fall back to Web Speech API when missing.
    const played = await engine.playWord(word);
    if (!played) {
      await speakWithFallback(word);
    }
  },

  spellLetters: async (word) => {
    // Spell out each letter with 400 ms gaps (REQ-1.4).
    // AudioEngine.playLetterSequence uses speakWithFallback for any letter
    // whose MP3 is missing, so Say It mode is never silent.
    await engine.playLetterSequence(word);
  },

  recordSrs: (word, outcome) => {
    // SRS storage via IndexedDB — wired in a later phase
    console.debug('[Spellbound SRS]', word, outcome);
  },

  scheduleTimer: (ms, event, dispatch) => {
    const id = setTimeout(() => dispatch(event), ms);
    return () => clearTimeout(id);
  },
});

// ---------------------------------------------------------------------------
// Select starting pack (Level 1) and mount screen
// ---------------------------------------------------------------------------

const level1 = BUILT_IN_PACKS.find((p) => p.id === 'level-1');
if (level1 === undefined) {
  throw new Error('Built-in Level 1 pack not found');
}

const body = document.body;
mountToyScreen(body, store, engine, level1, settings);
