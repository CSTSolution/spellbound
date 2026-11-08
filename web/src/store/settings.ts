/**
 * settings.ts — User-preference settings store for Spellbound.
 *
 * Holds the three persistent user preferences:
 *   - reducedMotion: suppress animations
 *   - quietMode: suppress SFX and the voice that starts by itself (a voice the child asks for still plays)
 *   - dyslexiaFont: swap non-LCD text to a dyslexia-friendly font stack
 *
 * All localStorage access is wrapped in try/catch so the app works in
 * private-browsing mode or when storage is blocked.
 *
 * Initialisation:
 *   1. Read each key from localStorage (try/catch).
 *   2. If reducedMotion has no stored value, fall back to the OS preference
 *      via matchMedia('(prefers-reduced-motion: reduce)').matches (try/catch).
 *   3. Default for all: false.
 *
 * Side-effects on DOM/audio are NOT applied here — the caller (ToyScreen /
 * ToyShell / main.ts) wires them via subscribe(). This keeps the store pure
 * and easily testable.
 *
 * Refs: REQ-4.3, REQ-5.3, REQ-6.3, design.md motion rules, typography.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SettingsState = {
  readonly reducedMotion: boolean;
  readonly quietMode: boolean;
  readonly dyslexiaFont: boolean;
};

export type SettingsStore = {
  getState: () => SettingsState;
  setReducedMotion: (on: boolean) => void;
  setQuietMode: (on: boolean) => void;
  setDyslexiaFont: (on: boolean) => void;
  subscribe: (listener: () => void) => () => void; // returns unsubscribe fn
};

// ---------------------------------------------------------------------------
// localStorage key constants
// ---------------------------------------------------------------------------

const KEY_REDUCED_MOTION = 'spellbound-reduced-motion';
const KEY_QUIET_MODE = 'spellbound-quiet';
const KEY_DYSLEXIA_FONT = 'spellbound-dyslexia-font';

// ---------------------------------------------------------------------------
// Dependency-injected interfaces (for testability)
// ---------------------------------------------------------------------------

export type StorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

export type MatchMediaFn = (query: string) => { matches: boolean };

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Creates a settings store.
 *
 * @param storage    localStorage-compatible storage (injected for tests).
 *                   Defaults to `globalThis.localStorage` if available, else null.
 * @param matchMedia matchMedia function (injected for tests).
 *                   Defaults to `globalThis.matchMedia` if available, else null.
 */
export function createSettingsStore(
  storage?: StorageLike | null,
  matchMedia?: MatchMediaFn | null,
): SettingsStore {
  // Resolve defaults
  const _storage = storage !== undefined ? storage : safeGlobalStorage();
  const _matchMedia = matchMedia !== undefined ? matchMedia : safeGlobalMatchMedia();

  // ── Read initial values ──────────────────────────────────────────────────
  const storedReduced = readBool(_storage, KEY_REDUCED_MOTION);
  const storedQuiet = readBool(_storage, KEY_QUIET_MODE);
  const storedDyslexia = readBool(_storage, KEY_DYSLEXIA_FONT);

  // Fall back to OS preference for reducedMotion when not stored
  const osReducedMotion =
    storedReduced === null
      ? readOsReducedMotion(_matchMedia)
      : null;

  let state: SettingsState = {
    reducedMotion: storedReduced ?? osReducedMotion ?? false,
    quietMode: storedQuiet ?? false,
    dyslexiaFont: storedDyslexia ?? false,
  };

  const listeners = new Set<() => void>();

  function notify(): void {
    for (const listener of listeners) listener();
  }

  function update(patch: Partial<SettingsState>): void {
    state = { ...state, ...patch };
    notify();
  }

  // ── Public API ─────────────────────────────────────────────────────────

  function getState(): SettingsState {
    return state;
  }

  function setReducedMotion(on: boolean): void {
    writeBool(_storage, KEY_REDUCED_MOTION, on);
    update({ reducedMotion: on });
  }

  function setQuietMode(on: boolean): void {
    writeBool(_storage, KEY_QUIET_MODE, on);
    update({ quietMode: on });
  }

  function setDyslexiaFont(on: boolean): void {
    writeBool(_storage, KEY_DYSLEXIA_FONT, on);
    update({ dyslexiaFont: on });
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { getState, setReducedMotion, setQuietMode, setDyslexiaFont, subscribe };
}

// ---------------------------------------------------------------------------
// Module-level default singleton for app use
// ---------------------------------------------------------------------------

let _defaultSettings: SettingsStore | null = null;

/**
 * Returns the shared SettingsStore for the app.
 * Created lazily on first call.
 */
export function getDefaultSettings(): SettingsStore {
  if (_defaultSettings === null) {
    _defaultSettings = createSettingsStore();
  }
  return _defaultSettings;
}

/**
 * Replace the default singleton (for tests / storybook).
 * Pass null to reset.
 */
export function setDefaultSettings(store: SettingsStore | null): void {
  _defaultSettings = store;
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

function safeGlobalStorage(): StorageLike | null {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
      ? (globalThis.localStorage as StorageLike)
      : null;
  } catch {
    return null;
  }
}

function safeGlobalMatchMedia(): MatchMediaFn | null {
  try {
    return typeof globalThis !== 'undefined' && 'matchMedia' in globalThis
      ? (globalThis.matchMedia.bind(globalThis) as MatchMediaFn)
      : null;
  } catch {
    return null;
  }
}

function readBool(storage: StorageLike | null, key: string): boolean | null {
  if (storage === null) return null;
  try {
    const v = storage.getItem(key);
    if (v === 'true') return true;
    if (v === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

function writeBool(storage: StorageLike | null, key: string, value: boolean): void {
  if (storage === null) return;
  try {
    storage.setItem(key, String(value));
  } catch {
    // Silently swallow — storage may be full or blocked.
  }
}

function readOsReducedMotion(matchMedia: MatchMediaFn | null): boolean | null {
  if (matchMedia === null) return null;
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return null;
  }
}
