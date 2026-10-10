import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';

// Testes de componente rodam em jsdom (pedido por arquivo); limpa a árvore entre os testes.
afterEach(async () => {
  if (typeof document !== 'undefined') {
    const { cleanup } = await import('@testing-library/react');
    cleanup();
  }
});
