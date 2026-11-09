// @vitest-environment happy-dom
/**
 * ToyScreen.replay.test.ts — Replay in Spell mode tries the recorded MP3 first
 * and speaks only when it did not play (toy-lifecycle bugfix, problem 3).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const speakWithFallback = vi.hoisted(() => vi.fn<(word: string) => Promise<void>>());

vi.mock('../audio/speech-fallback.js', () => ({
  speakWithFallback,
  speakLettersWithFallback: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  hasSpeechVoice: () => true,
}));

import { createRoundStore } from '../store/round.js';
import { createSettingsStore } from '../store/settings.js';
import { mountToyScreen } from './ToyScreen.js';
import type { AudioEngine } from '../audio/engine.js';
import type { PracticeEngine } from '../store/practice.js';
import type { WordEntry, WordPack } from '../../../shared/types/index.js';

/** A practice engine whose cards never finish loading, so the test drives the round itself. */
const practice: PracticeEngine = {
  loadPack: () => new Promise<void>(() => undefined),
  next: () => null,
  record: () => undefined,
  deletePack: () => undefined,
};

function setup(entry: WordEntry, played: boolean) {
  const playWord = vi.fn<(word: string) => Promise<boolean>>().mockResolvedValue(played);
  const engine = {
    play: vi.fn(),
    playWord,
    playLetterSequence: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    setQuiet: vi.fn(),
    stopVoice: vi.fn(),
    onError: undefined,
  } as unknown as AudioEngine;

  const mem = new Map<string, string>();
  const settings = createSettingsStore(
    { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
    null,
  );
  const store = createRoundStore({
    playSfx: vi.fn(),
    speakWord: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    spellLetters: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: () => () => undefined,
  });
  const pack: WordPack = { id: 'p', title: 'P', ageRange: { min: 6, max: 10 }, words: [entry] };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const teardown = mountToyScreen(container, store, engine, pack, settings, practice, { showSplash: false });

  // Put the round into `typing` for this entry, then clear the calls made so far.
  store.dispatch({ type: 'START', entry, mode: 'spell' });
  store.dispatch({ type: 'AUDIO_DONE' });
  playWord.mockClear();
  speakWithFallback.mockClear();

  const replay = (): void => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  };
  return { playWord, replay, teardown };
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

beforeEach(() => {
  speakWithFallback.mockReset();
  speakWithFallback.mockResolvedValue(undefined);
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('Replay in Spell mode', () => {
  it('plays the recorded MP3 and does not speak when it played', async () => {
    const { playWord, replay, teardown } = setup({ word: 'cat', audioUrl: '/audio/words/cat.mp3' }, true);
    replay();
    await flush();
    expect(playWord).toHaveBeenCalledWith('cat');
    expect(speakWithFallback).not.toHaveBeenCalled();
    teardown();
  });

  it('falls back to speech when the MP3 did not play', async () => {
    const { playWord, replay, teardown } = setup({ word: 'cat', audioUrl: '/audio/words/cat.mp3' }, false);
    replay();
    await flush();
    expect(playWord).toHaveBeenCalledWith('cat');
    expect(speakWithFallback).toHaveBeenCalledWith('cat');
    teardown();
  });

  it('speaks a custom word (no recording) without trying a guessed MP3 URL', async () => {
    const { playWord, replay, teardown } = setup({ word: 'zebra' }, true);
    replay();
    await flush();
    expect(playWord).not.toHaveBeenCalled();
    expect(speakWithFallback).toHaveBeenCalledWith('zebra');
    teardown();
  });
});
