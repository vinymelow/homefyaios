/**
 * Marco M6 de ponta a ponta (ADR-047; ROADMAP T-601 a T-611): anúncios em MODO SOMBRA. Chromium de verdade com passkey virtual, Jarvis em
 * build de produção, Alfred (API, agendador, agentes e EXECUTOR), Postgres 17 e a Meta FALSA de rede, que fala o MCP de verdade. Nenhuma
 * conta, token ou plataforma de verdade é tocada (INV-013).
 *
 * O arquivo prova, na ordem:
 *   - sem as taxas e os tetos do dono o plano nem começa, e a tela diz em português o que falta (INV-011);
 *   - com eles o A7 monta o plano DENTRO do envelope do E2 e o cartão do rascunho PAUSADO abre; a Meta não recebeu nada;
 *   - aprovar faz o executor X2 criar campanhas, conjuntos e anúncios, TODOS pausados (INV-006), cada um com evento no Ledger (INV-009);
 *   - a ingestão traz os números do dia e a tela os mostra batendo com o banco, com a defasagem do dado e o aviso de dado velho;
 *   - sem os limiares do dono as regras de corte não rodam e o relatório diz qual número falta (D-18); com o limiar, o E1 registra o que
 *     FARIA (pausar), o dono concorda e a Meta NÃO recebe nenhuma escrita: em sombra o Alfred nunca age sozinho (ADR-047 ponto 1).
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  só o executor escreve na Meta; a ingestão lê com o token de leitura;
 *   INV-006  nada nasce ativo, e nada é apagado;
 *   INV-009  tudo o que aconteceu está no Ledger;
 *   INV-011  sem dado, sem plano; dado velho, sem escala; sem limiar, a regra não roda;
 *   INV-013  Meta falsa, nenhuma chave de verdade;
 *   INV-023  o JavaScript da primeira carga da tela Anúncios cabe em 250 KB (gzip).
 */
import { ApprovalPage, type ApprovalCard } from '@homefy/contracts';
import { AdTestPlan } from '@homefy/contracts/agents';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import {
  adAccounts,
  adEntities,
  clearAdLimits,
  enqueueAdsIngest,
  latestRun,
  ledgerHead,
  ledgerSince,
  metricsOfEntity,
  proposalsOf,
  seedAdReadyProduct,
  setAdLimits,
  shadowProposals,
  withAdminDb,
} from '../stack/db';
import { FAKE_META_ACCOUNT } from '../stack/env';
import { startExecutor, stopExecutor } from '../stack/executor';
import { metaState, resetMeta, seedMetaEntity, seedMetaMetric } from '../stack/fake-meta';
import {
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
} from './support';

const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
/** Do pedido ao cartão: o A7 (modo falso) e o motor, pelo orquestrador (consulta a cada ~2 s). */
const PLAN_BUDGET_MS = 120_000;
/** Da aprovação ao último anúncio na Meta falsa: o executor e a varredura dele. */
const EXECUTE_BUDGET_MS = 90_000;
/** Do pedido de ingestão às métricas gravadas. */
const INGEST_BUDGET_MS = 60_000;

const ECONOMICS = {
  'ads.economics.payment_fee_bps': 290,
  'ads.economics.payment_fee_fixed_cents': 30,
  'ads.economics.returns_allowance_bps': 300,
  'ads.economics.taxes_bps': 0,
};
const CAPS = {
  'ads.target_cpa_ratio_bps': 7000,
  'ads.max_test_budget_per_concept_cents': 5000,
  'ads.test_window_days': 3,
  'ads.min_daily_budget_per_adset_cents': 1000,
  'ads.daily_spend_cap_cents': 4000,
  'ads.test_budget_breakeven_multiple': 3,
};

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let ledgerBefore = 0;
let productId = '';
let card: ApprovalCard;
let adsetId = '';

