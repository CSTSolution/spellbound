/**
 * screen-switcher.ts — shows one top-level screen at a time.
 *
 * `show(mount)` tears down the current screen (so its listeners, such as
 * the toy's global keydown handler, stop) and mounts the next one in a
 * fresh `.screen` element. The 200 ms fade-in is CSS (`.screen--fade`);
 * reduced motion turns it off through the global rule in base.css.
 *
 * Refs: design steering "Transitions between screens: simple fade (200 ms)";
 *       snap-a-list design 4.4.
 */

export type MountFn = (container: HTMLElement) => () => void;

export type ScreenSwitcher = {
  show(mount: MountFn): void;
  /** Tear down the current screen. */
  clear(): void;
};

export function createScreenSwitcher(root: HTMLElement): ScreenSwitcher {
  let current: { el: HTMLElement; teardown: () => void } | null = null;

  function clear(): void {
    if (current === null) return;
    const { el, teardown } = current;
    current = null;
    try {
      teardown();
    } finally {
      el.remove();
    }
  }

  function show(mount: MountFn): void {
    clear();
    const el = document.createElement('div');
    el.className = 'screen screen--fade';
    root.appendChild(el);
    current = { el, teardown: () => undefined };
    current.teardown = mount(el);
  }

  return { show, clear };
}
