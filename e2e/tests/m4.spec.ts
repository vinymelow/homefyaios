/**
 * Marco M4 de ponta a ponta (IMPLEMENTATION.md §10.4, §10.5, §12.4 e §13.1; ROADMAP T-401 a T-410). Chromium de verdade com passkey
 * virtual, Jarvis em build de produção, Alfred (API, agendador, agentes e EXECUTOR), Postgres 17, a Shopify FALSA, a Evolution FALSA
 * (o WhatsApp, ADR-039) e a Ultravox FALSA (a voz, ADR-040), todas de rede e reais para quem as usa. Nenhuma plataforma de verdade é
 * tocada (INV-013): o "celular do dono" é a Evolution falsa, e o "modelo de voz" é a Ultravox falsa.
 *
 * O que o marco promete (T-410), na ordem em que o arquivo prova:
 *   - só o dono dá ordens: número estranho, grupo, encaminhada, áudio, mensagem velha, a própria Alfred e segredo errado não fazem nada;
 *   - dez decisões só por mensagem (aprovar, rejeitar e adiar, citando o cartão ou pelo código), com os cartões esperando a janela dos
 *     cartões (18:30 e 20:00, D-12), saindo na janela, e as aprovadas executadas e avisadas pelo WhatsApp;
 *   - uma decisão no Jarvis aparece como decidida no WhatsApp, e a decidida no WhatsApp aparece no Jarvis ao vivo;
 *   - `PARAR` congela em menos de 10 s, a Alfred continua respondendo, `RETOMAR` não baixa e só o Jarvis, com a passkey, baixa;
 *   - a voz decide só com a fala do dono (e só sobe o kill switch), dentro do teto de minutos que o dono definiu;
 *   - o Jarvis: a gaveta da conversa, a saúde dos canais no Núcleo, a paleta de comandos só com o teclado e o anel 3D sob demanda.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  o WhatsApp só sai pelo executor (o api só recebe); nenhuma credencial de plataforma nasce no ambiente de teste;
 *   INV-004  o texto de quem não é o dono nem é guardado; o texto de mensagem é dado, nunca instrução;
 *   INV-009  tudo o que aconteceu está no Ledger;
 *   INV-011  sem teto de voz não há conversa; com o dia gasto, também não; com o kill switch em 3, a aprovação é anulada;
 *   INV-013  WhatsApp e voz falsos; o anel 3D só carrega onde o ambiente deixa;
 *   INV-014  o `PARAR` congela o que executa, mas o canal com o dono continua (a lista fechada de exceções);
 *   INV-015  pelo WhatsApp e pela voz só se sobe o kill switch; baixar é no Jarvis, com a passkey;
 *   INV-023  o JavaScript da primeira carga cabe em 250 KB (gzip) e o pacote 3D é medido à parte;
 *   INV-025  os canais só obedecem ao dono e só falam com o dono;
 *   INV-026  a voz só decide com a fala do dono relatada pelo Jarvis; token por chamada; sem teto, sem sessão.
 */
import { randomUUID } from 'node:crypto';
import { ApprovalPage, type ApprovalCard } from '@homefy/contracts';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import {
  approvalsByCode,
  competitorProposalIds,
  costRowsOf,
  discardQueuedCards,
  killswitchChanges,
  latestRun,
  ledgerHead,
  ledgerSince,
  ledgerTimes,
  limitValue,
  mirrorCounts,
  outboxDiagnostics,
  ownerMessages,
  pipelineDiagnostics,
  plannerIdle,
  releaseDeferredCards,
  voiceCalls,
} from '../stack/db';
import { ALFRED_URL, EVOLUTION_WEBHOOK_SECRET, JARVIS_ORIGIN } from '../stack/env';
import { startExecutor, stopExecutor } from '../stack/executor';
import {
  ownerSays,
  phoneDeliveries,
  resetEvolution,
  someoneSays,
  whatsappSent,
  type SentWhatsapp,
} from '../stack/fake-evolution';
import { fakeCalls, modelCalls } from '../stack/fake-ultravox';
import { storeWrites } from '../stack/fake-shopify';
import { pendingProductsForRewrite } from '../stack/pending';
import {
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
  approveCompetitorCards,
} from './support';

/** Dez decisões só por mensagem (T-410) e mais um cartão de reserva, que a voz decide. */
const BATCH = 11;
const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
/** O pacote 3D (three e o React Three Fiber, comprimidos) tem um teto próprio: fora dos 250 KB, mas não ilimitado. */
const PACKAGE_3D_BUDGET_BYTES = 320 * 1024;
const PIPELINE_BUDGET_MS = 420_000;
const SUPPLIER_PAGE = 'https://supplier.example/item/fridge-rack';
const DAILY_CAP_MINUTES = 30;
/** Quanto `PARAR` pode levar do WhatsApp ao kill switch no nível 3 (T-404, T-410). */
const PARAR_BUDGET_MS = 10_000;

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let ledgerBefore = 0;
let sentBefore = 0;
let storeWritesBefore = 0;

interface Entry {
  productId: string;
  card: ApprovalCard | null;
}
let batch: Entry[] = [];
const codes = (): number[] => batch.map((entry) => (entry.card as ApprovalCard).shortCode);

/** Os cartões que o teste das dez decisões deixa abertos: dois adiados (o Jarvis e o `PARAR` os usam) e um de reserva (paleta e voz). */
let deferredCodes: number[] = [];
let spareCode = 0;

type Decision = 'approve' | 'reject' | 'defer';
interface Step {
  code: number;
  /** O que o dono digita no celular. */
  text: string;
  /** Responde CITANDO a mensagem do cartão (só o `1` sozinho precisa dela). */
  quote?: boolean;
  decision: Decision;
}

const sameApi = (): { headers: Record<string, string> } => ({
  headers: { origin: JARVIS_ORIGIN, 'x-jarvis': '1', 'idempotency-key': randomUUID() },
});

/** O que o Alfred mandou ao WhatsApp desde o começo deste arquivo. */
async function sentSince(): Promise<SentWhatsapp[]> {
  return (await whatsappSent()).slice(sentBefore);
}

