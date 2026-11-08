import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  planVoiceClips,
  type ClipId,
  type ExistingFile,
  type VoiceManifest,
  type VoiceSettings,
} from './voice-plan.js';

const settings: VoiceSettings = { voice: 'af_heart', speed: 0.9, model: 'm.onnx:abcd' };
const w = (name: string): ClipId => ({ kind: 'word', name });
const l = (name: string): ClipId => ({ kind: 'letter', name });
const file = (c: ClipId, bytes = 100): ExistingFile => ({ kind: c.kind, name: c.name, bytes });

function manifestFor(clips: readonly ClipId[], s: VoiceSettings = settings): VoiceManifest {
  return {
    version: 1,
    ...s,
    words: clips.filter((c) => c.kind === 'word').map((c) => c.name).sort(),
    letters: clips.filter((c) => c.kind === 'letter').map((c) => c.name).sort(),
  };
}

const wanted = [l('a'), l('b'), w('cat'), w('dog')];
const plan = (over: Partial<Parameters<typeof planVoiceClips>[0]> = {}) =>
  planVoiceClips({
    wanted,
    existing: wanted.map((c) => file(c)),
    manifest: manifestFor(wanted),
    settings,
    force: false,
    ...over,
  });

describe('planVoiceClips', () => {
  it('makes everything on a first run and removes nothing', () => {
    const p = plan({ existing: [], manifest: null });
    expect(p.make).toEqual([l('a'), l('b'), w('cat'), w('dog')]);
    expect(p.remove).toEqual([]);
  });
  it('does nothing when nothing changed', () => {
    expect(plan()).toEqual({ make: [], remove: [] });
  });
  it('makes a missing clip', () => {
    const p = plan({ existing: wanted.filter((c) => c.name !== 'cat').map((c) => file(c)) });
    expect(p.make).toEqual([w('cat')]);
  });
  it('makes an empty file', () => {
    const p = plan({ existing: wanted.map((c) => file(c, c.name === 'dog' ? 0 : 5)) });
    expect(p.make).toEqual([w('dog')]);
    expect(p.remove).toEqual([]);
  });
  it('removes an orphan', () => {
    const p = plan({ existing: [...wanted.map((c) => file(c)), file(w('old'))] });
    expect(p).toEqual({ make: [], remove: [w('old')] });
  });
  it('makes a wanted file that the manifest does not name', () => {
    const p = plan({ manifest: manifestFor([l('a'), l('b'), w('cat')]) });
    expect(p.make).toEqual([w('dog')]);
  });
  it('makes all on force', () => {
    expect(plan({ force: true }).make).toEqual(wanted);
  });
  it.each([
    ['voice', { ...settings, voice: 'x' }],
    ['speed', { ...settings, speed: 1 }],
    ['model', { ...settings, model: 'other' }],
  ])('makes all when %s changed', (_n, s) => {
    expect(plan({ settings: s }).make).toEqual(wanted);
  });
  it('removes a word that left the packs', () => {
    const p = plan({ wanted: [l('a'), l('b'), w('cat')] });
    expect(p.remove).toEqual([w('dog')]);
    expect(p.make).toEqual([]);
  });
  it('ignores duplicates', () => {
    const p = plan({ wanted: [...wanted, w('cat')], existing: [], manifest: null });
    expect(p.make).toHaveLength(4);
  });
});

