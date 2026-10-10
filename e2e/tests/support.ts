/** Peças comuns dos testes de ponta a ponta: autenticador de passkey virtual, acessibilidade e orçamento de JS. */
import { gzipSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { CDPSession } from '@playwright/test';

export interface VirtualAuthenticator {
  credentials(): Promise<{ signCount: number; isResidentCredential: boolean }[]>;
  /** `false`: o aparelho passa a NÃO verificar o usuário (sem biometria/PIN), como um sensor que não reconhece o dono. */
  setUserVerified(value: boolean): Promise<void>;
}

/**
 * Um aparelho com passkey de verdade para a página: CTAP2, interno, credencial residente, verificação de usuário
 * (biometria) aprovada automaticamente. É o que o Chromium usa no lugar do Touch ID/Windows Hello.
 */
export async function addVirtualAuthenticator(
  context: BrowserContext,
  page: Page,
): Promise<VirtualAuthenticator> {
  const cdp: CDPSession = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return {
    async credentials() {
      const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
      return credentials;
    },
    async setUserVerified(value) {
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: value });
    },
  };
}

/** WCAG 2.2 AA (inclui contraste) nos dois temas. Cada violação sai com a regra e o seletor do elemento. */
export async function expectAccessible(page: Page, label: string): Promise<void> {
  try {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      const found = violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
      );
      expect(found, `${label} (tema ${scheme})`).toEqual([]);
    }
  } finally {
    await page.emulateMedia({ colorScheme: null });
  }
}

/**
 * Bytes de JavaScript, comprimidos com gzip, até a tela ficar pronta: o "first load JS" do orçamento (§12.1). O Next
 * roda com `compress: false` (quem comprime é o Caddy), então o tamanho vem do corpo de cada script, comprimido aqui.
 */
export async function firstLoadScriptBytes(
  context: BrowserContext,
  path: string,
  ready: (page: Page) => Promise<void>,
): Promise<number> {
  const page = await context.newPage();
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    const scripts = new Set<string>();
    const sizes: Promise<number>[] = [];
    cdp.on('Network.responseReceived', (e) => {
      if (e.type === 'Script') scripts.add(e.requestId);
    });
    cdp.on('Network.loadingFinished', (e) => {
      if (!scripts.has(e.requestId)) return;
      sizes.push(
        cdp.send('Network.getResponseBody', { requestId: e.requestId }).then((body) => {
          const raw = Buffer.from(body.body, body.base64Encoded ? 'base64' : 'utf8');
          return gzipSync(raw).length;
        }),
      );
    });
    await page.goto(path);
    await ready(page);
    return (await Promise.all(sizes)).reduce((sum, n) => sum + n, 0);
  } finally {
    await page.close();
  }
}
