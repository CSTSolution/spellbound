/**
 * sfx.ts — Synthesised sound-effect recipes.
 *
 * Every recipe is a pure, fire-and-forget function that accepts a minimal
 * AudioContext-like interface and schedules oscillator / gain events.
 * No binary audio assets are used for SFX; this gives a retro 1970s-toy
 * feel and keeps the PWA bundle tiny.
 *
 * The interface is kept minimal so that a fake can be injected in tests.
 */

/** Minimal subset of AudioContext needed by the recipes. */
export interface MinimalAudioContext {
  readonly currentTime: number;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
  readonly destination: AudioDestinationNode;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Schedule a single note burst.
 *
 * @param ctx         AudioContext (or compatible fake)
 * @param type        Oscillator waveform
 * @param frequency   Hz
 * @param startTime   AudioContext time (seconds) to start
 * @param duration    Duration in seconds
 * @param peakGain    Peak gain before decay (0–1)
 */
function scheduleNote(
  ctx: MinimalAudioContext,
  type: OscillatorType,
  frequency: number,
  startTime: number,
  duration: number,
  peakGain = 0.4,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(frequency, startTime);

  gain.gain.setValueAtTime(0, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startTime);
  osc.stop(startTime + duration + 0.01);
}

// ---------------------------------------------------------------------------
// SFX recipes
// ---------------------------------------------------------------------------

/**
 * key-click — short square-wave blip at 1 200 Hz, 40 ms.
 * Satisfying mechanical feel like a 1970s toy keypad.
 */
export function sfxKeyClick(ctx: MinimalAudioContext): void {
  scheduleNote(ctx, 'square', 1200, ctx.currentTime, 0.04, 0.3);
}

/**
 * correct — cheerful rising C4→E4→G4→C5 triangle arpeggio, 80 ms per note.
 */
export function sfxCorrect(ctx: MinimalAudioContext): void {
  // C4=261.63, E4=329.63, G4=392.00, C5=523.25
  const notes = [261.63, 329.63, 392.0, 523.25];
  const noteDuration = 0.08;
  const t0 = ctx.currentTime;
  notes.forEach((freq, i) => {
    scheduleNote(ctx, 'triangle', freq, t0 + i * noteDuration, noteDuration + 0.02, 0.35);
  });
}

/**
 * miss — soft falling sine tone 440→220 Hz over 400 ms.
 * Gentle "oooh, nearly!" — not punishing.
 */
export function sfxMiss(ctx: MinimalAudioContext): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t0 = ctx.currentTime;
  const duration = 0.4;

  osc.type = 'sine';
  osc.frequency.setValueAtTime(440, t0);
  osc.frequency.exponentialRampToValueAtTime(220, t0 + duration);

  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(0.3, t0 + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

/**
 * reveal — sparkly C4→E4→G4→B4→C5 sawtooth arpeggio, 60 ms per note.
 * Magical cascade when the answer is shown.
 */
export function sfxReveal(ctx: MinimalAudioContext): void {
  // C4=261.63, E4=329.63, G4=392.00, B4=493.88, C5=523.25
  const notes = [261.63, 329.63, 392.0, 493.88, 523.25];
  const noteDuration = 0.06;
  const t0 = ctx.currentTime;
  notes.forEach((freq, i) => {
    scheduleNote(ctx, 'sawtooth', freq, t0 + i * noteDuration, noteDuration + 0.02, 0.25);
  });
}

// ---------------------------------------------------------------------------
// Mystery Word sounds (gentle: low gain, no noise, no low rumble)
// ---------------------------------------------------------------------------

/**
 * found — one soft triangle note, E5 (659 Hz), 90 ms.
 * A letter that is in the hidden word.
 */
export function sfxFound(ctx: MinimalAudioContext): void {
  scheduleNote(ctx, 'triangle', 659.25, ctx.currentTime, 0.09, 0.25);
}

/**
 * spook — a soft sine glide 330 → 247 Hz (about E4 → B3) over 350 ms.
 * Gentle and a little silly: the ghost appears a bit more. Not scary.
 */
export function sfxSpook(ctx: MinimalAudioContext): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t0 = ctx.currentTime;
  const duration = 0.35;

  osc.type = 'sine';
  osc.frequency.setValueAtTime(330, t0);
  osc.frequency.exponentialRampToValueAtTime(247, t0 + duration);

  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(0.25, t0 + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

// ---------------------------------------------------------------------------
// Dispatch map
// ---------------------------------------------------------------------------

/** Valid SFX names accepted by AudioEngine.play(). */
export type SfxName = 'key-click' | 'correct' | 'miss' | 'reveal' | 'found' | 'spook';

/** Map of SFX name → recipe function. */
export const SFX_RECIPES: Readonly<Record<SfxName, (ctx: MinimalAudioContext) => void>> = {
  'key-click': sfxKeyClick,
  correct: sfxCorrect,
  miss: sfxMiss,
  reveal: sfxReveal,
  found: sfxFound,
  spook: sfxSpook,
};
