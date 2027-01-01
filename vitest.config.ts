import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tools/steuerung/**/*.test.ts'],
    globalSetup: ['tests/temp.ts', 'tests/warmup.ts'],
    environment: 'node',
    testTimeout: 20000,
  },
});
