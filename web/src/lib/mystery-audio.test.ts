/**
 * mystery-audio.test.ts — Voice handlers of Mystery Word, with a fake engine
 * and fake speech (no network, no real audio).
 */

import { describe, expect, it, vi } from 'vitest';
import { createMysteryAudio } from './mystery-audio.js';
import type { MysteryAudioDeps } from './mystery-audio.js';
import type { WordEntry } from '../../../shared/types/index.js';

function setup(opts: { played?: boolean; quiet?: boolean } = {}) {
  const playLetter = vi.fn<(letter: string) => Promise<boolean>>().mockResolvedValue(opts.played ?? true);
  const speakEntry = vi
    .fn<(entry: WordEntry, o?: { isCurrent?: () => boolean }) => Promise<'audio' | 'speech' | 'none'>>()
    .mockResolvedValue('audio');
  const speakFallback = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  const deps: MysteryAudioDeps = {
    engine: { playLetter, speakEntry },
    isQuiet: () => opts.quiet ?? false,
    speakFallback,
  };
  return { audio: createMysteryAudio(deps), playLetter, speakEntry, speakFallback };
}

const builtIn: WordEntry = { word: 'cat', audioUrl: '/audio/words/cat.mp3' };
const custom: WordEntry = { word: 'zebra' };

describe('speakLetter', () => {
  it('plays the static letter clip and does not use the browser voice', async () => {
    const { audio, playLetter, speakFallback } = setup();
    await audio.speakLetter('a');
    expect(playLetter).toHaveBeenCalledWith('a');
    expect(speakFallback).not.toHaveBeenCalled();
  });

  it('uses the browser voice with the capital letter when the clip did not play', async () => {
    const { audio, speakFallback } = setup({ played: false });
    await audio.speakLetter('q');
    expect(speakFallback).toHaveBeenCalledWith('Q');
  });

  it('is not suppressed by quiet mode (the clip answers the key press)', async () => {
    const { audio, playLetter } = setup({ quiet: true });
    await audio.speakLetter('b');
    expect(playLetter).toHaveBeenCalledWith('b');
  });

  it('does not throw when the engine rejects', async () => {
    const { audio, playLetter } = setup();
    playLetter.mockRejectedValue(new Error('boom'));
    await expect(audio.speakLetter('c')).resolves.toBeUndefined();
  });
});

describe('speakWord (end of the round)', () => {
  it('speaks the entry through speakEntry with isCurrent', async () => {
    const { audio, speakEntry } = setup();
    const isCurrent = (): boolean => true;
    await audio.speakWord(builtIn, isCurrent);
    expect(speakEntry).toHaveBeenCalledWith(builtIn, { isCurrent });
  });

  it('a custom word (no audioUrl) goes to speakEntry as well', async () => {
    const { audio, speakEntry } = setup();
    await audio.speakWord(custom, () => true);
    expect(speakEntry).toHaveBeenCalledOnce();
    expect(speakEntry.mock.calls[0]?.[0]).toEqual(custom);
  });

  it('is skipped in quiet mode and still resolves', async () => {
    const { audio, speakEntry } = setup({ quiet: true });
    await expect(audio.speakWord(builtIn, () => true)).resolves.toBeUndefined();
    expect(speakEntry).not.toHaveBeenCalled();
  });

  it('counts a rejected voice as done', async () => {
    const { audio, speakEntry } = setup();
    speakEntry.mockRejectedValue(new Error('boom'));
    await expect(audio.speakWord(builtIn, () => true)).resolves.toBeUndefined();
  });
});

describe('hearIt', () => {
  it('speaks the whole word, also in quiet mode', async () => {
    const { audio, speakEntry } = setup({ quiet: true });
    await audio.hearIt(builtIn);
    expect(speakEntry).toHaveBeenCalledWith(builtIn);
  });

  it('does not throw when the engine rejects', async () => {
    const { audio, speakEntry } = setup();
    speakEntry.mockRejectedValue(new Error('boom'));
    await expect(audio.hearIt(custom)).resolves.toBeUndefined();
  });
});
