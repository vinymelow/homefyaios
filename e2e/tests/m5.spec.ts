/**
 * Marco M5 de ponta a ponta (IMPLEMENTATION.md §10.6, §11.2 e §13.5; ADR-041 e ADR-043; ROADMAP T-501 a T-515). Chromium de verdade com
 * passkey virtual, Jarvis em build de produção, Alfred (API, agendador, agentes e EXECUTOR), Postgres 17, a Shopify FALSA, o provedor de
 * vídeo FALSO (os protocolos da Kling e do Veo) e o R2 FALSO, todos de rede e reais para quem os usa. Nenhuma plataforma de verdade é tocada
 * (INV-013): o vídeo que o Alfred "gera" é um MP4 pequeno do provedor falso, e nenhum centavo é gasto.
 *
 * O critério do marco (T-513, em falso): 30 vídeos para 2 produtos, pelo menos 70% passam nas checagens, e o custo médio por vídeo
 * aprovado é MEDIDO e fica abaixo do teto que o dono definiu. O arquivo prova o caminho inteiro que leva a isso, na ordem:
 *   - dois produtos chegam à página no ar (o ponto de partida: "Reescrever a página", cartão, executor);
 *   - sem os três tetos de dinheiro nada é gerado, e o Jarvis diz por quê; a licença do Veo (P3) não está confirmada e a tela o diz;
 *   - o dono define os três tetos com a passkey;
 *   - pede criativos (um pela tela, outro pela API): o Diretor escreve os roteiros, o Auditor os confere, e a execução PARA no cartão da
 *     rodada (a porta 4, ADR-043) sem gerar nenhum vídeo nem gastar nada;
 *   - o dono aprova a rodada (um pelo teclado) e só então os 30 vídeos são pedidos ao provedor, um por vez, dentro dos três tetos;
 *   - o que o provedor cobraria, o que o R2 guardou e o que o banco diz são a MESMA coisa (INV-010);
 *   - a matriz, o relatório por provedor e o modo revisão (15 vídeos só com o teclado) mostram o resultado.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  só o executor fala com o provedor e com o R2 (o api só lê); nenhuma credencial de verdade nasce no ambiente de teste;
 *   INV-002  nenhum vídeo antes da aprovação da rodada, e cada vídeo reavaliado pela política na hora de gerar;
 *   INV-003  cada vídeo pedido tem um pedido ao provedor (uma vez só), um lançamento de custo e eventos no Ledger;
 *   INV-006  nada é apagado: nem o R2 falso aceita `DELETE`;
 *   INV-009  tudo o que aconteceu está no Ledger, e o custo do livro bate com o que o provedor cobraria;
 *   INV-010  o dinheiro é inteiro (centavos e micro-dólares): o custo medido é uma conta exata;
 *   INV-011  sem os três tetos, sem rodada aprovada, nada é gerado;
 *   INV-013  provedor e armazenamento falsos; a licença só vale na cópia dos recursos do teste (P3);
 *   INV-023  o JavaScript da primeira carga das telas de criativos cabe em 250 KB (gzip).
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  ApprovalPage,
  CreativeDetail,
  CreativeListResponse,
  CreativeReport,
  CreativesSummaryResponse,
  type ApprovalCard,
} from '@homefy/contracts';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import {
  actionsByExecutor,
  actionsOf,
  costSummary,
  creativesOf,
  latestRun,
  ledgerHead,
  ledgerSince,
  limitValue,
  mirrorCounts,
  productStage,
  proposalsOf,
  type CreativeRow,
  type PendingProduct,
} from '../stack/db';
import { JARVIS_ORIGIN } from '../stack/env';
import { startExecutor, stopExecutor } from '../stack/executor';
import { r2Requests, storedObjects } from '../stack/fake-r2';
import { configureVideo, videoCounts, videoJobs, videoRequests } from '../stack/fake-video';
import { pendingProductsForRewrite } from '../stack/pending';
import {
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
  approveCompetitorCards,
} from './support';

const PRODUCTS = 2;
const VIDEOS_PER_PRODUCT = 15;
const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
/** Do pedido ao cartão da rodada aberto, para os dois produtos ao mesmo tempo (o orquestrador anda por filas que consultam a cada ~2 s). */
const PIPELINE_BUDGET_MS = 240_000;
/** Da rodada aprovada aos 30 vídeos prontos ou terminados: um pedido ao provedor por vez, com a consulta a cada segundo. */
const PRODUCTION_BUDGET_MS = 600_000;
const SUPPLIER_PAGE = 'https://supplier.example/item/fridge-rack';
/** Os tetos do dono, em centavos e micro-dólares, como a Alfred os guarda (INV-010). */
const CAPS = {
  perVideoCents: 150, // US$ 1,50: acima da estimativa de um vídeo de 10 s da Kling (US$ 0,84)
  dailyCents: 6_000, // US$ 60,00: cabem os 30 vídeos de US$ 0,84 (US$ 25,20) com folga
  perProductMicros: 20_000_000, // US$ 20,00: cabem os 15 vídeos de um produto (US$ 12,60)
} as const;
/** A Kling a US$ 0,084 por segundo (knowledge/ops/video-providers.yaml), em micro-dólares. */
const KLING_MICROS_PER_SECOND = 84_000;
/** Um em cada cinco pedidos sai com defeito de formato (o provedor falso injeta): 6 de 30, ou seja, 80% passam nas checagens. */
const DEFECT_EVERY = 5;
const CHECKS_BAR = 0.7;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let ledgerBefore = 0;

