/**
 * Marco M3 de ponta a ponta (IMPLEMENTATION.md §10, §13.2 e §13.3; ROADMAP T-301 a T-306). Chromium de verdade com passkey virtual,
 * Jarvis em build de produção, Alfred (API, agendador, agentes e EXECUTOR), Postgres 17 e a Shopify FALSA DE REDE (ADR-037)
 * reais: o agendador lê dela, o executor lê e escreve nela, e o teste a confere por fora (o registro das requisições). Nenhuma
 * loja de verdade é tocada (INV-013).
 *
 * O fluxo (o T-304 do roteiro, em falso): um LOTE de cinco páginas pendentes do catálogo (um rascunho e quatro ativos) entra no motor
 * por "Reescrever a página", chega ao cartão de decisão, é aprovado; com o executor DESLIGADO nada é escrito; ao ligá-lo, cada página
 * é escrita UMA vez, conferida, e o que o agendador lê é o que o executor escreveu. Depois, três reversões pelo Jarvis (com passkey)
 * devolvem o estado EXATO do snapshot (T-303), e uma página editada na loja depois da publicação NÃO é apagada sem a segunda
 * confirmação (INV-006).
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  só o app de escrita grava na loja; o de leitura (agendador, e a releitura do executor) só lê;
 *   INV-002  aprovar não executa: sem executor, a proposta fica `approved` e a loja não muda;
 *   INV-003  toda escrita tem ação, `rollback` e evento no Ledger (escritas na loja == ações que escreveram);
 *   INV-004  a página de antes (dado da loja) roda em `iframe sandbox=""`;
 *   INV-006  a deriva para a reversão, e o que o dono escreveu não se perde (fica no snapshot da reversão);
 *   INV-009  tudo o que aconteceu está no Ledger, com o executor como autor das ações;
 *   INV-011  parar o executor é seguro: o que está liberado espera e roda ao voltar;
 *   INV-023  o JavaScript da primeira carga da aba nova cabe em 250 KB (gzip).
 */
import { randomUUID } from 'node:crypto';
import { ApprovalPage, type ApprovalCard } from '@homefy/contracts';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import {
  actionCount,
  actionsOf,
  agentTasksOf,
  expireStrongConfirmation,
  latestRun,
  pipelineDiagnostics,
  ledgerHead,
  ledgerSince,
  draftProposalCount,
  mirrorCounts,
  pendingProducts,
  productMirror,
  productTags,
  proposalsOf,
  proposalsWithManyActions,
  snapshotsOf,
  type PendingProduct,
} from '../stack/db';
import { JARVIS_ORIGIN } from '../stack/env';
import { startExecutor, stopExecutor } from '../stack/executor';
import {
  editAsOwner,
  numericIdOf,
  storeProduct,
  storeRequests,
  storeWrites,
  type StoreProduct,
} from '../stack/fake-shopify';
import {
  expectAccessible,
  expectPreviewsHaveNoScript,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
  type VirtualAuthenticator,
  approveCompetitorCards,
} from './support';

const BATCH = 5;
/** Orçamento do §12.1: JavaScript da primeira carga, comprimido. */
const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
/** Do envio ao cartão aberto, para os cinco ao mesmo tempo (o orquestrador anda por filas que consultam a cada ~2 s). */
const PIPELINE_BUDGET_MS = 180_000;
const SUPPLIER_PAGE = 'https://supplier.example/item/fridge-rack';
const OWNER_EDIT = '<p>Texto que o dono escreveu direto no admin da loja.</p>';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
let phone: VirtualAuthenticator;
const problems: string[] = [];
let ledgerBefore = 0;

interface Entry {
  product: PendingProduct;
  /** A loja ANTES de qualquer escrita: a verdade independente do que o sistema guardou. */
  before: StoreProduct;
  card: ApprovalCard | null;
}
let batch: Entry[] = [];
/** O produto cuja tag de exagero está na loja: o Auditor o bloqueia na hora (G-74), e não entra na conta das escritas. */
let hypeProduct: Entry | null = null;
let noHtmlBeforeWrites = 0;
/**
 * Rascunhos de produto criados ao ligar o executor (ADR-059): o produto que um marco anterior enviou por link e o dono aprovou não
 * existia na loja, então a proposta liberada dele é `shopify.create_draft_product`. Não é do lote; rodando este spec sozinho, é 0.
 */
let drafts = 0;
const isDraftCreation = (write: { fields: string[] }): boolean =>
  write.fields.includes('productCreate');

