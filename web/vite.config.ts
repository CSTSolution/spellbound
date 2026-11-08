import { defineConfig } from 'vite';

/**
 * vite.config.ts — Vite configuration for the Spellbound web app.
 *
 * Root is the `web/` directory (this file's location), so `index.html`
 * is resolved from `web/index.html`.
 *
 * Scripts (in root package.json):
 *   dev     → vite web         (start dev server, root = web/)
 *   build   → vite build web   (production build, root = web/)
 *   preview → vite preview web (preview production build)
 */
export default defineConfig({
  // `root` defaults to the directory of the config file when not specified.
  // Explicitly set it to ensure consistent behaviour whether Vite is
  // invoked as `vite web` (from repo root) or `vite` (from web/).
  root: '.',   // relative to this config file → web/

  build: {
    // Write output to spellbound/dist/ (one level up from web/)
    outDir: '../dist',
    emptyOutDir: true,
  },

  server: {
    // Proxy /api/* to the local Hono server during development.
    proxy: {
      '/api': {
        // 127.0.0.1 to match the server's default HOST (avoids an IPv4/IPv6 mismatch).
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
});
