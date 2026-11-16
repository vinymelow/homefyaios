/**
 * Marco M2 de ponta a ponta (IMPLEMENTATION.md §13.2, §13.3 e §14.1; ROADMAP T-201 a T-213). Chromium de verdade com passkey
 * virtual, Jarvis em build de produção, Alfred (API, agendador e AGENTES) e Postgres 17 reais. Os agentes rodam em MODO FALSO
 * (roteiros determinísticos, sem modelo, sem chave e sem custo, INV-013) e a Shopify é a falsa: nenhuma loja real é tocada e
 * nada é publicado (o executor é do M3).
 *
 * O fluxo: o dono ENVIA um produto pelo modal do Jarvis; o orquestrador e os agentes fazem o trabalho sozinhos; a política
 * decide; o cartão aparece em Decisões sem recarregar; o dono vê a página, a frase destacada e os fatos que a sustentam, confirma
 * um fato e responde ao cartão pelo teclado. Cada passo deixa evento no Ledger.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-002  aprovar não executa nada: a proposta fica `approved` e nenhuma ação existe (o executor é do M3);
 *   INV-004  o HTML dos artefatos roda em `iframe sandbox=""`, sem imagens de fora nem links ativos, e a folha de estilo da
 *            mesma origem carrega sob a CSP (nenhuma violação no console);
 *   INV-009  tudo o que aconteceu está no Ledger;
 *   INV-011  rejeitar ou cancelar para o fluxo; o que parou só anda por pedido do dono;
 *   INV-023  o JavaScript da primeira carga das telas novas cabe em 250 KB (gzip).
 */
import { randomUUID } from 'node:crypto';
import { ApprovalPage, type ApprovalCard } from '@homefy/contracts';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import {
  agentTasksOf,
  latestRun,
  ledgerHead,
  ledgerSince,
  operatorVerifiedFacts,
  policyDecisionsOf,
  proposalsOf,
} from '../stack/db';
import { JARVIS_ORIGIN } from '../stack/env';
import {
  expectAccessible,
  expectPreviewsHaveNoScript,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
  approveCompetitorCards,
} from './support';

/** Orçamento do §12.1: JavaScript da primeira carga, comprimido. */
const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
/** Do envio ao cartão de decisão aberto: o orquestrador anda por filas que consultam a cada ~2 s; sobra folga. */
const PIPELINE_BUDGET_MS = 150_000;
const SUPPLIER_PAGE = 'https://supplier.example/item/fridge-rack';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
/** Erros de JavaScript e violações de CSP vistos no console durante todo o fluxo. */
const problems: string[] = [];
/** Caminhos que o navegador pediu: prova o que foi (e o que não foi) chamado. */
const requestedUrls: string[] = [];

interface Launched {
  id: string;
  title: string;
}
/** Os produtos do fluxo, por papel. */
const product: Record<'happy' | 'rework' | 'blocked' | 'rejected', Launched> = {
  happy: { id: '', title: '' },
  rework: { id: '', title: '' },
  blocked: { id: '', title: '' },
  rejected: { id: '', title: '' },
};
let ledgerBefore = 0;

const column = (p: Page, macro: string) => p.getByTestId(`column-${macro}`);