/** Quantas execuções de anúncios (`PLB-ADS-001`) o produto teve: a de venda, já concluída, vem da semente. */
const adsRunsOf = (id: string): Promise<number> =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM workflow_runs WHERE playbook_id = 'PLB-ADS-001' AND subject_id = $1`,
      [id],
    );
    return Number(rows[0]?.n ?? 0);
  });

/** Dias atrás, `AAAA-MM-DD` em UTC: a Meta falsa devolve a linha na janela que a ingestão lê (7 dias). */
const daysAgo = (n: number): string =>
  new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

async function waitForOpenCard(actionType: string): Promise<ApprovalCard> {
  let found: ApprovalCard | undefined;
  await expect
    .poll(
      async () => {
        const response = await page.request.get('/api/approvals?status=open&limit=100');
        expect(response.status()).toBe(200);
        found = ApprovalPage.parse(await response.json()).items.find(
          (c) => c.product?.id === productId && c.actionType === actionType,
        );
        if (found) return true;
        const run = await latestRun(productId);
        if (run?.state === 'blocked' || run?.state === 'failed') {
          throw new Error(
            `a execução parou (${run.state}, ${run.blockReason}): ${run.blockMessage}`,
          );
        }
        return false;
      },
      { timeout: PLAN_BUDGET_MS, intervals: [1_000], message: `o cartão ${actionType} não abriu` },
    )
    .toBe(true);
  return found as ApprovalCard;
}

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
  await resetMeta();
  await clearAdLimits();
  ledgerBefore = await ledgerHead();
});

test.afterAll(async () => {
  await stopExecutor().catch(() => undefined);
  await clearAdLimits();
  await resetMeta();
  await context.close();
});

test('a tela Anúncios existe na navegação e, sem anúncio nenhum, diz que não há o que mostrar', async () => {
  await page.goto('/anuncios');
  await expect(page.getByRole('heading', { name: 'Anúncios', level: 1 })).toBeVisible();
  await expect(page.getByTestId('ads-no-products')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Anúncios' }).first()).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByTestId('concordance-empty')).toBeVisible();
});

test('sem as taxas e os tetos do dono o pedido do plano é recusado em português, sem execução nem evento (INV-011)', async () => {
  ({ productId } = await seedAdReadyProduct('Escorredor de silicone M6'));
  await page.goto(`/anuncios/${productId}`);
  await expect(page.getByTestId('ads-plan-request')).toBeVisible();
  await page.getByTestId('ads-plan-submit').click();
  const error = page.getByTestId('ads-plan-error');
  await expect(error).toBeVisible();
  await expect(error).toContainText('ads.economics.payment_fee_bps');
  expect(await ledgerSince(ledgerBefore, 'ads.plan.requested')).toEqual([]);
  expect(await adsRunsOf(productId)).toBe(0);
});

test('com os parâmetros do dono o A7 monta o plano dentro do envelope e o cartão do rascunho PAUSADO abre; a Meta não recebeu nada', async () => {
  await setAdLimits({ ...ECONOMICS, ...CAPS });
  // A conta de anúncios só existe no Alfred depois da primeira passada de ingestão (o agendador faz oito por dia; aqui pedimos uma).
  await enqueueAdsIngest();
  await expect
    .poll(async () => (await adAccounts()).map((a) => [a.externalId, a.currency, a.ingestible]), {
      timeout: INGEST_BUDGET_MS,
      intervals: [1_000],
      message: 'a ingestão não espelhou a conta',
    })
    .toEqual([[FAKE_META_ACCOUNT, 'USD', true]]);
  await page.goto(`/anuncios/${productId}`);
  await page.getByTestId('ads-plan-note').fill('teste e2e do M6');
  await page.getByTestId('ads-plan-submit').click();
  await expect(page.getByTestId('ads-plan-sent')).toBeVisible();

  card = await waitForOpenCard('ads.create_paused');
  // O pedido está no Ledger, como o dono (operator), com a nota como dado.
  const requested = await ledgerSince(ledgerBefore, 'ads.plan.requested');
  expect(requested).toHaveLength(1);
  expect(requested[0]?.actor).toBe('operator');

  // O plano que o A7 escreveu: tudo PAUSADO, dentro do envelope do E2 (alvo 70% do equilíbrio de US$ 18,43; US$ 16,00 por conjunto).
  const plan = await withAdminDb(async (db) => {
    const { rows } = await db.query<{ content: unknown }>(
      `SELECT content FROM artifacts WHERE product_id = $1 AND kind = 'ad_plan' ORDER BY version DESC LIMIT 1`,
      [productId],
    );
    return AdTestPlan.parse(rows[0]?.content);
  });
  expect(plan.campaign_structure.testing.status).toBe('PAUSED');
  expect(plan.campaign_structure.scaling.status).toBe('PAUSED');
  expect(plan.envelope.breakeven_cpa_cents).toBe(1843);
  expect(plan.envelope.target_cpa_cents).toBe(1290);
  expect(plan.ad_sets).toHaveLength(2);
  for (const set of plan.ad_sets ?? []) {
    expect(set.daily_budget_cents).toBe(1600);
    expect(set.daily_budget_cents * 3).toBeLessThanOrEqual(5000); // diário × janela cabe no máximo por conceito do dono
  }

  // O cartão diz o que vai acontecer e que nada vai ao ar.
  await page.goto(`/decisions/${card.shortCode}`);
  await expect(page.getByTestId('decision-approve')).toBeEnabled();
  await expect(page.getByText('Nada vai ao ar com esta aprovação').first()).toBeVisible();
  const state = await metaState();
  expect(state.entities).toEqual([]);
  expect(state.calls.filter((c) => c.token === 'write')).toEqual([]);
});

test('aprovar faz o executor X2 criar o rascunho: seis entidades na Meta, TODAS pausadas, cada uma com evento no Ledger (INV-006, INV-009)', async () => {
  await startExecutor();
  const head = await ledgerHead();
  await page.goto(`/decisions/${card.shortCode}`);
  await expect(page.getByTestId('decision-approve')).toBeEnabled();
  await page.keyboard.press('a');
  await expect(page.getByTestId('decision-confirm')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('decision-outcome')).toHaveAttribute('data-outcome', 'approved');

  await expect
    .poll(async () => (await adEntities()).length, {
      timeout: EXECUTE_BUDGET_MS,
      intervals: [1_000],
      message: 'o X2 não criou o rascunho',
    })
    .toBe(6);

  const meta = await metaState();
  expect(meta.entities).toHaveLength(6);
  // A verdade independente do que o Alfred diz: a PLATAFORMA tem seis entidades, nenhuma ativa.
  expect(meta.entities.every((e) => e.status === 'PAUSED')).toBe(true);
  expect(meta.entities.filter((e) => e.level === 'campaign')).toHaveLength(2);
  expect(meta.entities.filter((e) => e.level === 'adset')).toHaveLength(2);
  expect(meta.entities.filter((e) => e.level === 'ad')).toHaveLength(2);
  // Só o token de ESCRITA escreveu, e só o executor o tem (INV-001).
  expect(meta.calls.filter((c) => c.token === 'read' && /^(create|update)_/.test(c.tool))).toEqual(
    [],
  );

  const mirror = await adEntities();
  expect(mirror.every((e) => e.status === 'paused' && e.productId === productId)).toBe(true);

  const events = await ledgerSince(head);
  const created = events.filter((e) => e.type === 'ad.created_paused');
  expect(created).toHaveLength(6);
  expect(created.every((e) => e.actor === 'executor:X2')).toBe(true);
  expect(events.some((e) => e.type === 'ad.activated')).toBe(false);
  expect(events.filter((e) => e.type === 'page.published')).toEqual([]);
  expect(
    (await proposalsOf(productId)).find((p) => p.actionType === 'ads.create_paused')?.status,
  ).toBe('executed');

  // A tela do produto mostra a árvore, tudo pausado.
  await page.goto(`/anuncios/${productId}`);
  await expect(page.getByTestId('ads-tree')).toBeVisible();
  const statuses = await page
    .getByTestId('ads-tree')
    .locator('[data-status]')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-status')));
  expect(statuses).toHaveLength(6);
  expect(statuses.every((s) => s === 'paused')).toBe(true);
  adsetId = mirror.find((e) => e.level === 'adset')?.externalId as string;
});

test('a ingestão traz os números do dia: a tela bate com o banco e mostra a defasagem; dado velho é marcado e a escala fica parada (INV-011)', async () => {
  await seedMetaMetric({
    entityId: adsetId,
    date: daysAgo(2), // um dia FECHADO em qualquer fuso: o E1 só conta dias fechados
    spend: '27.65',
    impressions: 41_200,
    clicks: 480,
    addToCart: 31,
    checkout: 12,
    purchases: 0,
    purchaseValue: '0.00',
    frequency: '1.42',
  });
  await enqueueAdsIngest();
  await expect
    .poll(async () => (await metricsOfEntity(adsetId)).spendCents, {
      timeout: INGEST_BUDGET_MS,
      intervals: [1_000],
      message: 'a ingestão não gravou as métricas',
    })
    .toBe(2765);

  await page.goto('/anuncios');
  const row = page.getByTestId(`ads-product-${productId}`);
  await expect(row).toBeVisible();
  await expect(row.getByTestId('metric-spend')).toHaveText('US$ 27,65');
  await expect(row.getByTestId('metric-purchases')).toHaveText('0');
  await expect(row.getByTestId('metric-cpa')).toHaveText('sem compras');
  await expect(row.getByTestId('ads-cpa-verdict')).toContainText('Equilíbrio US$ 18,43');
  const account = page.getByTestId('ads-accounts').locator('li').first();
  await expect(account).toHaveAttribute('data-stale', 'no');
  await expect(account.getByTestId('account-age')).toContainText(
    /Lida (agora há pouco|há \d+ min)/,
  );

  // Cinco horas sem coleta: o dado passou do prazo (240 min), a tela avisa e o E1 não propõe escala.
  await withAdminDb(async (db) => {
    await db.query(`UPDATE ad_accounts SET last_metrics_at = now() - interval '5 hours'`);
  });
  await page.reload();
  const old = page.getByTestId('ads-accounts').locator('li').first();
  await expect(old).toHaveAttribute('data-stale', 'yes');
  await expect(old.getByTestId('account-stale')).toContainText('sem escala');
  await expect(old.getByTestId('account-age')).toContainText('há 5 h');
  // Uma coleta nova devolve o dado ao prazo.
  await enqueueAdsIngest();
  await expect
    .poll(
      async () => {
        const response = await page.request.get('/api/ads/overview');
        expect(response.status()).toBe(200);
        return ((await response.json()) as { accounts: { stale: boolean }[] }).accounts[0]?.stale;
      },
      {
        timeout: INGEST_BUDGET_MS,
        intervals: [1_000],
        message: 'a coleta nova não renovou o dado',
      },
    )
    .toBe(false);
  await page.reload();
  await expect(page.getByTestId('ads-accounts').locator('li').first()).toHaveAttribute(
    'data-stale',
    'no',
  );
});

test('sem os limiares do dono as regras de corte NÃO rodam e o relatório diz qual número falta (D-18, INV-011)', async () => {
  // O dono ativa o conjunto lá na Meta (fora do Alfred): o próximo espelho o vê ativo e o E1 passa a avaliá-lo.
  const meta = await metaState();
  const adset = meta.entities.find((e) => e.id === adsetId);
  expect(adset).toBeDefined();
  const { id, accountId, level, parentId, name, dailyBudget } = adset as NonNullable<typeof adset>;
  await seedMetaEntity({ id, accountId, level, parentId, name, dailyBudget, status: 'ACTIVE' });
  const writesBefore = (await metaState()).calls.filter((c) => c.token === 'write').length;
  await enqueueAdsIngest();
  await expect
    .poll(async () => (await adEntities()).find((e) => e.externalId === adsetId)?.status, {
      timeout: INGEST_BUDGET_MS,
      intervals: [1_000],
    })
    .toBe('active');

  await page.goto('/anuncios');
  const inactive = page.getByTestId('concordance-inactive');
  await expect(inactive).toBeVisible();
  await expect(inactive).toContainText('ads.rule.kill_no_purchase_bps');
  // Mesmo gastando sem comprar, sem o limiar a regra não dispara: nada em sombra, nada na Meta.
  expect(await shadowProposals()).toEqual([]);
  expect((await metaState()).calls.filter((c) => c.token === 'write').length).toBe(writesBefore);
});

test('com o limiar do dono o E1 registra o que FARIA (pausar), o dono concorda e a Meta NÃO recebe nenhuma escrita: em sombra o Alfred nunca age sozinho', async () => {
  const head = await ledgerHead();
  const writesBefore = (await metaState()).calls.filter((c) => c.token === 'write').length;
  await setAdLimits({ 'ads.rule.kill_no_purchase_bps': 10_000 }); // US$ 18,43 sem compra
  await enqueueAdsIngest();
  await expect
    .poll(async () => (await shadowProposals()).length, {
      timeout: INGEST_BUDGET_MS,
      intervals: [1_000],
      message: 'o E1 não registrou o que faria',
    })
    .toBe(1);
  const [shadow] = await shadowProposals();
  expect(shadow).toMatchObject({ rule: 'kill.no_purchase', action: 'pause', answer: null });

  await page.goto('/anuncios');
  const cardEl = page.getByTestId(`shadow-${shadow?.id}`);
  await expect(cardEl).toBeVisible();
  await expect(cardEl.getByTestId('shadow-summary')).toContainText('Pausaria o conjunto');
  await expect(cardEl).toContainText('nada é executado');
  await expectAccessible(page, 'tela Anúncios com o registro de sombra');

  await cardEl.getByTestId('shadow-agree').click();
  // Respondido, o registro sai da fila "o que o Alfred faria" e entra na concordância; no detalhe do produto ele fica, com a resposta.
  await expect(cardEl).toHaveCount(0);
  expect((await shadowProposals())[0]?.answer).toBe('agree');
  await expect(page.getByTestId('concordance-total')).toContainText('100%');
  await expect(page.getByTestId('rule-kill.no_purchase')).toContainText('1 concordo');
  await page.goto(`/anuncios/${productId}`);
  await expect(page.getByTestId(`shadow-${shadow?.id}`).getByTestId('shadow-final')).toContainText(
    'Você respondeu: concordo',
  );

  // Concordar só REGISTRA: nenhuma proposta de pausa, nenhuma ação, nenhuma escrita na Meta, e o conjunto continua como o dono deixou.
  const events = await ledgerSince(head);
  expect(events.filter((e) => e.type === 'ads.shadow.proposed')).toHaveLength(1);
  expect(events.filter((e) => e.type === 'ads.shadow.answered')).toHaveLength(1);
  expect(events.filter((e) => e.type === 'ads.shadow.proposed')[0]?.actor).toBe('system');
  expect(events.filter((e) => e.type.startsWith('action.') || e.type === 'ad.paused')).toEqual([]);
  expect((await proposalsOf(productId)).some((p) => p.actionType === 'ads.pause')).toBe(false);
  const after = await metaState();
  expect(after.calls.filter((c) => c.token === 'write').length).toBe(writesBefore);
  expect(after.entities.find((e) => e.id === adsetId)?.status).toBe('ACTIVE');
});

test('as telas de anúncios são acessíveis nos dois temas e a primeira carga cabe em 250 KB (INV-023)', async () => {
  await page.goto('/anuncios');
  await expect(page.getByTestId(`ads-product-${productId}`)).toBeVisible();
  await expectAccessible(page, 'tela Anúncios');
  await page.goto(`/anuncios/${productId}`);
  await expect(page.getByTestId('ads-tree')).toBeVisible();
  await expectAccessible(page, 'detalhe do produto nos anúncios');
  const bytes = await firstLoadScriptBytes(context, '/anuncios', async (p) => {
    await expect(p.getByRole('heading', { name: 'Anúncios', level: 1 })).toBeVisible();
    await expect(p.getByTestId(`ads-product-${productId}`)).toBeVisible();
  });
  expect(bytes, `JS da primeira carga: ${Math.round(bytes / 1024)} KB`).toBeLessThanOrEqual(
    FIRST_LOAD_BUDGET_BYTES,
  );
});

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', () => {
  expect(problems).toEqual([]);
});
