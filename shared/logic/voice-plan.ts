/**
 * Voice clip plan: which pre-voiced clips to make and which files to delete.
 * Pure; no I/O. Used by scripts/voice/generate.ts.
 *
 * Refs: VOICE-1.8, VOICE-1.9, design D2, D5.
 */

export const VOICE_ID = 'af_heart';
export const VOICE_SPEED = 0.9;
export const VOICE_LANG = 'en-us';
export const PAD_MS = 120;
export const MAX_CLIP_BYTES = 100 * 1024;
export const MAX_ALL_CLIPS_BYTES = 3 * 1024 * 1024;

export type ClipKind = 'word' | 'letter';
export type ClipId = { readonly kind: ClipKind; readonly name: string };

export type VoiceSettings = {
  readonly voice: string;
  readonly speed: number;
  readonly model: string;
};

export type VoiceManifest = VoiceSettings & {
  readonly version: 1;
  readonly words: readonly string[];
  readonly letters: readonly string[];
};

export type ExistingFile = {
  readonly kind: ClipKind;
  readonly name: string;
  readonly bytes: number;
};

export type ClipPlan = {
  readonly make: readonly ClipId[];
  readonly remove: readonly ClipId[];
};

const keyOf = (c: ClipId): string => `${c.kind}:${c.name}`;

/** Letters first, then words; each in name order. */
function compareClips(a: ClipId, b: ClipId): number {
  if (a.kind !== b.kind) return a.kind === 'letter' ? -1 : 1;
  if (a.name < b.name) return -1;
  if (a.name > b.name) return 1;
  return 0;
}

function uniqueSorted(clips: Iterable<ClipId>): ClipId[] {
  const map = new Map<string, ClipId>();
  for (const c of clips) {
    const k = keyOf(c);
    if (!map.has(k)) map.set(k, { kind: c.kind, name: c.name });
  }
  return [...map.values()].sort(compareClips);
}

export function planVoiceClips(input: {
  wanted: readonly ClipId[];
  existing: readonly ExistingFile[];
  manifest: VoiceManifest | null;
  settings: VoiceSettings;
  force: boolean;
}): ClipPlan {
  const { wanted, existing, manifest, settings, force } = input;
  const wantedSet = new Set(wanted.map(keyOf));

  const redo =
    force ||
    manifest === null ||
    manifest.voice !== settings.voice ||
    manifest.speed !== settings.speed ||
    manifest.model !== settings.model;

  let make: ClipId[];
  if (redo) {
    make = uniqueSorted(wanted);
  } else {
    // Largest size per key: a file listed twice counts as present if any is non-empty.
    const sizes = new Map<string, number>();
    for (const f of existing) {
      const k = keyOf(f);
      sizes.set(k, Math.max(sizes.get(k) ?? 0, f.bytes));
    }
    const named = new Set<string>([
      ...manifest.words.map((n) => `word:${n}`),
      ...manifest.letters.map((n) => `letter:${n}`),
    ]);
    make = uniqueSorted(
      wanted.filter((c) => {
        const k = keyOf(c);
        const size = sizes.get(k);
        return size === undefined || size <= 0 || !named.has(k);
      }),
    );
  }

  const remove = uniqueSorted(existing.filter((f) => !wantedSet.has(keyOf(f))));
  return { make, remove };
}