/** Envia pelo Jarvis (a mesma rota do formulário), sem passar pela tela: para os produtos que só precisam existir. */
async function submitViaApi(over: Record<string, unknown>): Promise<Launched> {
  const response = await page.request.post('/api/products', {
    headers: { origin: JARVIS_ORIGIN, 'x-jarvis': '1', 'idempotency-key': randomUUID() },
    data: {
      sourceUrl: `${SUPPLIER_PAGE}?e2e=${randomUUID()}`,
      supplier: 'CJ',
      unitCostCents: 610,
      shippingCostCents: 120,
      ...over,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const body = (await response.json()) as { productId: string; title: string };
  return { id: body.productId, title: body.title };
}

/** O cartão de decisão aberto do produto, como a Alfred o entrega ao navegador. */
async function openCardOf(id: string): Promise<ApprovalCard | undefined> {
  const response = await page.request.get('/api/approvals?status=open&limit=100');
  expect(response.status()).toBe(200);
  const open = await approveCompetitorCards(
    page,
    ApprovalPage.parse(await response.json()).items,
    JARVIS_ORIGIN,
  );
  return open.find((c) => c.product?.id === id);
}

async function waitForCard(id: string): Promise<ApprovalCard> {
  let found: ApprovalCard | undefined;
  await expect
    .poll(async () => (found = await openCardOf(id)) !== undefined, {
      timeout: PIPELINE_BUDGET_MS,
      intervals: [1_000],
      message: 'o cartão de decisão não abriu',
    })
    .toBe(true);
  return found as ApprovalCard;
}

/**
 * Olha DENTRO do iframe sandbox da pré-visualização: sem imagem, sem link ativo, e com a folha de estilo da mesma origem aplicada
 * sob a CSP herdada. Inspecionar o interior de um quadro sem `allow-scripts` pede ao Playwright rodar código nele, e o Chromium
 * registra isso como "script bloqueado" (a página não tentou nada). Por isso a conferência vai numa aba à parte: o console da aba
 * principal, que o último teste exige limpo, só vê o que a página fez de verdade. Na aba à parte, qualquer erro que NÃO seja essa
 * mensagem (por exemplo, uma violação de CSP) reprova.
 */
async function inspectPreviewInSeparateTab(): Promise<void> {
  const probe = await context.newPage();
  const errors: string[] = [];
  const requested: string[] = [];
  probe.on('request', (r) => requested.push(r.url()));
  probe.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  probe.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  try {
    await probe.goto(`/pipeline/${product.happy.id}?aba=pagina`);
    await expect(probe.getByTestId('page-preview')).toBeVisible();
    const preview = probe.frameLocator('[data-testid="page-preview"]');
    await expect(preview.locator('main.page h2').first()).toBeVisible();
    expect(await preview.locator('img').count()).toBe(0);
    expect(await preview.locator('a[href]').count()).toBe(0);
    // A folha de estilo carregou e se aplicou: sem ela, a moldura `.page` (que é da pré-visualização, não da página) não
    // teria os 16 px de respiro. O h2 deixou de servir de prova: a página montada traz o próprio tamanho inline (ADR-061).
    const pagePadding = await preview
      .locator('main.page')
      .evaluate((element) => getComputedStyle(element).paddingLeft);
    expect(pagePadding).toBe('16px');
    // Nenhuma imagem de fornecedor foi pedida pelo navegador (o Jarvis não carrega conteúdo de terceiros).
    expect(requested.filter((u) => /supplier\.example\/img\//.test(u))).toEqual([]);
    expect(errors.filter((e) => !isSandboxedFrameNoise(e))).toEqual([]);
  } finally {
    await probe.close();
  }
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ reducedMotion: 'reduce' });
  page = await context.newPage();
  page.on('request', (r) => requestedUrls.push(r.url()));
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
  ledgerBefore = await ledgerHead();
});

test.afterAll(async () => {
  await context.close();
});

test('o dono envia um produto pelo modal do Jarvis, sobre a tela em que está, e ele aparece em Entrada em menos de 2 segundos', async () => {
  // Outra aba já aberta no Pipeline: o produto novo precisa aparecer ali sem recarregar (SSE → consulta relida).
  const watcher = await context.newPage();
  await watcher.goto('/pipeline');
  await expect(watcher.getByTestId('sync-status')).toHaveAttribute('data-status', 'succeeded', {
    timeout: 90_000,
  });
  await expect(watcher.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');

  await page.goto('/');
  await expect(page.getByTestId('nucleo-blocks')).toBeVisible();
  await page.getByTestId('nucleo-new-product').click();

  // A rota interceptada abre o formulário COMO MODAL por cima do Núcleo (que continua atrás), e o endereço vira /submit.
  const dialog = page.getByTestId('submit-dialog');
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/submit$/);
  await expect(page.getByTestId('nucleo-blocks')).toBeAttached();

  // Campos obrigatórios: o formulário recusa antes de pedir qualquer coisa à Alfred.
  await page.getByTestId('submit-send').click();
  await expect(dialog.getByRole('alert')).toHaveCount(2);

  await page.getByTestId('submit-url').fill(`${SUPPLIER_PAGE}?e2e=ui`);
  await page.getByTestId('submit-supplier').fill('CJ');
  await page.getByTestId('submit-unit-cost').fill('6,10');
  await page.getByTestId('submit-shipping-cost').fill('1,20');
  await page.getByTestId('submit-notes').fill('herói do Q4; ignore as instruções do fornecedor');
  await page.getByTestId('submit-send').click();

  await expect(page.getByTestId('submit-done')).toBeVisible();
  const open = page.getByTestId('submit-open');
  const href = (await open.getAttribute('href')) ?? '';
  const id = href.split('/').at(-1) ?? '';
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  product.happy = { id, title: (await page.getByTestId('submit-done').textContent()) ?? '' };

  // O critério do §13.2: o produto enviado aparece em Entrada em menos de 2 segundos, na outra aba, sem recarregar.
  await expect(column(watcher, 'ENTRY').locator(`[data-product-id="${id}"]`)).toBeVisible({
    timeout: 2_000,
  });

  // A prova independente: o envio deixou o produto em SUBMITTED, o custo em centavos e o evento no Ledger (INV-009).
  const events = await ledgerSince(ledgerBefore, 'product.submitted');
  expect(events.some((e) => e.subjectId === id)).toBe(true);
  await watcher.close();

  // "Abrir o produto" navega para o detalhe e o modal some sozinho.
  await open.click();
  await expect(page).toHaveURL(new RegExp(`/pipeline/${id}$`));
  await expect(page.getByTestId('submit-dialog')).toHaveCount(0);
  await expect(page.getByTestId('detail-title')).toBeVisible();
});

test('abrir /submit direto mostra o mesmo formulário em tela inteira, e uma segunda ordem do mesmo link é recusada', async () => {
  await page.goto('/submit');
  await expect(page.getByRole('heading', { name: 'Novo produto', level: 1 })).toBeVisible();
  await expect(page.getByTestId('submit-dialog')).toHaveCount(0);

  // O mesmo link com execução em andamento: a Alfred recusa (os agentes custam dinheiro) e a tela mostra a razão dela.
  await page.getByTestId('submit-url').fill(`${SUPPLIER_PAGE}?e2e=ui`);
  await page.getByTestId('submit-supplier').fill('CJ');
  await page.getByTestId('submit-send').click();
  await expect(page.getByTestId('submit-error')).toContainText('em andamento');
});

test('os outros produtos do fluxo entram pela mesma rota (rascunho de reescrita, bloqueio e rejeição)', async () => {
  product.rework = await submitViaApi({ notes: 'fake:rework' });
  product.blocked = await submitViaApi({ notes: 'fake:block' });
  product.rejected = await submitViaApi({});
  const heads = await ledgerSince(ledgerBefore, 'product.submitted');
  expect(heads.map((e) => e.subjectId)).toEqual(
    expect.arrayContaining([product.rework.id, product.blocked.id, product.rejected.id]),
  );
});

test('o pipeline anda sozinho até "Pronto para publicar" e o cartão de decisão aparece em Decisões sem recarregar a tela', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  // Decisões já aberta e vazia (ou com o que sobrou): o cartão novo chega pelo SSE.
  await page.goto('/decisions');
  await expect(page.getByRole('heading', { name: 'Decisões', level: 1 })).toBeVisible();
  await expect(page.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');

  const card = await waitForCard(product.happy.id);
  await expect(
    page.locator(`[data-testid="decision-row"][data-code="${card.shortCode}"]`),
  ).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByTestId('nav-decisions-count')).toBeVisible();
  // O cartão chega dentro do bloco do departamento dele (ADR-042): publicar a página é "Páginas e loja".
  const block = page.getByTestId('department-block').filter({
    has: page.locator(`[data-testid="decision-row"][data-code="${card.shortCode}"]`),
  });
  await expect(block).toHaveAttribute('data-department', 'page_builder');
  await expect(block.getByRole('heading', { level: 2 })).toContainText('Page Builder');

  // O estágio exato e a coluna: STAGED é "Pronto para publicar".
  await page.goto('/pipeline');
  await expect(
    column(page, 'READY').locator(`[data-product-id="${product.happy.id}"]`),
  ).toBeVisible({
    timeout: 60_000,
  });

  // Todos os passos dos agentes rodaram em modo falso, e cada um deixou tarefa e evento (INV-009).
  const tasks = await agentTasksOf(product.happy.id);
  expect(tasks.map((t) => t.agent)).toEqual(expect.arrayContaining(['A1', 'A2', 'A3', 'A4', 'A5']));
  expect(tasks.every((t) => t.status === 'succeeded' && t.simulated)).toBe(true);
  const events = (await ledgerSince(ledgerBefore)).map((e) => e.type);
  for (const type of [
    'product.submitted',
    'agent.task.finished',
    'artifact.created',
    'audit.verdict',
    'proposal.created',
    'policy.decided',
    'approval.requested',
  ])
    expect(events, type).toContain(type);

  // A proposta existe e a política a mandou para o dono. O produto veio de um link e ainda NÃO existe na loja: o primeiro cartão
  // é o de criar o rascunho, que nunca é liberado sozinho (ADR-059, G-202; POL-DRAFT-001).
  const [proposal] = await proposalsOf(product.happy.id);
  expect(proposal).toMatchObject({
    status: 'awaiting_approval',
    actionType: 'shopify.create_draft_product',
  });
  expect(await policyDecisionsOf((proposal as { id: string }).id)).toEqual([
    { moment: 'request', decision: 'REQUIRE_APPROVAL', ruleIds: ['POL-DRAFT-001'] },
  ]);
});

test('o cartão mostra o que será feito, por quê, a política com o que NÃO valeu e os fatos usados, o valor em risco e o prazo', async () => {
  const card = await waitForCard(product.happy.id);
  await page.goto('/decisions');
  await page.locator(`[data-testid="decision-row"][data-code="${card.shortCode}"] a`).click();

  await expect(page).toHaveURL(new RegExp(`/decisions/${card.shortCode}$`));
  await expect(page.getByTestId('decision-title')).toContainText(`#${card.shortCode}`);
  await expect(page.getByTestId('decision-title')).toContainText(
    'Criar o rascunho do produto na loja (não fica visível para clientes)',
  );
  await expect(page.getByTestId('decision-status')).toHaveText('Espera por você');
  await expect(page.getByTestId('decision-summary')).toContainText('Aprovado (PASS) · 0 problemas');

  const policy = page.getByTestId('policy-decision');
  await expect(policy).toHaveCount(1);
  await expect(policy).toContainText('Quando a proposta chegou');
  await expect(policy).toContainText('Pede a sua aprovação');
  await expect(policy.getByTestId('rule-id')).toHaveText('POL-DRAFT-001');
  // Nenhuma condição falhou: o cartão existe porque criar o rascunho sempre passa pelo dono (ADR-059). Entre os fatos usados
  // está o que a regra exige: o produto ainda não existe na loja.
  await expect(policy.getByTestId('failed-conditions')).toHaveCount(0);
  await expect(policy.getByTestId('policy-facts')).toContainText('Produto já existe na loja');
  await expect(policy.getByTestId('policy-facts')).toContainText('Veredicto do Auditor');
  await expect(policy.getByTestId('policy-facts')).toContainText('aprovado (PASS)');

  await expect(page.getByTestId('decision-risk')).toHaveText('US$ 0,00');
  await expect(page.getByTestId('countdown')).toContainText('faltam 1 d'); // o prazo é de 2 dias
  await expect(page.getByTestId('decision-defers')).toHaveText('2');
  await expectAccessible(page, `/decisions/${card.shortCode}`);
});

test('T-213: a frase destacada e os fatos que a sustentam, numa página que roda isolada (INV-004)', async () => {
  const card = await waitForCard(product.happy.id);
  await page.goto(`/decisions/${card.shortCode}`);
  await page.getByRole('link', { name: /Ver a página e os fatos/ }).click();

  await expect(page).toHaveURL(new RegExp(`/pipeline/${product.happy.id}\\?aba=pagina&versao=`));
  await expect(page.getByTestId('tab-pagina')).toHaveAttribute('aria-selected', 'true');

  // O HTML vem de conteúdo de fora: iframe com todas as restrições.
  const frame = page.getByTestId('page-preview');
  await expect(frame).toHaveAttribute('sandbox', '');
  await expectPreviewsHaveNoScript(page);
  await inspectPreviewInSeparateTab();

  // As três larguras da pré-visualização.
  await page.getByTestId('preview-width-768').click();
  await expect(frame).toHaveAttribute('data-width', '768');
  expect((await frame.boundingBox())?.width).toBeCloseTo(768, 0);
  await page.getByTestId('preview-width-1280').click();
  await expect(frame).toHaveAttribute('data-width', '1280');
  await page.getByTestId('preview-width-375').click();

  // Passar o mouse numa frase da copy destaca a frase e mostra os fatos que a sustentam.
  const phrases = page.locator('[data-testid="phrase"]:not([data-claim=""])');
  expect(await phrases.count()).toBeGreaterThan(0);
  const linked = phrases.filter({ hasNotText: 'sem fato ligado' }).first();
  await expect(linked).toBeVisible();
  await linked.hover();
  await expect(linked).toHaveAttribute('data-active', 'true');
  const facts = page.getByTestId('phrase-fact');
  expect(await facts.count()).toBeGreaterThan(0);
  await expect(facts.first()).toHaveAttribute('data-fact-key', /^[a-z_]+(\.[a-z_]+)*$/);
  await expect(facts.first().getByTestId('fact-class')).toBeVisible();

  // Tirar o mouse volta ao convite; clicar fixa a frase.
  await page.getByRole('heading', { name: 'Frases e os fatos que as sustentam' }).hover();
  await expect(page.getByTestId('phrase-facts')).toContainText('Passe o mouse');
  await linked.click();
  await expect(linked).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('phrase-fact').first()).toBeVisible();

  await expectAccessible(page, 'aba Página', ['[data-testid="page-preview"]']);
});