const numericOf = (entry: Entry): number => numericIdOf(entry.product.gid);
const column = (p: Page, macro: string) => p.getByTestId(`column-${macro}`);

const sameApi = (): { headers: Record<string, string> } => ({
  headers: { origin: JARVIS_ORIGIN, 'x-jarvis': '1', 'idempotency-key': randomUUID() },
});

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

async function waitForCard(
  id: string,
  options: { blockedIsFinal?: boolean } = {},
): Promise<ApprovalCard> {
  const { blockedIsFinal = true } = options;
  let found: ApprovalCard | undefined;
  await expect
    .poll(
      async () => {
        found = await openCardOf(id);
        if (found) return true;
        // Uma execução bloqueada nunca vai abrir o cartão: falha logo, dizendo por quê, em vez de esperar o prazo inteiro.
        // (Depois de um pedido de "Repetir", o bloqueio ainda aparece por alguns instantes: aí ele não é o fim.)
        const run = await latestRun(id);
        if ((blockedIsFinal && run?.state === 'blocked') || run?.state === 'failed') {
          const verdicts = (await ledgerSince(ledgerBefore, 'audit.verdict')).map((e) =>
            JSON.stringify(e.payload),
          );
          throw new Error(
            `a execução do produto ${id} parou (${run.state}, ${run.blockReason}): ${run.blockMessage}. Vereditos do Auditor: ${verdicts.join(' ')}`,
          );
        }
        return false;
      },
      {
        timeout: PIPELINE_BUDGET_MS,
        intervals: [1_000],
        message: `o cartão de decisão do produto ${id} não abriu`,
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

/** Espera a ação do produto terminar assim, e devolve a lista de "tipo:estado". */
async function actionStates(productId: string): Promise<string[]> {
  return (await actionsOf(productId)).map(
    (a) => `${a.actionType.replace('shopify.', '')}:${a.status}`,
  );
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
  phone = await registerNewDevice(context, page, bootstrapCode);
  // O catálogo importado pelo agendador (a carga inicial roda ao subir) é o que o lote publica.
  await expect
    .poll(async () => (await mirrorCounts()).total, { timeout: 90_000, intervals: [500] })
    .toBeGreaterThanOrEqual(68);
  ledgerBefore = await ledgerHead();
});

test.afterAll(async () => {
  await stopExecutor();
  await context.close();
});

test('o lote: cinco páginas pendentes entram pelo botão "Reescrever a página" e chegam ao cartão de decisão', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 90_000);
  const pending = await pendingProducts(BATCH);
  expect(pending).toHaveLength(BATCH);
  // O lote exercita as duas ações do X1: o rascunho (`update_description`) e os ativos (`publish_page`).
  expect(pending.filter((p) => p.status === 'DRAFT')).toHaveLength(1);
  batch = await Promise.all(
    pending.map(async (product) => ({
      product,
      before: await storeProduct(numericIdOf(product.gid)),
      card: null,
    })),
  );
  // A loja ANTES: ninguém tem página. É o estado que cada reversão tem de devolver.
  for (const entry of batch) expect(entry.before.descriptionHtml).toBe('');
  noHtmlBeforeWrites = (await mirrorCounts()).noHtml;

  // A primeira, pela TELA: o botão aparece no produto que já está na loja, o modal vem preenchido e sem o campo de nome.
  const first = batch[0] as Entry;
  await page.goto(`/pipeline/${first.product.id}`);
  await expect(page.getByTestId('detail-title')).toHaveText(first.product.title);
  await page.getByTestId('rewrite-open').click();
  const dialog = page.getByTestId('rewrite-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('rewrite-product')).toHaveText(first.product.title);
  await expect(dialog.getByTestId('submit-title')).toHaveCount(0); // o nome continua o da loja
  await expect(dialog.getByTestId('submit-market')).toHaveValue('US');
  await dialog.getByTestId('submit-send').click(); // sem link nem fornecedor: recusa antes de pedir
  await expect(dialog.getByRole('alert')).toHaveCount(2);
  await dialog.getByTestId('submit-url').fill(`${SUPPLIER_PAGE}?e2e=${randomUUID()}`);
  await dialog.getByTestId('submit-supplier').fill('CJ');
  await dialog.getByTestId('submit-unit-cost').fill('6,10');
  await dialog.getByTestId('submit-shipping-cost').fill('1,20');
  await dialog.getByTestId('submit-send').click();
  await expect(dialog.getByTestId('submit-done')).toContainText(first.product.title);
  await dialog.getByTestId('rewrite-close').click();
  await expect(page.getByTestId('rewrite-dialog')).toHaveCount(0);
  // Com a execução em andamento o botão some (o produto saiu da fila de entrada) ou a Alfred recusa o segundo pedido.
  const again = await page.request.post(`/api/products/${first.product.id}/rewrite`, {
    ...sameApi(),
    data: { sourceUrl: `${SUPPLIER_PAGE}?e2e=${randomUUID()}`, supplier: 'CJ' },
  });
  expect(again.status()).toBe(409);

  // As outras quatro, pela mesma rota.
  for (const { product } of batch.slice(1)) {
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
  // Junto do lote, um produto cuja tag de exagero ("bestseller") já está na loja: o pipeline não escreve tags, então o Auditor o
  // bloqueia na hora em vez de girar rodadas de reescrita que não resolvem (o teste seguinte confere).
  const [hype] = await pendingProducts(1, { hype: true });
  expect(hype, 'a fixture tem produtos pendentes com a tag de exagero').toBeDefined();
  const hypeEntry: Entry = {
    product: hype as PendingProduct,
    before: await storeProduct(numericIdOf((hype as PendingProduct).gid)),
    card: null,
  };
  const hypeResponse = await page.request.post(`/api/products/${hypeEntry.product.id}/rewrite`, {
    ...sameApi(),
    data: { sourceUrl: `${SUPPLIER_PAGE}?e2e=${randomUUID()}`, supplier: 'CJ', unitCostCents: 610 },
  });
  expect(hypeResponse.status(), await hypeResponse.text()).toBe(202);
  hypeProduct = hypeEntry;

  const submitted = await ledgerSince(ledgerBefore, 'product.submitted');
  expect(submitted.map((e) => e.subjectId)).toEqual(
    expect.arrayContaining([...batch.map((entry) => entry.product.id), hypeEntry.product.id]),
  );

  // O motor trabalha sozinho e os cinco cartões abrem.
  const cards = await Promise.all(batch.map((entry) => waitForCard(entry.product.id)));
  batch.forEach((entry, index) => {
    entry.card = cards[index] as ApprovalCard;
    // G-69: o orquestrador escolhe a ação pelo estado da loja.
    expect(entry.card.actionType).toBe(
      entry.product.status === 'DRAFT' ? 'shopify.update_description' : 'shopify.publish_page',
    );
  });
  for (const entry of batch) expect(await productStage(entry)).toBe('STAGED');
});

test('um produto cuja tag de exagero está na loja PARA na hora, com a frase do que corrigir; depois de corrigida na loja, repetir leva ao cartão (G-74)', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 60_000);
  const entry = hypeProduct as Entry;

  // O Auditor veta a tag no primeiro veredicto: nenhuma rodada de reescrita, nenhuma proposta, nada na loja.
  await expect
    .poll(async () => (await latestRun(entry.product.id))?.state, {
      timeout: PIPELINE_BUDGET_MS,
      intervals: [1_000],
    })
    .toBe('blocked');
  const run = await latestRun(entry.product.id);
  expect(run?.blockReason).toBe('audit_block');
  expect(run?.blockMessage).toContain('O Auditor vetou o conteúdo (BLOCK).');
  expect(run?.blockMessage).toContain('tags[');
  expect(run?.blockMessage).toContain('bestseller');
  expect(run?.blockMessage).toContain('corrija-o na Shopify');
  expect((await agentTasksOf(entry.product.id)).map((t) => t.agent)).toEqual([
    'A1',
    'A2', // a lista dos concorrentes (D-20)
    'A2', // a extração, depois do sim do dono
    'A3',
    'A4',
    'A5',
  ]);
  expect(await proposalsOf(entry.product.id)).toEqual([]);
  expect(await productStage(entry)).toBe('BLOCKED');

  // O Jarvis diz onde está o problema e quem o conserta, na coluna Bloqueado.
  await page.goto('/pipeline');
  await expect(
    column(page, 'BLOCKED').locator(`[data-product-id="${entry.product.id}"]`),
  ).toBeVisible({ timeout: 30_000 });
  await page.goto(`/pipeline/${entry.product.id}?aba=execucoes`);
  await expect(page.getByTestId('run-state')).toHaveText('Bloqueada');
  await expect(page.getByTestId('run-block-message')).toContainText('bestseller');
  await expect(page.getByTestId('run-block-message')).toContainText('corrija-o na Shopify');

  // O dono corrige a tag NA LOJA (o Alfred não a altera). A loja avisa, o espelho se corrige, e repetir leva ao cartão.
  await editAsOwner(numericOf(entry), { tags: ['kitchen', 'new'] });
  await expect
    .poll(async () => (await productTags(entry.product.id)).includes('bestseller'), {
      timeout: 60_000,
      intervals: [500],
      message: 'o espelho não percebeu a tag corrigida',
    })
    .toBe(false);
  await page.goto(`/pipeline/${entry.product.id}?aba=execucoes`);
  await page.getByTestId('run-retry').click();
  await page.getByTestId('run-confirm').click();
  const card = await waitForCard(entry.product.id, { blockedIsFinal: false });
  expect(card.actionType).toBe('shopify.update_description'); // o produto é um rascunho na loja
  expect(await proposalsOf(entry.product.id)).toHaveLength(1);
  // Nada foi escrito: o cartão espera o dono.
  expect(await actionsOf(entry.product.id)).toEqual([]);
});

