/**
 * engine.test.ts — Unit tests for AudioEngine.
 *
 * All tests use a fake AudioContext injected through the constructor.
 * No real browser APIs, no network calls, no file I/O.
 *
 * Test groups:
 *  1. SFX — each recipe fires when play() is called (not in quiet mode)
 *  2. playWord — happy path (fetch → decode → buffer source start)
 *  3. playLetter — happy path
 *  4. Missing / failed audio — resolves quietly; calls onError
 *  5. preload — happy and error paths
 *  6. setQuiet / isQuiet — state and TTS bypass
 *  7. Audio P1 — fast-check property: quiet mode invariants
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { AudioEngine } from './engine.js';
import type { AudioBufferLike, AudioBufferSourceNodeLike, FullAudioContextLike, SayFetcher } from './engine.js';
import type { Clock } from '../lib/clock.js';
import type { SfxName } from './sfx.js';
import {
  setSpeechSynthOverride,
  setUtteranceFactory,
  type SpeechSynthesisLike,
  type UtteranceLike,
} from './speech-fallback.js';

// Reset speech-fallback overrides between tests so they don't bleed across groups.
afterEach(() => {
  setSpeechSynthOverride(null);
  setUtteranceFactory((_text: string): UtteranceLike => ({
    lang: 'en-US',
    rate: 0.8,
    onend: null,
    onerror: null,
  }));
});

// ---------------------------------------------------------------------------
// Fake AudioParam — satisfies the methods sfx.ts actually calls
// ---------------------------------------------------------------------------
function makeFakeAudioParam(): AudioParam {
  const param = {
    value: 0,
    automationRate: 'a-rate' as AutomationRate,
    defaultValue: 0,
    maxValue: 3.4e38,
    minValue: -3.4e38,
    setValueAtTime(_v: number, _t: number) { return param; },
    linearRampToValueAtTime(_v: number, _t: number) { return param; },
    exponentialRampToValueAtTime(_v: number, _t: number) { return param; },
    setTargetAtTime(_t: number, _s: number, _c: number) { return param; },
    setValueCurveAtTime(_vs: Iterable<number>, _s: number, _d: number) { return param; },
    cancelScheduledValues(_s: number) { return param; },
    cancelAndHoldAtTime(_s: number) { return param; },
  };
  return param as unknown as AudioParam;
}

// ---------------------------------------------------------------------------
// Fake AudioContext
// ---------------------------------------------------------------------------

/** Counters captured by a single fake context instance. */
interface FakeCtxRecording {
  gainNodesCreated: number;
  sourcesStarted: number;
  resumed: boolean;
  decodes: number;
}

/**
 * Build a minimal fake FullAudioContextLike.
 *
 * @param shouldDecodeSucceed  When false, decodeAudioData rejects (simulates
 *                             a missing / undecodable file).
 */
function makeFakeCtx(shouldDecodeSucceed = true): {
  ctx: FullAudioContextLike;
  rec: FakeCtxRecording;
} {
  const rec: FakeCtxRecording = {
    gainNodesCreated: 0,
    sourcesStarted: 0,
    resumed: false,
    decodes: 0,
  };

  const destination = {} as AudioDestinationNode;
  const fakeBuffer: AudioBufferLike = { duration: 0.5 };

  /** Minimal AudioNode stub re-used by both osc and gain fakes. */
  function makeNodeBase() {
    return {
      context: {} as BaseAudioContext,
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: 'max' as ChannelCountMode,
      channelInterpretation: 'speakers' as ChannelInterpretation,
      connect() { return {} as AudioNode; },
      disconnect() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return false; },
    };
  }

  const ctx: FullAudioContextLike = {
    currentTime: 0,
    state: 'running' as AudioContextState,
    destination,

    async resume(): Promise<void> {
      rec.resumed = true;
    },

    createOscillator(): OscillatorNode {
      return {
        ...makeNodeBase(),
        type: 'sine' as OscillatorType,
        frequency: makeFakeAudioParam(),
        detune: makeFakeAudioParam(),
        onended: null,
        start() {},
        stop() {},
      } as unknown as OscillatorNode;
    },

    createGain(): GainNode {
      rec.gainNodesCreated++;
      return {
        ...makeNodeBase(),
        gain: makeFakeAudioParam(),
      } as unknown as GainNode;
    },

    async decodeAudioData(_buf: ArrayBuffer): Promise<AudioBuffer> {
      rec.decodes++;
      if (!shouldDecodeSucceed) {
        throw new Error('Fake decode failure');
      }
      return fakeBuffer as unknown as AudioBuffer;
    },

    createBufferSource(): AudioBufferSourceNodeLike {
      const source: AudioBufferSourceNodeLike = {
        buffer: null,
        connect(_dest: AudioDestinationNode) {},
        start(_when?: number) {
          rec.sourcesStarted++;
        },
      };
      return source;
    },
  };

  return { ctx, rec };
}

