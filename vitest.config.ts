import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Run tests in the shared/ directory
    include: ['shared/**/*.test.ts'],
    // Use the built-in Node environment (no DOM needed for shared logic)
    environment: 'node',
    // Report results clearly
    reporters: ['verbose'],
  },
});