/** O estágio de um produto do lote (a prova independente do que a tela mostra). */
async function productStage(entry: Entry): Promise<string> {
  return (await productMirror(entry.product.id)).stage;
}

test('com o executor DESLIGADO, aprovar não escreve nada na loja: a proposta fica aprovada e espera (INV-002, INV-011)', async () => {
  const head = await ledgerHead();
  const [first, ...rest] = batch as [Entry, ...Entry[]];
  const code = (first.card as ApprovalCard).shortCode;

  // A primeira, pelo teclado: A arma, Enter confirma.
  await page.goto(`/decisions/${code}`);
  await expect(page.getByTestId('decision-approve')).toBeEnabled();
  await page.keyboard.press('a');
  await expect(page.getByTestId('decision-confirm')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('decision-outcome')).toHaveAttribute('data-outcome', 'approved');
  // As outras quatro, pela API.
  for (const entry of rest) await approveViaApi((entry.card as ApprovalCard).shortCode);

  for (const entry of batch) {
    const proposals = await proposalsOf(entry.product.id);
    expect(proposals.at(-1)?.status, entry.product.title).toBe('approved');
    expect(await actionsOf(entry.product.id), entry.product.title).toEqual([]);
  }
  // Nenhuma ação nasceu, nenhuma página foi publicada, e a loja não recebeu NENHUMA escrita.
  const after = await ledgerSince(head);
  expect(after.filter((e) => e.type.startsWith('action.') || e.type === 'page.published')).toEqual(
    [],
  );
  expect(await storeWrites()).toEqual([]);
  expect((await mirrorCounts()).noHtml).toBe(noHtmlBeforeWrites);
  for (const entry of batch) {
    expect((await storeProduct(numericOf(entry))).descriptionHtml).toBe('');
  }

  // O cartão diz o que falta: liberada, esperando o executor.
  await page.goto(`/decisions/${code}`);
  const execution = page.getByTestId('execution');
  await expect(execution).toHaveAttribute('data-state', 'waiting');
  await expect(execution).toContainText('O executor vai escrever na loja em instantes');
});