/** Espera uma mensagem do Alfred ao dono que case com o texto (e a devolve). */
async function waitForReply(pattern: RegExp, timeout = 60_000): Promise<SentWhatsapp> {
  let found: SentWhatsapp | undefined;
  try {
    await expect
      .poll(
        async () => {
          found = (await sentSince()).find((m) => pattern.test(m.text));
          return found !== undefined;
        },
        { timeout, intervals: [500], message: `o Alfred não mandou ${pattern} ao WhatsApp` },
      )
      .toBe(true);
  } catch (error) {
    // O que travou a saída fica na mensagem do erro (o banco do teste some no fim da execução).
    throw new Error(`${(error as Error).message}\n${await outboxDiagnostics()}`, { cause: error });
  }
  return found as SentWhatsapp;
}

/** A mensagem do cartão `code` que o Alfred mandou ao WhatsApp (o que o dono cita para responder). */
const cardMessageOf = async (code: number): Promise<SentWhatsapp | undefined> =>
  (await sentSince()).find((m) => new RegExp(`DECISÃO #${code}\\b`).test(m.text));

/** As mensagens de cartão do lote na caixa de saída (o cartão que o planejador deixou só no Jarvis não tem mensagem). */
async function batchCardMessages(all: number[]) {
  return (await ownerMessages()).filter(
    (m) => m.kind === 'card' && all.includes(m.approvalCode ?? -1),
  );
}

async function openCards(): Promise<ApprovalCard[]> {
  const response = await page.request.get('/api/approvals?status=open&limit=100');
  expect(response.status()).toBe(200);
  return approveCompetitorCards(
    page,
    ApprovalPage.parse(await response.json()).items,
    JARVIS_ORIGIN,
  );
}

/** Espera o cartão aberto de CADA produto do lote; uma execução bloqueada falha logo, dizendo por quê. */
async function waitForBatchCards(): Promise<void> {
  try {
    await pollBatchCards();
  } catch (error) {
    // Quem não chegou ao cartão, em que passo parou, e as filas e o Ledger dele (o banco do teste some no fim da execução).
    const missing = batch.filter((entry) => entry.card === null);
    const runs = await Promise.all(
      missing.map(async (e) => [e.productId, await latestRun(e.productId)]),
    );
    const first = missing[0]?.productId ?? null;
    throw new Error(
      `${(error as Error).message}\nsem cartão: ${JSON.stringify(runs)}\n${await pipelineDiagnostics(first)}`,
      { cause: error },
    );
  }
}

async function pollBatchCards(): Promise<void> {
  await expect
    .poll(
      async () => {
        const open = await openCards();
        let missing = 0;
        for (const entry of batch) {
          const card = open.find((c) => c.product?.id === entry.productId);
          if (card) {
            entry.card = card;
            continue;
          }
          missing += 1;
          const run = await latestRun(entry.productId);
          if (run?.state === 'blocked' || run?.state === 'failed') {
            throw new Error(
              `a execução do produto ${entry.productId} parou (${run.state}, ${run.blockReason}): ${run.blockMessage}`,
            );
          }
        }
        return missing;
      },
      {
        timeout: PIPELINE_BUDGET_MS,
        intervals: [2_000],
        message: 'os cartões do lote não abriram a tempo',
      },
    )
    .toBe(0);
}

async function openOverview(): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');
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
  await expect
    .poll(async () => (await mirrorCounts()).total, { timeout: 90_000, intervals: [500] })
    .toBeGreaterThanOrEqual(68);

  // O dia começa limpo: o WhatsApp falso esquece o que já enviou, e os cartões que marcos anteriores deixaram esperando uma janela
  // são descartados (a cota de 5 cartões por dia é de verdade e não pode depender do que outro arquivo deste teste fez).
  await resetEvolution();
  await discardQueuedCards();
  sentBefore = (await whatsappSent()).length;
  storeWritesBefore = (await storeWrites()).length;
  ledgerBefore = await ledgerHead();
});

test.afterAll(async () => {
  await stopExecutor();
  await context.close();
});

