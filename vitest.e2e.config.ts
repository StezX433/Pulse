import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/e2e/*.test.ts'],
    testTimeout: 60_000,
    // The tests share a Redis database, so they cannot run at the same time.
    fileParallelism: false,
    // Includes building the Go worker.
    hookTimeout: 180_000,
  },
});
