import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/e2e/*.test.ts'],
    testTimeout: 60_000,
    // Includes building the Go worker.
    hookTimeout: 180_000,
  },
});
