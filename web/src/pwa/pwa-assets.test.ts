/**
 * Asset test: the manifest, the icons and the page tags agree.
 *
 * This test reads the disk (PWA-9.5, design D18): the thing under test is the
 * committed manifest, icon files, SVG sources, tokens.css and index.html. It
 * only reads. The PNG files appear after the human runs `npm run pwa:icons`
 * (task 15); until then the tests that need them fail on purpose.
 *
 * The brand-name rule (PWA-8.3) is not tested here: a test would have to
 * contain the name. The human checks it (task 15).
 *
 * Refs: PWA-1.1 to PWA-1.7, PWA-1.9; design P13.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROOT = resolve(WEB, '..');
const PUBLIC = join(WEB, 'public');

type Icon = { src: string; sizes: string; type: string; purpose: string };
type Manifest = Record<string, unknown> & { icons: Icon[] };

const manifest = JSON.parse(readFileSync(join(PUBLIC, 'manifest.webmanifest'), 'utf8')) as Manifest;
const indexHtml = readFileSync(join(WEB, 'index.html'), 'utf8');
const tokens = readFileSync(join(WEB, 'src', 'styles', 'tokens.css'), 'utf8');
const bg = (/--bg:\s*(#[0-9A-Fa-f]{6})/.exec(tokens) ?? [])[1];

function pngSize(path: string): { width: number; height: number } {
  const b = readFileSync(path);
  expect(b.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

describe('manifest', () => {
  it('has the fields of PWA-1.1', () => {
    expect(manifest['name']).toBe('Spellbound');
    expect(manifest['short_name']).toBe('Spellbound');
    expect(typeof manifest['description']).toBe('string');
    expect(manifest['lang']).toBe('en');
    expect(manifest['id']).toBe('/');
    expect(manifest['start_url']).toBe('/');
    expect(manifest['scope']).toBe('/');
    expect(manifest['display']).toBe('standalone');
    expect(manifest['orientation']).toBe('portrait');
  });

  it('uses the --bg token for both colours and the theme-color meta', () => {
    expect(bg).toBe('#1A0A2E');
    expect(manifest['background_color']).toBe(bg);
    expect(manifest['theme_color']).toBe(bg);
    expect(indexHtml).toContain(`<meta name="theme-color" content="${bg}"`);
  });

  it('has a start_url with no query or fragment (PWA-1.2)', () => {
    const start = String(manifest['start_url']);
    expect(start.includes('?') || start.includes('#')).toBe(false);
  });

  it('lists the icons of PWA-1.3', () => {
    const find = (src: string): Icon | undefined => manifest.icons.find((i) => i.src === src);
    expect(find('/icons/icon-192.png')).toMatchObject({ sizes: '192x192', purpose: 'any' });
    expect(find('/icons/icon-512.png')).toMatchObject({ sizes: '512x512', purpose: 'any' });
    expect(find('/icons/icon-maskable-512.png')).toMatchObject({ sizes: '512x512', purpose: 'maskable' });
    expect(find('/icons/icon.svg')).toMatchObject({ sizes: 'any', purpose: 'any' });
    expect(manifest.icons.some((i) => i.purpose.includes(' '))).toBe(false);
  });

  it('names only files that exist', () => {
    const missing = manifest.icons.filter((i) => !existsSync(join(PUBLIC, i.src))).map((i) => i.src);
    expect(missing).toEqual([]);
  });

  it('has none of the keys PWA-1.4 forbids', () => {
    for (const key of [
      'shortcuts',
      'share_target',
      'protocol_handlers',
      'file_handlers',
      'related_applications',
      'prefer_related_applications',
      'screenshots',
    ]) {
      expect(key in manifest, key).toBe(false);
    }
  });
});

describe('icon files', () => {
  it('have the right pixel sizes', () => {
    expect(pngSize(join(PUBLIC, 'icons', 'icon-192.png'))).toEqual({ width: 192, height: 192 });
    expect(pngSize(join(PUBLIC, 'icons', 'icon-512.png'))).toEqual({ width: 512, height: 512 });
    expect(pngSize(join(PUBLIC, 'icons', 'icon-maskable-512.png'))).toEqual({ width: 512, height: 512 });
    expect(pngSize(join(PUBLIC, 'icons', 'apple-touch-icon.png'))).toEqual({ width: 180, height: 180 });
  });

  it('keeps the copy in web/public/icons identical to the "any" source', () => {
    const source = readFileSync(join(ROOT, 'scripts', 'pwa', 'icons', 'icon.svg'), 'utf8');
    expect(readFileSync(join(PUBLIC, 'icons', 'icon.svg'), 'utf8')).toBe(source);
  });
});

describe('SVG sources (PWA-1.6)', () => {
  const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
  const files = [
    join(ROOT, 'scripts', 'pwa', 'icons', 'icon.svg'),
    join(ROOT, 'scripts', 'pwa', 'icons', 'icon-full-bleed.svg'),
    join(PUBLIC, 'icons', 'icon.svg'),
  ];

  for (const file of files) {
    it(`${file.slice(ROOT.length + 1)} has no text, image, script, link, emoji or external reference`, () => {
      // The one allowed "http" is the SVG namespace on the root element.
      const text = readFileSync(file, 'utf8').replace('xmlns="http://www.w3.org/2000/svg"', '');
      expect(text).not.toMatch(/<text/i);
      expect(text).not.toMatch(/<image/i);
      expect(text).not.toMatch(/<script/i);
      expect(text).not.toMatch(/href\s*=/i);
      expect(text).not.toMatch(/http/i);
      expect(text).not.toMatch(/url\(/i);
      expect(EMOJI.test(text)).toBe(false);
    });
  }
});

describe('index.html tags (PWA-1.1, PWA-1.5, PWA-1.9)', () => {
  it('links the manifest and the icons', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest"');
    expect(indexHtml).toMatch(/<link rel="apple-touch-icon"[^>]*sizes="180x180"[^>]*href="\/icons\/apple-touch-icon\.png"/);
    expect(indexHtml).toMatch(/<link rel="icon"[^>]*type="image\/svg\+xml"[^>]*href="\/icons\/icon\.svg"/);
    expect(indexHtml).toMatch(/<link rel="icon"[^>]*type="image\/png"[^>]*href="\/icons\/icon-192\.png"/);
  });

  it('has the web-app meta tags', () => {
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-capable" content="yes"');
    expect(indexHtml).toContain('<meta name="mobile-web-app-capable" content="yes"');
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-title" content="Spellbound"');
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="black"');
  });
});
