import { defineConfig } from 'vitest/config';

/**
 * Testes de CONTRATO (INV-007, IMPLEMENTATION.md §15.1): puros, sem banco e sem rede, então rodam sem o Postgres do
 * harness. `pnpm test:contract` roda só estes; `pnpm test` roda os demais.
 */
export default defineConfig({
  test: {
    include: ['test/**/*.contract.test.ts'],
    testTimeout: 30_000,
  },
});
