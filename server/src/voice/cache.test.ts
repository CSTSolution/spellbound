import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { cachePath, createVoiceCache } from './cache.js';
import { MemoryVoiceFs, mp3Bytes } from '../test-support.js';

const DIR = '/data/voice';
let seed = 0;
const random = (n: number): Uint8Array => new Uint8Array(n).fill((seed += 1) & 0xff);

function make(maxFiles = 5, fs = new MemoryVoiceFs()) {
  return { fs, cache: createVoiceCache({ dir: DIR, maxFiles, fs, random }) };
}

const wordArb = fc.stringMatching(/^[a-z]{1,20}$/);

describe('cachePath', () => {
  it('builds <dir>/<word>.mp3', () => {
    expect(cachePath(DIR, 'ghost')).toBe('/data/voice/ghost.mp3');
    expect(cachePath('/data/voice/', 'ghost')).toBe('/data/voice/ghost.mp3');
  });

  it('throws for anything else', () => {
    for (const bad of ['', 'Cat', '../x', 'a/b', 'a\\b', 'cat\n', 'a'.repeat(21), 'it\'s', '%2e', 'a\0']) {
      expect(() => cachePath(DIR, bad)).toThrow();
    }
    expect(() => cachePath(DIR, 5 as unknown as string)).toThrow();
  });

  it('P1: accepted words stay inside the directory; others throw', () => {
    fc.assert(
      fc.property(
        fc.oneof(wordArb, fc.string(), fc.stringMatching(/^[.\/\\%\0a-z]{0,25}$/)),
        fc.constantFrom('/data/voice', '/data/voice/', 'rel/dir'),
        (word, dir) => {
          if (/^[a-z]{1,20}$/.test(word)) {
            const p = cachePath(dir, word);
            const slash = p.lastIndexOf('/');
            expect(p.slice(slash + 1)).toBe(`${word}.mp3`);
            expect(p.slice(0, slash)).toBe(dir.replace(/\/$/, ''));
          } else {
            expect(() => cachePath(dir, word)).toThrow();
          }
        },
      ),
    );
  });
});

describe('createVoiceCache', () => {
  it('misses, then put and get', async () => {
    const { cache } = make();
    await cache.init();
    expect(await cache.get('cat')).toBeNull();
    const bytes = mp3Bytes();
    expect(await cache.put('cat', bytes)).toBe('stored');
    expect(await cache.get('cat')).toEqual(bytes);
    expect(cache.count).toBe(1);
  });

  it('removes a bad cached file and reports a miss', async () => {
    const { cache, fs } = make();
    await cache.init();
    fs.files.set(`${DIR}/cat.mp3`, new TextEncoder().encode('<html>'));
    expect(await cache.get('cat')).toBeNull();
    expect(fs.files.has(`${DIR}/cat.mp3`)).toBe(false);
  });

  it('init creates the directory, removes temp files and counts clips', async () => {
    const { cache, fs } = make();
    fs.files.set(`${DIR}/cat.mp3`, mp3Bytes());
    fs.files.set(`${DIR}/dog.mp3`, mp3Bytes());
    fs.files.set(`${DIR}/dog.mp3.abcd1234.tmp`, mp3Bytes());
    fs.files.set(`${DIR}/notes.txt`, mp3Bytes());
    await cache.init();
    expect(fs.calls.some((c) => c.op === 'mkdir' && c.path === DIR)).toBe(true);
    expect(fs.files.has(`${DIR}/dog.mp3.abcd1234.tmp`)).toBe(false);
    expect(cache.count).toBe(2);
  });

  it('writes a .tmp file and renames it; the temp name comes from random', async () => {
    const { cache, fs } = make();
    await cache.init();
    await cache.put('cat', mp3Bytes());
    const write = fs.calls.find((c) => c.op === 'writeFile');
    expect(write?.op === 'writeFile' && /^\/data\/voice\/cat\.mp3\.[0-9a-f]{8}\.tmp$/.test(write.path)).toBe(true);
    expect(fs.calls.filter((c) => c.op === 'rename')).toHaveLength(1);
    expect([...fs.files.keys()]).toEqual([`${DIR}/cat.mp3`]);
  });

  it('a failing rename leaves no .mp3 and returns failed', async () => {
    const { cache, fs } = make();
    await cache.init();
    fs.failRename = true;
    expect(await cache.put('cat', mp3Bytes())).toBe('failed');
    expect([...fs.files.keys()]).toEqual([]);
    expect(cache.count).toBe(0);
  });

  it('a failing write returns failed', async () => {
    const { cache, fs } = make();
    await cache.init();
    fs.failWrite = true;
    expect(await cache.put('cat', mp3Bytes())).toBe('failed');
    expect(fs.files.size).toBe(0);
  });

  it('is full at maxFiles but still overwrites a known word', async () => {
    const { cache, fs } = make(2);
    await cache.init();
    expect(await cache.put('aa', mp3Bytes())).toBe('stored');
    expect(await cache.put('bb', mp3Bytes())).toBe('stored');
    const before = fs.calls.length;
    expect(await cache.put('cc', mp3Bytes())).toBe('full');
    expect(fs.calls.length).toBe(before);
    expect(await cache.put('aa', mp3Bytes(4))).toBe('stored');
    expect(cache.count).toBe(2);
  });

  it('P8: never over maxFiles; every file is written as .tmp then renamed', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5 }),
        fc.array(fc.tuple(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g'), fc.boolean(), fc.boolean()), {
          maxLength: 30,
        }),
        async (max, ops) => {
          const { cache, fs } = make(max);
          await cache.init();
          for (const [word, failW, failR] of ops) {
            fs.failWrite = failW;
            fs.failRename = failR;
            const before = cache.count;
            const had = fs.files.has(`${DIR}/${word}.mp3`);
            const res = await cache.put(word, mp3Bytes());
            expect(cache.count).toBeLessThanOrEqual(max);
            if (res === 'full') expect(before).toBe(max);
            if (res === 'failed' && !had) expect(fs.files.has(`${DIR}/${word}.mp3`)).toBe(false);
            if (res === 'stored') expect(fs.files.has(`${DIR}/${word}.mp3`)).toBe(true);
          }
          const mp3s = [...fs.files.keys()].filter((p) => p.endsWith('.mp3'));
          expect(mp3s.length).toBeLessThanOrEqual(max);
          // never a direct write to <word>.mp3
          for (const c of fs.calls) {
            if (c.op === 'writeFile') expect(c.path.endsWith('.tmp')).toBe(true);
            if (c.op === 'rename') expect(c.to.endsWith('.mp3')).toBe(true);
          }
        },
      ),
    );
  });
});
