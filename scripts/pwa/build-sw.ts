/**
 * build-sw.ts — the second step of `npm run build`.
 *
 * Reads the finished build output (`dist/`), makes the precache plan from the
 * real files, checks the build, and bundles `web/src/sw/sw.ts` into
 * `dist/sw.js` with the plan baked in. On any problem it prints the problems,
 * exits non-zero and leaves no `dist/sw.js`.
 *
 * Prints names and counts only. Reads no `.env` file; makes no network request.
 *
 * Usage: npm run build   (= vite build web && tsx scripts/pwa/build-sw.ts)
 *
 * Refs: PWA-5.1, PWA-5.2, PWA-9.1, PWA-9.2; pwa-offline design 6.
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, posix, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { checkBuild } from '../../shared/logic/pwa-build-check.js';
import { planPrecache, type BuildFile } from '../../shared/logic/pwa-precache.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = join(ROOT, 'dist');
const SW_OUT = join(DIST, 'sw.js');
const SW_ENTRY = join(ROOT, 'web', 'src', 'sw', 'sw.ts');

function fail(problems: readonly string[]): never {
  console.error('build-sw: the build is not ready for the service worker:');
  for (const p of problems) console.error(`  - ${p}`);
  rmSync(SW_OUT, { force: true });
  process.exit(1);
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** All files under `dir`, as sorted relative POSIX paths. */
function walk(dir: string, base: string = dir, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, base, out);
    else out.push(full.slice(base.length + 1).split(sep).join('/'));
  }
  return out;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const items: unknown[] = value;
  return items.every((v): v is string => typeof v === 'string') ? (items as string[]) : null;
}

/** Clip paths named by the voice manifest: audio/words/<w>.mp3 and audio/letters/<l>.mp3. */
function clipPaths(): string[] {
  const manifestPath = join(DIST, 'audio', 'voice-manifest.json');
  if (!existsSync(manifestPath)) fail(['audio/voice-manifest.json is missing']);
  const manifest = readJson(manifestPath) as { words?: unknown; letters?: unknown };
  const words = stringArray(manifest.words);
  const letters = stringArray(manifest.letters);
  if (words === null || letters === null) fail(['audio/voice-manifest.json has no words or letters list']);
  return [
    ...words.map((w) => `audio/words/${w}.mp3`),
    ...letters.map((l) => `audio/letters/${l}.mp3`),
  ];
}

/** The .woff2 files named by `url(...)` in the dist CSS, as paths relative to dist. */
function fontFilesNamedBy(cssFiles: readonly { path: string; text: string }[]): string[] {
  const found = new Set<string>();
  for (const css of cssFiles) {
    for (const m of css.text.matchAll(/url\(\s*['"]?([^'")\s]+?\.woff2)(?:\?[^'")\s]*)?['"]?\s*\)/gi)) {
      const ref = m[1];
      if (ref === undefined) continue;
      const rel = ref.startsWith('/') ? ref.slice(1) : posix.join(posix.dirname(css.path), ref);
      found.add(posix.normalize(rel));
    }
  }
  return [...found].sort();
}

function manifestIconPaths(): string[] {
  const path = join(DIST, 'manifest.webmanifest');
  if (!existsSync(path)) return [];
  const manifest = readJson(path) as { icons?: unknown };
  if (!Array.isArray(manifest.icons)) return [];
  const icons: unknown[] = manifest.icons;
  const out: string[] = [];
  for (const icon of icons) {
    const src = (icon as { src?: unknown } | null)?.src;
    if (typeof src === 'string') out.push(src.replace(/^\//, ''));
  }
  return out;
}

async function main(): Promise<void> {
  if (!existsSync(DIST) || !statSync(DIST).isDirectory()) fail(['dist/ is missing: run "vite build web" first']);
  rmSync(SW_OUT, { force: true });

  const paths = walk(DIST);
  const files: BuildFile[] = paths.map((p) => {
    const bytes = readFileSync(join(DIST, p));
    return { path: p, sha256: sha256Hex(bytes), bytes: bytes.byteLength };
  });
  const plan = planPrecache(files, sha256Hex);

  const textFiles = paths
    .filter((p) => /\.(css|html)$/i.test(p))
    .map((p) => ({ path: p, text: readFileSync(join(DIST, p), 'utf8') }));
  const cssFiles = textFiles.filter((t) => /\.css$/i.test(t.path));

  const problems = checkBuild({
    plan,
    files: paths,
    clips: clipPaths(),
    fontFiles: fontFilesNamedBy(cssFiles),
    manifestIcons: manifestIconPaths(),
    textFiles,
  });
  if (problems.length > 0) fail(problems);

  try {
    await build({
      configFile: false,
      root: ROOT,
      publicDir: false,
      logLevel: 'warn',
      define: {
        __SB_PLAN__: JSON.stringify({ urls: plan.urls, cacheName: plan.cacheName }),
      },
      build: {
        outDir: DIST,
        emptyOutDir: false,
        minify: true,
        target: 'es2020',
        sourcemap: false,
        lib: {
          entry: SW_ENTRY,
          formats: ['iife'],
          name: 'sbSw',
          fileName: () => 'sw.js',
        },
      },
    });
  } catch {
    fail(['bundling web/src/sw/sw.ts failed']);
  }

  if (!existsSync(SW_OUT) || !readFileSync(SW_OUT, 'utf8').includes(plan.cacheName)) {
    fail(['dist/sw.js is missing or does not contain the cache name']);
  }

  console.log(`precache: ${plan.urls.length} files, ${plan.totalBytes} bytes, cache ${plan.cacheName}`);
}

main().catch(() => {
  console.error('build-sw: unexpected failure');
  rmSync(SW_OUT, { force: true });
  process.exit(1);
});
