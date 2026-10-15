import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Testes CPU-bound (fuzz, entrada enorme, propriedades) chegam perto de 5 s no runner compartilhado do CI, que roda
    // várias tarefas ao mesmo tempo e fica até 3x mais lento que o computador de quem escreveu. O padrão do vitest (5 s) não
    // mede velocidade do código, mede a máquina; um teste que trava ainda falha, só mais tarde.
    testTimeout: 30_000,
  },
});