/** Bytes that pass the MP3 check (an MPEG frame sync). Fixtures must look like MP3 (VOICE-9.10). */
function mp3Buffer(): ArrayBuffer {
  return Uint8Array.from([0xff, 0xfb, 0x90, 0x00, 1, 2, 3, 4]).buffer;
}

/** Always-succeeds fake fetch. */
const fakeFetch = async (_url: string): Promise<ArrayBuffer> => mp3Buffer();

/** Always-fails fake fetch (simulates 404 / network error). */
const failingFetch = async (url: string): Promise<ArrayBuffer> => {
  throw new Error(`Fake 404: ${url}`);
};

// ---------------------------------------------------------------------------
// 1. SFX tests
// ---------------------------------------------------------------------------

describe('AudioEngine — SFX', () => {
  const sfxNames: SfxName[] = ['key-click', 'correct', 'miss', 'reveal', 'found', 'spook'];

  for (const name of sfxNames) {
    it(`play('${name}') creates at least one gain node in the AudioContext`, () => {
      const { ctx, rec } = makeFakeCtx();
      const engine = new AudioEngine(() => ctx, fakeFetch);

      engine.play(name);

      expect(rec.gainNodesCreated).toBeGreaterThanOrEqual(1);
    });

    it(`play('${name}') creates NO gain nodes when quiet mode is on`, () => {
      const { ctx, rec } = makeFakeCtx();
      const engine = new AudioEngine(() => ctx, fakeFetch);
      engine.setQuiet(true);

      engine.play(name);

      expect(rec.gainNodesCreated).toBe(0);
    });
  }
});

// ---------------------------------------------------------------------------
// 2. playWord — happy path
// ---------------------------------------------------------------------------

describe('AudioEngine — playWord', () => {
  it('starts exactly one buffer source per playWord call', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);

    await engine.playWord('cat');

    expect(rec.sourcesStarted).toBe(1);
  });

  it('requests the correct URL: /audio/words/<lowercase-word>.mp3', async () => {
    const fetched: string[] = [];
    const trackingFetch = async (url: string): Promise<ArrayBuffer> => {
      fetched.push(url);
      return mp3Buffer();
    };
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, trackingFetch);

    await engine.playWord('Halloween');

    expect(fetched).toContain('/audio/words/halloween.mp3');
  });

  it('caches the decoded buffer — fetch is called only once per word', async () => {
    let fetchCount = 0;
    const countingFetch = async (_url: string): Promise<ArrayBuffer> => {
      fetchCount++;
      return mp3Buffer();
    };
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, countingFetch);

    await engine.playWord('cat');
    await engine.playWord('cat');

    expect(fetchCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 3. playLetter — happy path
// ---------------------------------------------------------------------------

describe('AudioEngine — playLetter', () => {
  it('starts exactly one buffer source per playLetter call', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);

    await engine.playLetter('A');

    expect(rec.sourcesStarted).toBe(1);
  });

  it('requests the correct URL: /audio/letters/<lowercase-letter>.mp3', async () => {
    const fetched: string[] = [];
    const trackingFetch = async (url: string): Promise<ArrayBuffer> => {
      fetched.push(url);
      return mp3Buffer();
    };
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, trackingFetch);

    await engine.playLetter('Z');

    expect(fetched).toContain('/audio/letters/z.mp3');
  });
});

// ---------------------------------------------------------------------------
// 4. Missing / failed audio — never throws, calls onError
// ---------------------------------------------------------------------------

describe('AudioEngine — missing / failed audio', () => {
  it('playWord resolves without throwing when fetch fails', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, failingFetch);

    await expect(engine.playWord('ghost')).resolves.toBe(false);
  });

  it('playWord resolves without throwing when decodeAudioData fails', async () => {
    const { ctx } = makeFakeCtx(false);
    const engine = new AudioEngine(() => ctx, fakeFetch);

    await expect(engine.playWord('ghost')).resolves.toBe(false);
  });

  it('playWord calls onError with the thrown error when fetch fails', async () => {
    const errors: unknown[] = [];
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, failingFetch);
    engine.onError = (err) => { errors.push(err); };

    await engine.playWord('ghost');

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(Error);
  });

  it('playLetter resolves without throwing when fetch fails', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, failingFetch);

    await expect(engine.playLetter('x')).resolves.toBe(false);
  });

  it('playWord returns true when fetch succeeds', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);

    await expect(engine.playWord('cat')).resolves.toBe(true);
  });

  it('playLetter returns true when fetch succeeds', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);

    await expect(engine.playLetter('c')).resolves.toBe(true);
  });

  it('playLetter returns false when fetch 404s', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, failingFetch);

    await expect(engine.playLetter('c')).resolves.toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 5. preload
// ---------------------------------------------------------------------------

describe('AudioEngine — preload', () => {
  it('resolves when all URLs decode successfully', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);

    await expect(
      engine.preload({ cat: '/audio/words/cat.mp3', dog: '/audio/words/dog.mp3' }),
    ).resolves.toBeUndefined();
  });

  it('resolves (not rejects) when URLs fail; reports errors via onError', async () => {
    const errors: unknown[] = [];
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, failingFetch);
    engine.onError = (err) => { errors.push(err); };

    await expect(
      engine.preload({ cat: '/audio/words/cat.mp3' }),
    ).resolves.toBeUndefined();

    expect(errors).toHaveLength(1);
  });

  it('an empty manifest resolves immediately', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);

    await expect(engine.preload({})).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 6. setQuiet / isQuiet