test('ao ligar o executor, cada uma das cinco páginas é escrita UMA vez e conferida; o que o agendador lê é o que o executor escreveu', async () => {
  test.setTimeout(240_000);
  const head = await ledgerHead();
  drafts = await draftProposalCount(['allowed', 'approved']);
  await startExecutor();
  // Os rascunhos pendentes de marcos anteriores terminam primeiro (cada um é UMA escrita `productCreate`, em rascunho).
  await expect
    .poll(() => draftProposalCount(['allowed', 'approved', 'executing']), {
      timeout: 150_000,
      intervals: [1_000],
    })
    .toBe(0);
  expect(await draftProposalCount(['executed'])).toBe(drafts);

  for (const entry of batch) {
    await expect
      .poll(() => actionStates(entry.product.id), { timeout: 150_000, intervals: [1_000] })
      .toEqual([
        entry.product.status === 'DRAFT'
          ? 'update_description:succeeded'
          : 'publish_page:succeeded',
      ]);
  }

  // O Ledger: por ação, um `action.started` e um `action.succeeded`, e por produto um `page.published`, sempre do executor (INV-009).
  const events = await ledgerSince(head);
  for (const entry of batch) {
    const [action] = await actionsOf(entry.product.id);
    const mine = events.filter((e) => e.subjectType === 'action' && e.subjectId === action?.id);
    expect(
      mine.map((e) => e.type),
      entry.product.title,
    ).toEqual(['action.started', 'action.succeeded']);
    expect(mine.every((e) => e.actor === 'executor:X1')).toBe(true);
    const published = events.filter(
      (e) => e.type === 'page.published' && e.subjectId === entry.product.id,
    );
    expect(published, entry.product.title).toHaveLength(1);
    expect(published[0]?.actor).toBe('executor:X1');
    // INV-003: a ação guardou como se desfaz (o snapshot de ANTES) e esse snapshot é do executor.
    expect(action?.rollbackKind).toBe('shopify.restore_product');
    const snapshot = (await snapshotsOf(entry.product.id)).find((s) => s.reason === 'pre_write');
    expect(snapshot?.id).toBe(action?.rollbackSnapshotId);
    expect(snapshot?.descriptionHtml).toBe('');
  }

  // A prova independente, na LOJA: cinco escritas, todas `productUpdate`, todas com o app de ESCRITA, uma por produto.
  // (Fora do lote: os rascunhos de marcos anteriores, ADR-059. Cada um é uma escrita `productCreate`, SEMPRE em rascunho.)
  const allWrites = await storeWrites();
  const created = allWrites.filter(isDraftCreation);
  expect(created).toHaveLength(drafts);
  for (const write of created) {
    expect(write.tokenKind).toBe('write');
    expect((write.variables.product as { status: string }).status).toBe('DRAFT');
  }
  const writes = allWrites.filter((write) => !isDraftCreation(write));
  expect(writes).toHaveLength(BATCH);
  for (const write of writes) {
    expect(write.fields).toEqual(['productUpdate']); // nenhum tema, arquivo, preço, estoque ou exclusão (T-304)
    expect(write.tokenKind).toBe('write');
    expect(write.authorized).toBe(true);
  }
  expect(writes.map((w) => (w.variables.product as { id: string }).id).sort()).toEqual(
    batch.map((entry) => entry.product.gid).sort(),
  );
  // E o app de LEITURA nunca escreveu: tudo o que ele fez foi ler (INV-001).
  const all = await storeRequests();
  expect(all.filter((r) => r.tokenKind === 'read' && r.kind !== 'query')).toEqual([]);
  expect(all.filter((r) => r.kind === 'mutation' && r.tokenKind !== 'write')).toEqual([]);
  for (const entry of batch) {
    expect((await storeProduct(numericOf(entry))).descriptionHtml, entry.product.title).not.toBe(
      '',
    );
  }

  // O que o agendador lê é o que o executor escreveu: a loja avisa (webhook assinado) e o espelho se corrige sozinho.
  for (const entry of batch) {
    await expect
      .poll(async () => (await productMirror(entry.product.id)).hasHtml, {
        timeout: 60_000,
        intervals: [500],
        message: `o espelho de "${entry.product.title}" não percebeu a página nova`,
      })
      .toBe(true);
    // O estágio vai para PUBLISHED por outro caminho que o do espelho (o `page.published` é tratado por um worker): espera, em vez de
    // ler na hora. Numa máquina mais lenta (a CI) o espelho se corrigia antes e o teste lia ainda `STAGED`.
    await expect
      .poll(() => productStage(entry), {
        timeout: 60_000,
        intervals: [500],
        message: `"${entry.product.title}" não foi para Publicado`,
      })
      .toBe('PUBLISHED');
  }
  // O rascunho criado leva a página: o produto dele também deixa de estar "sem HTML" quando a loja avisa o espelho.
  await expect
    .poll(async () => (await mirrorCounts()).noHtml, { timeout: 60_000, intervals: [500] })
    .toBe(noHtmlBeforeWrites - BATCH - drafts);

  // E a tela mostra o que o banco diz: os cinco em Publicado.
  await page.goto('/pipeline');
  for (const entry of batch) {
    await expect(
      column(page, 'PUBLISHED').locator(`[data-product-id="${entry.product.id}"]`),
    ).toBeVisible({ timeout: 30_000 });
  }
});