interface Entry {
  product: PendingProduct;
  card: ApprovalCard | null;
  roundCard: ApprovalCard | null;
}
let batch: Entry[] = [];
const first = (): Entry => batch[0] as Entry;
const second = (): Entry => batch[1] as Entry;

const sameApi = (): { headers: Record<string, string> } => ({
  headers: { origin: JARVIS_ORIGIN, 'x-jarvis': '1', 'idempotency-key': randomUUID() },
});

/** O cartão de decisão aberto do produto (de um tipo de ação, se vier), como a Alfred o entrega ao navegador. */
async function openCardOf(id: string, actionType?: string): Promise<ApprovalCard | undefined> {
  const response = await page.request.get('/api/approvals?status=open&limit=100');
  expect(response.status()).toBe(200);
  const open = await approveCompetitorCards(
    page,
    ApprovalPage.parse(await response.json()).items,
    JARVIS_ORIGIN,
  );
  return open.find(
    (c) => c.product?.id === id && (actionType === undefined || c.actionType === actionType),
  );
}

/** Espera o cartão abrir; uma execução bloqueada nunca vai abri-lo, então falha logo dizendo por quê. */
async function waitForCard(
  id: string,
  options: { actionType?: string; timeout?: number } = {},
): Promise<ApprovalCard> {
  let found: ApprovalCard | undefined;
  await expect
    .poll(
      async () => {
        found = await openCardOf(id, options.actionType);
        if (found) return true;
        const run = await latestRun(id);
        if (run?.state === 'blocked' || run?.state === 'failed') {
          throw new Error(
            `a execução do produto ${id} parou (${run.state}, ${run.blockReason}): ${run.blockMessage}`,
          );
        }
        return false;
      },
      {
        timeout: options.timeout ?? PIPELINE_BUDGET_MS,
        intervals: [1_000],
        message: `o cartão ${options.actionType ?? 'de decisão'} do produto ${id} não abriu`,
      },
    )
    .toBe(true);
  return found as ApprovalCard;
}

/** Aprova pela mesma rota do Jarvis, sem passar pela tela: para os cartões que só precisam ser respondidos. */
async function approveViaApi(code: number): Promise<void> {
  const response = await page.request.post(`/api/approvals/${code}/decision`, {
    ...sameApi(),
    data: { decision: 'approve', note: '' },
  });
  expect(response.status(), await response.text()).toBe(200);
  expect((await response.json()) as { outcome: string }).toMatchObject({ outcome: 'approved' });
}