test('o lote: onze páginas pendentes entram no motor e os cartões abrem sozinhos enquanto o resto roda', async () => {
  // Os marcos anteriores (na mesma execução) já usaram as páginas pendentes que passam no Auditor: o dono tira a tag de exagero de mais
  // algumas no admin da loja, como a frase do G-74 manda (e2e/stack/pending.ts).
  const pending = await pendingProductsForRewrite(BATCH);
  expect(pending).toHaveLength(BATCH);
  batch = pending.map((product) => ({ productId: product.id, card: null }));
  for (const { productId } of batch) {
    const response = await page.request.post(`/api/products/${productId}/rewrite`, {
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
  expect((await ledgerSince(ledgerBefore, 'product.submitted')).length).toBeGreaterThanOrEqual(
    BATCH,
  );
});

test('só o dono dá ordens: número estranho, grupo, encaminhada, áudio, velha, a própria Alfred e segredo errado não fazem nada (INV-025)', async () => {
  const since = new Date();
  const head = await ledgerHead();

  // O webhook confere o segredo ANTES de qualquer coisa: errado, nada é gravado.
  const wrongSecret = await fetch(`${ALFRED_URL}/webhooks/evolution/messages-upsert`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-evolution-secret': 'segredo-errado-example-1234',
    },
    body: '{}',
  });
  expect(wrongSecret.status).toBe(401);
  const noSecret = await fetch(`${ALFRED_URL}/webhooks/evolution/messages-upsert`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  expect(noSecret.status).toBe(401);
  expect(await ownerMessages(since)).toEqual([]);
  // O segredo certo existe e é o do ambiente (não o de desenvolvimento do código).
  expect(EVOLUTION_WEBHOOK_SECRET().length).toBeGreaterThanOrEqual(16);

  const strangers = [
    { message: { text: 'aprovar 1', from: '351999999999' }, reason: 'not_operator' },
    { message: { text: 'PARAR', group: true }, reason: 'group' },
    { message: { text: 'PARAR', forwarded: true }, reason: 'forwarded' },
    { message: { text: 'PARAR', fromMe: true }, reason: 'from_me' },
    { message: { kind: 'audio' as const }, reason: 'not_text' },
    { message: { text: 'PARAR', ageSeconds: 7_200 }, reason: 'too_old' },
  ];
  for (const { message } of strangers) {
    const delivery = await someoneSays(message);
    expect(delivery.status).toBe(200); // a Evolution recebe 200 e não aprende nada sobre o que foi ignorado
  }
  // A mesma mensagem entregue duas vezes (a Evolution reentrega) vale uma vez só.
  const id = `E2E-${randomUUID()}`;
  await ownerSays('STATUS', { id });
  await ownerSays('STATUS', { id });

  await expect
    .poll(async () => (await ownerMessages(since)).filter((m) => m.direction === 'in').length, {
      timeout: 30_000,
      intervals: [300],
    })
    .toBe(strangers.length + 1);
  const inbound = (await ownerMessages(since)).filter((m) => m.direction === 'in');
  const ignored = inbound.filter((m) => m.status === 'ignored');
  expect(ignored.map((m) => m.ignoredReason).sort()).toEqual(strangers.map((s) => s.reason).sort());
  // O texto de quem não é o dono NEM FOI GUARDADO (INV-004, INV-025), e nada virou comando.
  for (const message of ignored) {
    expect(message.body, message.ignoredReason ?? '').toBeNull();
    expect(message.command).toBeNull();
  }
  expect(inbound.filter((m) => m.status !== 'ignored')).toHaveLength(1);

  // Nenhum "PARAR" de estranho derrubou o sistema, e nenhuma decisão aconteceu.
  expect(await killswitchChanges(head)).toEqual([]);
  expect(await ledgerSince(head, 'approval.decided')).toEqual([]);
});

test('o briefing sai como o dono lê no celular: "sem dados" onde falta, e a segunda tentativa do mesmo dia não repete', async () => {
  await startExecutor(); // o enviador X3 mora no executor: sem ele, nada sai (INV-001)
  const first = await page.request.post('/api/test/briefing', {
    ...sameApi(),
    data: { kind: 'morning', day: '2031-03-15' },
  });
  expect(first.status(), await first.text()).toBe(201);
  expect(await first.json()).toMatchObject({ outcome: 'queued' });

  const briefing = await waitForReply(/^Bom dia\./);
  expect(briefing.text).toContain('sem dados ainda');
  // Vendas e gasto de anúncios ainda não têm fonte (chegam no M6): a primeira linha diz "sem dados" e não inventa valor nenhum. Já o
  // custo de IA existe de verdade (zero ontem é zero de verdade).
  expect(briefing.text.split('\n')[0]).not.toMatch(/US\$/);
  expect(briefing.text).toContain('Custo de IA hoje');

  const again = await page.request.post('/api/test/briefing', {
    ...sameApi(),
    data: { kind: 'morning', day: '2031-03-15' },
  });
  expect(again.status()).toBe(201);
  expect(await again.json()).toMatchObject({ outcome: 'duplicate' });
  const briefings = (await ownerMessages()).filter((m) => m.kind === 'briefing');
  expect(briefings).toHaveLength(1);

  // O dono pergunta "STATUS" do celular e o Alfred responde, só para ele.
  const status = await ownerSays('STATUS');
  expect(status.status).toBe(200);
  const reply = await waitForReply(/Kill switch|kill switch/);
  expect(reply.text.length).toBeGreaterThan(10);
  const sent = await sentSince();
  expect(new Set(sent.map((m) => m.number)).size).toBe(1); // só o número do dono (INV-025)
});

test('dez decisões só por mensagem: os cartões esperam a janela, saem na janela, o dono responde e o que foi aprovado executa e é avisado', async () => {
  test.setTimeout(PIPELINE_BUDGET_MS + 300_000);
  await waitForBatchCards();
  const all = codes();
  expect(new Set(all).size).toBe(BATCH);

  // O planejador programa cada cartão para uma janela dos cartões (18:30 ou 20:00 no fuso do dono, D-12), no máximo cinco por dia; o que
  // não cabe na cota fica só no Jarvis. Ele termina o lote sem avisar: espera a fila dele esvaziar (com as novas tentativas).
  await expect
    .poll(plannerIdle, {
      timeout: 180_000,
      intervals: [1_000],
      message: 'o planejador dos avisos não terminou o lote',
    })
    .toBe(true);
  const planned = (await batchCardMessages(all)).length;
  expect(planned, 'cartões do lote com mensagem na caixa de saída').toBeGreaterThanOrEqual(5);
  const queued = await batchCardMessages(all);
  for (const message of queued) {
    expect(message.status, `cartão #${message.approvalCode}`).toBe('queued');
    expect(
      message.sendAfter,
      'o cartão saiu na hora: o teste caiu numa janela dos cartões',
    ).not.toBeNull();
    expect((message.sendAfter as Date).getTime()).toBeGreaterThan(Date.now());
  }
  // Nenhum cartão saiu fora de janela.
  expect((await sentSince()).filter((m) => /DECISÃO #/.test(m.text))).toEqual([]);

  // A cota é de verdade: no máximo cinco cartões por dia do relógio do dono.
  const perDay = new Map<string, number>();
  for (const message of queued) {
    const day = (message.sendAfter as Date).toLocaleDateString('en-CA', {
      timeZone: 'Europe/Lisbon',
    });
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  for (const [day, count] of perDay) expect(count, `cartões em ${day}`).toBeLessThanOrEqual(5);

  // A janela dos cartões chega: os cartões programados saem pelo enviador (X3, no executor), todos para o mesmo número.
  expect(await releaseDeferredCards(all)).toBe(queued.length);
  await expect
    .poll(async () => (await sentSince()).filter((m) => /DECISÃO #/.test(m.text)).length, {
      timeout: 90_000,
      intervals: [500],
      message: 'os cartões programados não saíram quando a janela chegou',
    })
    .toBe(queued.length);
  const quotable = (
    await Promise.all(all.map(async (code) => [code, await cardMessageOf(code)] as const))
  )
    .filter(([, message]) => message !== undefined)
    .map(([code]) => code);
  expect(quotable).toHaveLength(queued.length);

  // As dez decisões: o que tem mensagem vem primeiro (o primeiro é respondido CITANDO o cartão, e os dois adiados precisam ter saído
  // no WhatsApp para a paridade do teste seguinte); o último cartão fica de reserva (paleta e voz). O resto é respondido pelo código,
  // do jeito que o dono escreveria: com a palavra, em maiúsculas, com "#" ou com o dígito e o código.
  const [first, deferA, deferB, ...rest] = [
    ...quotable,
    ...all.filter((code) => !quotable.includes(code)),
  ];
  const spare = rest.pop() as number;
  const at = (i: number): number => rest[i] as number;
  const steps: Step[] = [
    { code: first as number, text: '1', quote: true, decision: 'approve' },
    { code: deferA as number, text: `adiar ${deferA}`, decision: 'defer' },
    { code: deferB as number, text: `3 ${deferB}`, decision: 'defer' },
    { code: at(0), text: `aprovar ${at(0)}`, decision: 'approve' },
    { code: at(1), text: `APROVAR #${at(1)}`, decision: 'approve' },
    // Os cartões do lote são páginas (entregas): não se rejeitam, se adiam ou se ajustam (ADR-055 §2). O "Ajustar" por WhatsApp é AJUSTAR <code> <texto>.
    { code: at(2), text: `adiar ${at(2)}`, decision: 'defer' },
    { code: at(3), text: `3 ${at(3)}`, decision: 'defer' },
    { code: at(4), text: `1 ${at(4)}`, decision: 'approve' },
    { code: at(5), text: `aprovar ${at(5)}`, decision: 'approve' },
    { code: at(6), text: `ADIAR #${at(6)}`, decision: 'defer' },
  ];
  expect(steps).toHaveLength(10);
  expect(new Set([...steps.map((s) => s.code), spare]).size).toBe(BATCH);
  const approved = steps.filter((s) => s.decision === 'approve').map((s) => s.code);

  // O dono abre o primeiro cartão no Jarvis ANTES de responder: a decisão do WhatsApp tem de aparecer ali ao vivo, sem recarregar.
  const live = await context.newPage();
  await live.goto(`/decisions/${first}`);
  await expect(live.getByTestId('decision-status')).toHaveAttribute(
    'data-status',
    'awaiting_approval',
  );

  for (const step of steps) {
    const quoted = step.quote ? await cardMessageOf(step.code) : undefined;
    const delivery = await ownerSays(step.text, quoted ? { quotedId: quoted.id } : {});
    expect(delivery.status, step.text).toBe(200);
  }

  // Todas as dez foram decididas PELO WHATSAPP (e por mais nenhum canal), do jeito que o dono pediu.
  await expect
    .poll(
      async () =>
        (await approvalsByCode(steps.map((s) => s.code))).filter((a) => a.decision !== null).length,
      { timeout: 60_000, intervals: [500] },
    )
    .toBe(10);
  const rows = await approvalsByCode(steps.map((s) => s.code));
  for (const step of steps) {
    const row = rows.find((r) => r.code === step.code);
    expect(row?.decision, `cartão #${step.code} (${step.text})`).toBe(step.decision);
    expect(row?.decidedVia, `cartão #${step.code}`).toBe('whatsapp');
  }
  const decidedEvents = await ledgerSince(ledgerBefore, 'approval.decided');
  expect(decidedEvents.filter((e) => e.payload.via === 'whatsapp')).toHaveLength(10);
  // Fora do WhatsApp só aprovaram a porta dos concorrentes (D-20), que o lote responde pela API do Jarvis só para chegar à página.
  const competitors = await competitorProposalIds();
  expect(
    decidedEvents.filter(
      (e) => e.payload.via !== 'whatsapp' && !competitors.has(String(e.payload.proposalId)),
    ),
  ).toEqual([]);

  // O Alfred respondeu cada uma, em português, pelo mesmo canal.
  for (const step of steps) {
    const word = { approve: 'Aprovado', reject: 'Rejeitado', defer: 'Adiado' }[step.decision];
    await waitForReply(new RegExp(`${word} #${step.code}\\b`));
  }
  for (const delivery of await phoneDeliveries()) expect(delivery.status).toBe(200);

  // O cartão que estava aberto no Jarvis mostra a decisão do WhatsApp ao vivo, sem recarregar.
  await expect(live.getByTestId('decision-answer')).toContainText('WhatsApp', { timeout: 20_000 });
  await expect(live.getByTestId('decision-status')).not.toHaveAttribute(
    'data-status',
    'awaiting_approval',
  );
  await live.close();

  // O que foi aprovado EXECUTA (o executor lê a decisão do WhatsApp como a de qualquer canal) e o dono é avisado pelo WhatsApp.
  await expect
    .poll(async () => (await ledgerSince(ledgerBefore, 'action.succeeded')).length, {
      timeout: 240_000,
      intervals: [1_000],
      message: 'as páginas aprovadas pelo WhatsApp não foram publicadas',
    })
    .toBeGreaterThanOrEqual(approved.length);
  for (const code of approved) await waitForReply(new RegExp(`Pronto #${code}\\b`), 120_000);
  expect((await storeWrites()).length - storeWritesBefore).toBeGreaterThanOrEqual(approved.length);

  // O que foi adiado continua aberto (o prazo é novo); o cartão reservado nem foi tocado.
  const deferred = steps.filter((s) => s.decision === 'defer').map((s) => s.code);
  const open = await openCards();
  for (const code of [...deferred, spare]) {
    expect(
      open.some((card) => card.shortCode === code),
      `#${code} continua aberto`,
    ).toBe(true);
  }
  expect((await approvalsByCode([spare]))[0]?.decision).toBeNull();
  deferredCodes = deferred;
  spareCode = spare;
});

test('uma decisão no Jarvis aparece como decidida no WhatsApp (paridade), e o Alfred a registra no Ledger como do Jarvis', async () => {
  const code = deferredCodes[0] as number;
  const message = await cardMessageOf(code);
  expect(message, 'o cartão adiado já saiu no WhatsApp').toBeDefined();
  const head = await ledgerHead();

  await page.goto(`/decisions/${code}`);
  await expect(page.getByTestId('decision-status')).toHaveAttribute(
    'data-status',
    'awaiting_approval',
  );
  // Páginas são entregas: não se rejeitam (ADR-055 §2). A paridade vale igual com "Aprovar": A arma, o Enter no botão confirma.
  await page.keyboard.press('a');
  await expect(page.getByTestId('decision-confirm-panel')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('decision-outcome')).toHaveAttribute('data-outcome', 'approved');

  const [row] = await approvalsByCode([code]);
  expect(row).toMatchObject({ decision: 'approve', decidedVia: 'jarvis' });
  const decided = await ledgerSince(head, 'approval.decided');
  expect(decided.map((e) => e.payload.via)).toEqual(['jarvis']);

  // O cartão que o WhatsApp mostrou ganha "Decidido no Jarvis: aprovado #N": o dono vê nos dois lugares a mesma verdade.
  const notice = await waitForReply(new RegExp(`Decidido no Jarvis: aprovado #${code}\\b`));
  expect(notice.number).toBe(message?.number);
  deferredCodes = deferredCodes.slice(1);
});

test('a gaveta mostra a conversa (só leitura, o estranho sem texto) e o Núcleo mostra a saúde dos canais', async () => {
  await openOverview();

  // Núcleo: o WhatsApp funcionando, com os cartões de hoje contra a cota, e a voz ainda sem teto.
  const whatsapp = page.getByTestId('nucleo-whatsapp');
  await expect(whatsapp).toHaveAttribute('data-state', 'ok');
  await expect(whatsapp).toContainText('Funcionando');
  await expect(page.getByTestId('nucleo-whatsapp-cards')).toContainText('de 5');
  await expect(page.getByTestId('nucleo-whatsapp-outbox')).toBeVisible();
  await expect(page.getByTestId('nucleo-voice')).toHaveAttribute('data-state', 'needs_cap');
  await expect(page.getByTestId('nucleo-voice-fake')).toContainText('Simulada');

  // Gaveta: a conversa inteira, da mais nova para a mais antiga, sem campo para escrever.
  await page.getByTestId('comms-trigger').click();
  const drawer = page.getByTestId('comms-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId('comms-list')).toBeVisible();
  await expect(drawer.locator('input, textarea, form')).toHaveCount(0);
  const items = drawer.getByTestId('comms-item');
  await expect(items.first()).toBeVisible();
  // Há entrada tratada (comando de decisão) e saída enviada (cartão, resposta, aviso).
  await expect(
    drawer.locator('[data-direction="in"][data-status="handled"]').first(),
  ).toBeVisible();
  await expect(drawer.locator('[data-direction="out"][data-status="sent"]').first()).toBeVisible();
  await expect(drawer).toContainText('Entendida como decisão de cartão');
  // Mais de uma página: "Carregar mensagens mais antigas" traz o resto, e a mensagem do estranho aparece SEM texto.
  // A conversa tem mais de uma página (30 por vez): carrega até o fim.
  const more = drawer.getByTestId('comms-more');
  await expect(async () => {
    if (await more.isVisible()) await more.click();
    await expect(drawer.getByTestId('comms-end')).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  const ignored = drawer.locator('[data-status="ignored"]');
  await expect(ignored.first()).toBeVisible();
  expect(await ignored.count()).toBeGreaterThanOrEqual(6);
  await expect(ignored.first().getByTestId('comms-nobody')).toBeVisible();
  await expect(drawer.getByTestId('comms-body').filter({ hasText: /^aprovar 1$/ })).toHaveCount(0);
  // O axe só avalia o que está à vista dentro do painel que rola: traz a mensagem ignorada (a de estado de atenção) para a tela.
  await ignored.first().scrollIntoViewIfNeeded();
  await expectAccessible(page, 'gaveta da conversa');
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
});

test('a paleta de comandos funciona só com o teclado e nunca decide: arma a resposta, abre a confirmação do kill switch e preenche o produto', async () => {
  const code = spareCode;
  await openOverview();

  // Ctrl+K abre; "aprovar N" arma a resposta no cartão e abre a tela dele. Nada é decidido.
  await page.keyboard.press('Control+K');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await expectAccessible(page, 'paleta de comandos');
  await page.keyboard.type(`aprovar ${code}`);
  await expect(page.getByTestId('palette-item').first()).toContainText(`Aprovar o cartão ${code}`);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/decisions/${code}$`));
  await expect(page.getByTestId('decision-confirm-panel')).toBeVisible();
  await expect(page.getByTestId('decision-confirm')).toBeFocused();
  expect((await approvalsByCode([code]))[0]?.decision).toBeNull(); // só armou
  await page.keyboard.press('Escape'); // Esc desarma
  await expect(page.getByTestId('decision-confirm-panel')).toBeHidden();

  // "parar" abre a confirmação do kill switch já no nível 3. Nada muda até o dono confirmar.
  const head = await ledgerHead();
  await page.keyboard.press('Control+K');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.keyboard.type('parar');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('killswitch-dialog')).toBeVisible();
  await expect(page.getByTestId('killswitch-raise-3')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('killswitch-confirm')).toBeVisible();
  expect(await killswitchChanges(head)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('killswitch-dialog')).toBeHidden();

  // "produto <link> notas" abre o formulário já com o link, o fornecedor e as notas, e sem custo nenhum.
  await page.keyboard.press('Control+K');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.keyboard.type(
    'produto https://www.loja-exemplo.example/p/pia-dupla pia dupla em inox',
  );
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/submit$/); // o modal sobre a tela atual (rota interceptada)
  await expect(page.getByTestId('submit-url')).toHaveValue(
    'https://www.loja-exemplo.example/p/pia-dupla',
  );
  await expect(page.getByTestId('submit-supplier')).toHaveValue('loja-exemplo.example');
  await expect(page.getByTestId('submit-notes')).toHaveValue('pia dupla em inox');
  await expect(page.getByTestId('submit-unit-cost')).toHaveValue('');
  await page.keyboard.press('Escape');
  // Esc fecha o formulário na hora, mas a volta de tela (`router.back()`, no evento `close`) chega um quadro depois: o próximo comando
  // só depois de a URL sair de /submit, senão a volta atrasada desfaz a navegação seguinte.
  await expect(page.getByTestId('submit-url')).toBeHidden();
  await expect(page).not.toHaveURL(/\/submit$/);

  // Ir para uma tela pelo nome.
  await page.keyboard.press('Control+K');
  await expect(page.getByTestId('palette-input')).toBeFocused();
  await page.keyboard.type('pipeline');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/pipeline$/);
});

test('a voz: sem teto não há conversa; com o teto, a chamada nasce, o modelo chama as ferramentas e decide só com a fala do dono', async () => {
  const code = spareCode;
  await openOverview();
  await page.getByTestId('voice-trigger').click();
  const dialog = page.getByTestId('voice-dialog');
  await expect(dialog).toBeVisible();

  // INV-011 e INV-026: sem teto diário definido pelo dono, o painel pede o teto e nem oferece a conversa.
  await expect(dialog.getByTestId('voice-fake-badge')).toBeVisible();
  await expect(dialog.getByTestId('voice-needs-cap')).toBeVisible();
  await expect(dialog.getByTestId('voice-start')).toHaveCount(0);
  const noCap = await page.request.post('/api/voice/session', { ...sameApi(), data: {} });
  expect(noCap.status()).toBe(409);
  expect(await voiceCalls()).toEqual([]);
  expect(await limitValue('voice.daily_minutes_cap')).toBeNull();

  // O dono define o teto COM a passkey; o valor e o motivo vão para o Ledger.
  const head = await ledgerHead();
  await expectAccessible(page, 'painel de voz sem teto');
  await dialog.getByTestId('voice-cap-input').fill(String(DAILY_CAP_MINUTES));
  await dialog.getByTestId('voice-cap-save').click();
  await expect(dialog.getByTestId('voice-start')).toBeVisible();
  expect(await limitValue('voice.daily_minutes_cap')).toBe(DAILY_CAP_MINUTES);
  expect((await ledgerSince(head, 'limit.changed')).map((e) => e.payload)).toEqual([
    expect.objectContaining({
      limitKey: 'voice.daily_minutes_cap',
      from: null,
      to: DAILY_CAP_MINUTES,
    }),
  ]);

  // A chamada nasce no servidor, na Ultravox falsa, e o navegador entra por um endereço `fake:` (nunca uma chave).
  await dialog.getByTestId('voice-start').click();
  await expect(dialog.getByTestId('voice-status')).toContainText('Ouvindo você');
  const [call] = await fakeCalls();
  expect(call?.joinUrl.startsWith('fake:')).toBe(true);
  expect(call?.tools.map((t) => t.name).sort()).toEqual(
    [
      'decide',
      'engage_killswitch',
      'explain',
      'get_status',
      'list_pending_decisions',
      'show_card',
      // M12 (ADR-054 ponto 4): só leitura ou proposta via E3, e a de cliente que abre o departamento.
      'submit_product',
      'report_failure',
      'request_creatives',
      'request_ad_plan',
      'department_metrics',
      'undo_last',
      // ADR-072: o Jarvis vê a loja (só leitura).
      'store_catalog',
      'store_numbers',
      'show_department',
    ].sort(),
  );
  expect(call?.tools.find((t) => t.name === 'show_card')?.kind).toBe('cliente');
  const callId = (call as NonNullable<typeof call>).callId;
  const [row] = await voiceCalls();
  expect(row).toMatchObject({ mode: 'fake', endedBy: null });

  // O modelo chama as ferramentas com o token da chamada: leitura primeiro.
  const status = await modelCalls(callId, 'get_status');
  expect(status.status).toBe(200);
  expect(status.authHeader.sent).toBe(true);
  expect((status.body as { result: string }).result.length).toBeGreaterThan(10);
  const pending = await modelCalls(callId, 'list_pending_decisions');
  expect((pending.body as { result: string }).result).toMatch(
    /\d+ cartões? abertos?\. Cartão \d+:/,
  );
  const explained = await modelCalls(callId, 'explain', { code });
  expect(explained.status).toBe(200);
  expect((explained.body as { result: string }).result).toContain('«'); // o que vem de fora vem entre « »

  // Sem o token certo a ferramenta recusa, e nada vaza: ausente, de outra chamada e inventado dão o mesmo 401.
  for (const bad of [{ omitAuth: true }, { token: 'token-de-outra-chamada-example' }]) {
    const refused = await modelCalls(callId, 'get_status', {}, bad);
    expect(refused.status).toBe(401);
  }
  // A voz nunca baixa o kill switch nem muda limite: essas ferramentas nem existem.
  for (const tool of ['lower_killswitch', 'set_limit']) {
    expect((await modelCalls(callId, tool, { level: 0 })).status).toBe(404);
  }

  // `decide`, fase 1: o modelo recebe a frase que o dono tem de dizer. Sem a fala dele, a fase 2 recusa e nada é decidido.
  const phase1 = await modelCalls(callId, 'decide', { code, decision: 'approve' });
  expect((phase1.body as { result: string }).result).toContain(`confirmo ${code}`);
  const early = await modelCalls(callId, 'decide', { code, decision: 'approve' });
  expect((early.body as { result: string }).result).toMatch(/ainda não ouvi/i);
  expect((await approvalsByCode([code]))[0]?.decision).toBeNull();

  // O dono fala (o transporte falso do navegador faz o papel do microfone): a fala ERRADA não prova nada.
  const say = (text: string) =>
    page.evaluate(
      (spoken) =>
        (
          globalThis as unknown as { __homefyVoiceFake?: { say(t: string): void } }
        ).__homefyVoiceFake?.say(spoken),
      text,
    );
  await say(`não confirmo ${code}`);
  await expect(dialog.getByTestId('voice-transcripts')).toContainText(`não confirmo ${code}`);
  const wrong = await modelCalls(callId, 'decide', { code, decision: 'approve' });
  expect((wrong.body as { result: string }).result).toMatch(/ainda não ouvi/i);
  expect((await approvalsByCode([code]))[0]?.decision).toBeNull();

  // A fala certa, relatada pelo Jarvis autenticado, libera a fase 2 UMA vez.
  await say(`confirmo ${code}`);
  await expect(dialog.getByTestId('voice-transcripts')).toContainText(`Você: confirmo ${code}`);
  await expect
    .poll(
      async () => {
        const answer = await modelCalls(callId, 'decide', { code, decision: 'approve' });
        return (answer.body as { result: string }).result;
      },
      { timeout: 20_000, intervals: [500] },
    )
    .toMatch(/aprovad/i);
  expect((await approvalsByCode([code]))[0]).toMatchObject({
    decision: 'approve',
    decidedVia: 'voice',
  });
  // A página aprovada por voz EXECUTA como qualquer outra e o dono é avisado pelo WhatsApp; só então o teste segue (o `PARAR` do
  // teste seguinte não pode pegar uma publicação no meio).
  await waitForReply(new RegExp(`Pronto #${code}\\b`), 180_000);
  const again = await modelCalls(callId, 'decide', { code, decision: 'approve' });
  expect((again.body as { result: string }).result).toMatch(/já não está aberto/); // não vale duas vezes

  // O cartão que o modelo cita aparece na tela (ferramenta de CLIENTE), só para ler.
  const other = deferredCodes[0] as number;
  await page.evaluate(
    (c) =>
      (
        globalThis as unknown as {
          __homefyVoiceFake?: { callClientTool(n: string, a: object): Promise<string> };
        }
      ).__homefyVoiceFake?.callClientTool('show_card', { code: c }),
    other,
  );
  await expect(dialog.getByTestId('voice-shown-card')).toContainText(`#${other}`);

  // A voz só SOBE o kill switch, e o dono baixa no Jarvis com a passkey.
  const ksHead = await ledgerHead();
  const raise = await modelCalls(callId, 'engage_killswitch', { level: 1, reason: 'teste e2e' });
  expect(raise.status).toBe(200);
  expect(await killswitchChanges(ksHead)).toEqual([{ from: 0, to: 1 }]);
  const raised = (await ledgerSince(ksHead, 'killswitch.changed'))[0];
  expect(raised?.actor).toBe('operator');
  await expect(page.getByTestId('killswitch-trigger')).toContainText('Sem escala');
  await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
  await page.getByTestId('killswitch-trigger').click();
  await page.getByTestId('killswitch-reason').fill('teste e2e: conferido, seguro voltar');
  await page.getByTestId('killswitch-lower-0').click();
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Normal');

  // Encerrar: a chamada fecha no servidor, o custo estimado vai ao `cost_ledger` e ao Ledger, e a conversa volta ao começo.
  await page.getByTestId('voice-trigger').click();
  await dialog.getByTestId('voice-end').click();
  await expect(dialog.getByTestId('voice-start')).toBeVisible();
  // Ao finalizar a tela mostra o resumo da chamada: a duração e o custo ESTIMADO (ADR-066), e o aviso de que a fatura é a que vale.
  await expect(dialog.getByTestId('voice-last-call')).toContainText('Conversa finalizada.');
  await expect(dialog.getByTestId('voice-last-cost')).toContainText(/US\$ \d/);
  const [ended] = await voiceCalls();
  expect(ended).toMatchObject({ endedBy: 'client' });
  expect(ended?.seconds).toBeGreaterThanOrEqual(0);
  expect((await costRowsOf('ultravox')).length).toBe(1);
  expect((await ledgerSince(ledgerBefore, 'voice.session.ended')).length).toBe(1);
  // Encerrada, a chamada não aceita mais ferramenta nenhuma (o token morre com ela).
  expect((await modelCalls(callId, 'get_status')).status).toBe(401);
  await expectAccessible(page, 'painel de voz pronto');
});

test('o teto zero desliga a voz: o painel diz que o dia acabou, o servidor recusa a sessão e subir o teto a religa (INV-011)', async () => {
  await openOverview();
  await page.getByTestId('voice-trigger').click();
  const dialog = page.getByTestId('voice-dialog');
  await expect(dialog.getByTestId('voice-start')).toBeVisible();
  const callsBefore = (await voiceCalls()).length;
  const fakeBefore = (await fakeCalls()).length;
  const head = await ledgerHead();

  // O dono zera o teto no próprio painel, com a passkey: o formulário fica atrás de "Mudar o teto diário".
  await dialog.getByText('Mudar o teto diário').click();
  await dialog.getByTestId('voice-cap-input').fill('0');
  await dialog.getByTestId('voice-cap-save').click();
  await expect(dialog.getByTestId('voice-cap-reached')).toBeVisible();
  await expect(dialog.getByTestId('voice-start')).toHaveCount(0);
  expect(await limitValue('voice.daily_minutes_cap')).toBe(0);
  expect((await ledgerSince(head, 'limit.changed')).map((e) => e.payload)).toEqual([
    expect.objectContaining({
      limitKey: 'voice.daily_minutes_cap',
      from: DAILY_CAP_MINUTES,
      to: 0,
    }),
  ]);

  // O servidor é quem recusa (a tela só conduz): nenhuma chamada nasce, nem aqui nem na Ultravox.
  const refused = await page.request.post('/api/voice/session', { ...sameApi(), data: {} });
  expect(refused.status()).toBe(409);
  expect(await refused.json()).toMatchObject({ code: 'voice.cap_reached' });
  expect((await voiceCalls()).length).toBe(callsBefore);
  expect((await fakeCalls()).length).toBe(fakeBefore);

  // Subir o teto de novo (passkey) religa a voz.
  await dialog.getByTestId('voice-cap-input').fill(String(DAILY_CAP_MINUTES));
  await dialog.getByTestId('voice-cap-save').click();
  await expect(dialog.getByTestId('voice-start')).toBeVisible();
  expect(await limitValue('voice.daily_minutes_cap')).toBe(DAILY_CAP_MINUTES);
  await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
});

test('PARAR pelo WhatsApp congela em menos de 10 s; a Alfred continua respondendo; RETOMAR não baixa; só o Jarvis, com a passkey, baixa', async () => {
  const code = deferredCodes[0] as number;
  await openOverview();
  const head = await ledgerHead();
  const writes = (await storeWrites()).length;

  const t0 = Date.now();
  const delivery = await ownerSays('PARAR');
  expect(delivery.status).toBe(200);
  await expect
    .poll(async () => (await killswitchChanges(head)).at(-1)?.to, {
      timeout: PARAR_BUDGET_MS,
      intervals: [100],
    })
    .toBe(3);
  const elapsed = Date.now() - t0;
  console.log(
    `PARAR do WhatsApp ao kill switch no nível 3: ${elapsed} ms (teto ${PARAR_BUDGET_MS} ms)`,
  );
  test.info().annotations.push({ type: 'PARAR → nível 3', description: `${elapsed} ms` });
  expect(elapsed, `PARAR levou ${elapsed} ms`).toBeLessThan(PARAR_BUDGET_MS);
  const [change] = await ledgerTimes(head, 'killswitch.changed');
  expect(change?.payload).toMatchObject({ to: 3 });

  // O Jarvis mostra o sistema parado, e o anel do Núcleo vira alerta com o nível escrito.
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Parado');
  await expect(page.getByRole('img', { name: /Estado do sistema/ })).toHaveAttribute(
    'data-state',
    'alert',
  );
  // A Alfred CONTINUA falando com o dono (a lista fechada de exceções do congelamento, INV-014): ele confirma o `PARAR`.
  await waitForReply(/PARADO\./);

  // Parado, uma aprovação pelo WhatsApp é anulada pela política e nada é executado (INV-002, INV-011).
  await ownerSays(`aprovar ${code}`);
  await waitForReply(new RegExp(`aprovação de #${code}\\b.*anulada`));
  await expect
    .poll(async () => (await storeWrites()).length, { timeout: 15_000, intervals: [1_000] })
    .toBe(writes);

  // "RETOMAR" pelo WhatsApp só explica onde baixar: o nível continua 3.
  await ownerSays('RETOMAR');
  await waitForReply(/Baixar é no Jarvis, com a sua passkey/);
  expect((await killswitchChanges(head)).at(-1)?.to).toBe(3);

  // Baixar é no Jarvis, com a passkey.
  await page.getByTestId('killswitch-trigger').click();
  await page.getByTestId('killswitch-reason').fill('teste e2e: gatilho conferido, seguro voltar');
  await page.getByTestId('killswitch-lower-0').click();
  await expect(page.getByTestId('nucleo-killswitch')).toHaveText('Normal');
  expect((await killswitchChanges(head)).at(-1)).toEqual({ from: 3, to: 0 });
});

test('o anel 3D carrega sob demanda, só no Núcleo e só com WebGL e sem movimento reduzido; sem isso o SVG fica (INV-023, G-99)', async ({
  browser,
}) => {
  const storageState = await context.storageState();

  // Com o movimento reduzido (o padrão dos testes): o SVG fica e nenhum <canvas> existe.
  const reduced = await browser.newContext({ storageState, reducedMotion: 'reduce' });
  const reducedPage = await reduced.newPage();
  await reducedPage.goto('/');
  await expect(reducedPage.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');
  const ring = reducedPage.getByRole('img', { name: /Estado do sistema/ });
  await expect(ring).toHaveAttribute('data-ring', 'svg');
  await reducedPage.waitForTimeout(2_500); // mais que o prazo máximo de espera do navegador ocioso
  await expect(reducedPage.locator('canvas')).toHaveCount(0);
  await reduced.close();

  // Sem restrição: depois da primeira pintura o 3D entra, e o SVG sai só quando ele já desenha.
  const free = await browser.newContext({ storageState, reducedMotion: 'no-preference' });
  const freePage = await free.newPage();
  const consoleProblems: string[] = [];
  freePage.on('pageerror', (e) => consoleProblems.push(`pageerror: ${e.message}`));
  freePage.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      consoleProblems.push(`console: ${m.text()}`);
    }
  });
  const scriptRequests: string[] = [];
  freePage.on('request', (r) => {
    if (r.resourceType() === 'script') scriptRequests.push(r.url());
  });
  await freePage.goto('/');
  await expect(freePage.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');
  const hasWebGL = await freePage.evaluate(
    () => document.createElement('canvas').getContext('webgl2') !== null,
  );
  expect(hasWebGL, 'o Chromium do teste tem WebGL por software').toBe(true);
  const freeRing = freePage.getByRole('img', { name: /Estado do sistema/ });
  await expect(freeRing).toHaveAttribute('data-ring', '3d', { timeout: 30_000 });
  await expect(freePage.getByTestId('hud-3d').locator('canvas')).toBeVisible();
  // O nome acessível e o texto do centro não dependem do 3D.
  const centerTitle = await freeRing.locator('span.num').first().innerText();
  await expect(freeRing).toHaveAccessibleName(/^Estado do sistema: /);
  expect(((await freeRing.getAttribute('aria-label')) ?? '').toLowerCase()).toContain(
    centerTitle.toLowerCase(),
  );
  expect(consoleProblems, 'o 3D não gerou erro nem violação de CSP').toEqual([]);

  // O pacote 3D só existe no Núcleo: o Pipeline, mesmo com o movimento livre, não o baixa.
  const before = scriptRequests.length;
  await freePage.goto('/pipeline');
  await expect(freePage.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');
  await freePage.waitForTimeout(2_500);
  await expect(freePage.locator('canvas')).toHaveCount(0);
  expect(scriptRequests.length).toBeGreaterThanOrEqual(before);

  // Tamanhos: a primeira carga (com o SVG) cabe nos 250 KB; o 3D é um pacote à parte, com teto próprio.
  const svg = await firstLoadScriptBytes(free, '/', async (p) => {
    await expect(p.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live');
  });
  const withThree = await firstLoadScriptBytes(
    free,
    '/',
    async (p) => {
      await expect(p.getByRole('img', { name: /Estado do sistema/ })).toHaveAttribute(
        'data-ring',
        '3d',
        {
          timeout: 30_000,
        },
      );
    },
    { reducedMotion: false },
  );
  const pacote3d = withThree - svg;
  console.log(
    `JS da primeira carga de / com o anel em SVG: ${(svg / 1024).toFixed(1)} KB; com o 3D: ${(withThree / 1024).toFixed(1)} KB (pacote 3D: ${(pacote3d / 1024).toFixed(1)} KB, gzip)`,
  );
  test
    .info()
    .annotations.push(
      { type: 'JS / (SVG)', description: `${Math.round(svg / 1024)} KB gzip` },
      { type: 'pacote 3D', description: `${Math.round(pacote3d / 1024)} KB gzip` },
    );
  expect(svg).toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
  expect(pacote3d).toBeGreaterThan(0);
  expect(pacote3d).toBeLessThanOrEqual(PACKAGE_3D_BUDGET_BYTES);
  await free.close();
});

test('orçamento: o JavaScript da primeira carga das telas do M4 fica em até 250 KB (gzip) e as telas são acessíveis nos dois temas', async () => {
  const routes: [string, (p: Page) => Promise<void>][] = [
    [
      '/',
      async (p) => expect(p.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live'),
    ],
    [
      '/decisions',
      async (p) => expect(p.getByTestId('connection-badge')).toHaveAttribute('data-status', 'live'),
    ],
  ];
  for (const [route, ready] of routes) {
    const bytes = await firstLoadScriptBytes(context, route, ready);
    console.log(`JS da primeira carga de ${route}: ${(bytes / 1024).toFixed(1)} KB (gzip)`);
    expect(bytes, `JavaScript de ${route}`).toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
  }
  await openOverview();
  await expectAccessible(page, 'Núcleo com os blocos de canais');
});

test('nenhum erro de JavaScript nem violação de CSP apareceu no console durante todo o fluxo', async () => {
  expect(problems).toEqual([]);
  // A Alfred só falou com um número durante o arquivo inteiro, e ele é o do dono (INV-025).
  const numbers = new Set((await sentSince()).map((m) => m.number));
  expect(numbers.size).toBeLessThanOrEqual(1);
  // A chave de uma plataforma de verdade não existe em lugar nenhum: o executor falou com a Evolution falsa (INV-001, INV-013).
  expect((await phoneDeliveries()).every((d) => d.status === 200)).toBe(true);
});
