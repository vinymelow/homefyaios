import { defineConfig, devices } from '@playwright/test';
import { JARVIS_ORIGIN } from './stack/env';

/**
 * Chromium: no CI o Playwright instala o dele; localmente, `PLAYWRIGHT_CHROMIUM_EXECUTABLE` aponta para um Chromium
 * já instalado (ex.: /opt/pw-browsers/chromium).
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: './tests',
  // A pilha é uma só e os testes se encadeiam (o primeiro registra a passkey): um de cada vez, em ordem.
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  globalSetup: './stack/global-setup.ts',
  use: {
    baseURL: JARVIS_ORIGIN,
    // O anel 3D só carrega com o movimento reduzido DESLIGADO (G-99): por padrão os testes rodam com o anel em SVG, que é o que o
    // orçamento mede e o que não depende de WebGL por software. O spec do M4 liga o 3D num contexto próprio.
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }],
});
