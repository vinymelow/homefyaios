/**
 * Marco M5b de ponta a ponta (ADR-046; ROADMAP T-529 a T-539): a BIBLIOTECA DE ATIVOS (T-530). Chromium de verdade com passkey virtual,
 * Jarvis em build de produção, Alfred (API, agendador e agentes), Postgres 17. Nenhuma plataforma de verdade é tocada (INV-013).
 *
 * O arquivo prova, na ordem:
 *   - um produto percorre o fluxo até a página (A4) e a página aparece na biblioteca, versão a versão;
 *   - a página abre como PREVIEW num `iframe sandbox=""` sem script e como CÓDIGO (texto), e o download entrega um `.html` como anexo (INV-004);
 *   - o HTML perigoso nunca executa: nem no preview, nem no código, nem no arquivo baixado;
 *   - a tela é acessível nos dois temas e cabe no orçamento de JavaScript (INV-023);
 *   - o navegador nunca vê endereço do armazenamento;
 *   - os ATIVOS (T-535, T-536, T-538): sem os tetos das imagens nada é gerado; com eles o roteiro visual vira imagens (o X5, dentro dos tetos, com o custo
 *     no livro), a execução PARA no cartão dos ativos, o dono marca UMA, e a biblioteca mostra todas com a proveniência e o download (INV-002, INV-004,
 *     INV-010, INV-011).
 */
import { randomUUID } from 'node:crypto';
import { ApprovalPage, type ApprovalCard } from '@homefy/contracts';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import {
  ledgerHead,
  ledgerSince,
  latestRun,
  limitValue,
  pageAssetCosts,
  pageAssetsOf,
  productStage,
} from '../stack/db';
import { startExecutor } from '../stack/executor';
import { JARVIS_ORIGIN } from '../stack/env';
import {
  approveCompetitorCards,
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
} from './support';

const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
const PIPELINE_BUDGET_MS = 240_000;
const SUPPLIER_PAGE = 'https://supplier.example/item/fridge-rack';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let productId = '';

const sameApi = (): { headers: Record<string, string> } => ({
  headers: { origin: JARVIS_ORIGIN, 'x-jarvis': '1', 'idempotency-key': randomUUID() },
});

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ reducedMotion: 'reduce' });
  page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (
      m.type() === 'error' &&
      !m.text().startsWith('Failed to load resource') &&
      !isSandboxedFrameNoise(m.text())
    ) {
      problems.push(`console: ${m.text()} [${m.location().url}]`);
    }
  });
  await registerNewDevice(context, page, bootstrapCode);
});

test.afterAll(async () => {
  await context.close();
});

