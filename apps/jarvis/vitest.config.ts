import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': import.meta.dirname } },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'node',
    // Testes de componente pedem `// @vitest-environment jsdom` na primeira linha.
    setupFiles: ['./test/setup.ts'],
  },
});
