import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Run tests in shared/ and web/src/
    include: ['shared/**/*.test.ts', 'web/src/**/*.test.ts'],

    // Default environment for shared/ logic tests (no DOM needed).
    // UI component tests override this with:
    //   // @vitest-environment happy-dom
    environment: 'node',

    reporters: ['verbose'],

    // Environment options for happy-dom when used per-file
    environmentOptions: {
      happyDOM: {
        // Settings for the happy-dom environment
      },
    },
  },
});
