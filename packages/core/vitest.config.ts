import { defineConfig } from 'vitest/config';

const total = { branches: 100, functions: 100, lines: 100, statements: 100 };

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'],
      // T-002: 100% de ramificações em dinheiro e tempo (INV-010). O resto, no mínimo 90%.
      thresholds: {
        'src/money.ts': total,
        'src/time.ts': total,
        branches: 90,
        functions: 90,
        lines: 90,
        statements: 90,
      },
    },
  },
});