// ---------------------------------------------------------------------------

describe('AudioEngine — quiet mode', () => {
  it('isQuiet reflects setQuiet calls', () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);

    expect(engine.isQuiet).toBe(false);
    engine.setQuiet(true);
    expect(engine.isQuiet).toBe(true);
    engine.setQuiet(false);
    expect(engine.isQuiet).toBe(false);
  });

  it('playWord still plays in quiet mode — TTS is never suppressed (REQ-5.1)', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.setQuiet(true);

    await engine.playWord('cat');

    expect(rec.sourcesStarted).toBe(1);
  });

  it('playLetter still plays in quiet mode', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.setQuiet(true);

    await engine.playLetter('c');

    expect(rec.sourcesStarted).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 6b. playLetterSequence
// ---------------------------------------------------------------------------

describe('AudioEngine — playLetterSequence', () => {
  it('plays each letter of a word in order', async () => {
    const fetched: string[] = [];
    const trackingFetch = async (url: string): Promise<ArrayBuffer> => {
      fetched.push(url);
      return mp3Buffer();
    };
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, trackingFetch);
    // Replace sleep so the test doesn't wait 400 ms × 3 gaps
    engine._sleepFn = async (_ms: number) => {};

    await engine.playLetterSequence('cat');

    // c, a, t — each maps to /audio/letters/<letter>.mp3
    expect(fetched).toEqual([
      '/audio/letters/c.mp3',
      '/audio/letters/a.mp3',
      '/audio/letters/t.mp3',
    ]);
  });

  it('starts exactly one buffer source per letter', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine._sleepFn = async (_ms: number) => {};

    await engine.playLetterSequence('hi');

    expect(rec.sourcesStarted).toBe(2);
  });

  it('still plays all letters in quiet mode (TTS not suppressed)', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.setQuiet(true);
    engine._sleepFn = async (_ms: number) => {};

    await engine.playLetterSequence('dog');

    expect(rec.sourcesStarted).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// 7. Property-based test — Audio P1 (design.md § Audio architecture)
//
// "In quiet mode, for any sequence of play / playWord / playLetter calls,
//  no SFX reaches the output and every word/letter call completes without
//  throwing."
// ---------------------------------------------------------------------------

type CallDesc =
  | { kind: 'sfx'; name: SfxName }
  | { kind: 'word'; word: string }
  | { kind: 'letter'; letter: string };

const sfxNameArb: fc.Arbitrary<SfxName> = fc.constantFrom(
  'key-click',
  'correct',
  'miss',
  'reveal',
  'found',
  'spook',
);

// Lowercase alpha strings only — keeps the generated words simple.
const wordArb = fc.stringMatching(/^[a-z]{1,10}$/);

const letterArb: fc.Arbitrary<string> = fc.constantFrom(
  'a','b','c','d','e','f','g','h','i','j','k','l','m',
  'n','o','p','q','r','s','t','u','v','w','x','y','z',
);

const callDescArb: fc.Arbitrary<CallDesc> = fc.oneof(
  sfxNameArb.map((name): CallDesc => ({ kind: 'sfx', name })),
  wordArb.map((word): CallDesc => ({ kind: 'word', word })),
  letterArb.map((letter): CallDesc => ({ kind: 'letter', letter })),
);

describe('Audio P1 — quiet mode invariants (fast-check)', () => {
  it(
    'P1: quiet mode — no SFX fires; all word/letter calls resolve without throwing',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(callDescArb, { minLength: 0, maxLength: 30 }),
          async (calls) => {
            const { ctx, rec } = makeFakeCtx();
            const engine = new AudioEngine(() => ctx, fakeFetch);
            engine.setQuiet(true);

            for (const call of calls) {
              if (call.kind === 'sfx') {
                engine.play(call.name);
              } else if (call.kind === 'word') {
                // Must resolve, never throw.
                await engine.playWord(call.word);
              } else {
                // Must resolve, never throw.
                await engine.playLetter(call.letter);
              }
            }

            const ttsCount = calls.filter(
              (c) => c.kind === 'word' || c.kind === 'letter',
            ).length;

            // Invariant 1: no SFX gain nodes created — quiet mode blocked all
            // recipes before they touched the context.
            expect(rec.gainNodesCreated).toBe(0);

            // Invariant 2: every word/letter call started exactly one buffer source.
            expect(rec.sourcesStarted).toBe(ttsCount);
          },
        ),
        { numRuns: 200 },
      );
    },
  );
});

// ---------------------------------------------------------------------------
// 8. Regression: Say It mode speech fallback (bug: say-it-silent)
//
// When letter MP3s are missing (404), playLetterSequence MUST invoke the
// Web Speech API fallback for each letter.  When MP3s succeed, speech MUST
// NOT be called (no double-speak).
// ---------------------------------------------------------------------------

