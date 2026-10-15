import { defineConfig } from 'vitest/config';

const total = { branches: 100, functions: 100, lines: 100, statements: 100 };

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Testes CPU-bound (fuzz, entrada enorme, propriedades) chegam perto de 5 s no runner compartilhado do CI, que roda
    // várias tarefas ao mesmo tempo e fica até 3x mais lento que o computador de quem escreveu. O padrão do vitest (5 s) não
    // mede velocidade do código, mede a máquina; um teste que trava ainda falha, só mais tarde.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/types.ts'],
      // T-212: 100% de ramificações no motor de políticas. É a função que decide se dinheiro se move.
      thresholds: { ...total },
    },
  },
});
