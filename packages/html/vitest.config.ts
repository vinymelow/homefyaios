import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'],
      // T-208: o sanitizador é a barreira entre o que um agente escreveu e a vitrine. Cada ramificação é testada.
      thresholds: { branches: 95, functions: 100, lines: 98, statements: 98 },
    },
  },
});