test('INV-003: toda escrita na loja tem uma ação com como desfazer, e cada proposta tem uma ação só', async () => {
  const wrote = await actionCount(['succeeded', 'rolled_back']);
  expect((await storeWrites()).length).toBe(wrote);
  expect(await proposalsWithManyActions()).toEqual([]);
});

test('o cartão e a aba Publicações mostram o que o executor fez: o andamento, o cartão que aprovou e o estado de ANTES', async () => {
  const [first, second] = batch as [Entry, Entry, ...Entry[]];
  const code = (first.card as ApprovalCard).shortCode;

  await page.goto(`/decisions/${code}`);
  const execution = page.getByTestId('execution');
  await expect(execution).toHaveAttribute('data-state', 'done');
  await expect(execution).toContainText('a loja ficou como a página aprovada');
  await expect(page.getByTestId('execution-times')).toContainText('terminou em');
  await page.getByTestId('execution-link').click();

  // Aba Publicações do produto (o rascunho: `update_description`).
  await expect(page).toHaveURL(new RegExp(`/pipeline/${first.product.id}\\?aba=publicacoes$`));
  await expect(page.getByTestId('tab-publicacoes')).toHaveAttribute('aria-selected', 'true');
  const [action] = await actionsOf(first.product.id);
  const item = page.getByTestId(`publication-${action?.id}`);
  await expect(item).toContainText('Descrição atualizada (produto em rascunho)');
  await expect(item.getByTestId('publication-status')).toHaveAttribute('data-status', 'succeeded');
  await expect(item.getByRole('link', { name: /Aprovada no cartão/ })).toHaveAttribute(
    'href',
    `/decisions/${code}`,
  );
  await expect(item).toContainText('Estado de antes guardado em');
  await expect(page.getByTestId(`revert-${action?.id}`)).toBeVisible();

  // O estado de ANTES é o que a loja tinha: sem descrição. Vem de um snapshot, não da loja de agora.
  await page.getByTestId(`before-toggle-${action?.id}`).click();
  await expect(page.getByTestId('before-empty')).toContainText(
    'A loja não tinha descrição neste produto antes da escrita',
  );
  await expectAccessible(page, 'aba Publicações', ['[data-testid="page-preview"]']);

  // Um produto ativo: `publish_page`.
  await page.goto(`/pipeline/${second.product.id}?aba=publicacoes`);
  const [second0] = await actionsOf(second.product.id);
  await expect(page.getByTestId(`publication-${second0?.id}`)).toContainText(
    'Publicação da página',
  );
});

