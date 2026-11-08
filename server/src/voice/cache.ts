/**
 * Disk cache of synthesised clips: `<dir>/<word>.mp3`.
 *
 * - `cachePath` is the only function that builds a clip path; it throws for
 *   anything that is not a say word shape (VOICE-5.1).
 * - `put` writes `<word>.mp3.<8 hex>.tmp` and renames it, so a reader never
 *   sees a partial file (VOICE-5.2). At `maxFiles` it stores nothing (VOICE-5.3).
 * - `get` runs the audio check; a bad file is removed and read as a miss (VOICE-5.4).
 * - `init` creates the directory, removes leftover `.tmp` files and counts clips (VOICE-5.5).
 *
 * The file system is injected (`VoiceFs`). Never logs.
 *
 * Refs: VOICE-5.1 to VOICE-5.5; design section 6.
 */

import { checkSayAudio } from '../../../shared/logic/mp3.js';
import { SAY_WORD_RE } from '../../../shared/logic/voice-word.js';

export type VoiceFs = {
  mkdir(dir: string): Promise<void>;
  /** File names (not paths) in the directory. */
  list(dir: string): Promise<string[]>;
  /** `null` = missing. */
  read(path: string): Promise<Uint8Array | null>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
};

export type PutResult = 'stored' | 'full' | 'failed';

export type VoiceCache = {
  init(): Promise<void>;
  get(word: string): Promise<Uint8Array | null>;
  put(word: string, bytes: Uint8Array): Promise<PutResult>;
  readonly count: number;
};

/** `<dir>/<word>.mp3`. Throws unless `word` matches `[a-z]{1,20}`. */
export function cachePath(dir: string, word: string): string {
  if (typeof word !== 'string' || !SAY_WORD_RE.test(word)) throw new Error('bad cache word');
  const base = dir.endsWith('/') ? dir.slice(0, -1) : dir;
  return `${base}/${word}.mp3`;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const CLIP_FILE_RE = /^([a-z]{1,20})\.mp3$/;

export function createVoiceCache(opts: {
  dir: string;
  maxFiles: number;
  fs: VoiceFs;
  random: (n: number) => Uint8Array;
}): VoiceCache {
  const { dir, maxFiles, fs, random } = opts;
  const known = new Set<string>();

  return {
    get count(): number {
      return known.size;
    },

    async init(): Promise<void> {
      await fs.mkdir(dir);
      const names = await fs.list(dir);
      known.clear();
      for (const name of names) {
        if (name.endsWith('.tmp')) {
          try {
            await fs.remove(`${dir.endsWith('/') ? dir.slice(0, -1) : dir}/${name}`);
          } catch {
            // best effort
          }
          continue;
        }
        const m = CLIP_FILE_RE.exec(name);
        if (m?.[1] !== undefined) known.add(m[1]);
      }
    },

    async get(word: string): Promise<Uint8Array | null> {
      const path = cachePath(dir, word);
      let bytes: Uint8Array | null;
      try {
        bytes = await fs.read(path);
      } catch {
        return null;
      }
      if (bytes === null) {
        known.delete(word);
        return null;
      }
      if (!checkSayAudio(bytes)) {
        known.delete(word);
        try {
          await fs.remove(path);
        } catch {
          // best effort
        }
        return null;
      }
      return bytes;
    },

    async put(word: string, bytes: Uint8Array): Promise<PutResult> {
      const path = cachePath(dir, word);
      const isNew = !known.has(word);
      if (isNew && known.size >= maxFiles) return 'full';
      const tmp = `${path}.${hex(random(4))}.tmp`;
      try {
        await fs.writeFile(tmp, bytes);
        await fs.rename(tmp, path);
      } catch {
        try {
          await fs.remove(tmp);
        } catch {
          // best effort
        }
        return 'failed';
      }
      known.add(word);
      return 'stored';
    },
  };
}
