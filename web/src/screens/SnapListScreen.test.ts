// @vitest-environment happy-dom
/**
 * SnapListScreen.test.ts — the whole Snap a list flow with a fake api
 * client and a fake downscaler. No network, no canvas.
 * Refs: SNAP-1.2, SNAP-1.8, SNAP-2.1, SNAP-2.7, SNAP-4.2 to SNAP-4.4, SNAP-6.6.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSnapListScreen, type SnapListDeps } from './SnapListScreen.js';
import { mountParentScreen } from './ParentScreen.js';
import type { UploadResult } from '../lib/api-client.js';
import type { DownscaleResult } from '../lib/image-downscale.js';
import { createCustomPackStore, type CustomPackStore } from '../lib/custom-packs.js';
import { createSafeStorage, type StorageBackend } from '../lib/safe-storage.js';
import { MSG } from '../lib/snap-messages.js';

const JPEG = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });

type Rig = {
  root: HTMLElement;
  deps: SnapListDeps;
  upload: ReturnType<typeof vi.fn>;
  downscale: ReturnType<typeof vi.fn>;
  packs: CustomPackStore;
  teardown: () => void;
};

function makeRig(opts: { upload?: (b: Blob, s?: AbortSignal) => Promise<UploadResult>; downscale?: DownscaleResult; storageFails?: boolean } = {}): Rig {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const uploadImpl: (b: Blob, s?: AbortSignal) => Promise<UploadResult> =
    opts.upload ?? (async () => ({ kind: 'words', words: ['cat', 'dog'] }));
  const upload = vi.fn(uploadImpl);
  const downscale = vi.fn(async (): Promise<DownscaleResult> => opts.downscale ?? { kind: 'ok', blob: JPEG, width: 10, height: 10, quality: 0.8 });
  const data = new Map<string, string>();
  const backend: StorageBackend = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      if (opts.storageFails === true) throw new DOMException('full', 'QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
  const packs = createCustomPackStore(createSafeStorage(backend));
  const deps: SnapListDeps = {
    api: { uploadList: upload },
    downscale,
    packs,
    reducedMotion: () => false,
    onExit: vi.fn(),
    onPlay: vi.fn(),
    random: () => 0.5,
    confirm: () => true,
  };
  const teardown = mountSnapListScreen(root, deps);
  return { root, deps, upload, downscale, packs, teardown };
}

function passGate(root: HTMLElement): void {
  const hold = root.querySelector<HTMLButtonElement>('.parent-gate__hold');
  if (hold === null) throw new Error('no gate');
  hold.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
  vi.advanceTimersByTime(2000);
}

function fileInputs(root: HTMLElement): HTMLInputElement[] {
  return [...root.querySelectorAll<HTMLInputElement>('input[type="file"]')];
}

/** Simulate choosing files on a file input. */
function choose(input: HTMLInputElement, files: File[]): void {
  Object.defineProperty(input, 'files', {
    configurable: true,
    get: () => ({ length: files.length, item: (i: number) => files[i] ?? null }),
  });
  input.dispatchEvent(new Event('change'));
}

function photo(name = 'list.jpg'): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' });
}

function buttonByText(root: HTMLElement, text: string): HTMLButtonElement {
  const b = [...root.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent?.includes(text));
  if (b === undefined) throw new Error(`no button "${text}"`);
  return b;
}

function statusText(root: HTMLElement): string {
  return root.querySelector('.lcd-line')?.textContent ?? '';
}

