import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';

// As abas e os painéis pesados entram por `lazy()`: o primeiro teste que abre um deles paga a carga do
// módulo, e na máquina da CI isso passa do 1 s padrão do `findBy*` (G-215). O prazo vale só para a
// espera; o teste que acha o elemento segue na hora.
if (typeof document !== 'undefined') {
  const { configure } = await import('@testing-library/react');
  configure({ asyncUtilTimeout: 10_000 });
}

// Testes de componente rodam em jsdom (pedido por arquivo); limpa a árvore entre os testes.
afterEach(async () => {
  if (typeof document !== 'undefined') {
    const { cleanup } = await import('@testing-library/react');
    cleanup();
  }
});