describe('AudioEngine — Say It speech fallback regression', () => {
  /**
   * Build a pair of (fakeSynth, spokenTexts) where the utterance factory
   * records each text into `spokenTexts` so tests can assert on order/content.
   */
  function makeSpeechSpy(): { fakeSynth: SpeechSynthesisLike; spokenTexts: string[] } {
    const spokenTexts: string[] = [];

    setUtteranceFactory((text: string): UtteranceLike => {
      spokenTexts.push(text);
      return { lang: 'en-US', rate: 0.8, onend: null, onerror: null };
    });

    const fakeSynth: SpeechSynthesisLike = {
      speak(u) { u.onend?.(); },
      cancel() {},
    };
    setSpeechSynthOverride(fakeSynth);

    return { fakeSynth, spokenTexts };
  }

  it('Say It: speaks each letter of "cat" via fallback when all MP3s are 404', async () => {
    const { spokenTexts } = makeSpeechSpy();

    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, failingFetch);
    engine._sleepFn = async (_ms: number) => {};

    await engine.playLetterSequence('cat');

    // All three letters spoken via fallback, uppercase, in order
    expect(spokenTexts).toEqual(['C', 'A', 'T']);
  });

  it('Say It: inserts the 400 ms gap between letters', async () => {
    const gapsSeen: number[] = [];
    makeSpeechSpy();

    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, failingFetch);
    engine._sleepFn = async (ms: number) => { gapsSeen.push(ms); };

    await engine.playLetterSequence('cat', 400);

    // 3 letters → 2 inter-letter gaps; no gap after the last letter
    expect(gapsSeen).toEqual([400, 400]);
  });

  it('Say It: does NOT call speech when the letter MP3 succeeds', async () => {
    const { spokenTexts } = makeSpeechSpy();

    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch); // fetch succeeds
    engine._sleepFn = async (_ms: number) => {};

    await engine.playLetterSequence('cat');

    expect(spokenTexts).toHaveLength(0);
  });

  it('Spell mode: playWord returns true and speech is NOT called when MP3 succeeds', async () => {
    const { spokenTexts } = makeSpeechSpy();

    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);

    const played = await engine.playWord('ghost');

    expect(played).toBe(true);
    expect(spokenTexts).toHaveLength(0);
  });

  it('Spell mode: playWord returns false when MP3 is missing', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, failingFetch);

    const played = await engine.playWord('ghost');

    expect(played).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 8. speakEntry — custom words without audioUrl (SNAP-6.10)
// ---------------------------------------------------------------------------

describe('AudioEngine — speakEntry (SNAP-6.10)', () => {
  function fakeSynth(): SpeechSynthesisLike & { spoken: number } {
    const synth: SpeechSynthesisLike & { spoken: number } = {
      spoken: 0,
      speak(u: UtteranceLike): void {
        synth.spoken += 1;
        u.onend?.();
      },
      cancel(): void {},
    };
    return synth;
  }

  it('a word with no audioUrl is spoken by the browser voice and nothing is fetched', async () => {
    const { ctx } = makeFakeCtx();
    const urls: string[] = [];
    const engine = new AudioEngine(() => ctx, async (url) => {
      urls.push(url);
      return mp3Buffer();
    });
    const synth = fakeSynth();
    setSpeechSynthOverride(synth);
    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('speech');
    expect(synth.spoken).toBe(1);
    expect(urls).toEqual([]);
  });

  it('no speechSynthesis and no audioUrl: resolves "none" and never throws', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    setSpeechSynthOverride(null);
    await expect(engine.speakEntry({ word: 'cat' })).resolves.toBe('none');
  });

  it('a voice API that throws does not escape', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    setSpeechSynthOverride({
      speak() {
        throw new Error('blocked');
      },
      cancel() {},
    });
    await expect(engine.speakEntry({ word: 'cat' })).resolves.toBe('speech');
  });

  it('built-in words keep using their audio file', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    const synth = fakeSynth();
    setSpeechSynthOverride(synth);
    expect(await engine.speakEntry({ word: 'cat', audioUrl: '/audio/words/cat.mp3' })).toBe('audio');
    expect(rec.sourcesStarted).toBe(1);
    expect(synth.spoken).toBe(0);
  });

  it('a failing audio file falls back to the voice', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, failingFetch);
    const synth = fakeSynth();
    setSpeechSynthOverride(synth);
    expect(await engine.speakEntry({ word: 'cat', audioUrl: '/audio/words/cat.mp3' })).toBe('speech');
    expect(synth.spoken).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 9. Custom words through /api/say (VOICE-9.1 to VOICE-9.10)
// ---------------------------------------------------------------------------

