import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Testes CPU-bound (fuzz, entrada enorme, propriedades) chegam perto de 5 s no runner compartilhado do CI, que roda
    // várias tarefas ao mesmo tempo e fica até 3x mais lento que o computador de quem escreveu. O padrão do vitest (5 s) não
    // mede velocidade do código, mede a máquina; um teste que trava ainda falha, só mais tarde.
    testTimeout: 60_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts'],
      // T-208: o sanitizador é a barreira entre o que um agente escreveu e a vitrine. Cada ramificação é testada.
      thresholds: { branches: 95, functions: 100, lines: 98, statements: 98 },
    },
  },
});
