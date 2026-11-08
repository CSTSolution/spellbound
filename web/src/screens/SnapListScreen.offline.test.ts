// @vitest-environment happy-dom
/**
 * SnapListScreen.offline.test.ts — Snap a list and the offline hint, with a
 * fake `online`, a fake api client and a fake downscaler. No network, no canvas.
 * Refs: PWA-7.1 to PWA-7.4, PWA-7.6, PWA-7.7.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountSnapListScreen, type SnapListDeps } from './SnapListScreen.js';
import type { UploadResult } from '../lib/api-client.js';
import type { DownscaleResult } from '../lib/image-downscale.js';
import { createCustomPackStore } from '../lib/custom-packs.js';
import { createOnlineStatus } from '../lib/online-status.js';
import { createSafeStorage, type StorageBackend } from '../lib/safe-storage.js';
import { MSG } from '../lib/snap-messages.js';

const JPEG = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });

type FakeOnline = {
  online: NonNullable<SnapListDeps['online']>;
  /** Set the hint and tell the subscribers. */
  set(offline: boolean): void;
  /** Set the hint without telling anyone (a change the screen has not seen yet). */
  setSilently(offline: boolean): void;
  count(): number;
};

function fakeOnline(initial: boolean): FakeOnline {
  let offline = initial;
  const subs = new Set<(o: boolean) => void>();
  return {
    online: {
      isOffline: () => offline,
      subscribe: (fn) => {
        subs.add(fn);
        return () => void subs.delete(fn);
      },
    },
    set(value) {
      offline = value;
      for (const s of [...subs]) s(value);
    },
    setSilently(value) {
      offline = value;
    },
    count: () => subs.size,
  };
}

type Rig = {
  root: HTMLElement;
  upload: ReturnType<typeof vi.fn>;
  downscale: ReturnType<typeof vi.fn>;
  teardown: () => void;
};

function mount(online: FakeOnline | null, upload?: (b: Blob, s?: AbortSignal) => Promise<UploadResult>): Rig {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const uploadFn = vi.fn(upload ?? (async (): Promise<UploadResult> => ({ kind: 'words', words: ['cat'] })));
  const downscale = vi.fn(async (): Promise<DownscaleResult> => ({ kind: 'ok', blob: JPEG, width: 10, height: 10, quality: 0.8 }));
  const data = new Map<string, string>();
  const backend: StorageBackend = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
  const deps: SnapListDeps = {
    api: { uploadList: uploadFn },
    downscale,
    packs: createCustomPackStore(createSafeStorage(backend)),
    onExit: vi.fn(),
    onPlay: vi.fn(),
    random: () => 0.5,
    confirm: () => true,
    ...(online !== null ? { online: online.online } : {}),
  };
  const teardown = mountSnapListScreen(root, deps);
  return { root, upload: uploadFn, downscale, teardown };
}

function fileInputs(root: HTMLElement): HTMLInputElement[] {
  return [...root.querySelectorAll<HTMLInputElement>('input[type="file"]')];
}

function choose(input: HTMLInputElement): void {
  const files = [new File([new Uint8Array([1, 2, 3])], 'list.jpg', { type: 'image/jpeg' })];
  Object.defineProperty(input, 'files', {
    configurable: true,
    get: () => ({ length: files.length, item: (i: number) => files[i] ?? null }),
  });
  input.dispatchEvent(new Event('change'));
}

function buttonTexts(root: HTMLElement): string[] {
  return [...root.querySelectorAll('button')].map((b) => b.textContent ?? '');
}

function statusText(root: HTMLElement): string {
  return root.querySelector('.lcd-line')?.textContent ?? '';
}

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

