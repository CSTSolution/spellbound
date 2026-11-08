/**
 * The real `VoiceFs` over `node:fs/promises`. Not unit tested (it only
 * forwards); type-checked. Tests use the in-memory fake in `test-support.ts`.
 */

import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { VoiceFs } from './cache.js';

export function createNodeVoiceFs(): VoiceFs {
  return {
    async mkdir(dir) {
      await mkdir(dir, { recursive: true });
    },
    list: (dir) => readdir(dir),
    async read(path) {
      try {
        return new Uint8Array(await readFile(path));
      } catch (error) {
        if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT') return null;
        throw error;
      }
    },
    writeFile: (path, bytes) => writeFile(path, bytes),
    rename: (from, to) => rename(from, to),
    remove: (path) => rm(path, { force: true }),
  };
}
