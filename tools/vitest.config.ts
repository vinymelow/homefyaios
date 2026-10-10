import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // O verificador roda o repositório real; dá folga para o disco do CI.
    testTimeout: 30_000,
  },
});
