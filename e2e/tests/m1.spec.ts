/**
 * Marco M1 de ponta a ponta (IMPLEMENTATION.md §13.2, ROADMAP T-101 a T-105). Chromium de verdade, Jarvis em build de
 * produção, Alfred (API + agendador) e Postgres 17 reais, e a Shopify FALSA com os 68 produtos sintéticos: nenhuma loja
 * real é tocada (INV-013).
 *
 * O que sobe sozinho: o agendador, ao iniciar com o espelho vazio, enfileira a carga inicial e a executa. Estes testes não
 * a provocam: esperam o resultado aparecer na tela, como o dono veria.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-004  o corpo de um webhook, mesmo assinado, é dado: só GID, data e id da entrega chegam ao Ledger;
 *   INV-009  o que mudou no espelho deixa evento no Ledger (a importação e `catalog.synced`);
 *   INV-011  assinatura errada, loja errada ou tópico trocado: nada entra, nada é gravado;
 *   INV-023  o JavaScript da primeira carga das telas novas cabe em 250 KB (gzip).
 */
import { randomUUID } from 'node:crypto';
import { PipelineSummary, ProductPage, type ProductSummary } from '@homefy/contracts';
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import {
  inventoryItemIdOf,
  ledgerHead,
  ledgerSince,
  makeMirrorStale,
  mirrorCounts,
  webhookReceiptCount,
} from '../stack/db';
import { deliver, inventoryUpdate, productUpdate } from '../stack/webhook';
import { expectAccessible, firstLoadScriptBytes, registerNewDevice } from './support';

/** Orçamento do §12.1: JavaScript da primeira carga, comprimido. */
const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
/**
 * Do webhook à tela corrigida: API grava o evento, o despachante cria o job, o worker relê o produto, o espelho muda, o
 * evento `catalog.synced` chega pelo SSE e a lista é relida. Os jobs da fila são buscados a cada 2 s; sobra folga.
 */
const WEBHOOK_TO_SCREEN_BUDGET_MS = 30_000;
const STALE_TITLE = 'Título velho (teste e2e)';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
/** Caminhos que o navegador pediu: prova o que foi (e o que não foi) chamado. */
const requested: string[] = [];
/** Erros de JavaScript e violações de CSP vistos no console durante todo o fluxo. */
const problems: string[] = [];

const timesCalled = (path: string): number => requested.filter((p) => p === path).length;
const card = (p: Page, id: string) =>
  p.locator(`[data-testid="product-card"][data-product-id="${id}"]`);

/** A lista inteira como a Alfred a entrega ao navegador (com a sessão dele), conferida contra o contrato. */
async function listProducts(query = ''): Promise<ProductSummary[]> {
  const response = await page.request.get(`/api/products?limit=200${query}`);
  expect(response.status()).toBe(200);
  return ProductPage.parse(await response.json()).items;
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ reducedMotion: 'reduce' });
  page = await context.newPage();
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      problems.push(`console: ${m.text()} [${m.location().url}]`);
    }
  });
  // Um aparelho novo, com o código de uso único: não depende de a passkey do M0 existir.
  await registerNewDevice(context, page, bootstrapCode);
});

test.afterAll(async () => {
  await context.close();
});