test('aba Página: a página que a loja tinha (a última foto, com a data) ao lado da nova, as duas em iframe sem scripts (G-71, INV-004)', async () => {
  const last = batch.at(-1) as Entry;
  await page.goto(`/pipeline/${last.product.id}?aba=pagina`);
  await expect(page.getByTestId('page-existing-note')).toContainText(
    'Este produto já tem descrição na Shopify',
  );
  await expect(page.getByTestId('store-page')).toHaveCount(0); // só busca a foto quando o dono pede
  await page.getByTestId('compare-toggle').click();
  const store = page.getByTestId('store-page');
  await expect(store).toBeVisible();
  await expect(store.getByTestId('store-page-taken')).toContainText('Foto de');
  // A página nova e a da loja (ou o aviso de que a loja não tinha descrição na foto): nunca um quadro com script.
  await expectPreviewsHaveNoScript(page);
  await expectAccessible(page, 'aba Página com a comparação', ['[data-testid="page-preview"]']);
});

test('T-303: três reversões pelo Jarvis, com passkey, devolvem o estado EXATO do snapshot', async () => {
  test.setTimeout(240_000);
  const reverted = batch.slice(0, 3);
  await expireStrongConfirmation(); // a primeira reversão precisa da biometria de verdade
  const signsBefore = (await phone.credentials())[0]?.signCount ?? 0;
  const head = await ledgerHead();
  const writesBefore = (await storeWrites()).length;

  for (const entry of reverted) {
    const [action] = await actionsOf(entry.product.id);
    await page.goto(`/pipeline/${entry.product.id}?aba=publicacoes`);
    await page.getByTestId(`revert-${action?.id}`).click();
    const dialog = page.getByTestId('revert-dialog');
    await expect(dialog).toContainText('preço, estoque, fotos, tags e tema ficam como estão');
    await expect(dialog.getByTestId('revert-force-warning')).toHaveCount(0);
    // O axe tenta entrar nos quadros da página; os de pré-visualização são conteúdo de terceiros, sem scripts (INV-004): ficam
    // de fora, senão o navegador registra "Blocked script execution" no console quando o quadro já está na tela.
    if (entry === reverted[0])
      await expectAccessible(page, 'diálogo de reverter', ['[data-testid="page-preview"]']);
    await dialog.getByTestId('revert-confirm').click();
    await expect(dialog.getByTestId('revert-done')).toBeVisible();
    await dialog.getByTestId('revert-close').click();

    const kind = entry.product.status === 'DRAFT' ? 'update_description' : 'publish_page';
    try {
      await expect
        .poll(() => actionStates(entry.product.id), { timeout: 90_000, intervals: [1_000] })
        .toEqual([`${kind}:rolled_back`, 'revert_page:succeeded']);
    } catch (error) {
      // O que travou a reversão fica na mensagem do erro (o banco do teste some no fim da execução).
      throw new Error(
        `${(error as Error).message}\n${await pipelineDiagnostics(entry.product.id)}`,
        {
          cause: error,
        },
      );
    }

    // O estado EXATO do snapshot, na LOJA: igual ao de antes de qualquer escrita (o que o teste anotou) e ao snapshot do banco.
    const now = await storeProduct(numericOf(entry));
    expect(now.descriptionHtml, entry.product.title).toBe(entry.before.descriptionHtml);
    expect(now.seoTitle).toBe(entry.before.seoTitle);
    expect(now.seoDescription).toBe(entry.before.seoDescription);
    const publish = (await actionsOf(entry.product.id))[0];
    const snapshot = (await snapshotsOf(entry.product.id)).find(
      (s) => s.id === publish?.rollbackSnapshotId,
    );
    expect(snapshot).toMatchObject({
      descriptionHtml: now.descriptionHtml,
      seoTitle: now.seoTitle,
      seoDescription: now.seoDescription,
    });

    // O produto volta a "Pronto para publicar" e o espelho percebe (webhook): sem página de novo.
    await expect.poll(() => productStage(entry), { timeout: 30_000 }).toBe('STAGED');
    await expect
      .poll(async () => (await productMirror(entry.product.id)).hasHtml, { timeout: 60_000 })
      .toBe(false);

    // A aba conta o que houve: a reversão concluída, a publicação revertida, e nada mais para reverter.
    await page.goto(`/pipeline/${entry.product.id}?aba=publicacoes`);
    const items = page.getByTestId('publications').getByRole('listitem');
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText('Reversão');
    await expect(items.first().getByTestId('publication-status')).toHaveAttribute(
      'data-status',
      'succeeded',
    );
    await expect(items.last().getByTestId('publication-status')).toHaveAttribute(
      'data-status',
      'rolled_back',
    );
    await expect(page.getByRole('button', { name: /Reverter/ })).toHaveCount(0);
  }

  // A passkey foi usada de verdade (a primeira confirmação vale 5 minutos para as outras duas).
  expect((await phone.credentials())[0]?.signCount).toBeGreaterThan(signsBefore);

  // No Ledger: o pedido do DONO, a política que liberou, a reversão do executor e a ação original revertida.
  const events = await ledgerSince(head);
  const created = events.filter((e) => e.type === 'proposal.created');
  expect(created).toHaveLength(3);
  expect(created.every((e) => e.actor === 'operator')).toBe(true);
  expect(created.every((e) => e.payload.actionType === 'shopify.revert_page')).toBe(true);
  expect(events.filter((e) => e.type === 'action.rolled_back')).toHaveLength(3);
  expect(
    events.filter((e) => e.type === 'action.succeeded' && e.actor === 'executor:X1'),
  ).toHaveLength(3);
  // Cada reversão é UMA escrita na loja, só `productUpdate`.
  const writes = await storeWrites();
  expect(writes.length - writesBefore).toBe(3);
  expect(
    writes
      .slice(writesBefore)
      .every((w) => w.fields.length === 1 && w.fields[0] === 'productUpdate'),
  ).toBe(true);
  expect((await mirrorCounts()).noHtml).toBe(noHtmlBeforeWrites - BATCH + 3 - drafts);
});