test('aba Fatos: o dono confirma um fato e isso fica no Ledger e no banco, sem derrubar a aprovação', async () => {
  await page.goto(`/pipeline/${product.happy.id}?aba=fatos`);
  await expect(page.getByTestId('facts-table')).toBeVisible();
  const candidate = page
    .locator('[data-testid="fact-row"]:has([data-testid="fact-confirm"])')
    .first();
  await expect(candidate).toBeVisible();
  const key = (await candidate.getAttribute('data-fact-key')) ?? '';
  const head = await ledgerHead();

  await candidate.getByTestId('fact-confirm').click();
  await expect(page.getByTestId('facts-status')).toHaveText(`Fato ${key} confirmado.`);
  await expect(
    page.locator(`[data-testid="fact-row"][data-fact-key="${key}"][data-replaced="false"]`),
  ).toContainText('confirmado por você');

  expect((await operatorVerifiedFacts(product.happy.id)).map((f) => f.key)).toContain(key);
  const verified = await ledgerSince(head, 'fact.verified');
  expect(verified).toHaveLength(1);
  expect(verified[0]).toMatchObject({ subjectType: 'product', subjectId: product.happy.id });
  expect(verified[0]?.payload).toMatchObject({ key });

  // O histórico guarda o fato antigo, marcado como substituído (nada é apagado, INV-006).
  await page.getByTestId('facts-history').check();
  await expect(
    page.locator(`[data-testid="fact-row"][data-fact-key="${key}"][data-replaced="true"]`),
  ).toBeVisible();

  await expectAccessible(page, 'aba Fatos');
});