describe('AudioEngine — custom words with a say fetcher', () => {
  function speechSpy(): { spoken: string[] } {
    const spoken: string[] = [];
    setUtteranceFactory((text: string): UtteranceLike => {
      spoken.push(text);
      return { lang: 'en-US', rate: 0.8, onend: null, onerror: null };
    });
    setSpeechSynthOverride({
      speak(u) {
        u.onend?.();
      },
      cancel() {},
    });
    return { spoken };
  }

  function fetcher(reply: () => ReturnType<SayFetcher> = async () => ({ kind: 'audio', bytes: mp3Buffer() })) {
    const words: string[] = [];
    const fn: SayFetcher = (word, signal) => {
      words.push(word);
      void signal;
      return reply();
    };
    return { fn, words };
  }

  class ManualClock implements Clock {
    readonly callbacks = new Map<number, () => void>();
    private next = 1;
    setTimeout(fn: () => void): unknown {
      const id = this.next++;
      this.callbacks.set(id, fn);
      return id;
    }
    clearTimeout(handle: unknown): void {
      this.callbacks.delete(handle as number);
    }
    fireAll(): void {
      for (const [id, fn] of [...this.callbacks]) {
        this.callbacks.delete(id);
        fn();
      }
    }
  }

  it('asks the fetcher once, plays the clip, and a replay reuses the decoded buffer', async () => {
    const { ctx, rec } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, failingFetch);
    const f = fetcher();
    engine.setSayFetcher(f.fn);

    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('audio');
    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('audio');
    expect(f.words).toEqual(['pumpkin']);
    expect(rec.sourcesStarted).toBe(2);
    expect(rec.decodes).toBe(1);
    expect(spoken).toEqual([]);
  });

  it('a built-in word with a failing clip uses the browser voice and never calls the fetcher', async () => {
    const { ctx } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, failingFetch);
    const f = fetcher();
    engine.setSayFetcher(f.fn);

    expect(await engine.speakEntry({ word: 'cat', audioUrl: '/audio/words/cat.mp3' })).toBe('speech');
    expect(f.words).toEqual([]);
    expect(spoken).toEqual(['cat']);
  });

  it('a word with an apostrophe or hyphen uses the browser voice and never calls the fetcher', async () => {
    const { ctx } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, failingFetch);
    const f = fetcher();
    engine.setSayFetcher(f.fn);

    expect(await engine.speakEntry({ word: "it's" })).toBe('speech');
    expect(await engine.speakEntry({ word: 'x-ray' })).toBe('speech');
    expect(f.words).toEqual([]);
    expect(spoken).toEqual(["it's", 'x-ray']);
  });

  it('letters use the static clips only', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    const f = fetcher();
    engine.setSayFetcher(f.fn);
    engine._sleepFn = async () => {};

    await engine.playLetter('a');
    await engine.playLetterSequence('cat');
    expect(f.words).toEqual([]);
    expect(rec.sourcesStarted).toBe(4);
  });

  it('a missing static file answered with HTML is never decoded; the browser voice speaks', async () => {
    const { ctx, rec } = makeFakeCtx();
    const { spoken } = speechSpy();
    const html = async (): Promise<ArrayBuffer> => new TextEncoder().encode('<!doctype html><html></html>').buffer as ArrayBuffer;
    const engine = new AudioEngine(() => ctx, html);

    expect(await engine.speakEntry({ word: 'cat', audioUrl: '/audio/words/cat.mp3' })).toBe('speech');
    expect(rec.decodes).toBe(0);
    expect(spoken).toEqual(['cat']);
    expect(await engine.playLetter('a')).toBe(false);
    expect(rec.decodes).toBe(0);
  });

  it('a fetched clip that is not MP3 is never decoded; the browser voice speaks', async () => {
    const { ctx, rec } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.setSayFetcher(fetcher(async () => ({ kind: 'audio', bytes: new TextEncoder().encode('<html>').buffer as ArrayBuffer })).fn);

    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('speech');
    expect(rec.decodes).toBe(0);
    expect(spoken).toEqual(['pumpkin']);
  });

  it('a fetcher error or throw falls back to the browser voice once', async () => {
    for (const reply of [
      async () => ({ kind: 'error' as const }),
      async (): Promise<never> => {
        throw new Error('network');
      },
    ]) {
      const { ctx, rec } = makeFakeCtx();
      const { spoken } = speechSpy();
      const engine = new AudioEngine(() => ctx, fakeFetch);
      engine.setSayFetcher(fetcher(reply).fn);
      expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('speech');
      expect(spoken).toEqual(['pumpkin']);
      expect(rec.sourcesStarted).toBe(0);
    }
  });

  it('a decode failure falls back to the browser voice', async () => {
    const { ctx, rec } = makeFakeCtx(false);
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.setSayFetcher(fetcher().fn);
    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('speech');
    expect(spoken).toEqual(['pumpkin']);
    expect(rec.sourcesStarted).toBe(0);
  });

  it('after the 6 s limit the browser voice speaks and a late clip never plays', async () => {
    const { ctx, rec } = makeFakeCtx();
    const { spoken } = speechSpy();
    const clock = new ManualClock();
    const engine = new AudioEngine(() => ctx, fakeFetch, clock);
    let late: (v: { kind: 'audio'; bytes: ArrayBuffer }) => void = () => {};
    engine.setSayFetcher(
      fetcher(() => new Promise((resolve) => {
        late = resolve;
      })).fn,
    );

    const p = engine.speakEntry({ word: 'pumpkin' });
    await Promise.resolve();
    clock.fireAll();
    expect(await p).toBe('speech');
    late({ kind: 'audio', bytes: mp3Buffer() });
    await new Promise((r) => setTimeout(r, 0));
    expect(rec.sourcesStarted).toBe(0);
    expect(spoken).toEqual(['pumpkin']);
    expect(clock.callbacks.size).toBe(0);
  });

  it('a newer speakEntry makes the older one silent', async () => {
    const { ctx, rec } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    let releaseFirst: (v: { kind: 'audio'; bytes: ArrayBuffer }) => void = () => {};
    let calls = 0;
    engine.setSayFetcher((word) => {
      calls += 1;
      void word;
      if (calls === 1) {
        return new Promise((resolve) => {
          releaseFirst = resolve;
        });
      }
      return Promise.resolve({ kind: 'audio' as const, bytes: mp3Buffer() });
    });

    const first = engine.speakEntry({ word: 'pumpkin' });
    await Promise.resolve();
    const second = await engine.speakEntry({ word: 'witch' });
    expect(second).toBe('audio');
    releaseFirst({ kind: 'audio', bytes: mp3Buffer() });
    expect(await first).toBe('none');
    expect(rec.sourcesStarted).toBe(1);
    expect(spoken).toEqual([]);
  });

  it('a newer speakEntry also silences an older built-in word', async () => {
    const { ctx, rec } = makeFakeCtx();
    speechSpy();
    let release: (b: ArrayBuffer) => void = () => {};
    let n = 0;
    const engine = new AudioEngine(() => ctx, () => {
      n += 1;
      if (n === 1) {
        return new Promise<ArrayBuffer>((resolve) => {
          release = resolve;
        });
      }
      return Promise.resolve(mp3Buffer());
    });
    const first = engine.speakEntry({ word: 'cat', audioUrl: '/audio/words/cat.mp3' });
    await Promise.resolve();
    expect(await engine.speakEntry({ word: 'dog', audioUrl: '/audio/words/dog.mp3' })).toBe('audio');
    release(mp3Buffer());
    expect(await first).toBe('none');
    expect(rec.sourcesStarted).toBe(1);
  });

  it('the caller can drop a result with isCurrent (the round moved on)', async () => {
    const { ctx, rec } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.setSayFetcher(fetcher().fn);
    expect(await engine.speakEntry({ word: 'pumpkin' }, { isCurrent: () => false })).toBe('none');
    expect(rec.sourcesStarted).toBe(0);
    expect(spoken).toEqual([]);
  });

  it('quiet mode does not mute the voice', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.setSayFetcher(fetcher().fn);
    engine.setQuiet(true);
    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('audio');
    expect(rec.sourcesStarted).toBe(1);
    expect(rec.gainNodesCreated).toBe(0);
  });

  it('with no fetcher set, a custom word uses the browser voice as before', async () => {
    const { ctx } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('speech');
    expect(spoken).toEqual(['pumpkin']);
    engine.setSayFetcher(null);
    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('speech');
  });

  it('keeps at most 50 decoded custom words; the oldest is fetched again', async () => {
    const { ctx } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    const f = fetcher();
    engine.setSayFetcher(f.fn);
    const name = (i: number): string =>
      String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + (Math.floor(i / 26) % 26)) + 'zq';
    for (let i = 0; i < 51; i += 1) await engine.speakEntry({ word: name(i) });
    expect(f.words).toHaveLength(51);
    await engine.speakEntry({ word: name(50) }); // newest: reused
    expect(f.words).toHaveLength(51);
    await engine.speakEntry({ word: name(0) }); // oldest: dropped, fetched again
    expect(f.words).toHaveLength(52);
  });
});

