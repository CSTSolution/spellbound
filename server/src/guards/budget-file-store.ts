/**
 * File-backed `BudgetStore`.
 *
 * `save` writes `<path>.tmp` and renames it over `<path>`, so a crash cannot
 * leave half a file. `load` returns `null` only when the file does not exist;
 * every other read error is thrown (the tracker then fails closed). The file
 * holds the day's spend only: no ids, IPs or tokens.
 *
 * The file system functions are injected so tests never touch the disk.
 * `index.ts` passes the real `node:fs` functions.
 *
 * Refs: SNAP-9.13; design D8 and section 3.7.
 */

import { dirname } from 'node:path';
import type { BudgetStore } from './budget.js';

export type FsOps = {
  readFileSync(path: string, encoding: 'utf8'): string;
  writeFileSync(path: string, data: string): void;
  renameSync(from: string, to: string): void;
  mkdirSync(path: string, options: { recursive: true }): unknown;
};

function isMissingFile(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

export function createFileBudgetStore(path: string, fsOps: FsOps): BudgetStore {
  return {
    load(): string | null {
      try {
        return fsOps.readFileSync(path, 'utf8');
      } catch (error) {
        if (isMissingFile(error)) return null;
        throw error;
      }
    },
    save(text: string): void {
      const temp = `${path}.tmp`;
      fsOps.mkdirSync(dirname(path), { recursive: true });
      fsOps.writeFileSync(temp, text);
      fsOps.renameSync(temp, path);
    },
  };
}