test('o agendador importou a Shopify falsa sozinho: 68 produtos, 26 sem HTML, 29 sem texto, e a tela bate com o banco', async () => {
  await page.goto('/pipeline');
  await expect(page.getByRole('heading', { name: 'Pipeline', level: 1 })).toBeVisible();

  // A carga inicial é do agendador, ao subir: pode ainda estar rodando. A tela se atualiza quando o evento chega.
  const sync = page.getByTestId('sync-status');
  await expect(sync).toHaveAttribute('data-status', 'succeeded', { timeout: 90_000 });
  await expect(sync).toContainText('68 produtos · 26 sem HTML');

  const chip = (name: string) => page.getByTestId(`chip-${name}`);
  await expect(chip('all')).toHaveText(/^Todos\s*68$/);
  await expect(chip('no_html')).toHaveText(/^Sem HTML\s*26$/);
  await expect(chip('no_text')).toHaveText(/^Sem texto\s*29$/);
  await expect(chip('draft')).toHaveText(/^Rascunho\s*2$/);
  await expect(chip('removed')).toHaveText(/^Removidos\s*0$/);
  await expect(page.getByTestId('shown-count')).toHaveText('68 produtos');

  // Quem ainda não tem página vai para a Entrada; quem já tem, para Publicado (a regra da importação, RECONCILIATION G-14).
  await expect(page.getByTestId('count-ENTRY')).toHaveText('26');
  await expect(page.getByTestId('count-PUBLISHED')).toHaveText('42');
  await expect(page.getByTestId('product-card')).toHaveCount(68);

  // A prova independente: o banco diz o mesmo, e cada produto importado deixou o seu evento no Ledger (INV-009).
  const db = await mirrorCounts();
  expect(db).toMatchObject({ total: 68, noHtml: 26, noText: 29, draft: 2, removed: 0 });
  expect(db.byStage).toEqual({ INTAKE: 26, PUBLISHED: 42 });
  expect(db.importedEvents).toBe(68);

  // O resumo da API cumpre o contrato e fala o mesmo que a tela.
  const response = await page.request.get('/api/products/summary');
  const summary = PipelineSummary.parse(await response.json());
  expect(summary.total).toBe(68);
  expect(summary.pending).toMatchObject({ noHtml: 26, noText: 29, draft: 2 });
  expect(summary.lastSync).toMatchObject({ kind: 'full', status: 'succeeded', created: 68 });

  // O Núcleo mostra o mesmo número e leva ao Pipeline.
  await page.goto('/');
  await expect(page.getByTestId('nucleo-catalog')).toHaveText('68 produtos · 26 sem HTML');
});

test('o filtro "Sem HTML" lista exatamente os 26 pendentes, todos marcados, e a busca e a URL funcionam', async () => {
  await page.goto('/pipeline');
  await expect(page.getByTestId('shown-count')).toHaveText('68 produtos');

  await page.getByTestId('chip-no_html').click();
  await expect(page).toHaveURL(/\/pipeline\?filter=no_html$/);
  await expect(page.getByTestId('shown-count')).toHaveText('26 produtos');
  await expect(page.getByTestId('product-card')).toHaveCount(26);
  await expect(page.locator('[data-testid="card-flag"][data-flag="no_html"]')).toHaveCount(26);
  await expect(page.getByTestId('count-ENTRY')).toHaveText('26');
  await expect(page.getByTestId('count-PUBLISHED')).toHaveText('0');
  await expect(page.getByTestId('chip-no_html')).toHaveAttribute('aria-pressed', 'true');

  // A API entrega os mesmos 26, e nenhum deles tem HTML.
  const pending = await listProducts('&filter=no_html');
  expect(pending).toHaveLength(26);
  expect(pending.every((p) => !p.hasHtml && p.flags.includes('no_html'))).toBe(true);

  // O filtro sobrevive a recarregar a página (está na URL).
  await page.reload();
  await expect(page.getByTestId('chip-no_html')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('product-card')).toHaveCount(26);

  // A busca reduz o que está na tela, sem pedir nada novo à Alfred.
  const needle = 'rack';
  const expected = pending.filter(
    (p) =>
      p.title.toLowerCase().includes(needle) || (p.handle ?? '').toLowerCase().includes(needle),
  ).length;
  expect(expected).toBeGreaterThan(0);
  expect(expected).toBeLessThan(26);
  const callsBefore = timesCalled('/api/products');
  await page.getByTestId('product-search').fill(needle);
  await expect(page.getByTestId('shown-count')).toHaveText(`${expected} de 26 produtos`);
  await expect(page.getByTestId('product-card')).toHaveCount(expected);
  expect(timesCalled('/api/products')).toBe(callsBefore);

  // Tirar o filtro devolve o catálogo inteiro.
  await page.getByTestId('product-search').fill('');
  await page.getByTestId('chip-all').click();
  await expect(page).toHaveURL(/\/pipeline$/);
  await expect(page.getByTestId('shown-count')).toHaveText('68 produtos');
});

