/**
 * The precache plan, baked into dist/sw.js at build time by
 * scripts/pwa/build-sw.ts (Vite `define`). It does not exist in the page bundle.
 */
declare const __SB_PLAN__: {
  readonly urls: readonly string[];
  readonly cacheName: string;
};
