/**
 * Marco M5b de ponta a ponta (ADR-046; ROADMAP T-529 a T-539): a BIBLIOTECA DE ATIVOS (T-530). Chromium de verdade com passkey virtual,
 * Jarvis em build de produção, Alfred (API, agendador e agentes), Postgres 17. Nenhuma plataforma de verdade é tocada (INV-013).
 *
 * O arquivo prova, na ordem:
 *   - um produto percorre o fluxo até a página (A4) e a página aparece na biblioteca, versão a versão;
 *   - a página abre como PREVIEW num `iframe sandbox=""` sem script e como CÓDIGO (texto), e o download entrega um `.html` como anexo (INV-004);
 *   - o HTML perigoso nunca executa: nem no preview, nem no código, nem no arquivo baixado;
 *   - a tela é acessível nos dois temas e cabe no orçamento de JavaScript (INV-023);
 *   - o navegador nunca vê endereço do armazenamento.
 */
import { randomUUID } from 'node:crypto';
import { ApprovalPage } from '@homefy/contracts';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { latestRun, productStage } from '../stack/db';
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

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', () => {
  expect(problems).toEqual([]);
});
