import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { isApiPath } from './pwa-route.js';
import {
  PRECACHE_BUDGET_BYTES,
  isExcludedFile,
  planPrecache,
  toUrlPath,
  type BuildFile,
} from './pwa-precache.js';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const file = (path: string, sha = 'aa', bytes = 10): BuildFile => ({ path, sha256: sha, bytes });

describe('toUrlPath', () => {
  it('prefixes / and encodes each segment', () => {
    expect(toUrlPath('index.html')).toBe('/index.html');
    expect(toUrlPath('audio/words/cat.mp3')).toBe('/audio/words/cat.mp3');
    expect(toUrlPath('assets/a b.js')).toBe('/assets/a%20b.js');
    expect(toUrlPath('./x/y.js')).toBe('/x/y.js');
  });
});

describe('isExcludedFile', () => {
  it.each([
    'sw.js',
    'sw.js.map',
    'assets/app.js.map',
    'README.md',
    'docs/notes.MD',
    '_headers',
    '_redirects',
    '.DS_Store',
    'audio/.DS_Store',
    'audio/NOTICE.txt',
    'audio/voice-manifest.json',
    'api/x.json',
    'API/x.json',
    'api.json',
  ])('excludes %s', (p) => {
    expect(isExcludedFile(p)).toBe(true);
  });

  it.each([
    'index.html',
    'manifest.webmanifest',
    'assets/app-1a2b.js',
    'assets/sw.js',
    'audio/words/cat.mp3',
    'icons/icon-192.png',
    'apiary/x.png',
  ])('keeps %s', (p) => {
    expect(isExcludedFile(p)).toBe(false);
  });
});

describe('planPrecache: unit cases', () => {
  it('makes /index.html from index.html', () => {
    const plan = planPrecache([file('index.html'), file('sw.js')], sha256);
    expect(plan.urls).toEqual(['/index.html']);
    expect(plan.excluded).toEqual(['sw.js']);
  });

  it('keeps one entry for a duplicate path with two hashes', () => {
    const plan = planPrecache([file('a.js', 'bb'), file('a.js', 'aa')], sha256);
    expect(plan.urls).toEqual(['/a.js']);
  });

  it('encodes a name with a space', () => {
    expect(planPrecache([file('a b.js')], sha256).urls).toEqual(['/a%20b.js']);
  });

  it('throws when the hash is short or not hex', () => {
    expect(() => planPrecache([file('a.js')], () => 'abc')).toThrow();
    expect(() => planPrecache([file('a.js')], () => 'ZZZZZZZZZZZZZZZZZZZZ')).toThrow();
    expect(() => planPrecache([file('a.js')], () => 'ABCDEF0123456789ABCD')).toThrow();
  });

  it('does not throw for a total over the budget (checkBuild reports it)', () => {
    const plan = planPrecache([file('big.bin', 'aa', PRECACHE_BUDGET_BYTES + 1)], sha256);
    expect(plan.totalBytes).toBe(PRECACHE_BUDGET_BYTES + 1);
  });
});

// ---------------------------------------------------------------------------
// P4: the plan lists the build, minus the excluded files
// ---------------------------------------------------------------------------

const SEGMENTS = [
  'a',
  'b',
  'cat.mp3',
  'sw.js',
  'x.map',
  'README.md',
  '_headers',
  '_redirects',
  '.DS_Store',
  'NOTICE.txt',
  'voice-manifest.json',
  'audio',
  'api',
  'API',
  'Api',
  'apiary',
  'index.html',
  'a b',
  'é',
] as const;
const SHA_BYTES: Record<string, number> = { aa: 11, bb: 22, cc: 33 };

const pathArb = fc
  .array(fc.constantFrom(...SEGMENTS), { minLength: 1, maxLength: 3 })
  .map((segs) => segs.join('/'));
const fileArb: fc.Arbitrary<BuildFile> = fc.record({
  path: pathArb,
  sha256: fc.constantFrom('aa', 'bb', 'cc'),
}).map((r) => ({ path: r.path, sha256: r.sha256, bytes: SHA_BYTES[r.sha256] ?? 0 }));

/** Reference written from PWA-2.7, not copied from the code. */
function refExcluded(p: string): boolean {
  const segs = p.split('/');
  const base = segs[segs.length - 1] ?? '';
  return (
    p === 'sw.js' ||
    base.endsWith('.map') ||
    base.endsWith('.md') ||
    base === '_headers' ||
    base === '_redirects' ||
    base === '.DS_Store' ||
    p === 'audio/NOTICE.txt' ||
    p === 'audio/voice-manifest.json' ||
    (segs[0] ?? '').toLowerCase() === 'api'
  );
}