test('o detalhe mostra o espelho completo: pendências, as 12 variantes com estoque e a linha do tempo do Ledger', async () => {
  const all = await listProducts();
  const manyVariants = all.find((p) => p.variantCount === 12);
  expect(manyVariants, 'a fixture tem um produto com 12 variantes').toBeDefined();
  const product = manyVariants as ProductSummary;

  await page.goto('/pipeline');
  await page.getByTestId('product-search').fill(product.title);
  await card(page, product.id).getByRole('link', { name: product.title }).click();

  await expect(page).toHaveURL(new RegExp(`/pipeline/${product.id}$`));
  await expect(page.getByTestId('detail-title')).toHaveText(product.title);
  await expect(page.getByTestId('detail-variants').locator('tbody tr')).toHaveCount(12);
  const timeline = page.getByTestId('detail-timeline');
  await expect(timeline).toContainText('Produto novo no pipeline');
  await expect(timeline).toContainText('importado da Shopify');

  // De um produto sem página, aberto pelo endereço (link direto): a pendência vem com a explicação.
  const [noHtml] = await listProducts('&filter=no_html');
  expect(noHtml).toBeDefined();
  await page.goto(`/pipeline/${(noHtml as ProductSummary).id}`);
  await expect(page.getByTestId('detail-title')).toHaveText((noHtml as ProductSummary).title);
  await expect(page.getByTestId('detail-flags')).toContainText('Sem HTML');
  await expect(page.getByTestId('detail-flags')).toContainText('não tem HTML');

  // O caminho de volta, e um produto que não existe.
  await page.getByRole('link', { name: 'Pipeline' }).first().click();
  await expect(page).toHaveURL(/\/pipeline$/);
  await page.goto(`/pipeline/${randomUUID()}`);
  await expect(page.getByText('Produto não encontrado')).toBeVisible();
});

test('webhook: assinatura errada ou ausente, loja errada e tópico trocado são recusados e nada é gravado; a entrega repetida não gera segundo evento', async () => {
  // A entrega válida deste teste manda o agendador sincronizar o produto, e isso termina DEPOIS da resposta, talvez já dentro
  // dos testes seguintes (máquina lenta, CI). Por isso o produto é o ÚLTIMO da lista: os testes seguintes preparam um espelho
  // "velho" nos primeiros, e uma sincronização atrasada deste produto nunca o corrige nem sujaria a lista de eventos deles.
  const product = (await listProducts()).at(-1);
  const gid = (product as ProductSummary).shopifyGid as string;
  const head = await ledgerHead();
  const receipts = await webhookReceiptCount();

  const forged = await deliver({ ...productUpdate(gid), secret: 'outro-segredo-qualquer' });
  expect(forged).toMatchObject({ status: 401, code: 'webhook.bad_signature' });
  const unsigned = await deliver({ ...productUpdate(gid), unsigned: true });
  expect(unsigned).toMatchObject({ status: 401, code: 'webhook.bad_signature' });
  const otherShop = await deliver({
    ...productUpdate(gid),
    shopDomain: 'outra-loja.myshopify.com',
  });
  expect(otherShop).toMatchObject({ status: 401, code: 'webhook.wrong_shop' });
  const wrongTopic = await deliver({ ...productUpdate(gid), topic: 'products/create' });
  expect(wrongTopic).toMatchObject({ status: 400, code: 'webhook.topic_mismatch' });
  const unknown = await deliver({ ...productUpdate(gid), slug: 'customers-data-request' });
  expect(unknown.status).toBe(404);

  expect(await ledgerSince(head)).toEqual([]);
  expect(await webhookReceiptCount()).toBe(receipts);

  // Uma entrega válida entra. O corpo traz campos que a Alfred não declara: eles não vão para o Ledger (INV-004).
  const webhookId = randomUUID();
  const body = { title: 'Título que NÃO deve ir para o Ledger', vendor: 'Fornecedor X' };
  const first = await deliver(productUpdate(gid, body, webhookId));
  expect(first.status).toBe(200);
  // A Shopify reenvia a mesma entrega (mesmo id) se achar que não recebemos: 200 de novo, sem segundo evento.
  const repeated = await deliver(productUpdate(gid, body, webhookId));
  expect(repeated.status).toBe(200);

  const received = await ledgerSince(head, 'shopify.product.updated');
  expect(received).toHaveLength(1);
  expect(received[0]).toMatchObject({ subjectType: 'product', subjectId: gid });
  expect(Object.keys(received[0]?.payload ?? {}).sort()).toEqual(['gid', 'updatedAt', 'webhookId']);
  expect(JSON.stringify(received[0]?.payload)).not.toContain('NÃO deve ir para o Ledger');
  expect(await webhookReceiptCount()).toBe(receipts + 1);
});