const dollars = (cents: number): string =>
  `US$ ${(cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;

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
  // O catálogo importado pelo agendador (a carga inicial roda ao subir) é de onde saem os dois produtos.
  await expect
    .poll(async () => (await mirrorCounts()).total, { timeout: 90_000, intervals: [500] })
    .toBeGreaterThanOrEqual(68);
  ledgerBefore = await ledgerHead();
});

test.afterAll(async () => {
  await stopExecutor();
  await context.close();
});

test('o ponto de partida: dois produtos chegam à página no ar (Reescrever a página, cartão, executor)', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 240_000);
  // Rodando depois dos outros marcos, o dono tira a tag de exagero de mais alguns produtos pendentes na loja (e2e/stack/pending.ts).
  const pending = await pendingProductsForRewrite(PRODUCTS);
  expect(pending).toHaveLength(PRODUCTS);
  batch = pending.map((product) => ({ product, card: null, roundCard: null }));

  for (const { product } of batch) {
    const response = await page.request.post(`/api/products/${product.id}/rewrite`, {
      ...sameApi(),
      data: {
        sourceUrl: `${SUPPLIER_PAGE}?e2e=${randomUUID()}`,
        supplier: 'CJ',
        unitCostCents: 610,
        shippingCostCents: 120,
      },
    });
    expect(response.status(), await response.text()).toBe(202);
  }
  const cards = await Promise.all(batch.map((entry) => waitForCard(entry.product.id)));
  batch.forEach((entry, index) => (entry.card = cards[index] as ApprovalCard));
  for (const entry of batch) await approveViaApi((entry.card as ApprovalCard).shortCode);

  await startExecutor();
  for (const entry of batch) {
    await expect
      .poll(async () => (await actionsOf(entry.product.id)).map((a) => a.status), {
        timeout: 150_000,
        intervals: [1_000],
        message: `a página de "${entry.product.title}" não foi escrita na loja`,
      })
      .toEqual(['succeeded']);
    await expect
      .poll(() => productStage(entry.product.id), {
        timeout: 60_000,
        intervals: [500],
        message: `"${entry.product.title}" não foi para Publicado`,
      })
      .toBe('PUBLISHED');
  }
});

test('sem os três tetos nada é gerado, e o Jarvis diz por quê; a licença do Veo (P3) não está confirmada (INV-011)', async () => {
  const head = await ledgerHead();
  const target = first().product.id;

  // O produto pode pedir (a página está no ar), mas o diálogo diz que faltam os tetos e não deixa pedir.
  await page.goto(`/creatives/${target}`);
  await expect(page.getByTestId('product-creatives-title')).toHaveText(first().product.title);
  await page.getByTestId('request-open').click();
  const dialog = page.getByTestId('request-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('request-simulated')).toBeVisible(); // modo de testes: nada é de verdade
  await expect(dialog.getByTestId('request-caps-missing')).toContainText('Sem os três');
  await expect(dialog.getByTestId('request-submit')).toBeDisabled();
  // A licença: a Kling está confirmada (a cópia dos recursos do teste), o Veo não: a opção diz por quê e não se escolhe.
  await expect(dialog.getByTestId('provider-veo-blocked')).toContainText('pendência P3');
  await expect(dialog.getByTestId('provider-kling-blocked')).toHaveCount(0);
  await expect(dialog.getByTestId('provider-veo').locator('input')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toHaveCount(0);

  // A API recusa pelo mesmo motivo, em português e sem gravar nada.
  const refused = await page.request.post(`/api/products/${target}/creatives`, {
    ...sameApi(),
    data: {},
  });
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toMatchObject({ code: 'creatives.caps_missing' });
  // E o Veo, mesmo com os tetos, seria recusado pela licença.
  const veo = await page.request.post(`/api/products/${target}/creatives`, {
    ...sameApi(),
    data: { providers: ['veo'] },
  });
  expect(veo.status()).toBe(409);
  expect(await veo.json()).toMatchObject({ code: 'creatives.provider_not_licensed' });

  // Nada foi pedido, gravado nem cobrado: nenhum evento de criativos, nenhum vídeo, nada no provedor.
  const events = await ledgerSince(head);
  expect(events.filter((e) => e.type.startsWith('creative'))).toEqual([]);
  expect(await creativesOf()).toEqual([]);
  expect(await videoCounts()).toMatchObject({ accepted: 0, chargedSeconds: 0 });
});

test('o dono define os três tetos com a passkey, e o painel passa a dizer que estão definidos', async () => {
  await page.goto('/creatives');
  const panel = page.getByTestId('caps-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('caps-missing')).toBeVisible();

  const entries: [key: string, dollars: string, stored: number][] = [
    ['ai.video_max_cents', '1,50', CAPS.perVideoCents],
    ['ai.daily_cap_cents', '60', CAPS.dailyCents],
    ['ai.cost_per_product_cap_micros', '20', CAPS.perProductMicros],
  ];
  for (const [key, text, stored] of entries) {
    await expect(panel.getByTestId(`cap-current-${key}`)).toContainText('não definido');
    await panel.getByTestId(`cap-input-${key}`).fill(text);
    await panel.getByTestId(`cap-save-${key}`).click(); // pede a passkey (o autenticador virtual a dá)
    await expect(panel.getByTestId(`cap-saved-${key}`)).toBeVisible();
    expect(await limitValue(key), key).toBe(stored);
  }
  await expect(panel.getByTestId('caps-ok')).toBeVisible();
  await expect(panel.getByTestId('caps-missing')).toHaveCount(0);
  // Cada teto é um evento do dono no Ledger (INV-009).
  const events = await ledgerSince(ledgerBefore, 'limit.changed');
  expect(events.map((e) => (e.payload as { limitKey?: string }).limitKey)).toEqual(
    expect.arrayContaining(entries.map(([key]) => key)),
  );
  for (const [key, , stored] of entries) {
    const event = events.find((e) => (e.payload as { limitKey?: string }).limitKey === key);
    expect(event?.payload, key).toMatchObject({ from: null, to: stored });
    expect(event?.actor, key).toBe('operator');
  }
});

test('pedir criativos (o primeiro pela tela, o segundo pela API): os roteiros são escritos e auditados, e a execução PARA no cartão da rodada sem gerar nada', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  const head = await ledgerHead();
  // O comportamento do provedor falso: um pedido em cada cinco sai com defeito de formato (6 de 30 reprovam as checagens).
  await configureVideo({ defectEvery: DEFECT_EVERY, pollsToSucceed: 1 });

  // O primeiro, pela TELA: o diálogo diz o que a rodada faz e quanto pode custar no pior caso, e o pedido vai.
  await page.goto(`/creatives/${first().product.id}`);
  await page.getByTestId('request-open').click();
  const dialog = page.getByTestId('request-dialog');
  await expect(dialog.getByTestId('request-caps-missing')).toHaveCount(0);
  await expect(dialog.getByTestId('provider-kling').locator('input')).toBeChecked(); // o padrão
  await expect(dialog.getByTestId('request-estimate')).toContainText(
    `${VIDEOS_PER_PRODUCT} vídeos`,
  );
  await dialog.getByTestId('request-submit').click();
  await expect(dialog.getByTestId('request-done')).toBeVisible();
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  // O pedido é um evento: quem abre a execução é o orquestrador, um instante depois. Quando ela abre, o produto deixa de poder pedir e a
  // Alfred recusa um segundo pedido (uma rodada por produto), dizendo por quê.
  await expect
    .poll(
      async () => {
        const summary = CreativesSummaryResponse.parse(
          await (await page.request.get('/api/creatives/summary')).json(),
        );
        return summary.products.find((p) => p.productId === first().product.id)?.run?.step ?? null;
      },
      { timeout: 60_000, intervals: [500], message: 'a rodada do primeiro produto não abriu' },
    )
    .not.toBeNull();
  const again = await page.request.post(`/api/products/${first().product.id}/creatives`, {
    ...sameApi(),
    data: {},
  });
  expect(again.status()).toBe(409);
  expect(await again.json()).toMatchObject({ code: 'creatives.already_in_progress' });

  // O segundo, pela mesma rota.
  const response = await page.request.post(`/api/products/${second().product.id}/creatives`, {
    ...sameApi(),
    data: { providers: ['kling'], note: 'e2e do M5' },
  });
  expect(response.status(), await response.text()).toBe(202);

  // O Diretor escreve, o Auditor confere, e o cartão da rodada abre para os dois.
  const cards = await Promise.all(
    batch.map((entry) => waitForCard(entry.product.id, { actionType: 'creatives.approve_round' })),
  );
  batch.forEach((entry, index) => (entry.roundCard = cards[index] as ApprovalCard));

  for (const entry of batch) {
    const run = await latestRun(entry.product.id);
    expect(run, entry.product.title).toMatchObject({
      state: 'waiting',
      currentStep: 'approve_round',
    });
    // A porta 4: a única proposta da execução é a da rodada, esperando o dono. Nenhum vídeo foi proposto.
    const proposals = (await proposalsOf(entry.product.id)).filter(
      (p) => p.actionType.startsWith('creatives.') || p.actionType === 'video.generate',
    );
    expect(
      proposals.map((p) => p.actionType),
      entry.product.title,
    ).toEqual(['creatives.approve_round']);
    expect(await creativesOf(entry.product.id), entry.product.title).toEqual([]);
  }
  // E nada foi pedido ao provedor nem gravado no R2, nem cobrado.
  expect(await videoCounts()).toMatchObject({ accepted: 0, chargedSeconds: 0, requests: 0 });
  expect(await storedObjects()).toEqual([]);
  expect((await costSummary()).filter((c) => c.kind === 'video')).toEqual([]);
  const events = await ledgerSince(head);
  expect(events.filter((e) => e.type === 'creative.planned')).toEqual([]);
  expect(events.filter((e) => e.type === 'creatives.requested')).toHaveLength(PRODUCTS);
  // Os roteiros foram escritos pelo Diretor e conferidos pelo Auditor (agentes em modo falso, INV-013).
  const verdicts = events.filter((e) => e.type === 'audit.verdict');
  expect(verdicts.length).toBeGreaterThanOrEqual(PRODUCTS);
});

test('a porta 4: o cartão da rodada mostra os conceitos, o custo no pior caso e os tetos; o dono aprova (um pelo teclado) e só então os vídeos começam', async () => {
  test.setTimeout(120_000);
  const head = await ledgerHead();

  // Em Decisões, o cartão cai no bloco do departamento Criativos.
  await page.goto('/decisions');
  const block = page.locator('[data-testid="department-block"][data-department="generate_2"]');
  await expect(block).toBeVisible();
  for (const entry of batch) {
    await expect(
      block.locator(
        `[data-testid="decision-row"][data-code="${(entry.roundCard as ApprovalCard).shortCode}"]`,
      ),
    ).toBeVisible();
  }

  // O cartão: 5 conceitos com 3 ganchos, os 15 vídeos, o pior caso como conta exata, e os três tetos que o dono definiu.
  const card = first().roundCard as ApprovalCard;
  expect(card.summary.kind).toBe('creative_round');
  const summary = card.summary as Extract<ApprovalCard['summary'], { kind: 'creative_round' }>;
  expect(summary.videos).toBe(VIDEOS_PER_PRODUCT);
  expect(summary.providers).toEqual(['kling']);
  // O pior caso é UMA conta de inteiros: segundos × preço por segundo, em micro-dólares, arredondada PARA CIMA para centavos (INV-010).
  expect(summary.worstCaseCents).toBe(
    Math.ceil((summary.totalSeconds * KLING_MICROS_PER_SECOND) / 10_000),
  );
  expect(summary.caps).toMatchObject({
    perVideoCents: CAPS.perVideoCents,
    dailyCents: CAPS.dailyCents,
    perProductMicros: CAPS.perProductMicros,
  });
  await page.goto(`/decisions/${card.shortCode}`);
  await expect(page.getByTestId('round-summary')).toBeVisible();
  await expect(page.getByTestId('round-concept')).toHaveCount(5);
  await expect(page.getByTestId('round-hook')).toHaveCount(VIDEOS_PER_PRODUCT);
  await expect(page.getByTestId('round-worst-case')).toContainText(dollars(summary.worstCaseCents));
  await expect(page.getByTestId('round-caps')).toContainText(dollars(CAPS.perVideoCents));
  await expect(page.getByTestId('round-released')).toHaveCount(0);
  await expectAccessible(page, 'o cartão da rodada (porta 4)');

  // Aprovar uma rodada de até US$ 100 não pede a passkey; o primeiro, pelo teclado (A arma, Enter confirma).
  await page.keyboard.press('a');
  await expect(page.getByTestId('decision-confirm')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('decision-outcome')).toHaveAttribute('data-outcome', 'approved');
  await expect(page.getByTestId('round-released')).toBeVisible();
  await expect(page.getByTestId('round-creatives-link')).toHaveAttribute(
    'href',
    `/creatives/${first().product.id}`,
  );
  // O segundo, pela API.
  await approveViaApi((second().roundCard as ApprovalCard).shortCode);

  // A aprovação É o efeito: não há executor nem ação para a rodada (ADR-043), e a proposta fica `approved`.
  for (const entry of batch) {
    const round = (await proposalsOf(entry.product.id)).find(
      (p) => p.actionType === 'creatives.approve_round',
    );
    expect(round?.status, entry.product.title).toBe('approved');
  }
  const decided = await ledgerSince(head);
  expect(decided.filter((e) => e.type.startsWith('action.'))).toEqual([]);
});

/** Os estados em que um vídeo já não depende de ninguém para andar: o dono (revisão), a política ou o provedor. */
const SETTLED = ['in_review', 'approved', 'rejected', 'failed', 'denied', 'cancelled'];

/** Os vídeos do banco como o resumo de uma linha por estado, para a mensagem do teste que espera. */
const statusCounts = (rows: CreativeRow[]): string =>
  Object.entries(
    rows.reduce<Record<string, number>>(
      (acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }),
      {},
    ),
  )
    .map(([status, n]) => `${status}=${n}`)
    .join(' ');

test('os 30 vídeos são pedidos ao provedor um a um, dentro dos tetos; o que o provedor cobra, o R2 guarda e o banco diz é a mesma coisa (INV-003, INV-010)', async () => {
  test.setTimeout(PRODUCTION_BUDGET_MS + 60_000);
  const total = PRODUCTS * VIDEOS_PER_PRODUCT;

  // Espera tudo terminar: nenhum vídeo parado no provedor, nas checagens ou no Auditor (só o dono, a política ou o fim).
  let last = '';
  await expect
    .poll(
      async () => {
        const rows = await creativesOf();
        last = `${rows.length} vídeos: ${statusCounts(rows)}`;
        return rows.length === total && rows.every((r) => SETTLED.includes(r.status));
      },
      {
        timeout: PRODUCTION_BUDGET_MS,
        intervals: [2_000],
        message: 'os vídeos não terminaram a tempo',
      },
    )
    .toBe(true)
    .catch((error: unknown) => {
      throw new Error(`${String(error)}\nÚltimo estado: ${last}`);
    });

  const rows = await creativesOf();
  expect(rows).toHaveLength(total);
  for (const entry of batch) {
    const mine = rows.filter((r) => r.productId === entry.product.id);
    expect(mine, entry.product.title).toHaveLength(VIDEOS_PER_PRODUCT);
    // 5 conceitos × 3 ganchos, cada um uma vez: a matriz inteira.
    expect(new Set(mine.map((r) => `${r.conceptId}/${r.hookId}`)).size).toBe(VIDEOS_PER_PRODUCT);
  }
  expect(new Set(rows.map((r) => r.provider))).toEqual(new Set(['kling']));
  // Nenhum vídeo foi recusado por regra: licença, tetos e duração valiam para todos (o provedor falso só injeta defeito de formato).
  expect(rows.filter((r) => ['failed', 'denied', 'cancelled'].includes(r.status))).toEqual([]);

  // O que o PROVEDOR cobraria: um pedido por vídeo (nenhum repetido), com a credencial conferida, pelo protocolo da Kling.
  const counts = await videoCounts();
  expect(counts).toMatchObject({ accepted: total, chargedJobs: total, failedJobs: 0 });
  expect(counts.byProtocol).toMatchObject({ kling: total, veo: 0, inproc: 0 });
  const requests = await videoRequests();
  const submits = requests.filter((r) => r.method === 'POST' && r.protocol === 'kling');
  expect(submits).toHaveLength(total);
  expect(requests.every((r) => r.authorized)).toBe(true);
  const seconds = rows.reduce((sum, r) => sum + r.lengthSeconds, 0);
  expect(counts.chargedSeconds).toBe(seconds);

  // O que o LIVRO diz: um lançamento por vídeo e a soma é a conta exata do provedor, em micro-dólares inteiros (INV-010).
  const spent = rows.reduce((sum, r) => sum + (r.costUsdMicros ?? 0), 0);
  expect(spent).toBe(seconds * KLING_MICROS_PER_SECOND);
  const ledger = (await costSummary()).find((c) => c.provider === 'kling');
  expect(ledger, 'o custo dos vídeos entrou no livro').toMatchObject({
    entries: total,
    costUsdMicros: spent,
  });
  // INV-003: cada vídeo tem UMA ação do X5 (uma chave de idempotência por proposta), com o arquivo guardado como "como desfazer" e o
  // id do job no provedor; e o pedido ao provedor leva o id do criativo como referência do cliente, então nenhum vídeo foi pedido duas vezes.
  const actions = await actionsByExecutor('X5');
  expect(actions).toHaveLength(total);
  expect(actions.every((a) => a.status === 'succeeded')).toBe(true);
  expect(new Set(actions.map((a) => a.idempotencyKey)).size).toBe(total);
  const jobs = await videoJobs();
  expect(new Set(jobs.map((j) => j.id)).size).toBe(total);
  expect(new Set(jobs.map((j) => j.clientRef)).size).toBe(total);
  expect(new Set(jobs.map((j) => j.clientRef))).toEqual(new Set(rows.map((r) => `hfy-${r.id}`)));
  for (const r of rows) {
    const action = actions.find((a) => a.creativeId === r.id);
    expect(action, r.name).toBeDefined();
    expect(action?.rollbackKind, r.name).toBe('creative.discard');
    expect(`r2:${action?.rollbackObjectKey}`, r.name).toBe(r.mediaUri);
    expect(
      jobs.some((j) => action?.externalRef?.endsWith(j.id)),
      r.name,
    ).toBe(true);
  }
  // No Ledger, o executor X5 é o autor de cada pedido e de cada vídeo pronto (INV-009).
  const ledgerEvents = await ledgerSince(ledgerBefore);
  for (const type of ['action.started', 'action.succeeded', 'creative.ready']) {
    expect(
      ledgerEvents.filter((e) => e.type === type && e.actor === 'executor:X5'),
      type,
    ).toHaveLength(total);
  }
  expect(ledgerEvents.filter((e) => e.type === 'creative.planned')).toHaveLength(total);

  // O gasto cabe nos três tetos que o dono definiu.
  expect(spent).toBeLessThanOrEqual(CAPS.perProductMicros * PRODUCTS);
  expect(spent).toBeLessThanOrEqual(CAPS.dailyCents * 10_000);
  for (const r of rows)
    expect(r.estimateUsdMicros).toBeLessThanOrEqual(CAPS.perVideoCents * 10_000);

  // O que o R2 GUARDOU: um objeto por vídeo, com o mesmo hash e tamanho do banco, gravado pela chave de escrita (a do executor).
  const objects = await storedObjects();
  expect(objects).toHaveLength(total);
  for (const r of rows) {
    expect(r.mediaUri, r.name).toMatch(/^r2:creatives\//);
    const object = objects.find((o) => `r2:${o.key}` === r.mediaUri);
    expect(object, r.name).toBeDefined();
    expect(object?.sha256, r.name).toBe(r.mediaSha256);
    expect(object?.bytes, r.name).toBe(r.mediaBytes);
  }
  expect(new Set(objects.map((o) => o.putBy)).size).toBe(1);
  // Nada se apaga (INV-006): o R2 falso nem aceita `DELETE`, e o teste confere que ninguém tentou.
  expect((await r2Requests()).filter((r) => r.method === 'DELETE')).toEqual([]);
});

test('o resultado da rodada: pelo menos 70% passam nas checagens, os reprovados são os defeitos injetados, e o resto vai à revisão ou à amostragem', async () => {
  const rows = await creativesOf();
  const jobs = await videoJobs();
  const defective = jobs.filter((j) => j.defect !== null).length;
  expect(defective, 'o provedor injetou um defeito a cada cinco pedidos').toBe(
    Math.floor(rows.length / DEFECT_EVERY),
  );

  const passed = rows.filter((r) => r.checksPassed === true);
  const failed = rows.filter((r) => r.checksPassed === false);
  expect(passed.length + failed.length).toBe(rows.length); // toda checagem tem resultado: nenhum "talvez"
  expect(passed.length / rows.length).toBeGreaterThanOrEqual(CHECKS_BAR);
  // Quem reprovou nas checagens foi justamente o vídeo com defeito, e ficou `rejected` pelas checagens (não pelo dono).
  expect(failed).toHaveLength(defective);
  for (const r of failed) {
    expect(r.status, r.name).toBe('rejected');
    expect(r.rejectedBy, r.name).toBe('checks');
  }
  // Os que passaram foram ao Auditor e ao dono (ou à amostragem): nenhum aprovado sem passar nas duas portas (INV-011).
  for (const r of passed) {
    expect(r.auditVerdict, r.name).toBe('PASS');
    expect(['in_review', 'approved'], r.name).toContain(r.status);
  }
  const inReview = passed.filter((r) => r.status === 'in_review');
  expect(
    inReview.length,
    'os primeiros vídeos de cada categoria vão TODOS ao dono (G-109)',
  ).toBeGreaterThanOrEqual(VIDEOS_PER_PRODUCT);
});

test('a tela Criativos: a matriz mostra os 15 vídeos de cada produto com o estado, as checagens e o custo; o vídeo só sai pelo proxy, como MP4 fixo', async () => {
  const rows = await creativesOf();
  await page.goto('/creatives');
  for (const entry of batch) {
    await expect(page.getByTestId(`creatives-product-${entry.product.id}`)).toBeVisible();
  }

  const target = first().product.id;
  await page.goto(`/creatives/${target}`);
  await expect(page.getByTestId('product-creatives-title')).toHaveText(first().product.title);
  await expect(page.getByTestId('matrix')).toBeVisible();
  await expect(page.locator('[data-testid^="concept-c"]')).toHaveCount(5);
  const mine = rows.filter((r) => r.productId === target);
  for (const r of mine) {
    const cell = page.getByTestId(`cell-${r.conceptId}-${r.hookId}`);
    await expect(cell).toBeVisible();
    // A célula mostra o estado REAL do vídeo (o mesmo que o banco), e o que é simulado diz que é simulado.
    await expect(cell.getByTestId(`video-${r.id}`)).toHaveAttribute('data-status', r.status);
    await expect(cell.getByTestId('simulated-badge')).toBeVisible();
  }

  // Tocar numa célula abre o vídeo por inteiro: o estado, as checagens (cada uma com o que o Alfred mediu) e o Auditor.
  const sample = mine.find((r) => r.status === 'in_review') as CreativeRow;
  await page.getByTestId(`video-${sample.id}`).click();
  const detail = page.getByTestId('video-detail');
  await expect(detail).toBeVisible();
  await expect(detail.getByTestId('checks-list')).toBeVisible();
  await expect(detail.getByTestId('audit-badge')).toHaveAttribute('data-verdict', 'PASS');
  await expect(detail.getByTestId('script-beats')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
  await expectAccessible(page, '/creatives/:id (a matriz com os 15 vídeos)');
  await page.goto('/creatives');
  await expect(page.getByTestId('caps-ok')).toBeVisible();
  await expectAccessible(page, '/creatives (os tetos e os produtos)');
  await page.goto(`/creatives/${target}`);
  await expect(page.getByTestId('matrix')).toBeVisible();

  // O contrato da API do vídeo (o mesmo que a tela lê).
  const list = CreativeListResponse.parse(
    await (await page.request.get(`/api/creatives?product=${target}&limit=200`)).json(),
  );
  expect(list.items).toHaveLength(VIDEOS_PER_PRODUCT);
  const one = CreativeDetail.parse(
    await (await page.request.get(`/api/creatives/${sample.id}`)).json(),
  );
  expect(one.visualSource).toBe('simulated');
  expect(one.creative).toMatchObject({
    status: 'in_review',
    provider: 'kling',
    checksPassed: true,
  });
  const summary = CreativesSummaryResponse.parse(
    await (await page.request.get('/api/creatives/summary')).json(),
  );
  expect(summary.inReview).toBeGreaterThanOrEqual(VIDEOS_PER_PRODUCT);

  // O vídeo só sai pelo proxy: MP4 fixo, sem adivinhar tipo, só atrás da sessão, e é o MESMO arquivo que o R2 guardou.
  const media = await page.request.get(`/api/creatives/${sample.id}/media`);
  expect(media.status()).toBe(200);
  expect(media.headers()['content-type']).toBe('video/mp4');
  expect(media.headers()['x-content-type-options']).toBe('nosniff');
  expect(media.headers()['etag']).toBe(`"${sample.mediaSha256}"`);
  const bytes = await media.body();
  expect(bytes.byteLength).toBe(sample.mediaBytes);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(sample.mediaSha256);
  // Um trecho (como o `<video>` pede para tocar e pular): 206, com o intervalo.
  const part = await page.request.get(`/api/creatives/${sample.id}/media`, {
    headers: { range: 'bytes=0-99' },
  });
  expect(part.status()).toBe(206);
  expect(part.headers()['content-range']).toBe(`bytes 0-99/${sample.mediaBytes}`);
  expect((await part.body()).byteLength).toBe(100);
  // Sem a sessão não sai nada.
  const stranger = await context.browser()?.newContext({ baseURL: JARVIS_ORIGIN });
  const refused = await stranger?.request.get(`/api/creatives/${sample.id}/media`);
  expect(refused?.status()).toBe(401);
  await stranger?.close();
});

test('revisão: o dono revisa os vídeos que chegam a ele só com o teclado (A aprova, R rejeita com motivo), e a execução termina com o produto pronto para o teste', async () => {
  test.setTimeout(180_000);
  const rows = await creativesOf();
  const waiting = rows.filter((r) => r.status === 'in_review');
  expect(waiting.length).toBeGreaterThanOrEqual(15); // o critério do marco: 15 vídeos revisados
  let rejectedByKeyboard: string | null = null;

  for (const [index, entry] of batch.entries()) {
    const mine = waiting.filter((r) => r.productId === entry.product.id);
    await page.goto(`/creatives/${entry.product.id}`);
    await page.getByTestId('review-product').click();
    const mode = page.getByTestId('review-mode');
    await expect(mode).toBeVisible();
    await expect(page.getByTestId('review-progress')).toContainText(`1 de ${mine.length}`);
    if (index === 0)
      await expectAccessible(page, 'o modo revisão (um vídeo por vez, em tela cheia)');

    // O primeiro vídeo do SEGUNDO produto é rejeitado com um motivo (R, 1, Enter); todos os outros, aprovados com a tecla A.
    for (let i = 0; i < mine.length; i += 1) {
      await expect(page.getByTestId('review-name')).toBeVisible();
      if (index === 1 && i === 0) {
        rejectedByKeyboard = (await page.getByTestId('review-name').innerText()).trim();
        await page.keyboard.press('r');
        await expect(page.getByTestId('review-reject')).toBeVisible();
        await page.keyboard.press('1'); // o primeiro motivo: o produto errado
        await page.keyboard.press('Enter');
      } else {
        await page.keyboard.press('a');
      }
    }
    // O painel de fim aparece assim que a última decisão SAI (a tela não trava esperando a Alfred, "gravando N…") e só conta o que a
    // Alfred já gravou. Espera a conta fechar: com a navegação seguinte (`goto`) a requisição que ainda está no ar seria cancelada.
    const rejectedHere = index === 1 ? 1 : 0;
    await expect(page.getByTestId('review-finished')).toContainText(
      new RegExp(`${mine.length - rejectedHere} aprovados? · ${rejectedHere} rejeitados?`),
    );
    await page.keyboard.press('Escape');
    await expect(mode).toHaveCount(0);
  }

  // O banco confirma cada decisão: aprovados e o rejeitado, todos do dono, e o que não era dele não mudou.
  await expect
    .poll(async () => (await creativesOf()).filter((r) => r.status === 'in_review').length, {
      timeout: 30_000,
    })
    .toBe(0);
  const after = await creativesOf();
  for (const r of waiting) {
    const now = after.find((x) => x.id === r.id) as CreativeRow;
    expect(['approved', 'rejected'], r.name).toContain(now.status);
    expect(now.reviewedVia, r.name).toBe('owner');
  }
  const rejected = after.filter((r) => r.rejectedBy === 'owner');
  expect(rejected).toHaveLength(1);
  expect(rejected[0]?.name).toBe(rejectedByKeyboard); // o vídeo rejeitado é exatamente o que o dono viu na tela
  expect(after.filter((r) => r.rejectedBy === 'checks')).toHaveLength(
    Math.floor((PRODUCTS * VIDEOS_PER_PRODUCT) / DEFECT_EVERY),
  );
  // Cada vídeo que foi ao dono tem a sua revisão no Ledger, com o dono (`operator`) como autor. Os que passaram em tudo e a amostragem
  // não pegou foram aprovados sozinhos, antes da revisão: o autor é o `system` (`via: 'auto'`), nunca o dono.
  const reviews = await ledgerSince(ledgerBefore, 'creative.reviewed');
  const byOwner = reviews.filter((e) => e.actor === 'operator');
  const byAuto = reviews.filter((e) => e.actor !== 'operator');
  expect(byOwner).toHaveLength(waiting.length);
  expect(byOwner.every((e) => e.payload.via === 'owner')).toBe(true);
  // A rejeição pelo teclado levou o motivo que o dono marcou (R, 1, Enter: "o produto errado"), mesmo com as teclas mais rápidas que a tela.
  const rejection = byOwner.filter((e) => e.payload.decision === 'rejected');
  expect(rejection).toHaveLength(1);
  expect(rejection[0]?.payload.reasons).toEqual(['wrong_product']);
  expect(byAuto).toHaveLength(rows.filter((r) => r.status === 'approved').length);
  expect(byAuto.every((e) => e.actor === 'system' && e.payload.via === 'auto')).toBe(true);

  // A execução de cada produto termina e o produto vai ao teste de anúncios (o M6 escolhe de um banco só).
  for (const entry of batch) {
    await expect
      .poll(async () => (await latestRun(entry.product.id))?.state, { timeout: 60_000 })
      .toBe('done');
    expect(await productStage(entry.product.id)).toBe('AD_TEST_READY');
  }
});

test('o relatório: o custo médio por vídeo aprovado é MEDIDO (conta exata em micro-dólares) e fica abaixo do teto por vídeo que o dono definiu', async () => {
  const report = CreativeReport.parse(
    await (await page.request.get('/api/creatives/report?by=provider')).json(),
  );
  expect(report.groups.map((g) => g.key)).toEqual(['kling']);
  const { totals } = report;
  const rows = await creativesOf();
  const total = PRODUCTS * VIDEOS_PER_PRODUCT;
  const approved = rows.filter((r) => r.status === 'approved').length;
  const spent = rows.reduce((sum, r) => sum + (r.costUsdMicros ?? 0), 0);
  expect(totals).toMatchObject({
    requested: total,
    generated: total,
    failed: 0,
    approved,
    costUsdMicros: spent,
  });
  // A barra do marco: pelo menos 70% passam em TODAS as checagens.
  expect(totals.checksPassed / totals.generated).toBeGreaterThanOrEqual(CHECKS_BAR);
  // O custo por vídeo aprovado: a conta é o gasto de TODOS os vídeos gerados (inclusive os reprovados) dividido pelos aprovados, para cima.
  expect(approved).toBeGreaterThan(0);
  expect(totals.costPerApprovedUsdMicros).toBe(Math.ceil(spent / approved));
  // E fica abaixo do teto por vídeo do dono (US$ 1,50): o custo do desperdício não estoura o teto.
  expect(totals.costPerApprovedUsdMicros as number).toBeLessThanOrEqual(
    CAPS.perVideoCents * 10_000,
  );
  expect(totals.costPerGeneratedUsdMicros).toBe(Math.ceil(spent / total));
  // Os números medidos ficam no relatório do teste, para quem acompanha o critério do marco.
  const usd = (micros: number | null): string =>
    micros === null ? '—' : `US$ ${(micros / 1_000_000).toFixed(4)}`;
  console.log(
    `Custo medido: ${usd(spent)} em ${total} vídeos (${totals.checksPassed} passaram em tudo, ${approved} aprovados); ` +
      `por vídeo gerado ${usd(totals.costPerGeneratedUsdMicros)}, por vídeo aprovado ${usd(totals.costPerApprovedUsdMicros)} ` +
      `(teto por vídeo ${usd(CAPS.perVideoCents * 10_000)})`,
  );

  // O que a tela mostra é o mesmo.
  await page.goto(`/creatives/${first().product.id}`);
  const panel = page.getByTestId('report-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('report-checks')).toBeVisible();
  await expect(panel.getByTestId('report-cost-approved')).toContainText('US$');
  await expect(panel.getByTestId('report-cost')).toContainText('US$');
});

test('orçamento de JavaScript: as telas de criativos cabem em 250 KB na primeira carga (INV-023)', async () => {
  const home = await firstLoadScriptBytes(context, '/creatives', async (p) => {
    await expect(p.getByTestId('caps-panel')).toBeVisible();
  });
  const product = await firstLoadScriptBytes(
    context,
    `/creatives/${first().product.id}`,
    async (p) => {
      await expect(p.getByTestId('matrix')).toBeVisible();
    },
  );
  // O número fica no relatório do teste, para quem acompanha o orçamento.
  console.log(
    `JS da primeira carga: /creatives ${(home / 1024).toFixed(1)} KB, /creatives/:id ${(product / 1024).toFixed(1)} KB (gzip)`,
  );
  expect(home).toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
  expect(product).toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
});

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', () => {
  expect(problems).toEqual([]);
});
