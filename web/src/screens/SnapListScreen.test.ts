// @vitest-environment happy-dom
/**
 * SnapListScreen.test.ts — the whole Snap a list flow with a fake api
 * client and a fake downscaler. No network, no canvas.
 * Refs: SNAP-1.2, SNAP-1.8, SNAP-2.1, SNAP-2.7, SNAP-4.2 to SNAP-4.4, SNAP-6.6.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSnapListScreen, type SnapListDeps } from './SnapListScreen.js';
import { mountParentScreen } from './ParentScreen.js';
import { createApiClient, TOKEN_KEY, type FetchLike, type UploadResult } from '../lib/api-client.js';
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

/**
 * Let pending promises settle WITHOUT moving the fake clock. (The old version
 * ran every pending timer, which would now fire the busy-message timers.)
 */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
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

describe('SnapListScreen busy messages and timeout', () => {
  const NEVER = (): Promise<UploadResult> => new Promise<UploadResult>(() => undefined);

  /** Mount, pass the gate, choose a photo and let the busy screen appear (clock not moved). */
  async function startBusy(r: Rig): Promise<void> {
    passGate(r.root);
    choose(fileInputs(r.root)[1]!, [photo()]);
    await flush();
  }

  it('the busy line is the first text at 0 s, the second after 8 s, the third after 20 s', async () => {
    const r = makeRig({ upload: NEVER });
    await startBusy(r);
    expect(statusText(r.root)).toBe(MSG.busy);
    expect(statusText(r.root)).toBe('The ghost is reading your list…');

    await vi.advanceTimersByTimeAsync(7_999);
    expect(statusText(r.root)).toBe(MSG.busy);
    await vi.advanceTimersByTimeAsync(1);
    expect(statusText(r.root)).toBe('Messy lists take a little longer. Still reading…');

    await vi.advanceTimersByTimeAsync(11_999);
    expect(statusText(r.root)).toBe(MSG.busySlow);
    await vi.advanceTimersByTimeAsync(1);
    expect(statusText(r.root)).toBe('Almost there…');

    await vi.advanceTimersByTimeAsync(10_000); // stays on the last line
    expect(statusText(r.root)).toBe(MSG.busyAlmost);
    r.teardown();
  });

  it('the busy line is announced by the role=status aria-live=polite element', async () => {
    const r = makeRig({ upload: NEVER });
    await startBusy(r);
    const line = r.root.querySelector('.lcd-line--busy');
    expect(line?.getAttribute('role')).toBe('status');
    expect(line?.getAttribute('aria-live')).toBe('polite');
    r.teardown();
  });

  it('a result at 10 s shows the review, and the busy text never changes again', async () => {
    let release: (v: UploadResult) => void = () => undefined;
    const r = makeRig({ upload: () => new Promise<UploadResult>((res) => (release = res)) });
    await startBusy(r);
    await vi.advanceTimersByTimeAsync(10_000);
    const busyLine = r.root.querySelector('.lcd-line--busy');
    expect(busyLine?.textContent).toBe(MSG.busySlow);

    release({ kind: 'words', words: ['cat', 'dog'] });
    await flush();
    expect(r.root.querySelector('.word-review')).not.toBeNull();
    expect(r.root.querySelector('.lcd-line--busy')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60_000); // the 20 s timer must not run
    expect(busyLine?.textContent).toBe(MSG.busySlow);
    expect(r.root.textContent).not.toContain(MSG.busyAlmost);
    r.teardown();
  });

  it('Cancel at 12 s stops the updates', async () => {
    const r = makeRig({ upload: NEVER });
    await startBusy(r);
    await vi.advanceTimersByTimeAsync(12_000);
    const busyLine = r.root.querySelector('.lcd-line--busy');
    expect(busyLine?.textContent).toBe(MSG.busySlow);

    buttonByText(r.root, 'Cancel').click();
    expect(statusText(r.root)).toBe(MSG.cancelled);
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(busyLine?.textContent).toBe(MSG.busySlow);
    expect(statusText(r.root)).toBe(MSG.cancelled);
    r.teardown();
  });

  it('destroy during busy leaves no pending timers and no later update', async () => {
    const r = makeRig({ upload: NEVER });
    await startBusy(r);
    await vi.advanceTimersByTimeAsync(3_000);
    const busyLine = r.root.querySelector('.lcd-line--busy');
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    r.teardown();
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(busyLine?.textContent).toBe(MSG.busy);
    expect(r.root.children).toHaveLength(0);
  });

  it('the photo shrinking step counts toward the busy time', async () => {
    const r = makeRig({ upload: NEVER });
    r.downscale.mockImplementation(
      () =>
        new Promise<DownscaleResult>((res) => {
          setTimeout(() => res({ kind: 'ok', blob: JPEG, width: 10, height: 10, quality: 0.8 }), 9_000);
        }),
    );
    await startBusy(r);
    expect(r.upload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(r.upload).toHaveBeenCalledTimes(1);
    expect(statusText(r.root)).toBe(MSG.busySlow); // 9 s since the busy screen appeared
    r.teardown();
  });

  it('a timeout shows the too-long line and offers "Type the words myself" as the main button', async () => {
    const r = makeRig({ upload: async () => ({ kind: 'error', status: 'timeout' }) });
    await startBusy(r);
    expect(statusText(r.root)).toBe('That took too long. Try again, or type the words yourself.');
    expect(statusText(r.root)).not.toBe(MSG.cancelled);
    const manual = buttonByText(r.root, 'Type the words myself');
    expect(manual.className).toContain('big-btn--primary');
    expect(fileInputs(r.root)).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
    manual.click();
    expect(r.root.querySelector('.word-review')).not.toBeNull();
    r.teardown();
  });

  describe('with the real api client', () => {
    const TOKEN = 'sb1.AAAAAAAAAAAAAAAAAAAAAA.1900000000.sigA_-';

    /** A client whose fetch never answers, but aborts like a real fetch. */
    function hungClient(): ReturnType<typeof createApiClient> {
      const data = new Map<string, string>([[TOKEN_KEY, TOKEN]]);
      const storage = createSafeStorage({
        getItem: (k) => data.get(k) ?? null,
        setItem: (k, v) => {
          data.set(k, v);
        },
        removeItem: (k) => {
          data.delete(k);
        },
      });
      const fetch: FetchLike = (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
        });
      return createApiClient({ fetch, storage });
    }

    it('a hung server ends at 45 s with the timeout line and the manual button', async () => {
      const client = hungClient();
      const r = makeRig({ upload: (b, s) => client.uploadList(b, s) });
      await startBusy(r);

      await vi.advanceTimersByTimeAsync(44_999);
      expect(statusText(r.root)).toBe(MSG.busyAlmost);
      await vi.advanceTimersByTimeAsync(1);
      expect(statusText(r.root)).toBe(MSG.timeout);
      expect(buttonByText(r.root, 'Type the words myself').className).toContain('big-btn--primary');
      expect(vi.getTimerCount()).toBe(0);
      r.teardown();
    });

    it('Cancel before 45 s still says "Stopped", never the timeout line', async () => {
      const client = hungClient();
      const r = makeRig({ upload: (b, s) => client.uploadList(b, s) });
      await startBusy(r);
      await vi.advanceTimersByTimeAsync(30_000);
      buttonByText(r.root, 'Cancel').click();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(statusText(r.root)).toBe(MSG.cancelled);
      expect(vi.getTimerCount()).toBe(0);
      r.teardown();
    });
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
    // Progress dependencies are in-memory fakes: loads never settle, no IndexedDB.
    const progress = {
      cards: { loadPack: () => new Promise<never>(() => undefined), deletePack: () => Promise.resolve() },
      listPacks: () => [],
      subscribePacks: () => () => undefined,
      lastPackId: () => 'level-1',
      now: () => 0,
      clock: { setTimeout: () => 0, clearTimeout: () => undefined },
      forgetPack: () => undefined,
      confirm: () => true,
    };
    const teardown = mountParentScreen(root, { packs, mountSnap, progress, onBack: vi.fn(), confirm });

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
