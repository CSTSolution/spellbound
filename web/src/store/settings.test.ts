/**
 * settings.test.ts — Unit tests for the SettingsStore.
 *
 * All localStorage and matchMedia access is injected so these tests run
 * in Node without a browser.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createSettingsStore } from './settings.js';
import type { StorageLike, MatchMediaFn } from './settings.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeStorage(initial: Record<string, string> = {}): StorageLike {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
}

function makeMatchMedia(matches: boolean): MatchMediaFn {
  return (_query: string) => ({ matches });
}

// Each describe block that uses emptyStorage gets a fresh instance via
// beforeEach so mutations in one test never bleed into the next.
let emptyStorage: StorageLike;
const noMatchMedia: MatchMediaFn | null = null;

beforeEach(() => {
  emptyStorage = makeStorage();
});

// ---------------------------------------------------------------------------
// S1 — Defaults when storage is empty and matchMedia is unavailable
// ---------------------------------------------------------------------------

describe('S1 — defaults', () => {
  it('all flags default to false when storage is empty and matchMedia unavailable', () => {
    const store = createSettingsStore(emptyStorage, noMatchMedia);
    const state = store.getState();
    expect(state.reducedMotion).toBe(false);
    expect(state.quietMode).toBe(false);
    expect(state.dyslexiaFont).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// S2 — Reads reducedMotion from localStorage
// ---------------------------------------------------------------------------

describe('S2 — reads reducedMotion from localStorage', () => {
  it('returns true when spellbound-reduced-motion is "true" in storage', () => {
    const storage = makeStorage({ 'spellbound-reduced-motion': 'true' });
    const store = createSettingsStore(storage, noMatchMedia);
    expect(store.getState().reducedMotion).toBe(true);
  });

  it('returns false when spellbound-reduced-motion is "false" in storage', () => {
    const storage = makeStorage({ 'spellbound-reduced-motion': 'false' });
    const store = createSettingsStore(storage, noMatchMedia);
    expect(store.getState().reducedMotion).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// S3 — Falls back to OS preference when localStorage has no reducedMotion
// ---------------------------------------------------------------------------

describe('S3 — OS reduced-motion preference fallback', () => {
  it('reads true from matchMedia when storage has no stored value', () => {
    const store = createSettingsStore(emptyStorage, makeMatchMedia(true));
    expect(store.getState().reducedMotion).toBe(true);
  });

  it('reads false from matchMedia when storage has no stored value', () => {
    const store = createSettingsStore(emptyStorage, makeMatchMedia(false));
    expect(store.getState().reducedMotion).toBe(false);
  });

  it('prefers localStorage over matchMedia when both are available', () => {
    const storage = makeStorage({ 'spellbound-reduced-motion': 'false' });
    // matchMedia says true, but storage says false → storage wins
    const store = createSettingsStore(storage, makeMatchMedia(true));
    expect(store.getState().reducedMotion).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// S4 — Setter notifies subscribers
// ---------------------------------------------------------------------------

describe('S4 — setters notify subscribers', () => {
  it('calls subscriber after setQuietMode', () => {
    const store = createSettingsStore(emptyStorage, noMatchMedia);
    const listener = vi.fn();
    store.subscribe(listener);
    store.setQuietMode(true);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('calls subscriber after setReducedMotion', () => {
    const store = createSettingsStore(emptyStorage, noMatchMedia);
    const listener = vi.fn();
    store.subscribe(listener);
    store.setReducedMotion(true);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('calls subscriber after setDyslexiaFont', () => {
    const store = createSettingsStore(emptyStorage, noMatchMedia);
    const listener = vi.fn();
    store.subscribe(listener);
    store.setDyslexiaFont(true);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('unsubscribe stops notifications', () => {
    const store = createSettingsStore(emptyStorage, noMatchMedia);
    const listener = vi.fn();
    const unsub = store.subscribe(listener);
    unsub();
    store.setQuietMode(true);
    expect(listener).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// S5 — Setter persists to localStorage
// ---------------------------------------------------------------------------

describe('S5 — setters persist to localStorage', () => {
  it('setDyslexiaFont writes to storage', () => {
    const setItemSpy = vi.fn();
    const storage: StorageLike = { getItem: () => null, setItem: setItemSpy };
    const store = createSettingsStore(storage, noMatchMedia);
    store.setDyslexiaFont(true);
    expect(setItemSpy).toHaveBeenCalledWith('spellbound-dyslexia-font', 'true');
  });

  it('setQuietMode writes to storage', () => {
    const setItemSpy = vi.fn();
    const storage: StorageLike = { getItem: () => null, setItem: setItemSpy };
    const store = createSettingsStore(storage, noMatchMedia);
    store.setQuietMode(true);
    expect(setItemSpy).toHaveBeenCalledWith('spellbound-quiet', 'true');
  });

  it('setReducedMotion writes to storage', () => {
    const setItemSpy = vi.fn();
    const storage: StorageLike = { getItem: () => null, setItem: setItemSpy };
    const store = createSettingsStore(storage, noMatchMedia);
    store.setReducedMotion(true);
    expect(setItemSpy).toHaveBeenCalledWith('spellbound-reduced-motion', 'true');
  });
});

// ---------------------------------------------------------------------------
// S6 — Broken localStorage is swallowed
// ---------------------------------------------------------------------------

describe('S6 — broken localStorage is swallowed', () => {
  it('does not throw during init when getItem throws', () => {
    const brokenStorage: StorageLike = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(() => createSettingsStore(brokenStorage, noMatchMedia)).not.toThrow();
  });

  it('does not throw when setItem throws', () => {
    const brokenStorage: StorageLike = {
      getItem: () => null,
      setItem: () => { throw new Error('quota exceeded'); },
    };
    const store = createSettingsStore(brokenStorage, noMatchMedia);
    expect(() => store.setQuietMode(true)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// State immutability check
// ---------------------------------------------------------------------------

describe('state snapshot is up-to-date after each setter', () => {
  it('getState reflects the new value after setQuietMode', () => {
    const store = createSettingsStore(emptyStorage, noMatchMedia);
    expect(store.getState().quietMode).toBe(false);
    store.setQuietMode(true);
    expect(store.getState().quietMode).toBe(true);
    store.setQuietMode(false);
    expect(store.getState().quietMode).toBe(false);
  });

  it('getState reflects the new value after setDyslexiaFont', () => {
    const store = createSettingsStore(emptyStorage, noMatchMedia);
    store.setDyslexiaFont(true);
    expect(store.getState().dyslexiaFont).toBe(true);
  });
});
