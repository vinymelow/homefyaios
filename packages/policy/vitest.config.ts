import { defineConfig } from 'vitest/config';

const total = { branches: 100, functions: 100, lines: 100, statements: 100 };

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/types.ts'],
      // T-212: 100% de ramificações no motor de políticas. É a função que decide se dinheiro se move.
      thresholds: { ...total },
    },
  },
});
