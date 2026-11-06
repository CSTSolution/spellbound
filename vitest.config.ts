import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Run tests in shared/ and web/src/
    include: ['shared/**/*.test.ts', 'web/src/**/*.test.ts'],
    // Use the happy-dom (or jsdom) environment so Web Audio API types are present
    // The fake AudioContext in engine.test.ts is injected via DI — no real browser needed.
    environment: 'node',
    reporters: ['verbose'],
  },
});
