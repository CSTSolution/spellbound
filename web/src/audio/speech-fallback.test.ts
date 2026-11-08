/**
 * speech-fallback.test.ts — Tests for the Web Speech API fallback module.
 *
 * Uses a fake SpeechSynthesis object so no real browser is needed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  speakWithFallback,
  speakLettersWithFallback,
  cancelSpeech,
  setSpeechSynthOverride,
  setUtteranceFactory,
  type SpeechSynthesisLike,
  type UtteranceLike,
} from './speech-fallback.js';

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  // Reset overrides between tests
  setSpeechSynthOverride(null);
  setUtteranceFactory((_text: string) => {
    const u: UtteranceLike = {
      lang: 'en-US',
      rate: 0.8,
      onend: null,
      onerror: null,
    };
    return u;
  });
});

describe('speakWithFallback', () => {
  it('resolves immediately when no speechSynthesis is available', async () => {
    setSpeechSynthOverride(null);
    // No override, no globalThis.speechSynthesis in test env → should resolve
    await expect(speakWithFallback('hello')).resolves.toBeUndefined();
  });

  it('calls synth.speak and resolves when onend fires', async () => {
    let lastUtterance: UtteranceLike | null = null;
    const fakeSynth: SpeechSynthesisLike = {
      speak(u) { lastUtterance = u; },
      cancel() {},
    };
    setSpeechSynthOverride(fakeSynth);

    const promise = speakWithFallback('cat');
    // Simulate speech ending
    expect(lastUtterance).not.toBeNull();
    lastUtterance!.onend?.();
    await expect(promise).resolves.toBeUndefined();
  });

  it('resolves (does not reject) when onerror fires', async () => {
    let lastUtterance: UtteranceLike | null = null;
    const fakeSynth: SpeechSynthesisLike = {
      speak(u) { lastUtterance = u; },
      cancel() {},
    };
    setSpeechSynthOverride(fakeSynth);

    const promise = speakWithFallback('cat');
    lastUtterance!.onerror?.({ error: 'network' });
    await expect(promise).resolves.toBeUndefined();
  });

  it('sets lang=en-US and rate≈0.8 on the utterance', async () => {
    let capturedUtterance: UtteranceLike | null = null;
    const fakeSynth: SpeechSynthesisLike = {
      speak(u) { capturedUtterance = u; u.onend?.(); },
      cancel() {},
    };
    setSpeechSynthOverride(fakeSynth);

    await speakWithFallback('hello');
    expect(capturedUtterance!.lang).toBe('en-US');
    expect(capturedUtterance!.rate).toBeCloseTo(0.8);
  });
});

describe('speakLettersWithFallback', () => {
  it('speaks each letter in sequence', async () => {
    const spoken: string[] = [];

    // Fast-path: override with zero-gap and immediate end
    const fakeSynth: SpeechSynthesisLike = {
      speak(u) { spoken.push('spoken'); u.onend?.(); },
      cancel() {},
    };
    setSpeechSynthOverride(fakeSynth);

    // Use 0 ms gap so the test runs fast
    await speakLettersWithFallback('cat', 0);

    // 3 letters → 3 speak calls
    expect(spoken).toHaveLength(3);
  });

  it('resolves when no speechSynthesis is available', async () => {
    setSpeechSynthOverride(null);
    await expect(speakLettersWithFallback('dog', 0)).resolves.toBeUndefined();
  });

  it('calls speak once per letter', async () => {
    const callCount = { n: 0 };
    const fakeSynth: SpeechSynthesisLike = {
      speak(u) { callCount.n++; u.onend?.(); },
      cancel() {},
    };
    setSpeechSynthOverride(fakeSynth);

    await speakLettersWithFallback('hello', 0);
    expect(callCount.n).toBe(5); // h-e-l-l-o
  });

  it('uses uppercase letters', async () => {
    const texts: string[] = [];
    setUtteranceFactory((text) => {
      texts.push(text);
      return { lang: 'en-US', rate: 0.8, onend: null, onerror: null };
    });
    const fakeSynth: SpeechSynthesisLike = {
      speak(u) { u.onend?.(); },
      cancel() {},
    };
    setSpeechSynthOverride(fakeSynth);

    await speakLettersWithFallback('cat', 0);
    expect(texts).toEqual(['C', 'A', 'T']);
  });
});

describe('setSpeechSynthOverride', () => {
  it('null override causes immediate resolution without speaking', async () => {
    const speakSpy = vi.fn();
    const fakeSynth: SpeechSynthesisLike = {
      speak: speakSpy,
      cancel() {},
    };
    setSpeechSynthOverride(fakeSynth);
    // Now clear it
    setSpeechSynthOverride(null);
    await speakWithFallback('test');
    expect(speakSpy).not.toHaveBeenCalled();
  });
});

describe('cancelSpeech (quiet-autoplay QA-5.1)', () => {
  it('calls cancel once on the synth', () => {
    const cancel = vi.fn();
    setSpeechSynthOverride({ speak: () => undefined, cancel });
    cancelSpeech();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('does not throw when there is no synth', () => {
    setSpeechSynthOverride(null);
    expect(() => cancelSpeech()).not.toThrow();
  });

  it('does not throw when cancel throws', () => {
    setSpeechSynthOverride({
      speak: () => undefined,
      cancel: () => {
        throw new Error('blocked');
      },
    });
    expect(() => cancelSpeech()).not.toThrow();
  });
});
