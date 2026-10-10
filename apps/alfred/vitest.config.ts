import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Os testes de contrato são puros e têm a própria configuração (vitest.contract.config.ts).
    exclude: [...configDefaults.exclude, 'test/**/*.contract.test.ts'],
    // Postgres 17 real (Testcontainers) ou TEST_DATABASE_URL, o mesmo harness do pacote de banco (ADR-026).
    globalSetup: ['../../packages/db/src/testing/global-setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