async function flush(): Promise<void> {
  await vi.runOnlyPendingTimersAsync();
  await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('SnapListScreen', () => {
  it('shows the gate first; no capture controls and no network before it is passed', () => {
    const r = makeRig();
    expect(r.root.querySelector('.parent-gate')).not.toBeNull();
    expect(fileInputs(r.root)).toHaveLength(0);
    expect(r.upload).not.toHaveBeenCalled();
    r.teardown();
  });

  it('after the gate: two photo inputs, the privacy notice and manual entry', () => {
    const r = makeRig();
    passGate(r.root);
    const [take, chooseInput] = fileInputs(r.root);
    expect(take?.accept).toBe('image/*');
    expect(take?.getAttribute('capture')).toBe('environment');
    expect(chooseInput?.accept).toBe('image/*');
    expect(chooseInput?.hasAttribute('capture')).toBe(false);
    expect(r.root.querySelector('.notice')?.textContent).toBe(MSG.privacy);
    expect(buttonByText(r.root, 'Type the words myself')).toBeDefined();
    r.teardown();
  });

  it('full happy path: photo → busy → review → saved pack', async () => {
    let release: (v: UploadResult) => void = () => undefined;
    const r = makeRig({ upload: () => new Promise<UploadResult>((res) => (release = res)) });
    passGate(r.root);
    choose(fileInputs(r.root)[1]!, [photo()]);
    await flush();
    expect(r.downscale).toHaveBeenCalledTimes(1);
    expect(r.upload).toHaveBeenCalledTimes(1);
    // The upload gets the downscaled blob, never the original file.
    expect(r.upload.mock.calls[0]?.[0]).toBe(JPEG);
    expect(statusText(r.root)).toBe(MSG.busy);
    expect(fileInputs(r.root)).toHaveLength(0);

    release({ kind: 'words', words: ['cat', 'dog'] });
    await flush();
    const rows = [...r.root.querySelectorAll<HTMLInputElement>('.word-review__word')].map((i) => i.value);
    expect(rows).toEqual(['cat', 'dog']);

    buttonByText(r.root, 'Save list').click();
    expect(r.root.querySelector('h2')?.textContent).toBe('Saved!');
    expect(r.packs.list()).toHaveLength(1);
    expect(r.packs.list()[0]?.words.map((w) => w.word)).toEqual(['cat', 'dog']);
    expect(r.root.textContent).not.toContain(MSG.memoryOnly);

    buttonByText(r.root, 'Play it now').click();
    expect(r.deps.onPlay).toHaveBeenCalledWith(r.packs.list()[0]?.id);
    r.teardown();
  });

  const errorCases: Array<[UploadResult, string]> = [
    [{ kind: 'words', words: [] }, MSG.noWords],
    [{ kind: 'error', status: 'bad_photo' }, MSG.badPhoto],
    [{ kind: 'error', status: 'unauthorized' }, MSG.generic],
    [{ kind: 'error', status: 'server' }, MSG.generic],
    [{ kind: 'error', status: 'rate_limited' }, 'The ghost needs a rest. Please try again in a few minutes.'],
    [{ kind: 'error', status: 'rate_limited', retryAfterSec: 180 }, 'The ghost needs a rest. Please try again in 3 minutes.'],
    [{ kind: 'error', status: 'unreadable' }, MSG.unreadable],
    [{ kind: 'error', status: 'unavailable' }, MSG.unavailable],
    [{ kind: 'error', status: 'network' }, MSG.network],
  ];

  for (const [result, message] of errorCases) {
    it(`${result.kind === 'error' ? result.status : 'no words'}: shows "${message}" and keeps manual entry`, async () => {
      const r = makeRig({ upload: async () => result });
      passGate(r.root);
      choose(fileInputs(r.root)[0]!, [photo()]);
      await flush();
      expect(statusText(r.root)).toBe(message);
      expect(fileInputs(r.root)).toHaveLength(2);
      buttonByText(r.root, 'Type the words myself').click();
      expect(r.root.querySelector('.word-review')).not.toBeNull();
      r.teardown();
    });
  }

  it('too big and cannot-decode photos never reach the server', async () => {
    for (const [d, msg] of [
      [{ kind: 'too_big' }, MSG.tooBig],
      [{ kind: 'cannot_decode' }, MSG.cannotOpen],
    ] as Array<[DownscaleResult, string]>) {
      const r = makeRig({ downscale: d });
      passGate(r.root);
      choose(fileInputs(r.root)[1]!, [photo()]);
      await flush();
      expect(statusText(r.root)).toBe(msg);
      expect(r.upload).not.toHaveBeenCalled();
      r.teardown();
      document.body.innerHTML = '';
    }
  });

  it('two files: uses none and asks for one photo', async () => {
    const r = makeRig();
    passGate(r.root);
    choose(fileInputs(r.root)[1]!, [photo('a.jpg'), photo('b.jpg')]);
    await flush();
    expect(statusText(r.root)).toBe(MSG.oneFile);
    expect(r.downscale).not.toHaveBeenCalled();
    expect(r.upload).not.toHaveBeenCalled();
    r.teardown();
  });

  it('Cancel aborts the upload and returns to capture', async () => {
    let seen: AbortSignal | undefined;
    const r = makeRig({
      upload: (_b, s) => {
        seen = s;
        return new Promise<UploadResult>(() => undefined);
      },
    });
    passGate(r.root);
    choose(fileInputs(r.root)[1]!, [photo()]);
    await flush();
    buttonByText(r.root, 'Cancel').click();
    expect(seen?.aborted).toBe(true);
    expect(statusText(r.root)).toBe(MSG.cancelled);
    expect(fileInputs(r.root)).toHaveLength(2);
    r.teardown();
  });

  it('storage failure: the pack is kept in memory and the notice is shown', async () => {
    const r = makeRig({ storageFails: true });
    passGate(r.root);
    choose(fileInputs(r.root)[1]!, [photo()]);
    await flush();
    buttonByText(r.root, 'Save list').click();
    expect(r.root.textContent).toContain(MSG.memoryOnly);
    expect(r.packs.list()).toHaveLength(1);
    r.teardown();
  });

  it('the manual path makes no network call and saves a pack', () => {
    const r = makeRig();
    passGate(r.root);
    buttonByText(r.root, 'Type the words myself').click();
    const add = r.root.querySelector<HTMLInputElement>('.word-review__add input')!;
    add.value = 'ghost';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    buttonByText(r.root, 'Save list').click();
    expect(r.upload).not.toHaveBeenCalled();
    expect(r.downscale).not.toHaveBeenCalled();
    expect(r.packs.list().map((p) => p.words[0]?.word)).toEqual(['ghost']);
    r.teardown();
  });

  it('teardown during an upload aborts it and ignores the late answer', async () => {
    let seen: AbortSignal | undefined;
    let release: (v: UploadResult) => void = () => undefined;
    const r = makeRig({
      upload: (_b, s) => {
        seen = s;
        return new Promise<UploadResult>((res) => (release = res));
      },
    });
    passGate(r.root);
    choose(fileInputs(r.root)[1]!, [photo()]);
    await flush();
    r.teardown();
    expect(seen?.aborted).toBe(true);
    release({ kind: 'words', words: ['cat'] });
    await flush();
    expect(r.root.children).toHaveLength(0);
  });
});

describe('ParentScreen', () => {
  it('has the Snap a list entry, lists saved packs and deletes after a confirmation', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const packs = createCustomPackStore(createSafeStorage(null));
    packs.save({ id: 'custom-0123456789ab', title: 'Week 1', ageRange: { min: 6, max: 10 }, words: [{ word: 'cat' }], kind: 'custom' });
    const confirm = vi.fn(() => true);
    const mountSnap = vi.fn((c: HTMLElement) => {
      c.appendChild(document.createElement('div'));
      return () => undefined;
    });
    const teardown = mountParentScreen(root, { packs, mountSnap, onBack: vi.fn(), confirm });

    expect(buttonByText(root, 'Snap a list')).toBeDefined();
    expect(root.querySelector('.pack-list__name')?.textContent).toBe('Week 1');
    root.querySelector<HTMLButtonElement>('[aria-label="Delete the list Week 1"]')?.click();
    expect(confirm).toHaveBeenCalledWith('Delete the list "Week 1"?');
    expect(packs.list()).toHaveLength(0);
    expect(root.textContent).toContain('No lists yet.');

    buttonByText(root, 'Snap a list').click();
    expect(mountSnap).toHaveBeenCalledTimes(1);
    teardown();
  });
});