describe('P4: the plan lists the build, minus the excluded files', () => {
  it('matches the reference for any list of files', () => {
    fc.assert(
      fc.property(fc.array(fileArb, { maxLength: 14 }), (files) => {
        const plan = planPrecache(files, sha256);
        const distinct = [...new Set(files.map((f) => f.path))];
        const kept = distinct.filter((p) => !refExcluded(p));

        // (a)
        expect([...plan.urls]).toEqual(kept.map(toUrlPath).sort());
        // (b)
        expect(new Set(plan.urls).size).toBe(plan.urls.length);
        // (c), (d)
        for (const u of plan.urls) {
          expect(isApiPath(u)).toBe(false);
          expect(u.startsWith('/')).toBe(true);
        }
        // (e)
        expect([...plan.excluded].sort()).toEqual(distinct.filter(refExcluded).sort());
        expect(plan.urls.length + plan.excluded.length).toBe(distinct.length);
        // (g): one file per path, the one with the smallest hash
        let total = 0;
        for (const p of kept) {
          const shas = files.filter((f) => f.path === p).map((f) => f.sha256).sort();
          total += SHA_BYTES[shas[0] ?? ''] ?? 0;
        }
        expect(plan.totalBytes).toBe(total);
        // (h)
        if (files.some((f) => f.path === 'index.html')) expect(plan.urls).toContain('/index.html');
      }),
    );
  });

  it('does not depend on the order of the input (f)', () => {
    fc.assert(
      fc.property(fc.array(fileArb, { maxLength: 14 }), (files) => {
        const a = planPrecache(files, sha256);
        const b = planPrecache([...files].reverse(), sha256);
        const c = planPrecache(
          [...files].sort((x, y) => (x.path + x.sha256 < y.path + y.sha256 ? 1 : -1)),
          sha256,
        );
        expect(b).toEqual(a);
        expect(c).toEqual(a);
      }),
    );
  });

  it('never lists a path under /api in any letter case', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('api', 'API', 'Api', 'aPI'),
        fc.constantFrom('x.json', 'a/b.mp3', ''),
        (head, tail) => {
          const plan = planPrecache([file(tail === '' ? head : `${head}/${tail}`)], sha256);
          expect(plan.urls).toEqual([]);
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// P6: the cache name is a function of the contents
// ---------------------------------------------------------------------------

const hex8 = fc.stringMatching(/^[0-9a-f]{8}$/);
const nameArb = fc.stringMatching(/^[b-z]{1,5}\.(js|css|mp3)$/).map((n) => `assets/${n}`);
const contentFilesArb = fc
  .uniqueArray(nameArb, { minLength: 1, maxLength: 8 })
  .chain((paths) =>
    fc.tuple(...paths.map(() => hex8)).map((shas) =>
      paths.map((path, i) => ({ path, sha256: shas[i] ?? '', bytes: 5 })),
    ),
  );
const EXCLUDED_FILES: BuildFile[] = [
  file('sw.js', 'ee'),
  file('a.map', 'ee'),
  file('NOTES.md', 'ee'),
  file('_headers', 'ee'),
];

describe('P6: the cache name is a function of the contents', () => {
  it('has the right shape (d)', () => {
    fc.assert(
      fc.property(contentFilesArb, (files) => {
        expect(planPrecache(files, sha256).cacheName).toMatch(/^spellbound-precache-[0-9a-f]{16}$/);
      }),
    );
  });

  it('is the same for any order (a)', () => {
    fc.assert(
      fc.property(contentFilesArb, (files) => {
        expect(planPrecache([...files].reverse(), sha256).cacheName).toBe(planPrecache(files, sha256).cacheName);
      }),
    );
  });

  it('changes when a hash, a path, or the set of included files changes (b)', () => {
    fc.assert(
      fc.property(contentFilesArb, fc.nat(), (files, n) => {
        const base = planPrecache(files, sha256).cacheName;
        const i = n % files.length;
        const target = files[i];
        if (target === undefined) return;

        const rehashed = files.map((f, j) =>
          j === i ? { ...f, sha256: f.sha256 === 'ffffffff' ? '00000000' : 'ffffffff' } : f,
        );
        expect(planPrecache(rehashed, sha256).cacheName).not.toBe(base);

        const renamed = files.map((f, j) => (j === i ? { ...f, path: `${f.path}z` } : f));
        expect(planPrecache(renamed, sha256).cacheName).not.toBe(base);

        const added = [...files, { path: 'assets/zzzzzzzzzz.js', sha256: 'aaaaaaaa', bytes: 5 }];
        expect(planPrecache(added, sha256).cacheName).not.toBe(base);

        const removed = files.filter((_, j) => j !== i);
        expect(planPrecache(removed, sha256).cacheName).not.toBe(base);
      }),
    );
  });

  it('ignores excluded files (c)', () => {
    fc.assert(
      fc.property(contentFilesArb, fc.subarray(EXCLUDED_FILES), hex8, (files, extra, otherSha) => {
        const base = planPrecache(files, sha256).cacheName;
        const withExtra = [...files, ...extra.map((f) => ({ ...f, sha256: otherSha }))];
        expect(planPrecache(withExtra, sha256).cacheName).toBe(base);
      }),
    );
  });

  it('throws for a hash that is short or not lowercase hex (e)', () => {
    fc.assert(
      fc.property(
        contentFilesArb,
        fc.oneof(
          fc.stringMatching(/^[0-9a-f]{0,15}$/),
          fc.stringMatching(/^[g-z]{16,20}$/),
          fc.stringMatching(/^[0-9A-F]{16,20}$/).filter((s) => /[A-F]/.test(s)),
        ),
        (files, bad) => {
          expect(() => planPrecache(files, () => bad)).toThrow();
        },
      ),
    );
  });
});