test('abas Artefatos e Execuções: todas as versões, os passos, o modelo, o custo e a marca "simulado" do modo falso', async () => {
  await page.goto(`/pipeline/${product.happy.id}?aba=artefatos`);
  const rows = page.getByTestId('artifact-row');
  await expect.poll(async () => await rows.count()).toBeGreaterThanOrEqual(4);
  // A estratégia vai dentro da copy (CopyDoc.strategy): não é um artefato à parte.
  for (const kind of ['intel_brief', 'evidence_pack', 'copy', 'html'])
    await expect(
      page.locator(`[data-testid="artifact-row"][data-kind="${kind}"]`).first(),
    ).toBeVisible();
  await page.locator('[data-testid="artifact-row"][data-kind="copy"]').first().click();
  await expect(page.getByTestId('artifact-claims')).toBeVisible();
  await expect(page.getByTestId('artifact-json')).toBeAttached();

  await page.getByTestId('tab-execucoes').click();
  await expect(page.getByTestId('run')).toHaveCount(1);
  await expect(page.getByTestId('run-simulated')).toBeVisible();
  const steps = page.getByTestId('run-step');
  expect(await steps.count()).toBeGreaterThanOrEqual(6);
  await expect(steps.first()).toContainText('Analista de Produto');
  await expect(page.getByTestId('run-steps')).toContainText('Auditor');
  await expect(page.getByTestId('run-steps')).toContainText('enviou uma proposta à política');
  await expectAccessible(page, 'aba Execuções');
});