describe('Snap a list — offline hint', () => {
  it('the offline message is simple and kind, with no "error" or "failed"', () => {
    expect(MSG.offline).toBe('You are offline. Reading a photo needs the internet. You can type the words yourself.');
    expect(MSG.offline.toLowerCase()).not.toMatch(/error|failed/);
  });

  it('offline at mount: the message, no photo controls, manual entry and Back stay', () => {
    const o = fakeOnline(true);
    const r = mount(o);
    expect(statusText(r.root)).toBe(MSG.offline);
    expect(fileInputs(r.root)).toHaveLength(0);
    expect(r.root.textContent).not.toContain('Take a photo');
    expect(r.root.textContent).not.toContain('Choose a photo');
    const texts = buttonTexts(r.root);
    expect(texts.some((t) => t.includes('Type the words myself'))).toBe(true);
    expect(texts).toContain('Back');
    r.teardown();
  });

  it('going online brings the controls back; going offline again removes them', () => {
    const o = fakeOnline(true);
    const r = mount(o);
    o.set(false);
    expect(fileInputs(r.root)).toHaveLength(2);
    expect(r.root.textContent).not.toContain(MSG.offline);
    o.set(true);
    expect(fileInputs(r.root)).toHaveLength(0);
    expect(statusText(r.root)).toBe(MSG.offline);
    r.teardown();
  });

  it('online at mount: unchanged (two inputs, no message)', () => {
    const r = mount(fakeOnline(false));
    expect(fileInputs(r.root)).toHaveLength(2);
    expect(r.root.textContent).not.toContain(MSG.offline);
    r.teardown();
  });

  it('a photo chosen when the hint is set makes no request', async () => {
    const o = fakeOnline(false);
    const r = mount(o);
    const input = fileInputs(r.root)[0]!;
    o.setSilently(true); // the hint changed and the screen has not heard yet
    choose(input);
    await flush();
    expect(r.downscale).not.toHaveBeenCalled();
    expect(r.upload).not.toHaveBeenCalled();
    expect(statusText(r.root)).toBe(MSG.offline);
    expect(fileInputs(r.root)).toHaveLength(0);
    r.teardown();
  });

  it('going offline while the upload runs aborts it at once, with the offline message (not Cancel)', async () => {
    const o = fakeOnline(false);
    let signal: AbortSignal | undefined;
    let release: (v: UploadResult) => void = () => undefined;
    const r = mount(o, (_b, s) => {
      signal = s;
      return new Promise<UploadResult>((res) => (release = res));
    });
    choose(fileInputs(r.root)[1]!);
    await flush();
    expect(statusText(r.root)).toBe(MSG.busy);
    expect(signal?.aborted).toBe(false);

    o.set(true);
    expect(signal?.aborted).toBe(true);
    expect(statusText(r.root)).toBe(MSG.offline);
    expect(statusText(r.root)).not.toBe(MSG.cancelled);
    expect(buttonTexts(r.root).some((t) => t.includes('Type the words myself'))).toBe(true);
    expect(fileInputs(r.root)).toHaveLength(0);

    // No busy line comes back later, and a late result is ignored.
    await vi.advanceTimersByTimeAsync(30_000);
    release({ kind: 'words', words: ['late'] });
    await flush();
    expect(statusText(r.root)).toBe(MSG.offline);
    expect(r.root.querySelector('.word-review__word')).toBeNull();
    r.teardown();
  });

  it('going offline during the downscale step also stops at once', async () => {
    const o = fakeOnline(false);
    const r = mount(o);
    r.downscale.mockImplementation(() => new Promise<DownscaleResult>(() => undefined));
    choose(fileInputs(r.root)[1]!);
    await flush();
    expect(statusText(r.root)).toBe(MSG.busy);
    o.set(true);
    expect(statusText(r.root)).toBe(MSG.offline);
    expect(r.upload).not.toHaveBeenCalled();
    r.teardown();
  });

  it('the hint false: the timeout path is unchanged', async () => {
    const o = fakeOnline(false);
    const r = mount(o, async () => ({ kind: 'error', status: 'timeout' }));
    choose(fileInputs(r.root)[1]!);
    await flush();
    expect(statusText(r.root)).toBe(MSG.timeout);
    expect(buttonTexts(r.root).some((t) => t.includes('Type the words myself'))).toBe(true);
    r.teardown();
  });

  it('review keeps working offline (typing the words)', () => {
    const o = fakeOnline(true);
    const r = mount(o);
    [...r.root.querySelectorAll('button')].find((b) => b.textContent?.includes('Type the words myself'))?.click();
    expect(r.root.querySelector('.word-review__word, .word-review')).not.toBeNull();
    r.teardown();
  });
});

describe('Snap a list — subscriptions', () => {
  it('a screen torn down while busy leaves no subscriber', async () => {
    const o = fakeOnline(false);
    const r = mount(o, () => new Promise<UploadResult>(() => undefined));
    choose(fileInputs(r.root)[0]!);
    await flush();
    expect(o.count()).toBe(1);
    r.teardown();
    expect(o.count()).toBe(0);
  });

  it('mounting and unmounting 5 times leaves 0 subscribers each time', () => {
    const o = fakeOnline(false);
    for (let i = 0; i < 5; i += 1) {
      const r = mount(o);
      expect(o.count()).toBe(1);
      r.teardown();
      expect(o.count()).toBe(0);
    }
  });

  it('with the real online status, window listeners return to zero', () => {
    const handlers = { online: new Set<() => void>(), offline: new Set<() => void>() };
    const status = createOnlineStatus({
      nav: { onLine: true },
      target: {
        addEventListener: (t, fn) => void handlers[t].add(fn),
        removeEventListener: (t, fn) => void handlers[t].delete(fn),
      },
    });
    for (let i = 0; i < 5; i += 1) {
      const root = document.createElement('div');
      document.body.appendChild(root);
      const teardown = mountSnapListScreen(root, {
        api: { uploadList: async () => ({ kind: 'words', words: [] }) },
        downscale: async () => ({ kind: 'ok', blob: JPEG, width: 1, height: 1, quality: 0.8 }),
        packs: createCustomPackStore(createSafeStorage({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined })),
        onExit: () => undefined,
        onPlay: () => undefined,
        online: status,
      });
      expect(handlers.online.size + handlers.offline.size).toBe(2);
      teardown();
      expect(handlers.online.size + handlers.offline.size).toBe(0);
    }
  });
});
