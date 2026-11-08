/**
 * Tests for the pack registry in packs.ts (SNAP-6.3, SNAP-6.4).
 */

import { describe, expect, it } from 'vitest';
import { BUILT_IN_PACKS, CUSTOM_MARKER, findPack, listPacks, packLabel } from './packs.js';
import { buildCustomPack } from './custom-packs.js';
import { roundReducer, INITIAL_ROUND_STATE } from '../../../shared/logic/round.js';
import type { RoundState, WordPack } from '../../../shared/types/index.js';

function custom(title: string, words: string[]): WordPack {
  const p = buildCustomPack(title, words, () => 0.5);
  if (p === null) throw new Error('fixture');
  return p;
}

describe('listPacks', () => {
  it('lists built-in packs first, then custom packs, each with kind', () => {
    const mine = custom('Week 1', ['cat']);
    const all = listPacks([mine]);
    expect(all.slice(0, BUILT_IN_PACKS.length).map((p) => p.id)).toEqual(BUILT_IN_PACKS.map((p) => p.id));
    for (const p of all.slice(0, BUILT_IN_PACKS.length)) expect(p.kind).toBe('built-in');
    expect(all[all.length - 1]).toMatchObject({ id: mine.id, kind: 'custom' });
  });

  it('a custom pack can never replace a built-in id', () => {
    const fake = { ...custom('x', ['cat']), id: 'level-1' };
    const all = listPacks([fake]);
    expect(all.filter((p) => p.id === 'level-1')).toHaveLength(1);
    expect(all.find((p) => p.id === 'level-1')?.kind).toBe('built-in');
  });

  it('labels custom packs with a text marker', () => {
    const [p] = listPacks([custom('Week 1', ['cat'])]).filter((x) => x.kind === 'custom');
    expect(p).toBeDefined();
    if (p !== undefined) expect(packLabel(p)).toBe(`Week 1 ${CUSTOM_MARKER}`);
    expect(packLabel({ ...BUILT_IN_PACKS[0]!, kind: 'built-in' })).toBe(BUILT_IN_PACKS[0]!.title);
  });

  it('findPack falls back to the first pack', () => {
    const all = listPacks([]);
    expect(findPack(all, 'nope')?.id).toBe('level-1');
  });
});

describe('a custom pack plays through the existing round reducer (SNAP-6.4)', () => {
  function typeWord(state: RoundState, letters: string): RoundState {
    let s = state;
    for (const ch of letters) s = roundReducer(s, { type: 'LETTER', letter: ch }).state;
    return roundReducer(s, { type: 'SUBMIT' }).state;
  }

  it('Spell mode: speakWord effect, then a correct answer', () => {
    const p = custom('Mine', ['ghost']);
    const entry = p.words[0]!;
    const start = roundReducer(INITIAL_ROUND_STATE, { type: 'START', entry, mode: 'spell' });
    expect(start.effects).toEqual([{ type: 'speakWord', word: 'ghost' }]);
    const typing = roundReducer(start.state, { type: 'AUDIO_DONE' }).state;
    expect(typeWord(typing, 'ghost').phase).toBe('feedback-correct');
  });

  it("Say It mode with an apostrophe word: the letters-only answer is accepted", () => {
    const p = custom('Mine', ["don't"]);
    const entry = p.words[0]!;
    const start = roundReducer(INITIAL_ROUND_STATE, { type: 'START', entry, mode: 'say-it' });
    expect(start.effects).toEqual([{ type: 'spellLetters', word: "don't" }]);
    const typing = roundReducer(start.state, { type: 'AUDIO_DONE' }).state;
    expect(typeWord(typing, 'dont').phase).toBe('feedback-correct');
  });
});
