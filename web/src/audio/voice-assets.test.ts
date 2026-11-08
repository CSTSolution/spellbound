/**
 * Asset integrity test for the pre-voiced clips.
 *
 * This is the ONE test in web/ that reads the disk (VOICE-2.6, design D14):
 * the thing under test is the committed files in web/public/audio/. It only
 * reads; it never writes. It fails until `npm run voice:generate` has been run.
 *
 * Refs: VOICE-1.11, VOICE-2.1 to VOICE-2.6.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUILT_IN_PACKS } from '../../../shared/packs/built-in.js';
import { isMp3Bytes } from '../../../shared/logic/mp3.js';
import {
  MAX_ALL_CLIPS_BYTES,
  MAX_CLIP_BYTES,
  VOICE_ID,
  VOICE_SPEED,
} from '../../../shared/logic/voice-plan.js';

const AUDIO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'audio');
const WORDS = join(AUDIO, 'words');
const LETTERS = join(AUDIO, 'letters');
const MANIFEST = join(AUDIO, 'voice-manifest.json');

const canonicalWords = [...new Set(BUILT_IN_PACKS.flatMap((p) => p.words.map((w) => w.word)))].sort();
const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');

function mp3Names(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.mp3'))
    .map((f) => f.slice(0, -4))
    .sort();
}

function readManifest(): { voice: unknown; speed: unknown; words: unknown; letters: unknown } {
  const raw: unknown = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  return raw as { voice: unknown; speed: unknown; words: unknown; letters: unknown };
}

describe('voice assets', () => {
  it('has a clip for every canonical word (VOICE-2.1)', () => {
    const missing = canonicalWords.filter((w) => !existsSync(join(WORDS, `${w}.mp3`)));
    expect(missing).toEqual([]);
  });

  it('has a clip for every letter (VOICE-2.2)', () => {
    const missing = letters.filter((l) => !existsSync(join(LETTERS, `${l}.mp3`)));
    expect(missing).toEqual([]);
  });

  it('every clip is non-empty, at most 100 KB and starts like MP3 (VOICE-2.3)', () => {
    const bad: string[] = [];
    for (const [dir, names] of [
      [WORDS, mp3Names(WORDS)],
      [LETTERS, mp3Names(LETTERS)],
    ] as const) {
      for (const name of names) {
        const path = join(dir, `${name}.mp3`);
        const size = statSync(path).size;
        if (size === 0 || size > MAX_CLIP_BYTES || !isMp3Bytes(readFileSync(path))) {
          bad.push(`${dir === WORDS ? 'words' : 'letters'}/${name}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('files and manifest name the same clips (VOICE-2.4)', () => {
    const manifest = readManifest();
    expect(mp3Names(WORDS)).toEqual(manifest.words);
    expect(mp3Names(LETTERS)).toEqual(manifest.letters);
  });

  it('total size is under 3 MB and the manifest matches the constants (VOICE-2.5)', () => {
    let total = 0;
    for (const [dir, names] of [
      [WORDS, mp3Names(WORDS)],
      [LETTERS, mp3Names(LETTERS)],
    ] as const) {
      for (const name of names) total += statSync(join(dir, `${name}.mp3`)).size;
    }
    expect(total).toBeLessThan(MAX_ALL_CLIPS_BYTES);
    const manifest = readManifest();
    expect(manifest.voice).toBe(VOICE_ID);
    expect(manifest.speed).toBe(VOICE_SPEED);
  });
});