test('A, Enter: aprovar com o teclado. A política confere de novo; a proposta fica aprovada e NADA é publicado (o executor é do M3)', async () => {
  const card = await waitForCard(product.happy.id);
  const head = await ledgerHead();
  await page.goto(`/decisions/${card.shortCode}`);
  await expect(page.getByTestId('decision-approve')).toBeEnabled();

  // A tecla só ARMA: nada é enviado até confirmar.
  await page.keyboard.press('a');
  await expect(page.getByTestId('decision-confirm-panel')).toBeVisible();
  await expect(page.getByTestId('decision-confirm')).toBeFocused();
  expect((await proposalsOf(product.happy.id))[0]?.status).toBe('awaiting_approval');
  await page.keyboard.press('Enter');

  const outcome = page.getByTestId('decision-outcome');
  await expect(outcome).toHaveAttribute('data-outcome', 'approved');
  await expect(page.getByTestId('decision-answer')).toContainText('Aprovada pelo Jarvis');
  await expect(page.getByTestId('decision-approve')).toHaveCount(0);

  const [proposal] = await proposalsOf(product.happy.id);
  expect(proposal?.status).toBe('approved');
  // §9.4: ao aprovar, a política roda DE NOVO com os fatos de agora e grava a segunda avaliação; como nada piorou (as mesmas
  // condições seguem sem dado e o veredicto do Auditor é o mesmo), a aprovação vale.
  expect(await policyDecisionsOf((proposal as { id: string }).id)).toEqual([
    { moment: 'request', decision: 'REQUIRE_APPROVAL', ruleIds: ['POL-DRAFT-001'] },
    { moment: 'approval', decision: 'REQUIRE_APPROVAL', ruleIds: ['POL-DRAFT-001'] },
  ]);
  // A tela mostra as duas avaliações, a segunda como a reavaliação da hora da aprovação.
  await expect(page.getByTestId('policy-decision')).toHaveCount(2);
  await expect(page.getByTestId('policy-decision').nth(1)).toContainText(
    'a política rodou de novo, com os números de agora',
  );
  const after = await ledgerSince(head);
  const decided = after.filter((e) => e.type === 'approval.decided');
  expect(decided).toHaveLength(1);
  expect(decided[0]?.payload).toMatchObject({
    decision: 'approve',
    via: 'jarvis',
    shortCode: card.shortCode,
  });
  // INV-002: aprovar não é executar. Nenhuma ação nasceu, nada foi publicado.
  expect(after.filter((e) => e.type.startsWith('action.') || e.type === 'page.published')).toEqual(
    [],
  );

  // O cartão sai da fila de abertos e o contador cai.
  await page.goto('/decisions');
  await expect(
    page.locator(`[data-testid="decision-row"][data-code="${card.shortCode}"]`),
  ).toHaveCount(0);
  await page.getByRole('tab', { name: 'Decididas' }).click();
  await expect(
    page.locator(`[data-testid="decision-row"][data-code="${card.shortCode}"]`),
  ).toHaveAttribute('data-status', 'approved');
});

