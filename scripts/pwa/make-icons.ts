/**
 * make-icons.ts — draws the PNG icons from the SVG sources.
 *
 * Run by a human: `npm run pwa:icons`. Reads scripts/pwa/icons/*.svg and writes
 * exactly these files in web/public/icons/:
 *   icon-192.png, icon-512.png            (from icon.svg, transparent corners)
 *   icon-maskable-512.png                 (from icon-full-bleed.svg)
 *   apple-touch-icon.png (180 x 180)      (from icon-full-bleed.svg, no transparent pixel)
 * and copies icon.svg there as well.
 *
 * Needs no network and no system font (the art has no text). The same input
 * gives the same bytes. `@resvg/resvg-js` is a dev dependency, pinned.
 *
 * Refs: PWA-1.7, PWA-1.8; pwa-offline design 8.4, D9.
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCES = join(ROOT, 'scripts', 'pwa', 'icons');
const OUT = join(ROOT, 'web', 'public', 'icons');

type Target = { readonly svg: string; readonly size: number; readonly out: string };

const TARGETS: readonly Target[] = [
  { svg: 'icon.svg', size: 192, out: 'icon-192.png' },
  { svg: 'icon.svg', size: 512, out: 'icon-512.png' },
  { svg: 'icon-full-bleed.svg', size: 512, out: 'icon-maskable-512.png' },
  { svg: 'icon-full-bleed.svg', size: 180, out: 'apple-touch-icon.png' },
];

function main(): void {
  mkdirSync(OUT, { recursive: true });

  for (const t of TARGETS) {
    const svgText = readFileSync(join(SOURCES, t.svg), 'utf8');
    const png = new Resvg(svgText, {
      fitTo: { mode: 'width', value: t.size },
      font: { loadSystemFonts: false },
    })
      .render()
      .asPng();
    writeFileSync(join(OUT, t.out), png);
    console.log(`${t.out}: ${t.size} px, ${png.byteLength} bytes`);
  }

  copyFileSync(join(SOURCES, 'icon.svg'), join(OUT, 'icon.svg'));
  console.log('icon.svg: copied');
}

main();
