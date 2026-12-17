import { defineConfig } from 'vitest/config';

// Unit tests for the TypeScript analytics (kept apart from vite.config.ts and its build plugins).
export default defineConfig({
  test: {
    include: ['tests/ts/**/*.test.ts'],
    environment: 'node',
  },
});
