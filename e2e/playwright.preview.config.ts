import { defineConfig, devices } from '@playwright/test';
import { JARVIS_ORIGIN } from './stack/env';

/**
 * A PRÉVIA do Jarvis: a mesma pilha do e2e (Postgres, Alfred, agentes em modo falso e o Jarvis em build de produção), mas em vez de provar regras ela
 * navega pelas telas com dados de exemplo e tira fotos (`docs/preview/*.png`). Não roda no CI. Uso: `pnpm --filter @homefy/e2e preview`.
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;

export default defineConfig({
  testDir: './preview',
  fullyParallel: false,
  workers: 1,
  timeout: 600_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  globalSetup: './stack/global-setup.ts',
  use: {
    baseURL: JARVIS_ORIGIN,
    reducedMotion: 'reduce',
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
      ],
    },
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 860 } },
    },
  ],
});
