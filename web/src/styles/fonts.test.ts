/**
 * Asset test for the self-hosted fonts.
 *
 * This test reads the disk (PWA-9.5, design D18): the thing under test is the
 * committed font files, licence texts and style sheets. It only reads.
 *
 * Refs: PWA-3.1 to PWA-3.6; design P14.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FONT_DIR = join(WEB, 'src', 'assets', 'fonts');
const FONTS_CSS = join(WEB, 'src', 'styles', 'fonts.css');
const TOKENS_CSS = join(WEB, 'src', 'styles', 'tokens.css');

const FONT_FILES = [
  'vt323-latin-400-normal.woff2',
  'nunito-latin-600-normal.woff2',
  'nunito-latin-700-normal.woff2',
  'OpenDyslexic-Regular.woff2',
  'OpenDyslexic-Bold.woff2',
] as const;
const LICENCE_FILES = ['OFL-VT323.txt', 'OFL-Nunito.txt', 'OFL-OpenDyslexic.txt'] as const;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const styleAndHtml = walk(WEB).filter((p) => /\.(css|html)$/i.test(p));
const fontsCss = readFileSync(FONTS_CSS, 'utf8');

/** The text of each @font-face block. */
function faces(): string[] {
  return fontsCss.match(/@font-face\s*\{[^}]*\}/g) ?? [];
}

function faceFor(family: string, weight: number): string {
  const found = faces().find(
    (f) => f.includes(`font-family: '${family}'`) && new RegExp(`font-weight:\\s*${weight}\\b`).test(f),
  );
  expect(found, `${family} ${weight} is declared`).toBeDefined();
  return found ?? '';
}

describe('self-hosted fonts', () => {
  it('no css or html file names a third-party font or style host (PWA-3.1, PWA-3.6)', () => {
    const bad: string[] = [];
    for (const p of styleAndHtml) {
      const text = readFileSync(p, 'utf8');
      if (/fonts\.googleapis\.com|fonts\.gstatic\.com|@import\s+url\(\s*['"]?https?:/i.test(text)) {
        bad.push(p.slice(WEB.length));
      }
      // Any font or style file named by an absolute URL.
      if (/(?:url\(\s*['"]?|href=["'])https?:\/\/[^)"']*\.(?:woff2?|ttf|otf|css)\b/i.test(text)) {
        bad.push(p.slice(WEB.length));
      }
    }
    expect(bad).toEqual([]);
  });

  it('every url() in fonts.css names a file that exists', () => {
    const urls = [...fontsCss.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1] ?? '');
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) {
      expect(u.startsWith('http'), u).toBe(false);
      expect(existsSync(resolve(dirname(FONTS_CSS), u)), u).toBe(true);
    }
  });

  it('the five font files exist, are non-empty, and are each used by fonts.css (PWA-3.2)', () => {
    for (const f of FONT_FILES) {
      const p = join(FONT_DIR, f);
      expect(existsSync(p), f).toBe(true);
      expect(statSync(p).size, f).toBeGreaterThan(1000);
      expect(fontsCss, f).toContain(`assets/fonts/${f}`);
    }
  });

  it('the three licence texts and SOURCES.md exist (PWA-3.3)', () => {
    for (const f of [...LICENCE_FILES, 'SOURCES.md']) {
      expect(existsSync(join(FONT_DIR, f)), f).toBe(true);
    }
    for (const f of LICENCE_FILES) {
      expect(readFileSync(join(FONT_DIR, f), 'utf8'), f).toMatch(/SIL OPEN FONT LICENSE/i);
    }
  });

  it('declares VT323 400, Nunito 600 and 700, OpenDyslexic 400 and 700 with font-display: swap', () => {
    for (const [family, weight] of [
      ['VT323', 400],
      ['Nunito', 600],
      ['Nunito', 700],
      ['OpenDyslexic', 400],
      ['OpenDyslexic', 700],
    ] as const) {
      const face = faceFor(family, weight);
      expect(face, `${family} ${weight}`).toMatch(/font-display:\s*swap/);
      expect(face, `${family} ${weight}`).toMatch(/format\('woff2'\)/);
    }
  });

  it('VT323 and Nunito keep the Latin unicode-range; OpenDyslexic has none (PWA-3.2)', () => {
    for (const [family, weight] of [
      ['VT323', 400],
      ['Nunito', 600],
      ['Nunito', 700],
    ] as const) {
      expect(faceFor(family, weight), `${family} ${weight}`).toMatch(/unicode-range:/);
    }
    for (const weight of [400, 700]) {
      expect(faceFor('OpenDyslexic', weight), `OpenDyslexic ${weight}`).not.toMatch(/unicode-range/);
    }
  });

  it('--font-dyslexia still names OpenDyslexic first and keeps its fallbacks (PWA-3.5)', () => {
    const tokens = readFileSync(TOKENS_CSS, 'utf8');
    const m = /--font-dyslexia:\s*([^;]+);/.exec(tokens);
    expect(m).not.toBeNull();
    const stack = m?.[1]?.trim() ?? '';
    expect(stack.startsWith("'OpenDyslexic'")).toBe(true);
    expect(stack.endsWith('system-ui, sans-serif')).toBe(true);
  });
});