test('a página editada na loja depois da publicação NÃO é apagada sem a segunda confirmação; o que o dono escreveu fica guardado (INV-006)', async () => {
  test.setTimeout(240_000);
  const entry = batch[3] as Entry;
  const [publish] = await actionsOf(entry.product.id);
  const writesBefore = (await storeWrites()).length;

  // O dono edita a página direto no admin da loja, depois da publicação.
  await editAsOwner(numericOf(entry), { descriptionHtml: OWNER_EDIT });

  await page.goto(`/pipeline/${entry.product.id}?aba=publicacoes`);
  await expect(page.getByTestId(`revert-${publish?.id}`)).toHaveText(/^Reverter$/);
  await page.getByTestId(`revert-${publish?.id}`).click();
  await page.getByTestId('revert-dialog').getByTestId('revert-confirm').click();
  await expect(page.getByTestId('revert-done')).toBeVisible();
  await page.getByTestId('revert-close').click();

  // A reversão PARA: nada foi escrito, a ação falhou com `drift`, e a loja segue com o texto do dono.
  await expect
    .poll(
      async () => (await actionsOf(entry.product.id)).map((a) => `${a.status}:${a.failureCode}`),
      {
        timeout: 90_000,
        intervals: [1_000],
      },
    )
    .toEqual(['succeeded:null', 'failed:drift']);
  expect((await storeWrites()).length).toBe(writesBefore);
  expect((await storeProduct(numericOf(entry))).descriptionHtml).toBe(OWNER_EDIT);

  // A tela diz por quê e oferece a segunda confirmação.
  await page.goto(`/pipeline/${entry.product.id}?aba=publicacoes`);
  const warning = page.getByTestId(`drift-${publish?.id}`);
  await expect(warning).toContainText('editada na loja depois desta publicação');
  const force = page.getByTestId(`revert-${publish?.id}`);
  await expect(force).toHaveText('Reverter mesmo assim');
  await expect(page.getByTestId('publication-error')).toContainText(
    'A página foi editada na loja depois da publicação',
  );
  await force.click();
  const dialog = page.getByTestId('revert-dialog');
  await expect(dialog).toHaveAccessibleName('Reverter mesmo assim?');
  await expect(dialog.getByTestId('revert-force-warning')).toContainText('sobrescreve essa edição');
  await dialog.getByTestId('revert-confirm').click();
  await expect(dialog.getByTestId('revert-done')).toBeVisible();
  await dialog.getByTestId('revert-close').click();

  await expect
    .poll(async () => (await actionsOf(entry.product.id)).map((a) => `${a.status}`), {
      timeout: 90_000,
      intervals: [1_000],
    })
    .toEqual(['rolled_back', 'failed', 'succeeded']);
  // A loja voltou ao estado de antes, e o que o dono tinha escrito NÃO se perdeu: está no snapshot da reversão.
  const now = await storeProduct(numericOf(entry));
  expect(now.descriptionHtml).toBe(entry.before.descriptionHtml);
  const snapshots = await snapshotsOf(entry.product.id);
  expect(snapshots.some((s) => s.reason === 'pre_write' && s.descriptionHtml === OWNER_EDIT)).toBe(
    true,
  );
  expect((await storeWrites()).length).toBe(writesBefore + 1);
});

