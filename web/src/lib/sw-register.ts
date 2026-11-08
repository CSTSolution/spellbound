/**
 * sw-register.ts — registers the service worker, production build only.
 *
 * Rules (PWA-6, PWA-5.7):
 *  - nothing happens in dev, in an insecure context, or without browser support;
 *  - registration waits for the window `load` event and then for an idle moment,
 *    so the first lesson does not compete with the precache download;
 *  - any failure is ignored: no error screen, nothing thrown, no unhandled
 *    rejection, one fixed `console.warn` line with no error detail;
 *  - the page never listens for worker updates and never asks for an update
 *    check; the browser does that itself (`updateViaCache: 'none'`).
 *
 * Refs: PWA-5.7, PWA-6.1 to PWA-6.4; design 9.
 */

export type SwRegisterDeps = {
  /** `import.meta.env.PROD`. */
  readonly prod: boolean;
  /** `window.isSecureContext`. */
  readonly secure: boolean;
  readonly serviceWorker:
    | {
        register(url: string, opts: { scope: string; updateViaCache: 'none' }): Promise<unknown>;
      }
    | undefined;
  readonly readyState: () => DocumentReadyState;
  /** Run `fn` once, when the window `load` event fires. */
  readonly onLoad: (fn: () => void) => void;
  /** Run `fn` when the browser is idle (else after about 2 s). */
  readonly whenIdle: (fn: () => void) => void;
  readonly warn: (message: string) => void;
};

/** The only text ever written to the console by registration. */
export const SW_WARNING = 'Spellbound: offline support is not available.';

export function registerServiceWorker(deps: SwRegisterDeps): void {
  const warn = (): void => {
    try {
      deps.warn(SW_WARNING);
    } catch {
      // Nothing more to do.
    }
  };

  try {
    const worker = deps.serviceWorker;
    if (!deps.prod || !deps.secure || worker === undefined) return;

    const register = (): void => {
      try {
        void worker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(warn);
      } catch {
        warn();
      }
    };
    const run = (): void => {
      try {
        deps.whenIdle(register);
      } catch {
        warn();
      }
    };

    if (deps.readyState() === 'complete') run();
    else deps.onLoad(run);
  } catch {
    warn();
  }
}

/** The real browser dependencies. */
export function defaultSwRegisterDeps(): SwRegisterDeps {
  const container = typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
  return {
    prod: import.meta.env.PROD,
    secure: typeof window !== 'undefined' && window.isSecureContext,
    serviceWorker:
      container === undefined ? undefined : { register: (url, opts) => container.register(url, opts) },
    readyState: () => document.readyState,
    onLoad: (fn) => window.addEventListener('load', () => fn(), { once: true }),
    whenIdle: (fn) => {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(() => fn());
      else setTimeout(fn, 2000);
    },
    warn: (message) => console.warn(message),
  };
}