test('um produto percorre o fluxo até a página, e a página aparece na biblioteca', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  const response = await page.request.post('/api/products', {
    ...sameApi(),
    data: {
      sourceUrl: `${SUPPLIER_PAGE}?e2e=${randomUUID()}`,
      supplier: 'CJ',
      unitCostCents: 610,
      shippingCostCents: 120,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  productId = ((await response.json()) as { productId: string }).productId;

  // O fluxo passa pela porta dos concorrentes (D-20): o dono aprova a lista inteira pela mesma rota do Jarvis, só para chegar à página.
  await expect
    .poll(
      async () => {
        const open = await page.request.get('/api/approvals?status=open&limit=100');
        await approveCompetitorCards(
          page,
          ApprovalPage.parse(await open.json()).items,
          JARVIS_ORIGIN,
        );
        const run = await latestRun(productId);
        if (run?.state === 'blocked' || run?.state === 'failed') {
          throw new Error(`a execução parou (${run.state}, ${run.blockReason})`);
        }
        return productStage(productId);
      },
      { timeout: PIPELINE_BUDGET_MS, intervals: [1_500], message: 'o produto não chegou à página' },
    )
    .toBe('STAGED');
});

test('a biblioteca lista a página; o preview é isolado e sem script, e o código é texto', async () => {
  await page.goto('/biblioteca');
  await expect(page.getByRole('heading', { name: 'Biblioteca', level: 1 })).toBeVisible();
  await expect(page.getByTestId('tab-page')).toBeVisible();
  const row = page.getByTestId('library-page-row').first();
  await expect(row).toBeVisible();
  await expect(page.getByTestId('library-simulated').first()).toBeVisible(); // modo falso: a tela diz "simulado"

  await row.click();
  // Preview: um iframe `sandbox=""` sem script, atributo de evento nem `javascript:` no `srcdoc`.
  const frame = page.getByTestId('page-preview');
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute('sandbox', '');
  const srcdoc = (await frame.getAttribute('srcdoc')) ?? '';
  expect(srcdoc.length).toBeGreaterThan(100);
  expect(srcdoc).not.toMatch(/<script\b|javascript:|<[^>]*\son[a-z]+\s*=/i);

  // Código: o HTML sanitizado como texto.
  await page.getByTestId('library-view-code').click();
  const code = page.getByTestId('library-code');
  await expect(code).toBeVisible();
  expect(((await code.textContent()) ?? '').length).toBeGreaterThan(100);
  expect(await page.locator('a[href^="javascript:" i]').count()).toBe(0);
});

test('o download da página é um .html como anexo, sem script; nenhum endereço do armazenamento chega ao navegador', async () => {
  await page.goto('/biblioteca');
  await page.getByTestId('library-page-row').first().click();
  const link = page.getByTestId('library-page-download');
  const href = (await link.getAttribute('href')) ?? '';
  expect(href).toMatch(/^\/api\/library\/pages\/[0-9a-f-]{36}\/download$/);
  const response = await page.request.get(href);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-disposition']).toMatch(
    /^attachment; filename="[a-z0-9-]+_pagina_v\d+\.html"$/,
  );
  expect(response.headers()['content-type']).toContain('text/html');
  const body = await response.text();
  expect(body.startsWith('<!doctype html>')).toBe(true);
  expect(body).not.toMatch(/<script\b|javascript:|<[^>]*\son[a-z]+\s*=/i);

  // A lista da API não traz endereço do R2 nem URL assinada.
  const list = await page.request.get('/api/library');
  expect(list.status()).toBe(200);
  expect(await list.text()).not.toMatch(/r2\.cloudflarestorage|amazonaws|X-Amz|r2:\/\//i);
});

test('a aba Imagens e a aba Vídeos mostram o estado vazio ou os itens, sem erro', async () => {
  await page.goto('/biblioteca');
  await page.getByTestId('tab-image').click();
  await expect(page.getByTestId('panel-image')).toBeVisible();
  await page.getByTestId('tab-video').click();
  await expect(page.getByTestId('panel-video')).toBeVisible();
});

test('a tela é acessível nos dois temas e cabe no orçamento de JavaScript', async () => {
  await page.goto('/biblioteca');
  await page.getByTestId('library-page-row').first().click();
  await expect(page.getByTestId('page-preview')).toBeVisible();
  await expectAccessible(page, '/biblioteca (páginas com o preview aberto)', [
    '[data-testid="page-preview"]',
  ]);
  const bytes = await firstLoadScriptBytes(context, '/biblioteca', async (p) => {
    await expect(p.getByTestId('tab-page')).toBeVisible();
  });
  expect(
    bytes,
    `JS da primeira carga de /biblioteca: ${Math.round(bytes / 1024)} KB`,
  ).toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
});

// --- Os ativos da página (M5b: T-535, T-536, T-538) -------------------------------------------------------------------------------------

const SITE_CAP_KEYS = [
  ['ai.site.image_max_cents', '0,10', 10],
  ['ai.site.daily_cap_cents', '5', 500],
  ['ai.site.per_product_cap_cents', '10', 1_000],
] as const;
const GENERAL_CAPS = [
  ['ai.video_max_cents', '1,50', 150],
  ['ai.daily_cap_cents', '60', 6_000],
  ['ai.cost_per_product_cap_micros', '20', 20_000_000],
] as const;
const PNG_SIGNATURE = '89504e470d0a1a0a';

let secondProductId = '';
let gate: ApprovalCard;

const signalOf = (bytes: Buffer): string => bytes.subarray(0, 8).toString('hex');

test('sem os tetos das imagens da página nada é gerado: o primeiro produto chegou à página sem ativos, e o Jarvis diz por quê (INV-011)', async () => {
  // O motor dos ativos rodou nesse fluxo (o provedor falso está configurado), decidiu antes de gravar e terminou na hora.
  expect(await pageAssetsOf(productId)).toEqual([]);
  expect(await pageAssetCosts()).toEqual([]);
  await page.goto('/creatives');
  const caps = page.getByTestId('site-caps');
  await expect(caps).toBeVisible();
  await expect(caps.getByTestId('site-caps-missing')).toContainText('nenhuma imagem é gerada');
  await expect(caps).toContainText('só com as fotos do produto');
});

test('o dono define os tetos das imagens com a passkey (e os gerais, se ainda faltam), e o painel passa a dizer que estão definidos', async () => {
  await page.goto('/creatives');
  const panel = page.getByTestId('caps-panel');
  await expect(panel).toBeVisible();
  const head = await ledgerHead();
  for (const [key, text, stored] of [...GENERAL_CAPS, ...SITE_CAP_KEYS]) {
    if ((await limitValue(key)) === null) {
      await panel.getByTestId(`cap-input-${key}`).fill(text);
      await panel.getByTestId(`cap-save-${key}`).click(); // pede a passkey (o autenticador virtual a dá)
      await expect(panel.getByTestId(`cap-saved-${key}`)).toBeVisible();
    }
    expect(await limitValue(key), key).toBeGreaterThanOrEqual(stored > 0 ? 1 : 0);
  }
  await expect(panel.getByTestId('site-caps-ok')).toBeVisible();
  const changed = await ledgerSince(head, 'limit.changed');
  expect(changed.every((e) => e.actor === 'operator')).toBe(true);
});

test('o roteiro visual vira imagens: o X5 gera dentro dos tetos, com o custo no livro, e a execução PARA no cartão dos ativos', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  // A pilha sobe SEM o executor (INV-002); só ele gera imagem. Ligar de novo é seguro (idempotente), e o que já estava liberado espera por ele.
  await startExecutor();
  const response = await page.request.post('/api/products', {
    ...sameApi(),
    data: {
      sourceUrl: `${SUPPLIER_PAGE}?e2e=${randomUUID()}`,
      supplier: 'CJ',
      unitCostCents: 610,
      shippingCostCents: 120,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  secondProductId = ((await response.json()) as { productId: string }).productId;

  let found: ApprovalCard | undefined;
  await expect
    .poll(
      async () => {
        const open = await page.request.get('/api/approvals?status=open&limit=100');
        const rest = await approveCompetitorCards(
          page,
          ApprovalPage.parse(await open.json()).items,
          JARVIS_ORIGIN,
        );
        found = rest.find(
          (c) => c.product?.id === secondProductId && c.actionType === 'page.approve_assets',
        );
        if (found) return true;
        const run = await latestRun(secondProductId);
        if (run?.state === 'blocked' || run?.state === 'failed') {
          throw new Error(
            `a execução parou (${run.state}, ${run.blockReason}): ${run.blockMessage}`,
          );
        }
        return false;
      },
      { timeout: PIPELINE_BUDGET_MS, intervals: [1_500], message: 'o cartão dos ativos não abriu' },
    )
    .toBe(true);
  gate = found as ApprovalCard;

  // Os ativos que o X5 gerou: PNG de verdade, do tamanho do roteiro, marcados como IA, e cada um custou UMA vez (INV-010).
  const assets = await pageAssetsOf(secondProductId);
  expect(assets.length).toBeGreaterThanOrEqual(1);
  for (const a of assets) {
    expect(a, a.slot).toMatchObject({
      status: 'generated',
      provenance: 'ai_generated',
      provider: 'fake',
      mediaType: 'image/png',
    });
    expect([a.mediaWidth, a.mediaHeight]).toEqual([a.width, a.height]);
    expect(a.mediaUri).toMatch(
      new RegExp(`^r2:page-assets/${secondProductId}/[0-9a-f]{64}\\.png$`),
    );
    expect(a.costUsdMicros).toBe(a.estimateUsdMicros);
    expect(a.referenceUrl).toMatch(/^https?:\/\//);
  }
  const costs = (await pageAssetCosts()).filter((c) => assets.some((a) => a.id === c.assetId));
  expect(costs).toHaveLength(assets.length);
  expect(costs.every((c) => c.kind === 'image')).toBe(true);
  // O custo cabe nos tetos que o dono definiu (US$ 0,10 por imagem).
  expect(costs.every((c) => c.costUsdMicros <= 100_000)).toBe(true);

  // A execução espera o DONO no cartão dos ativos (nunca é liberado sozinho) e o A4 ainda não rodou.
  expect(gate.status).toBe('awaiting_approval');
  expect(gate.summary.kind).toBe('asset_set');
  if (gate.summary.kind === 'asset_set') {
    expect(gate.summary.assets?.map((a) => a.id)).toEqual(assets.map((a) => a.id));
  }
  expect((await latestRun(secondProductId))?.state).toBe('waiting');
  expect(await productStage(secondProductId)).not.toBe('STAGED');
});

test('o dono vê as imagens no cartão e marca UMA: só ela entra na página, e o fluxo segue até o A4 e o Auditor', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  const assets = await pageAssetsOf(secondProductId);
  await page.goto(`/decisions/${gate.shortCode}`);
  const checklist = page.getByTestId('assets-checklist');
  await expect(checklist).toBeVisible();
  const thumbs = checklist.getByTestId('asset-thumb');
  await expect(thumbs).toHaveCount(assets.length);
  // As miniaturas saem do proxy da Alfred (a mesma origem) e CARREGAM de verdade; nenhuma passa pelo endereço do armazenamento.
  for (let i = 0; i < assets.length; i += 1) {
    const thumb = thumbs.nth(i);
    expect(await thumb.getAttribute('src')).toMatch(
      /^\/api\/library\/assets\/[0-9a-f-]{36}\/media$/,
    );
    await expect
      .poll(() => thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
  }
  await expect(page.getByTestId('asset-provenance').first()).toHaveText('Gerada por IA');
  await expectAccessible(page, 'o cartão dos ativos', ['[data-testid="asset-thumb"]']);

  // Tira todas menos a primeira (se há uma só, aprova a única) e aprova.
  for (let n = 2; n <= assets.length; n += 1) await page.getByTestId(`asset-check-${n}`).uncheck();
  await page.getByTestId('decision-approve').click();
  await expect(page.getByTestId('decision-confirm')).toBeFocused();
  await page.getByTestId('decision-confirm').click();
  await expect(page.getByTestId('assets-released')).toBeVisible();

  await expect
    .poll(async () => (await pageAssetsOf(secondProductId)).map((a) => a.status), {
      timeout: 60_000,
      intervals: [1_000],
    })
    .toEqual(assets.map((_, i) => (i === 0 ? 'approved' : 'rejected')));

  // O Ledger conta a escolha do dono (a seleção) e o efeito do motor (INV-009).
  const events = await ledgerSince(0, 'page.assets.approved');
  const mine = events.filter((e) => e.subjectId === secondProductId);
  expect(mine).toHaveLength(1);
  expect(mine[0]?.actor).toBe('system');
  expect((mine[0]?.payload as { approvedAssetIds: string[] }).approvedAssetIds).toEqual([
    assets[0]?.id,
  ]);

  // O fluxo segue: A4 e Auditor, até o cartão de publicar.
  await expect
    .poll(async () => productStage(secondProductId), {
      timeout: PIPELINE_BUDGET_MS,
      intervals: [1_500],
    })
    .toBe('STAGED');
});

test('a biblioteca mostra as imagens com a miniatura e a proveniência SEMPRE em texto; o download entrega o PNG como anexo, pelo proxy', async () => {
  const assets = await pageAssetsOf(secondProductId);
  await page.goto('/biblioteca');
  await page.getByTestId('tab-image').click();
  const cards = page.getByTestId('library-image-card');
  await expect(cards).toHaveCount(assets.length);
  await expect(page.getByTestId('library-simulated').first()).toBeVisible(); // o provedor falso: "simulado"
  for (const provenance of await page.getByTestId('library-provenance').allTextContents()) {
    expect(provenance).toBe('Gerada por IA');
  }
  await expect(page.getByTestId('library-image-thumb').first()).toBeVisible();

  const href =
    (await cards.first().getByTestId('library-image-download').getAttribute('href')) ?? '';
  expect(href).toMatch(/^\/api\/library\/assets\/[0-9a-f-]{36}\/media\?download=1$/);
  const download = await page.request.get(href);
  expect(download.status()).toBe(200);
  expect(download.headers()['content-type']).toBe('image/png');
  expect(download.headers()['content-disposition']).toMatch(
    /^attachment; filename="[a-z0-9-_]+_imagem_v\d+\.png"$/,
  );
  expect(download.headers()['x-content-type-options']).toBe('nosniff');
  const bytes = await download.body();
  expect(signalOf(bytes)).toBe(PNG_SIGNATURE);
  // A lista vai do mais novo ao mais antigo: o arquivo baixado é o do ativo que o endereço nomeia.
  const named = assets.find((a) => href.includes(a.id));
  expect(named, 'o endereço do download nomeia um ativo deste produto').toBeDefined();
  expect(bytes.byteLength).toBe(named?.mediaBytes);

  // A lista da API (e o proxy) não trazem endereço do armazenamento nem URL assinada.
  const list = await page.request.get('/api/library?type=image');
  expect(list.status()).toBe(200);
  expect(await list.text()).not.toMatch(
    /r2\.cloudflarestorage|amazonaws|X-Amz|r2:\/\/|page-assets\//i,
  );
  await expectAccessible(page, '/biblioteca (imagens)', ['[data-testid="library-image-thumb"]']);
});

test('o proxy não serve o que não é imagem do banco: id desconhecido é 404 e sem sessão é 401', async () => {
  const none = await page.request.get(
    '/api/library/assets/0190a7b0-0000-7000-8000-000000000000/media',
  );
  expect(none.status()).toBe(404);
  const bare = await context.browser()!.newContext({ baseURL: JARVIS_ORIGIN });
  try {
    const anonymous = await bare.request.get(
      `/api/library/assets/${(await pageAssetsOf(secondProductId))[0]?.id}/media`,
    );
    expect(anonymous.status()).toBe(401);
  } finally {
    await bare.close();
  }
});

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', () => {
  expect(problems).toEqual([]);
});
