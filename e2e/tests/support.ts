/** Peças comuns dos testes de ponta a ponta: autenticador de passkey virtual, acessibilidade e orçamento de JS. */
import { gzipSync } from 'node:zlib';
import AxeBuilder from '@axe-core/playwright';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { CDPSession } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { ApprovalCard } from '@homefy/contracts';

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

/**
 * O Chromium registra no console "Blocked script execution in 'about:srcdoc' ..." quando algo tenta rodar código num quadro
 * `sandbox=""`. Quem tenta aqui é a ferramenta de teste (a injeção do Playwright, do rastro ou do axe), não a página: o quadro
 * da pré-visualização é conteúdo de terceiros sem scripts (INV-004) e a sandbox faz o trabalho dela. A mensagem aparece de
 * forma intermitente (conforme a rodada e a versão do Chromium: já saiu só na CI, já saiu só aqui), então o console "limpo"
 * a ignora, e o que ela poderia esconder é conferido direto por `expectPreviewsHaveNoScript`.
 */
export const isSandboxedFrameNoise = (text: string): boolean =>
  text.startsWith("Blocked script execution in 'about:srcdoc'");

/** Nenhum quadro de pré-visualização da tela leva script, atributo de evento ou `javascript:` no `srcdoc`, e todos são `sandbox=""`. */
export async function expectPreviewsHaveNoScript(page: Page): Promise<void> {
  const frames = page.getByTestId('page-preview');
  const count = await frames.count();
  for (let i = 0; i < count; i += 1) {
    await expect(frames.nth(i)).toHaveAttribute('sandbox', '');
    const srcdoc = (await frames.nth(i).getAttribute('srcdoc')) ?? '';
    expect(srcdoc, `quadro ${i} da pré-visualização`).not.toMatch(
      /<script\b|javascript:|<[^>]*\son[a-z]+\s*=/i,
    );
  }
}

/**
 * WCAG 2.2 AA (inclui contraste) nos dois temas. Cada violação sai com a regra e o seletor do elemento.
 *
 * `exclude`: seletores fora da análise. É para o `iframe sandbox=""` da pré-visualização da página: ele não roda scripts, então
 * o axe não consegue entrar nele e espera o prazo inteiro de cada quadro (dezenas de segundos por tema). O conteúdo dele é a
 * página da LOJA (que é do tema da Shopify), não a interface do Jarvis.
 */
export async function expectAccessible(
  page: Page,
  label: string,
  exclude: readonly string[] = [],
): Promise<void> {
  try {
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      // Modo legado: o axe roda só no quadro principal. Os `iframe sandbox=""` das pré-visualizações são conteúdo de terceiros,
      // sem scripts (INV-004), e ficam fora da análise sem que o axe tente entrar neles (nem espere o prazo de cada quadro).
      const builder = new AxeBuilder({ page })
        .setLegacyMode(true)
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);
      for (const selector of exclude) builder.exclude(selector);
      const { violations } = await builder.analyze();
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
  options: { reducedMotion?: boolean } = {},
): Promise<number> {
  const { reducedMotion = true } = options;
  const page = await context.newPage();
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    // O orçamento é da primeira carga COM O ANEL EM SVG: o anel 3D é baixado depois da primeira pintura, só com o movimento
    // reduzido desligado, e é medido à parte (G-99). Sem esta emulação a medida dependeria de quando o navegador fica ocioso.
    // `reducedMotion: false` mede o que carrega COM o 3D (para saber o tamanho do pacote 3D).
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: reducedMotion ? 'reduce' : 'no-preference' },
      ],
    });
    const scripts = new Set<string>();
    const sizes: Promise<number>[] = [];
    const urls = new Map<string, string>();
    cdp.on('Network.responseReceived', (e) => {
      if (e.type === 'Script') {
        scripts.add(e.requestId);
        urls.set(e.requestId, e.response.url);
      }
    });
    cdp.on('Network.loadingFinished', (e) => {
      if (!scripts.has(e.requestId)) return;
      const size = cdp.send('Network.getResponseBody', { requestId: e.requestId }).then((body) => {
        const raw = Buffer.from(body.body, body.base64Encoded ? 'base64' : 'utf8');
        const gz = gzipSync(raw).length;
        // `E2E_DEBUG_BUDGET=1`: lista cada script da primeira carga (para saber QUEM pesa quando o orçamento estoura).
        if (process.env.E2E_DEBUG_BUDGET)
          console.log(`  script ${gz} B ${urls.get(e.requestId) ?? '?'}`);
        return gz;
      });
      // Um script que termina de carregar DEPOIS da medição (a página já fechou) rejeitava sem ninguém esperando e derrubava o teste
      // ("Target page, context or browser has been closed", G-212). Quem espera `sizes` ainda recebe a falha; só a rejeição solta some.
      size.catch(() => undefined);
      sizes.push(size);
    });
    await page.goto(path);
    await ready(page);
    return (await Promise.all(sizes)).reduce((sum, n) => sum + n, 0);
  } finally {
    await page.close();
  }
}

/**
 * Abre uma sessão nova no Jarvis como o dono faria num aparelho novo: uma passkey virtual e o código de uso único que o
 * servidor imprime (`alfred bootstrap`). Serve ao primeiro acesso e à recuperação (quando já há passkeys registradas, o
 * código fica atrás do botão de recuperação).
 */
export async function registerNewDevice(
  context: BrowserContext,
  page: Page,
  bootstrapCode: () => Promise<string>,
): Promise<VirtualAuthenticator> {
  const authenticator = await addVirtualAuthenticator(context, page);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  // Sem passkey registrada a tela é "Primeiro acesso" (o código já está à mostra); com passkeys ela é "Entrar", e o
  // código fica atrás do botão "Perdeu o acesso?".
  await expect(
    page.getByTestId('login-passkey').or(page.getByRole('heading', { name: 'Primeiro acesso' })),
  ).toBeVisible();
  const recovery = page.getByTestId('recovery-toggle');
  if ((await recovery.count()) > 0) await recovery.click();
  await page.getByTestId('bootstrap-code').fill(await bootstrapCode());
  await page.getByTestId('register-passkey').click();
  await expect(page.getByTestId('status-strip')).toBeVisible();
  return authenticator;
}

const COMPETITORS_ACTION = 'research.approve_competitors';

/**
 * A porta dos concorrentes (D-20, ADR-044 §5): nos fluxos que só querem chegar à página, o "dono" aprova a lista inteira pela mesma rota do
 * Jarvis. Recebe os cartões abertos, responde os dos concorrentes (um 409 é um cartão que outra leitura já respondeu) e devolve os demais.
 */
export async function approveCompetitorCards(
  page: Page,
  items: readonly ApprovalCard[],
  jarvisOrigin: string,
): Promise<ApprovalCard[]> {
  for (const card of items.filter((c) => c.actionType === COMPETITORS_ACTION)) {
    const response = await page.request.post(`/api/approvals/${card.shortCode}/decision`, {
      headers: { origin: jarvisOrigin, 'x-jarvis': '1', 'idempotency-key': randomUUID() },
      data: { decision: 'approve', note: '' },
    });
    expect([200, 409], await response.text()).toContain(response.status());
  }
  return items.filter((c) => c.actionType !== COMPETITORS_ACTION);
}
