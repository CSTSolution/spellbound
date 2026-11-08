/**
 * main.ts — Composition root for the Spellbound web app.
 *
 * Creates the AudioEngine, wires it into the RoundStore effect handlers,
 * and shows one screen at a time through the screen switcher:
 *   - the toy area: pack picker + "Grown-ups" button + ToyScreen;
 *   - the parent area (behind the parent gate): Snap a list, Progress, saved lists.
 *
 * Import order: styles first so Vite bundles them into the CSS output.
 *
 * Refs: SNAP-1.1, SNAP-6.3, SNAP-6.4, SNAP-6.10; snap-a-list design 4.4;
 * PV-6.2 (one card store shared by the practice engine and the Progress section).
 */

import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/keypad.css';
import './styles/parent.css';
import './styles/mystery.css';

import { getDefaultEngine } from './audio/engine.js';
import { createRoundStore } from './store/round.js';
import { createPracticeEngine } from './store/practice.js';
import { getDefaultSettings } from './store/settings.js';
import { mountToyScreen } from './screens/ToyScreen.js';
import { mountParentScreen } from './screens/ParentScreen.js';
import { mountSnapListScreen } from './screens/SnapListScreen.js';
import { createScreenSwitcher } from './screens/screen-switcher.js';
import { createPackPicker } from './components/PackPicker.js';
import { createSafeStorage, defaultStorageBackend } from './lib/safe-storage.js';
import { createCustomPackStore } from './lib/custom-packs.js';
import { withCardCleanup } from './lib/custom-pack-cleanup.js';
import { createDefaultCardStore } from './lib/card-store-default.js';
import { defaultClock } from './lib/clock.js';
import { createApiClient } from './lib/api-client.js';
import { downscaleToJpeg } from './lib/image-downscale.js';
import { findPack, listPacks } from './lib/packs.js';
import { textEl } from './lib/dom-text.js';
import { createOnlineStatus, defaultOnlineStatusDeps } from './lib/online-status.js';
import { defaultSwRegisterDeps, registerServiceWorker } from './lib/sw-register.js';

// ---------------------------------------------------------------------------
// Settings store (reducedMotion, quietMode, dyslexiaFont)
// ---------------------------------------------------------------------------

const settings = getDefaultSettings();

// Apply the flags on <html> for every screen (ToyScreen also does this while mounted).
function applySettingsToDocument(): void {
  const s = settings.getState();
  document.documentElement.dataset['reducedMotion'] = String(s.reducedMotion);
  document.documentElement.dataset['dyslexiaFont'] = String(s.dyslexiaFont);
}
applySettingsToDocument();
settings.subscribe(applySettingsToDocument);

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
// Practice engine (cards on this device only: IndexedDB, else memory)
// ---------------------------------------------------------------------------

const cardStore = createDefaultCardStore();

const practice = createPracticeEngine({
  store: cardStore,
  clock: defaultClock,
  now: () => Date.now(),
  random: Math.random,
});

// ---------------------------------------------------------------------------
// Round store
// ---------------------------------------------------------------------------

const store = createRoundStore({
  playSfx: (name) => {
    engine.play(name);
  },

  speakWord: async (word) => {
    // Built-in words play their pre-voiced MP3 (speech if it fails); custom
    // words that are say words ask /api/say first, with the browser voice as
    // the fallback (SNAP-6.10, VOICE-9). A round that moved on drops the result.
    const target = store.getState().target;
    await engine.speakEntry(target !== null && target.word === word ? target : { word }, {
      isCurrent: () => store.getState().target?.word === word,
    });
  },

  spellLetters: async (word) => {
    // Spell out each letter with 400 ms gaps (REQ-1.4).
    // AudioEngine.playLetterSequence uses speakWithFallback for any letter
    // whose MP3 is missing, so Say It mode is never silent.
    await engine.playLetterSequence(word);
  },

  recordSrs: (word, outcome) => {
    practice.record(word, outcome);
  },

  scheduleTimer: (ms, event, dispatch) => {
    const id = setTimeout(() => dispatch(event), ms);
    return () => clearTimeout(id);
  },
});

// ---------------------------------------------------------------------------
// Device storage, custom packs, API client (Snap a list only)
// ---------------------------------------------------------------------------

const storage = createSafeStorage(defaultStorageBackend());
const customPacks = withCardCleanup(createCustomPackStore(storage), practice);
const api = createApiClient({ fetch: (url, init) => fetch(url, init), storage });

// Custom words are voiced by /api/say; built-in words and letters never use it (VOICE-9.3, 9.4).
engine.setSayFetcher((word, signal) => api.fetchSay(word, signal));

// The offline hint (navigator.onLine === false). While it is set, custom words
// skip /api/say and Snap a list says so; the toy screen shows nothing (PWA-7.5, PWA-7.7).
const online = createOnlineStatus(defaultOnlineStatusDeps());
engine.setOnlineProbe(() => online.isOffline());

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

const switcher = createScreenSwitcher(document.body);
let currentPackId = 'level-1';

function showToy(showSplash: boolean): void {
  switcher.show((el) => {
    const packs = listPacks(customPacks.list());
    const pack = findPack(packs, currentPackId);
    if (pack === undefined) throw new Error('No word packs');
    currentPackId = pack.id;

    const area = document.createElement('div');
    area.className = 'toy-area';

    const bar = document.createElement('div');
    bar.className = 'toy-bar';
    const picker = createPackPicker({
      packs,
      selectedId: pack.id,
      onChange: (id) => {
        currentPackId = id;
        showToy(false);
      },
    });
    const grownUps = document.createElement('button');
    grownUps.type = 'button';
    grownUps.className = 'big-btn toy-bar__parent';
    const icon = textEl('span', 'btn-icon', '🔒');
    icon.setAttribute('aria-hidden', 'true');
    grownUps.append(icon, textEl('span', '', 'Grown-ups'));
    grownUps.addEventListener('click', showParent);
    bar.append(picker, grownUps);

    const toyMount = document.createElement('div');
    toyMount.className = 'toy-mount';
    area.append(bar, toyMount);
    el.appendChild(area);

    const teardownToy = mountToyScreen(toyMount, store, engine, pack, settings, practice, { showSplash });
    return () => {
      teardownToy();
      area.remove();
    };
  });
}

function showParent(): void {
  switcher.show((el) =>
    mountParentScreen(el, {
      packs: customPacks,
      onBack: () => showToy(false),
      reducedMotion: () => settings.getState().reducedMotion,
      progress: {
        cards: cardStore,
        listPacks: () => listPacks(customPacks.list()),
        subscribePacks: (listener) => customPacks.subscribe(listener),
        lastPackId: () => currentPackId,
        now: () => Date.now(),
        clock: defaultClock,
        forgetPack: (id) => practice.deletePack(id),
      },
      mountSnap: (container, onExit) =>
        mountSnapListScreen(container, {
          api,
          downscale: (file) => downscaleToJpeg(file),
          packs: customPacks,
          onExit,
          online,
          onPlay: (packId) => {
            currentPackId = packId;
            showToy(false);
          },
        }),
    }),
  );
}

showToy(true);

// Last line: the service worker registers in the production build only, after
// load and idle, and any failure is ignored (PWA-6).
registerServiceWorker(defaultSwRegisterDeps());