test('um webhook assinado corrige o espelho sozinho: Shopify → Alfred → Ledger → agendador → Pipeline, sem recarregar a tela', async () => {
  const all = await listProducts();
  const target = all.find(
    (p) => p.stage === 'PUBLISHED' && p.shopifyGid !== null,
  ) as ProductSummary;
  expect(target).toBeDefined();
  const gid = target.shopifyGid as string;

  // O Núcleo aberto em outra aba: o feed ao vivo mostra o que a Alfred registra.
  const nucleo = await context.newPage();
  await nucleo.goto('/');
  await expect(nucleo.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');

  // A loja mudou e a Alfred não percebeu: o espelho ficou com o título velho.
  await makeMirrorStale(target.id, STALE_TITLE);
  await page.goto('/pipeline');
  await expect(card(page, target.id)).toContainText(STALE_TITLE);

  const head = await ledgerHead();
  const summaryCalls = timesCalled('/api/products/summary');
  const sentAt = Date.now();
  const delivery = await deliver(productUpdate(gid));
  expect(delivery.status).toBe(200);

  // Sem recarregar: o evento chega pelo SSE, a lista é relida e o cartão volta ao título que a Shopify tem.
  await expect(card(page, target.id)).toContainText(target.title, {
    timeout: WEBHOOK_TO_SCREEN_BUDGET_MS,
  });
  const elapsed = Date.now() - sentAt;
  await expect(card(page, target.id)).not.toContainText(STALE_TITLE);
  expect(timesCalled('/api/products/summary')).toBeGreaterThan(summaryCalls);
  test.info().annotations.push({
    type: 'do webhook à tela corrigida',
    description: `${elapsed} ms`,
  });

  // O que aconteceu está no Ledger, na ordem: o aviso da Shopify e a sincronização que ele causou (INV-009).
  const events = await ledgerSince(head);
  expect(events.map((e) => e.type)).toEqual(['shopify.product.updated', 'catalog.synced']);
  expect(events[1]?.payload).toMatchObject({
    productsTotal: 68,
    diff: { created: 0, updated: 1, removed: 0 },
  });

  // E o feed do Núcleo mostrou os dois, em linguagem do dono.
  const feed = nucleo.getByTestId('event-feed');
  await expect(
    feed.locator('[data-testid="event-item"][data-type="shopify.product.updated"]').first(),
  ).toContainText('Shopify: produto atualizado');
  await expect(
    feed.locator('[data-testid="event-item"][data-type="catalog.synced"]').first(),
  ).toContainText('Produto sincronizado: 68 produtos (0 novos, 1 atualizados, 0 removidos)');
  await nucleo.close();
});

test('o webhook de estoque também reconcilia o produto dono do item', async () => {
  const all = await listProducts();
  const target = all.find(
    (p) => p.stage === 'PUBLISHED' && p.shopifyGid !== null && p.variantCount === 1,
  ) as ProductSummary;
  expect(target).toBeDefined();

  await makeMirrorStale(target.id, STALE_TITLE);
  await page.goto('/pipeline');
  await expect(card(page, target.id)).toContainText(STALE_TITLE);

  const head = await ledgerHead();
  const delivery = await deliver(inventoryUpdate(await inventoryItemIdOf(target.id), 7));
  expect(delivery.status).toBe(200);

  await expect(card(page, target.id)).toContainText(target.title, {
    timeout: WEBHOOK_TO_SCREEN_BUDGET_MS,
  });
  const events = await ledgerSince(head);
  expect(events.map((e) => e.type)).toEqual(['shopify.inventory.updated', 'catalog.synced']);
  expect(events[1]?.payload).toMatchObject({ diff: { created: 0, updated: 1, removed: 0 } });
});

test('as telas do Pipeline são acessíveis nos dois temas', async () => {
  await page.goto('/pipeline');
  await expect(page.getByTestId('shown-count')).toHaveText('68 produtos');
  await expectAccessible(page, '/pipeline');

  await page.getByTestId('chip-no_html').click();
  await expect(page.getByTestId('shown-count')).toHaveText('26 produtos');
  await expectAccessible(page, '/pipeline?filter=no_html');

  const [product] = await listProducts('&filter=no_html');
  await page.goto(`/pipeline/${(product as ProductSummary).id}`);
  await expect(page.getByTestId('detail-title')).toBeVisible();
  await expectAccessible(page, '/pipeline/:id');
});

test('orçamento: o JavaScript da primeira carga do Pipeline e do detalhe fica em até 250 KB (gzip)', async () => {
  const [product] = await listProducts();
  const sizes = {
    '/pipeline': await firstLoadScriptBytes(context, '/pipeline', async (p) => {
      await expect(p.getByTestId('shown-count')).toHaveText('68 produtos');
    }),
    '/pipeline/:id': await firstLoadScriptBytes(
      context,
      `/pipeline/${(product as ProductSummary).id}`,
      async (p) => {
        await expect(p.getByTestId('detail-title')).toBeVisible();
      },
    ),
  };

  for (const [route, bytes] of Object.entries(sizes)) {
    console.log(`JS da primeira carga de ${route}: ${(bytes / 1024).toFixed(1)} KB (gzip)`);
    test.info().annotations.push({
      type: `JS ${route}`,
      description: `${Math.round(bytes / 1024)} KB gzip`,
    });
    expect(bytes, `JavaScript de ${route}`).toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
  }
});

test('celular: o quadro rola por dentro, a página não rola de lado e os alvos de toque têm 44 px', async ({
  browser,
}) => {
  const mobile = await browser.newContext({ ...devices['Pixel 7'], reducedMotion: 'reduce' });
  const phoneTab = await mobile.newPage();
  await registerNewDevice(mobile, phoneTab, bootstrapCode);

  await phoneTab.goto('/pipeline');
  await expect(phoneTab.getByTestId('shown-count')).toHaveText('68 produtos');

  const overflow = await phoneTab.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // As nove colunas não cabem em 412 px: o quadro (uma região focável) rola de lado por dentro, a página não.
  const board = phoneTab.getByRole('region', { name: 'Quadro do pipeline' });
  expect(await board.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);

  const tooSmall = await phoneTab
    .locator('button:visible, a[href]:visible, summary:visible, input:visible')
    .evaluateAll((elements) =>
      elements
        .map((element) => ({
          control: (element.getAttribute('data-testid') ?? element.textContent ?? '')
            .trim()
            .slice(0, 40),
          height: Math.round(element.getBoundingClientRect().height),
        }))
        .filter((control) => control.height < 44),
    );
  expect(tooSmall).toEqual([]);
  await expectAccessible(phoneTab, '/pipeline no celular');
  await mobile.close();
});

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', () => {
  expect(problems).toEqual([]);
});