describe('P6: plan properties', () => {
  const letterArb = fc.constantFrom('a', 'b', 'c').map(l);
  const wordArb = fc.constantFrom('cat', 'dog', 'emu', 'fox', 'gnu').map(w);
  const clipArb = fc.oneof(letterArb, wordArb);
  const fileArb = fc.tuple(clipArb, fc.constantFrom(0, 5, 100)).map(([c, b]) => file(c, b));
  const settingsArb = fc.record({
    voice: fc.constantFrom('v1', 'v2'),
    speed: fc.constantFrom(0.8, 0.9),
    model: fc.constantFrom('m1', 'm2'),
  });
  const manifestArb = fc.option(
    fc.tuple(fc.array(clipArb), settingsArb).map(([c, s]) => manifestFor(c, s)),
    { nil: null },
  );
  const inputArb = fc.record({
    wanted: fc.array(clipArb),
    existing: fc.array(fileArb),
    manifest: manifestArb,
    settings: settingsArb,
    force: fc.boolean(),
  });

  const k = (c: ClipId): string => `${c.kind}:${c.name}`;
  const sortedUnique = (cs: readonly ClipId[]): boolean => {
    const keys = cs.map(k);
    if (new Set(keys).size !== keys.length) return false;
    for (let i = 1; i < cs.length; i++) {
      const a = cs[i - 1] as ClipId;
      const b = cs[i] as ClipId;
      const ord = (c: ClipId): string => `${c.kind === 'letter' ? 0 : 1}${c.name}`;
      if (ord(a) >= ord(b)) return false;
    }
    return true;
  };

  // Reference written from VOICE-1.8.
  function reference(i: Parameters<typeof planVoiceClips>[0]): { make: Set<string>; remove: Set<string> } {
    const want = new Set(i.wanted.map(k));
    const m = i.manifest;
    const all =
      i.force ||
      m === null ||
      m.voice !== i.settings.voice ||
      m.speed !== i.settings.speed ||
      m.model !== i.settings.model;
    const make = new Set<string>();
    for (const key of want) {
      if (all) {
        make.add(key);
        continue;
      }
      const present = i.existing.some((f) => k(f) === key && f.bytes > 0);
      const named = m.words.map((n) => `word:${n}`).concat(m.letters.map((n) => `letter:${n}`)).includes(key);
      if (!present || !named) make.add(key);
    }
    const remove = new Set(i.existing.map(k).filter((key) => !want.has(key)));
    return { make, remove };
  }

  it('matches the reference, sorted, no duplicates, disjoint', () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        const p = planVoiceClips(i);
        const ref = reference(i);
        expect(new Set(p.make.map(k))).toEqual(ref.make);
        expect(new Set(p.remove.map(k))).toEqual(ref.remove);
        expect(sortedUnique(p.make)).toBe(true);
        expect(sortedUnique(p.remove)).toBe(true);
        const mk = new Set(p.make.map(k));
        expect(p.remove.some((c) => mk.has(k(c)))).toBe(false);
      }),
    );
  });

  it('is idempotent after applying the plan', () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        const p = planVoiceClips(i);
        const removed = new Set(p.remove.map(k));
        const made = new Set(p.make.map(k));
        const files: ExistingFile[] = i.existing.filter((f) => !removed.has(k(f)) && !made.has(k(f)));
        for (const c of p.make) files.push(file(c, 50));
        const next = planVoiceClips({
          wanted: i.wanted,
          existing: files,
          manifest: manifestFor(i.wanted, i.settings),
          settings: i.settings,
          force: false,
        });
        expect(next).toEqual({ make: [], remove: [] });
      }),
    );
  });

  it('force makes exactly the wanted set', () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        const p = planVoiceClips({ ...i, force: true });
        expect(new Set(p.make.map(k))).toEqual(new Set(i.wanted.map(k)));
      }),
    );
  });

  it('a settings change makes all and leaves remove unchanged', () => {
    fc.assert(
      fc.property(inputArb, settingsArb, (i, other) => {
        fc.pre(i.manifest !== null);
        const man = i.manifest as VoiceManifest;
        const same = planVoiceClips({ ...i, manifest: man, settings: man, force: false });
        const p = planVoiceClips({ ...i, manifest: man, settings: other, force: false });
        const differs =
          man.voice !== other.voice || man.speed !== other.speed || man.model !== other.model;
        if (differs) {
          expect(new Set(p.make.map(k))).toEqual(new Set(i.wanted.map(k)));
        }
        expect(p.remove).toEqual(same.remove);
      }),
    );
  });
});