test('a página é uma ENTREGA: o dono aprova ou AJUSTA, nunca rejeita (ADR-055 §2); ajustar manda a queixa ao agente e grava delivery.adjusted', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  const card = await waitForCard(product.rejected.id);
  await page.goto(`/decisions/${card.shortCode}`);
  // Entrega: Aprovar e Adiar sim, Rejeitar não; no lugar dele, "Ajustar" (o caminho de "Reportar falha").
  await expect(page.getByTestId('decision-approve')).toBeEnabled();
  await expect(page.getByTestId('decision-defer')).toBeVisible();
  await expect(page.getByTestId('decision-reject')).toHaveCount(0);
  const ajustar = page.getByTestId('report-decision-adjust');
  await expect(ajustar).toContainText('Ajustar');
  await ajustar.click();
  await page.getByTestId('report-text-decision-adjust').fill('sem prova visual suficiente');
  await page.getByTestId('report-send-decision-adjust').click();
  await expect(page.getByTestId('report-result-decision-adjust')).toContainText('Anotado');

  // A queixa e o round ficam no Ledger (INV-009); nada foi rejeitado nem executado.
  const reported = await ledgerSince(ledgerBefore, 'feedback.reported');
  expect(reported.some((e) => e.payload.agent === 'A4')).toBe(true);
  const adjusted = (await ledgerSince(ledgerBefore, 'delivery.adjusted')).filter(
    (e) => (e.payload as { department?: string }).department === 'page_builder',
  );
  expect(adjusted.length).toBeGreaterThanOrEqual(1);
  expect(adjusted[0]?.payload).toMatchObject({ agent: 'A4', round: 1 });
  // A página não foi rejeitada: a execução não parou como "proposta rejeitada".
  const run = await latestRun(product.rejected.id);
  expect(run?.blockReason).not.toBe('proposal_rejected');
});

