/**
 * destroyable.ts — small helpers for components that own subscriptions or
 * DOM listeners and must release them when a screen is torn down.
 *
 * A component factory returns its element with a `destroy()` method added, so
 * existing callers that only use the element keep working.
 */

export type Destroyable<T extends HTMLElement = HTMLElement> = T & { destroy: () => void };

/** Attach an idempotent `destroy()` to `el`. */
export function withDestroy<T extends HTMLElement>(el: T, cleanup: () => void): Destroyable<T> {
  let done = false;
  return Object.assign(el, {
    destroy: (): void => {
      if (done) return;
      done = true;
      cleanup();
    },
  });
}

/** Collects cleanup callbacks and runs them once, in reverse order. */
export function createDisposer(): { add: (fn: () => void) => void; run: () => void } {
  const fns: Array<() => void> = [];
  return {
    add: (fn) => {
      fns.push(fn);
    },
    run: () => {
      while (fns.length > 0) {
        const fn = fns.pop();
        if (fn !== undefined) fn();
      }
    },
  };
}

/** Add a DOM listener and register its removal with the disposer. */
export function listen<K extends keyof HTMLElementEventMap>(
  disposer: { add: (fn: () => void) => void },
  target: HTMLElement,
  type: K,
  handler: (ev: HTMLElementEventMap[K]) => void,
): void {
  target.addEventListener(type, handler);
  disposer.add(() => target.removeEventListener(type, handler));
}
