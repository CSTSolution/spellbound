/**
 * online-status.ts — "is the offline hint set?" and a way to follow changes.
 *
 * The hint is `navigator.onLine === false`. It is a hint only: `true` does not
 * prove there is a network. There is no probing, no ping and no memory of past
 * failures (design D14). Without `navigator` it says "not offline".
 *
 * The two window listeners (`online`, `offline`) exist only while at least one
 * subscriber exists, so listener counts return to zero (screen lifecycle tests).
 *
 * Refs: PWA-7.1; design 10.1, D14.
 */

export type OnlineStatus = {
  /** `navigator.onLine === false`. */
  isOffline(): boolean;
  /** Called with the current value on every `online` / `offline` event. Returns the unsubscribe. */
  subscribe(listener: (offline: boolean) => void): () => void;
  /** Removes the window listeners and forgets every subscriber. Idempotent. */
  destroy(): void;
};

type EventName = 'online' | 'offline';

export type OnlineStatusDeps = {
  readonly nav: { readonly onLine?: boolean } | undefined;
  readonly target:
    | {
        addEventListener(type: EventName, fn: () => void): void;
        removeEventListener(type: EventName, fn: () => void): void;
      }
    | undefined;
};

export function createOnlineStatus(deps: OnlineStatusDeps): OnlineStatus {
  const subscribers: { readonly fn: (offline: boolean) => void }[] = [];
  let attached = false;

  const isOffline = (): boolean => deps.nav?.onLine === false;

  const notify = (): void => {
    const offline = isOffline();
    for (const entry of [...subscribers]) {
      // A subscriber removed during this round is not called.
      if (!subscribers.includes(entry)) continue;
      try {
        entry.fn(offline);
      } catch {
        // One broken listener must not stop the others.
      }
    }
  };

  const attach = (): void => {
    if (attached || deps.target === undefined) return;
    attached = true;
    deps.target.addEventListener('online', notify);
    deps.target.addEventListener('offline', notify);
  };

  const detach = (): void => {
    if (!attached || deps.target === undefined) return;
    attached = false;
    deps.target.removeEventListener('online', notify);
    deps.target.removeEventListener('offline', notify);
  };

  return {
    isOffline,
    subscribe(listener) {
      const entry = { fn: listener };
      subscribers.push(entry);
      attach();
      return () => {
        const at = subscribers.indexOf(entry);
        if (at === -1) return;
        subscribers.splice(at, 1);
        if (subscribers.length === 0) detach();
      };
    },
    destroy() {
      subscribers.length = 0;
      detach();
    },
  };
}

/** The real browser: `navigator` and `window`. */
export function defaultOnlineStatusDeps(): OnlineStatusDeps {
  return {
    nav: typeof navigator === 'undefined' ? undefined : navigator,
    target: typeof window === 'undefined' ? undefined : window,
  };
}