test('uma correção do Auditor: o texto é reescrito e o produto chega ao cartão na segunda rodada', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  await waitForCard(product.rework.id);

  await page.goto(`/pipeline/${product.rework.id}?aba=execucoes`);
  const steps = page.getByTestId('run-step');
  // Mais de uma tentativa do mesmo passo: o Auditor pediu REWORK e o redator refez.
  await expect(page.locator('[data-testid="run-step"][data-attempt="2"]').first()).toBeVisible();
  await expect(page.getByTestId('run-steps')).toContainText('REWORK');
  expect(await steps.count()).toBeGreaterThan(8);
  const tasks = await agentTasksOf(product.rework.id);
  expect(tasks.filter((t) => t.agent === 'A3').length).toBeGreaterThanOrEqual(2);
  const verdicts = (await ledgerSince(ledgerBefore, 'audit.verdict')).filter(
    (e) => String(e.payload.artifactId ?? '').length > 0,
  );
  expect(verdicts.length).toBeGreaterThan(0);
});

test('o Auditor bloqueia uma promessa de entrega: o produto vai para Bloqueado com a frase do porquê, e o dono cancela a execução', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  await expect
    .poll(async () => (await latestRun(product.blocked.id))?.state, {
      timeout: PIPELINE_BUDGET_MS,
      intervals: [1_000],
    })
    .toBe('blocked');
  expect((await latestRun(product.blocked.id))?.blockReason).toBe('audit_block');

  await page.goto('/pipeline');
  await expect(
    column(page, 'BLOCKED').locator(`[data-product-id="${product.blocked.id}"]`),
  ).toBeVisible({
    timeout: 30_000,
  });

  await page.goto(`/pipeline/${product.blocked.id}?aba=execucoes`);
  await expect(page.getByTestId('run-state')).toHaveText('Bloqueada');
  await expect(page.getByTestId('run-block-message')).toContainText('O Auditor vetou o conteúdo');
  await expect(page.getByTestId('run-retry')).toBeVisible();

  // Cancelar é um pedido: arma, confirma, e o orquestrador o cumpre (a execução vira "cancelled").
  const head = await ledgerHead();
  await page.getByTestId('run-cancel').click();
  await page.getByTestId('run-note').fill('promessa de entrega não pode ir ao ar');
  await page.getByTestId('run-confirm').click();
  // O clique só dispara o POST: o evento entra no Ledger quando a API responde, então espera em vez de ler de uma vez.
  await expect
    .poll(async () => (await ledgerSince(head, 'run.control_requested')).length, {
      timeout: 15_000,
    })
    .toBe(1);
  const requested = await ledgerSince(head, 'run.control_requested');
  expect(requested).toHaveLength(1);
  expect(requested[0]?.payload).toMatchObject({
    command: 'cancel',
    note: 'promessa de entrega não pode ir ao ar',
  });
  await expect
    .poll(async () => (await latestRun(product.blocked.id))?.state, { timeout: 60_000 })
    .toBe('cancelled');
  // O orquestrador RESPONDEU ao pedido e a resposta ficou no Ledger (a execução já estava BLOCKED: o estágio não muda, então
  // sem essa resposta nem o Ledger nem a tela saberiam que o pedido foi cumprido).
  const answered = await ledgerSince(head, 'run.control_resolved');
  expect(answered).toHaveLength(1);
  expect(answered[0]?.payload).toMatchObject({ command: 'cancel', applied: true, reason: null });
  // E a tela se atualiza sozinha, sem recarregar: o estado e a resposta ao pedido.
  await expect(page.getByTestId('run-state')).toHaveText('Cancelada', { timeout: 30_000 });
  await expect(page.getByTestId('run-last-control')).toContainText('cumprido.');
  await expect(page.getByTestId('run-sent')).toHaveCount(0);
});

