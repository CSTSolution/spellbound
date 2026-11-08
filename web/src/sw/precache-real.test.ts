/**
 * Asset test: the precache plan for the REAL committed files.
 *
 * This test reads the disk (PWA-9.5, design D18): it lists everything under
 * web/public/, adds the font files named by fonts.css (as the build emits them
 * under /assets/) and a stand-in index.html, makes the plan, and checks that
 * all 126 voice clips and the fonts are in it. It only reads. Not
 * property-based: it is one real case (design P5).
 *
 * Refs: PWA-2.2, PWA-2.6, PWA-2.7, PWA-4.6, PWA-9.6.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isApiPath } from '../../../shared/logic/pwa-route.js';
import { planPrecache, type BuildFile } from '../../../shared/logic/pwa-precache.js';
import { BUILT_IN_PACKS } from '../../../shared/packs/built-in.js';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PUBLIC = join(WEB, 'public');
const FONTS_CSS = join(WEB, 'src', 'styles', 'fonts.css');
const FONT_DIR = join(WEB, 'src', 'assets', 'fonts');

const hash = (text: string): string => createHash('sha256').update(text).digest('hex');

function walk(dir: string, base: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, base, out);
    else out.push(full.slice(base.length + 1).split(sep).join('/'));
  }
  return out;
}

const publicFiles = walk(PUBLIC, PUBLIC);
const fontNames = [...readFileSync(FONTS_CSS, 'utf8').matchAll(/url\(\s*['"]?[^'")]*?([^/'")]+\.woff2)['"]?\s*\)/g)].map(
  (m) => m[1] as string,
);

const files: BuildFile[] = [
  { path: 'index.html', sha256: hash('index'), bytes: 100 },
  ...publicFiles.map((p) => {
    const bytes = readFileSync(join(PUBLIC, p));
    return { path: p, sha256: hash(bytes.toString('latin1')), bytes: bytes.byteLength };
  }),
  ...fontNames.map((n) => ({
    path: `assets/${n}`,
    sha256: hash(readFileSync(join(FONT_DIR, n)).toString('latin1')),
    bytes: statSync(join(FONT_DIR, n)).size,
  })),
];

const plan = planPrecache(files, hash);

const canonicalWords = [...new Set(BUILT_IN_PACKS.flatMap((p) => p.words.map((w) => w.word)))].sort();
const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');

describe('the plan for the real files', () => {
  it('lists all 126 voice clips', () => {
    const clips = [
      ...canonicalWords.map((w) => `/audio/words/${w}.mp3`),
      ...letters.map((l) => `/audio/letters/${l}.mp3`),
    ];
    expect(clips).toHaveLength(126);
    expect(clips.filter((c) => !plan.urls.includes(c))).toEqual([]);
  });

  it('lists all five font files', () => {
    expect(fontNames).toHaveLength(5);
    for (const n of fontNames) expect(plan.urls).toContain(`/assets/${n}`);
  });

  it('lists the shell, the manifest and every icon file that exists', () => {
    expect(plan.urls).toContain('/index.html');
    expect(plan.urls).toContain('/manifest.webmanifest');
    for (const p of publicFiles.filter((f) => f.startsWith('icons/'))) {
      expect(plan.urls).toContain(`/${p}`);
    }
  });

  it('leaves out the build and attribution files', () => {
    expect(plan.excluded).toContain('audio/NOTICE.txt');
    expect(plan.excluded).toContain('audio/voice-manifest.json');
    expect(plan.urls).not.toContain('/audio/NOTICE.txt');
    expect(plan.urls).not.toContain('/audio/voice-manifest.json');
    expect(plan.urls.some((u) => u.endsWith('.md'))).toBe(false);
  });

  it('has no /api/ path and stays under the budget', () => {
    expect(plan.urls.filter((u) => isApiPath(u))).toEqual([]);
    expect(plan.totalBytes).toBeLessThanOrEqual(4 * 1024 * 1024);
  });
});