test('a quinta página fica publicada, e no fim do lote cada escrita da loja tem a sua ação (INV-003, INV-009)', async () => {
  const last = batch.at(-1) as Entry;
  expect(await actionStates(last.product.id)).toEqual(['publish_page:succeeded']);
  expect((await storeProduct(numericOf(last))).descriptionHtml).not.toBe('');
  // 5 publicações + 3 reversões + 1 reversão forçada = 9 escritas, e 9 ações que escreveram (a que parou por deriva não escreveu).
  const wrote = await actionCount(['succeeded', 'rolled_back']);
  // (Mais os rascunhos de marcos anteriores, ADR-059: uma ação e uma escrita `productCreate` cada.)
  expect(wrote).toBe(9 + drafts);
  expect((await storeWrites()).length).toBe(wrote);
  expect(await proposalsWithManyActions()).toEqual([]);
  // Todas as escritas do lote foram `productUpdate` com o app de escrita: nenhum arquivo de tema, preço, estoque ou exclusão (T-304).
  for (const write of await storeWrites()) {
    expect(write.fields).toEqual([isDraftCreation(write) ? 'productCreate' : 'productUpdate']);
    expect(write.tokenKind).toBe('write');
  }
});

test('orçamento de JavaScript: a aba Publicações cabe em 250 KB (gzip)', async () => {
  const entry = batch[0] as Entry;
  const bytes = await firstLoadScriptBytes(
    context,
    `/pipeline/${entry.product.id}?aba=publicacoes`,
    async (p) => {
      await expect(p.getByTestId('publications')).toBeVisible();
    },
  );
  console.log(
    `JS da primeira carga de /pipeline/:id?aba=publicacoes: ${(bytes / 1024).toFixed(1)} KB (gzip)`,
  );
  test.info().annotations.push({
    type: 'JS /pipeline/:id?aba=publicacoes',
    description: `${Math.round(bytes / 1024)} KB gzip`,
  });
  expect(bytes, 'JavaScript da aba Publicações').toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
});

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', () => {
  expect(problems).toEqual([]);
});
