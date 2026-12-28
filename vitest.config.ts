import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['{apps,packages}/*/src/**/*.test.{ts,tsx}'],
    // These tests use a real database, so allow for slow CI machines.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
