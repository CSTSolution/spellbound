/**
 * Build check: problems in the build output that must fail `npm run build`.
 * Pure; the build script reads the disk and passes the facts in. Messages name
 * files and numbers only, never file contents.
 *
 * Refs: PWA-2.9, PWA-4.6, PWA-9.2; pwa-offline design 4.3.
 */

import { PRECACHE_BUDGET_BYTES, toUrlPath, type PrecachePlan } from './pwa-precache.js';
import { isApiPath } from './pwa-route.js';

/** The fonts the toy needs: VT323, Nunito 600 and 700, OpenDyslexic Regular and Bold. */
export const MIN_FONT_FILES = 5;

export type BuildCheckInput = {
  readonly plan: PrecachePlan;
  /** All relative paths found in dist. */
  readonly files: readonly string[];
  /** Expected relative clip paths (100 words + 26 letters, from the voice manifest). */
  readonly clips: readonly string[];
  /** Relative paths of the woff2 files named by the dist CSS. */
  readonly fontFiles: readonly string[];
  /** Relative paths named by manifest.webmanifest. */
  readonly manifestIcons: readonly string[];
  /** dist .css and .html files. */
  readonly textFiles: readonly { readonly path: string; readonly text: string }[];
};

const THIRD_PARTY_FONT_HOST = /fonts\.googleapis\.com|fonts\.gstatic\.com|@import\s+url\(\s*['"]?https?:/i;

export function checkBuild(input: BuildCheckInput): string[] {
  const { plan, files, clips, fontFiles, manifestIcons, textFiles } = input;
  const problems: string[] = [];
  const present = new Set(files);
  const planned = new Set(plan.urls);

  if (!present.has('index.html')) problems.push('index.html is missing');

  for (const clip of clips) {
    if (!present.has(clip)) problems.push(`clip missing: ${clip}`);
    else if (!planned.has(toUrlPath(clip))) problems.push(`clip not in the precache: ${clip}`);
  }

  for (const font of fontFiles) {
    if (!planned.has(toUrlPath(font))) problems.push(`font file not in the precache: ${font}`);
  }

  if (!planned.has('/manifest.webmanifest')) problems.push('manifest.webmanifest is not in the precache');
  for (const icon of manifestIcons) {
    if (!planned.has(toUrlPath(icon))) problems.push(`manifest icon not in the precache: ${icon}`);
  }

  for (const url of plan.urls) {
    if (isApiPath(url)) problems.push(`api path in the precache: ${url}`);
  }

  for (const t of textFiles) {
    if (THIRD_PARTY_FONT_HOST.test(t.text)) problems.push(`third-party font host named in ${t.path}`);
  }

  const distinctFonts = new Set(fontFiles).size;
  if (distinctFonts < MIN_FONT_FILES) {
    problems.push(`fewer than ${MIN_FONT_FILES} font files (found ${distinctFonts})`);
  }

  if (plan.totalBytes > PRECACHE_BUDGET_BYTES) {
    problems.push(`precache is ${plan.totalBytes} bytes, over the ${PRECACHE_BUDGET_BYTES} byte limit`);
  }

  return problems;
}