// ---------------------------------------------------------------------------
// 10. Offline hint (PWA-7.5)
// ---------------------------------------------------------------------------

describe('AudioEngine — offline hint for custom words', () => {
  function speechSpy(): { spoken: string[] } {
    const spoken: string[] = [];
    setUtteranceFactory((text: string): UtteranceLike => {
      spoken.push(text);
      return { lang: 'en-US', rate: 0.8, onend: null, onerror: null };
    });
    setSpeechSynthOverride({
      speak(u) {
        u.onend?.();
      },
      cancel() {},
    });
    return { spoken };
  }

  function counting(): { fn: SayFetcher; words: string[] } {
    const words: string[] = [];
    const fn: SayFetcher = async (word) => {
      words.push(word);
      return { kind: 'audio', bytes: mp3Buffer() };
    };
    return { fn, words };
  }

  it('offline: a custom say word makes no request and the browser voice speaks', async () => {
    const { ctx, rec } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, failingFetch);
    const f = counting();
    engine.setSayFetcher(f.fn);
    engine.setOnlineProbe(() => true);

    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('speech');
    expect(f.words).toEqual([]);
    expect(spoken).toEqual(['pumpkin']);
    expect(rec.sourcesStarted).toBe(0);
  });

  it('offline: a clip decoded earlier in this session still replays from its buffer', async () => {
    const { ctx, rec } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, failingFetch);
    const f = counting();
    engine.setSayFetcher(f.fn);
    let offline = false;
    engine.setOnlineProbe(() => offline);

    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('audio');
    offline = true;
    expect(await engine.speakEntry({ word: 'pumpkin' })).toBe('audio');
    expect(f.words).toEqual(['pumpkin']);
    expect(rec.sourcesStarted).toBe(2);
    expect(spoken).toEqual([]);
  });

  it('offline: a built-in word still plays its clip', async () => {
    const { ctx, rec } = makeFakeCtx();
    const { spoken } = speechSpy();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    const f = counting();
    engine.setSayFetcher(f.fn);
    engine.setOnlineProbe(() => true);

    expect(await engine.speakEntry({ word: 'cat', audioUrl: '/audio/words/cat.mp3' })).toBe('audio');
    expect(rec.sourcesStarted).toBe(1);
    expect(f.words).toEqual([]);
    expect(spoken).toEqual([]);
  });

  it('going back online fetches again', async () => {
    const { ctx } = makeFakeCtx();
    speechSpy();
    const engine = new AudioEngine(() => ctx, failingFetch);
    const f = counting();
    engine.setSayFetcher(f.fn);
    let offline = true;
    engine.setOnlineProbe(() => offline);

    expect(await engine.speakEntry({ word: 'witch' })).toBe('speech');
    offline = false;
    expect(await engine.speakEntry({ word: 'witch' })).toBe('audio');
    expect(f.words).toEqual(['witch']);
  });

  it('without a probe, or with a null probe, nothing changes', async () => {
    const { ctx } = makeFakeCtx();
    speechSpy();
    const engine = new AudioEngine(() => ctx, failingFetch);
    const f = counting();
    engine.setSayFetcher(f.fn);
    engine.setOnlineProbe(() => true);
    engine.setOnlineProbe(null);
    expect(await engine.speakEntry({ word: 'ghost' })).toBe('audio');
    expect(f.words).toEqual(['ghost']);
  });
});