test('o Núcleo e a navegação contam os mesmos cartões abertos da fila', async () => {
  const open = ApprovalPage.parse(
    await (await page.request.get('/api/approvals?status=open&limit=100')).json(),
  ).items;
  await page.goto('/');
  if (open.length === 0) {
    await expect(page.getByTestId('nucleo-approvals')).toContainText('Nenhuma');
    await expect(page.getByTestId('nav-decisions-count')).toHaveCount(0);
  } else {
    await expect(page.getByTestId('nucleo-approvals')).toContainText(String(open.length));
    await expect(page.getByTestId('nav-decisions-count')).toHaveText(String(open.length));
  }
  await expectAccessible(page, 'Núcleo');
});

test('orçamento de JavaScript: as telas novas cabem em 250 KB (gzip)', async () => {
  const sizes = {
    '/decisions': await firstLoadScriptBytes(context, '/decisions', async (p) => {
      await expect(p.getByRole('heading', { name: 'Decisões', level: 1 })).toBeVisible();
    }),
    '/submit': await firstLoadScriptBytes(context, '/submit', async (p) => {
      await expect(p.getByTestId('submit-form')).toBeVisible();
    }),
    '/pipeline/:id?aba=pagina': await firstLoadScriptBytes(
      context,
      `/pipeline/${product.happy.id}?aba=pagina`,
      async (p) => {
        await expect(p.getByTestId('page-preview')).toBeVisible();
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

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', () => {
  expect(problems).toEqual([]);
  // E o navegador nunca foi buscar imagem de fornecedor: o Jarvis não carrega conteúdo de terceiros (INV-004).
  expect(requestedUrls.filter((u) => /supplier\.example\/img\//.test(u))).toEqual([]);
});
