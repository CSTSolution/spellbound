/**
 * Build-time generator for the pre-voiced word and letter clips.
 *
 *   npm run voice:generate [-- --force]
 *
 * Node plans, Python synthesises (design D2). This step needs no network and
 * no API key. It writes the manifest last, and only when every clip was made.
 *
 * Environment:
 *   VOICE_PYTHON        Python 3.12 with kokoro-onnx
 *   KOKORO_MODEL_DIR    folder with the model and voices files
 *   KOKORO_MODEL_FILE   optional, default kokoro-v1.0.onnx
 *   KOKORO_VOICES_FILE  optional, default voices-v1.0.bin
 *
 * Refs: VOICE-1.1 to VOICE-1.10, design 3.4.
 */

import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { BUILT_IN_PACKS } from '../../shared/packs/built-in.js';
import {
  MAX_ALL_CLIPS_BYTES,
  MAX_CLIP_BYTES,
  PAD_MS,
  VOICE_ID,
  VOICE_LANG,
  VOICE_SPEED,
  planVoiceClips,
  type ClipId,
  type ClipKind,
  type ExistingFile,
  type VoiceManifest,
} from '../../shared/logic/voice-plan.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AUDIO_DIR = join(ROOT, 'web', 'public', 'audio');
const WORDS_DIR = join(AUDIO_DIR, 'words');
const LETTERS_DIR = join(AUDIO_DIR, 'letters');
const MANIFEST_PATH = join(AUDIO_DIR, 'voice-manifest.json');
const PY_SCRIPT = join(ROOT, 'scripts', 'voice', 'generate.py');

const WORD_RE = /^[a-z]{1,20}$/;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Small helpers (kept separate so the file stays easy to type-check)
// ---------------------------------------------------------------------------

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function sha256Prefix(path: string): Promise<string> {
  return new Promise((resolveHash, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolveHash(hash.digest('hex').slice(0, 16)));
  });
}

function listClips(dir: string, kind: ClipKind): ExistingFile[] {
  if (!existsSync(dir)) return [];
  const out: ExistingFile[] = [];
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.mp3')) continue;
    out.push({ kind, name: entry.slice(0, -4), bytes: statSync(join(dir, entry)).size });
  }
  return out;
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string');
}

function readManifest(path: string): VoiceManifest | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof raw !== 'object' || raw === null) return null;
    const m = raw as Record<string, unknown>;
    if (
      m['version'] !== 1 ||
      typeof m['voice'] !== 'string' ||
      typeof m['speed'] !== 'number' ||
      typeof m['model'] !== 'string' ||
      !isStringArray(m['words']) ||
      !isStringArray(m['letters'])
    ) {
      return null;
    }
    return {
      version: 1,
      voice: m['voice'],
      speed: m['speed'],
      model: m['model'],
      words: m['words'],
      letters: m['letters'],
    };
  } catch {
    return null;
  }
}

function writeFileAtomic(path: string, text: string): void {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

function clipPath(c: ClipId): string {
  return join(c.kind === 'word' ? WORDS_DIR : LETTERS_DIR, `${c.name}.mp3`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const force = process.argv.slice(2).includes('--force');

  // 1. Environment (VOICE-1.2): checked before any file is touched.
  const pythonPath = process.env['VOICE_PYTHON'] ?? '';
  if (pythonPath === '' || !isExecutableFile(pythonPath)) {
    fail('Set VOICE_PYTHON to the path of a Python 3.12 with kokoro-onnx');
  }
  const modelDir = process.env['KOKORO_MODEL_DIR'] ?? '';
  if (modelDir === '' || !isDirectory(modelDir)) {
    fail('Set KOKORO_MODEL_DIR to the folder with the Kokoro model and voices files');
  }
  const modelFile = process.env['KOKORO_MODEL_FILE'] || 'kokoro-v1.0.onnx';
  const voicesFile = process.env['KOKORO_VOICES_FILE'] || 'voices-v1.0.bin';
  const modelPath = join(modelDir, modelFile);
  const voicesPath = join(modelDir, voicesFile);
  if (!existsSync(modelPath)) {
    fail(`Set KOKORO_MODEL_DIR to a folder that has ${modelFile}`);
  }
  if (!existsSync(voicesPath)) {
    fail(`Set KOKORO_MODEL_DIR to a folder that has ${voicesFile}`);
  }

  // 2. Canonical words (deduplicated, sorted) and letters.
  const words = [...new Set(BUILT_IN_PACKS.flatMap((p) => p.words.map((w) => w.word)))].sort();
  for (const w of words) {
    if (!WORD_RE.test(w)) fail(`Pack error: "${w}" is not 1 to 20 lowercase letters`);
  }
  const wanted: ClipId[] = [
    ...LETTERS.map((name): ClipId => ({ kind: 'letter', name })),
    ...words.map((name): ClipId => ({ kind: 'word', name })),
  ];

  // 3. Model identifier.
  const model = `${basename(modelPath)}:${await sha256Prefix(modelPath)}`;
  const settings = { voice: VOICE_ID, speed: VOICE_SPEED, model };

  // 4. Previous manifest and existing files.
  mkdirSync(WORDS_DIR, { recursive: true });
  mkdirSync(LETTERS_DIR, { recursive: true });
  const manifest = readManifest(MANIFEST_PATH);
  const existing = [...listClips(WORDS_DIR, 'word'), ...listClips(LETTERS_DIR, 'letter')];

  // 5. Plan.
  const plan = planVoiceClips({ wanted, existing, manifest, settings, force });
  const keep = wanted.length - plan.make.length;
  console.log(`make ${plan.make.length}, remove ${plan.remove.length}, keep ${keep}`);

  // 6. Python step for the clips to make.
  if (plan.make.length > 0) {
    const tmpDir = mkdtempSync(join(tmpdir(), 'spellbound-voice-'));
    const jobFile = join(tmpDir, 'job.json');
    try {
      writeFileSync(
        jobFile,
        JSON.stringify({
          voice: VOICE_ID,
          speed: VOICE_SPEED,
          lang: VOICE_LANG,
          padMs: PAD_MS,
          modelPath,
          voicesPath,
          outDirWords: WORDS_DIR,
          outDirLetters: LETTERS_DIR,
          clips: plan.make,
        }),
      );
      const result = spawnSync(pythonPath, [PY_SCRIPT, jobFile], { stdio: 'inherit' });
      if (result.status !== 0) {
        fail('The Python step failed; the manifest was not written');
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // 7. Delete orphans.
  for (const c of plan.remove) rmSync(clipPath(c), { force: true });

  // 8. Size rules.
  const finalFiles = [...listClips(WORDS_DIR, 'word'), ...listClips(LETTERS_DIR, 'letter')];
  let total = 0;
  for (const f of finalFiles) {
    total += f.bytes;
    if (f.bytes > MAX_CLIP_BYTES) fail(`Clip too large: ${f.kind} ${f.name}`);
  }
  if (total >= MAX_ALL_CLIPS_BYTES) fail('All clips together are 3 MB or more');

  // 9. Manifest last.
  const next: VoiceManifest = { version: 1, ...settings, words, letters: LETTERS };
  const text = `${JSON.stringify(next, null, 2)}\n`;
  const current = existsSync(MANIFEST_PATH) ? readFileSync(MANIFEST_PATH, 'utf8') : null;
  if (plan.make.length === 0 && plan.remove.length === 0 && current === text) {
    console.log('up to date');
    return;
  }
  if (current !== text) writeFileAtomic(MANIFEST_PATH, text);
  console.log('done');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : 'voice:generate failed');
  process.exit(1);
});