// ---------------------------------------------------------------------------
// 8. stopVoice (quiet-autoplay QA-5.1)
// ---------------------------------------------------------------------------

describe('AudioEngine — stopVoice (quiet-autoplay QA-5.1)', () => {
  /** A fake context whose buffer sources can be stopped, with a record of each source. */
  function ctxWithStops(): {
    ctx: FullAudioContextLike;
    rec: FakeCtxRecording;
    made: AudioBufferSourceNodeLike[];
    stopped: number[];
  } {
    const { ctx, rec } = makeFakeCtx();
    const made: AudioBufferSourceNodeLike[] = [];
    const stopped: number[] = [];
    const base = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = (): AudioBufferSourceNodeLike => {
      const id = made.length;
      const source = base();
      source.stop = (): void => {
        stopped.push(id);
      };
      made.push(source);
      return source;
    };
    return { ctx, rec, made, stopped };
  }

  /** A fetch that waits until `release()` is called. */
  function gatedFetch(): { fetchFn: (url: string) => Promise<ArrayBuffer>; release: () => void } {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      fetchFn: async (_url: string): Promise<ArrayBuffer> => {
        await gate;
        return mp3Buffer();
      },
      release,
    };
  }

  it('stops a clip that was started', async () => {
    const { ctx, stopped } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    await engine.playWord('cat');
    engine.stopVoice();
    expect(stopped).toEqual([0]);
  });

  it('does not stop a clip that has ended', async () => {
    const { ctx, made, stopped } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    await engine.playWord('cat');
    made[0]?.onended?.();
    engine.stopVoice();
    expect(stopped).toEqual([]);
  });

  it('ignores a source whose stop throws, and does not throw', async () => {
    const { ctx, made } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    await engine.playWord('cat');
    const first = made[0];
    if (first === undefined) throw new Error('no source');
    first.stop = (): void => {
      throw new Error('already ended');
    };
    expect(() => engine.stopVoice()).not.toThrow();
  });

  it('with nothing playing it does nothing and does not throw', () => {
    const { ctx, stopped } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    expect(() => engine.stopVoice()).not.toThrow();
    expect(stopped).toEqual([]);
  });

  it('ends a letter sequence before the next letter', async () => {
    const { ctx, rec } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    // Stop during the first gap.
    engine._sleepFn = async (): Promise<void> => {
      engine.stopVoice();
    };
    await engine.playLetterSequence('cat');
    expect(rec.sourcesStarted).toBe(1);
  });

  it('a letter that was still loading plays nothing, and the sequence ends without speech', async () => {
    const speak = vi.fn();
    setSpeechSynthOverride({ speak, cancel: () => undefined });
    const gated = gatedFetch();
    const fetched: string[] = [];
    const { ctx, rec } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, async (url) => {
      fetched.push(url);
      return gated.fetchFn(url);
    });
    engine._sleepFn = async (): Promise<void> => undefined;

    const done = engine.playLetterSequence('cat');
    engine.stopVoice();
    gated.release();
    await done;

    expect(rec.sourcesStarted).toBe(0);
    expect(fetched).toEqual(['/audio/letters/c.mp3']);
    expect(speak).not.toHaveBeenCalled();
  });

  it('a request that was still loading returns true (handled) so the caller does not fall back', async () => {
    const gated = gatedFetch();
    const { ctx, rec } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, gated.fetchFn);
    const played = engine.playWord('cat');
    engine.stopVoice();
    gated.release();
    await expect(played).resolves.toBe(true);
    expect(rec.sourcesStarted).toBe(0);
  });

  it('a speakEntry that was still loading stays silent', async () => {
    const gated = gatedFetch();
    const { ctx, rec } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, gated.fetchFn);
    const result = engine.speakEntry({ word: 'cat', audioUrl: '/audio/words/cat.mp3' });
    engine.stopVoice();
    gated.release();
    await expect(result).resolves.toBe('none');
    expect(rec.sourcesStarted).toBe(0);
  });

  it('a clip asked for after stopVoice plays (the stop is not permanent)', async () => {
    const { ctx, rec } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.stopVoice();
    await engine.playWord('cat');
    expect(rec.sourcesStarted).toBe(1);
  });

  it('cancels the browser voice', () => {
    const cancel = vi.fn();
    setSpeechSynthOverride({ speak: () => undefined, cancel });
    const { ctx } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.stopVoice();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('setQuiet(true) stops the voice once; a repeat of true, and false, stop nothing', async () => {
    const cancel = vi.fn();
    setSpeechSynthOverride({ speak: () => undefined, cancel });
    const { ctx, stopped } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    await engine.playWord('cat');

    engine.setQuiet(true);
    expect(stopped).toEqual([0]);
    expect(cancel).toHaveBeenCalledTimes(1);

    engine.setQuiet(true);
    engine.setQuiet(false);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('a voice the child asks for after quiet mode went on still plays', async () => {
    const { ctx, rec } = ctxWithStops();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.setQuiet(true);
    await engine.playWord('cat');
    await engine.playLetterSequence('ab');
    expect(rec.sourcesStarted).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// 10. stopVoice and a late voice (mode-switch-now MS-8)
// ---------------------------------------------------------------------------

describe('AudioEngine — a voice that a mode switch dropped', () => {
  it('a /api/say clip that arrives after stopVoice never plays and does not fall back to speech', async () => {
    const { ctx, rec } = makeFakeCtx();
    const spoken: string[] = [];
    setUtteranceFactory((text: string): UtteranceLike => {
      spoken.push(text);
      return { lang: 'en-US', rate: 0.8, onend: null, onerror: null };
    });
    setSpeechSynthOverride({
      speak(u) {
        u.onend?.();
      },
      cancel() {},
    });
    const engine = new AudioEngine(() => ctx, failingFetch);
    let reply: (r: Awaited<ReturnType<SayFetcher>>) => void = () => undefined;
    engine.setSayFetcher(
      () =>
        new Promise((resolve) => {
          reply = resolve;
        }),
    );

    const pending = engine.speakEntry({ word: 'pumpkin' });
    await Promise.resolve();
    engine.stopVoice(); // the round was dropped while the clip was loading
    reply({ kind: 'audio', bytes: mp3Buffer() });

    expect(await pending).toBe('none');
    expect(rec.sourcesStarted).toBe(0);
    expect(spoken).toEqual([]);
  });

  it('a built-in word still loading when stopVoice is called never starts', async () => {
    const { ctx, rec } = makeFakeCtx();
    let release: (b: ArrayBuffer) => void = () => undefined;
    const slowFetch = (): Promise<ArrayBuffer> =>
      new Promise((resolve) => {
        release = resolve;
      });
    const engine = new AudioEngine(() => ctx, slowFetch);
    const pending = engine.speakEntry({ word: 'cat', audioUrl: '/audio/words/cat.mp3' });
    await Promise.resolve();
    engine.stopVoice();
    release(mp3Buffer());
    expect(await pending).toBe('none');
    expect(rec.sourcesStarted).toBe(0);
  });

  it('the rest of a letter sequence does not play after stopVoice', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine._sleepFn = async () => {
      engine.stopVoice(); // the switch happens in the gap after the first letter
    };
    await engine.playLetterSequence('cat');
    expect(rec.sourcesStarted).toBe(1);
  });

  it('a new voice started right after stopVoice plays normally', async () => {
    const { ctx, rec } = makeFakeCtx();
    const engine = new AudioEngine(() => ctx, fakeFetch);
    engine.stopVoice();
    expect(await engine.speakEntry({ word: 'cat', audioUrl: '/audio/words/cat.mp3' })).toBe('audio');
    expect(rec.sourcesStarted).toBe(1);
  });
});
