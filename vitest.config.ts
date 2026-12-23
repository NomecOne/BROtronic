import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // the book test builds the whole app; under that load the heavy ROM tests need more than 5 s
    testTimeout: 30000,
  },
});
