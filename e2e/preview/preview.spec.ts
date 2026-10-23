/**
 * A prévia do Jarvis (não é teste de regra): sobe a pilha, cria dados de exemplo pelas mesmas rotas que o dono usa e fotografa cada tela, em computador e
 * em celular, para quem ainda não abriu o sistema ver como ele é. Os agentes rodam em modo falso (roteiros), as contas são as falsas: nada real é tocado.
 * As fotos vão para `docs/preview/`.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { ownerSays } from '../stack/fake-evolution';
import { JARVIS_ORIGIN } from '../stack/env';
import { registerNewDevice } from '../tests/support';

const OUT = join(import.meta.dirname, '..', '..', 'docs', 'preview');
const same = () => ({
  headers: { origin: JARVIS_ORIGIN, 'x-jarvis': '1', 'idempotency-key': randomUUID() },
});

const note = (text: string): void => {
  console.log(`[prévia] ${text}`);
};

async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  await page.waitForTimeout(600); // deixa as consultas assentarem e o SSE entregar
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage });
  note(`foto: ${name}.png`);
}

test('a prévia: dados de exemplo e uma foto de cada tela', async ({ browser }) => {
  mkdirSync(OUT, { recursive: true });
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 1360, height: 860 },
    colorScheme: 'light',
  });
  const page = await context.newPage();
  await registerNewDevice(context, page, bootstrapCode);

  // --- Dados de exemplo ----------------------------------------------------------------------------------
  // 1. Um produto enviado pelo dono: os agentes (falsos) trabalham e abrem um cartão de decisão.
  const sent = await page.request.post('/api/products', {
    ...same(),
    data: {
      sourceUrl: `https://supplier.example/item/fridge-rack?preview=${randomUUID()}`,
      supplier: 'CJ',
      unitCostCents: 610,
      shippingCostCents: 120,
      notes: 'Prateleira extensível para geladeira (exemplo da prévia).',
    },
  });
  note(`produto enviado: HTTP ${sent.status()}`);

  // 2. Os quatro rascunhos de e-mail do A9 (um pedido por vez: a fila só guarda um).
  for (const flow of [
    'welcome_early_access',
    'abandoned_checkout',
    'post_purchase_review',
    'winback',
  ]) {
    const res = await page.request.post('/api/retention/drafts', { ...same(), data: { flow } });
    note(`rascunho ${flow}: HTTP ${res.status()}`);
    await expect
      .poll(
        async () => {
          const list = (await (await page.request.get('/api/retention/drafts')).json()) as {
            drafts: { flow: string }[];
          };
          return list.drafts.some((d) => d.flow === flow);
        },
        { timeout: 120_000, intervals: [1_000], message: `o rascunho ${flow} não nasceu` },
      )
      .toBe(true);
  }

  // 3. Um lote de descoberta (WinningHunter falso).
  const batch = await page.request.post('/api/discovery/batch', { ...same(), data: {} });
  note(`lote de descoberta: HTTP ${batch.status()}`);

  // 4. O dono escreve do celular e o Alfred responde (WhatsApp falso).
  await ownerSays('STATUS').catch((e: unknown) => note(`WhatsApp: ${String(e)}`));

  // 5. O cartão de decisão do produto (pode demorar: o orquestrador anda por filas de ~2 s).
  await expect
    .poll(
      async () => {
        const res = await page.request.get('/api/approvals?status=open&limit=20');
        const body = (await res.json()) as { items: unknown[] };
        return body.items.length;
      },
      { timeout: 180_000, intervals: [2_000], message: 'nenhum cartão de decisão abriu' },
    )
    .toBeGreaterThan(0)
    .catch(() => note('nenhum cartão abriu a tempo: a foto de Decisões sai sem cartão'));

  // Dá tempo ao lote de descoberta terminar.
  await page.waitForTimeout(8_000);

  // --- As fotos, em computador ------------------------------------------------------------------------------
  const screens: [string, string][] = [
    ['01-nucleo', '/'],
    ['02-decisoes', '/decisions'],
    ['03-pipeline', '/pipeline'],
    ['04-descoberta', '/descoberta'],
    ['05-criativos', '/creatives'],
    ['06-anuncios', '/anuncios'],
    ['07-email', '/email'],
    ['08-biblioteca', '/biblioteca'],
    ['09-conexoes', '/conexoes'],
    ['10-configuracoes', '/settings'],
  ];
  for (const [name, path] of screens) {
    await page.goto(path);
    await shot(page, `desktop-${name}`);
  }

  // O e-mail com um e-mail aberto, para ver o que o dono copia.
  await page.goto('/email');
  const first = page.getByTestId('draft-abandoned_checkout').getByTestId('email-1');
  await first.locator('summary').click();
  await shot(page, 'desktop-07b-email-aberto');

  // O detalhe do produto enviado.
  await page.goto('/pipeline');
  const card = page.locator('a[href^="/pipeline/"]').first();
  if (await card.count()) {
    await card.click();
    await page.waitForLoadState('networkidle');
    await shot(page, 'desktop-03b-produto');
  }

  // A conversa com o Alfred (a gaveta do WhatsApp) e a voz.
  await page.goto('/');
  await page.getByTestId('comms-trigger').click();
  await expect(page.getByTestId('comms-drawer')).toBeVisible();
  await shot(page, 'desktop-11-conversa', false);
  await page.keyboard.press('Escape');

  await page.getByTestId('voice-trigger').click();
  const dialog = page.getByTestId('voice-dialog');
  await expect(dialog).toBeVisible();
  await shot(page, 'desktop-12-voz-sem-teto', false);
  if (await dialog.getByTestId('voice-cap-input').count()) {
    await dialog.getByTestId('voice-cap-input').fill('10');
    await dialog.getByTestId('voice-cap-save').click();
    await expect(dialog.getByTestId('voice-start')).toBeVisible();
    await dialog.getByTestId('voice-start').click();
    await expect(dialog.getByTestId('voice-status')).toContainText('Pronto');
    await shot(page, 'desktop-13-voz-ativa', false);
  }
  await page.keyboard.press('Escape');

  // --- As fotos, em celular ----------------------------------------------------------------------------------
  const phone = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  // O celular é um aparelho novo: usa a mesma sessão do computador (cookies) para fotografar as mesmas telas.
  await phone.addCookies(await context.cookies());
  const mobile = await phone.newPage();
  for (const [name, path] of [
    ['m01-nucleo', '/'],
    ['m02-decisoes', '/decisions'],
    ['m03-pipeline', '/pipeline'],
    ['m04-email', '/email'],
    ['m05-conexoes', '/conexoes'],
  ] as const) {
    await mobile.goto(path);
    await shot(mobile, `mobile-${name}`);
  }

  await phone.close();
  await context.close();
});
