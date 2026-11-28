import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Resets the test database and applies the migrations before any test runs.
    globalSetup: ['test/global-setup.ts'],
    // Integration tests share one test database, so run files one after another.
    fileParallelism: false,
  },
});
