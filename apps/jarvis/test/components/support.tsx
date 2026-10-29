/** Peças dos testes de componente (jsdom): fetch simulado por rota, QueryClient limpo, e fixtures dos contratos. */
import {
  CREATIVE_STATUSES,
  MACRO_STAGES,
  type AgentTaskView,
  type ApprovalCard,
  type ArtifactDetail,
  type ArtifactSummary,
  type CreativeDetail,
  type CreativeProductSummary,
  type CreativesOptionsResponse,
  type CreativeStatus,
  type CreativeView,
  type DiscoveryBatch,
  type DiscoveryBatchView,
  type DiscoveryCandidate,
  type DiscoveryEvidence,
  type EventType,
  type FactView,
  type LibraryListResponse,
  type LibraryPageDetail,
  type LimitView,
  type MacroStage,
  type OverviewResponse,
  type PipelineSummary,
  type PolicyDecisionView,
  type ProductActionView,
  type ProductDetail,
  type ProductStorePage,
  type ProductSummary,
  type ProposalDetail,
  type RunStepView,
  type RunView,
  type StreamEvent,
} from '@homefy/contracts';
import { EVENT_EXAMPLES } from '@homefy/contracts/event-examples';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import type { LibraryImageItem, LibraryPageItem, LibraryVideoItem } from '@/lib/library';
import { useJarvisStore } from '@/lib/store';

export const json = (status: number, body?: unknown): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

export const problem = (status: number, code: string, detail: string): Response =>
  new Response(JSON.stringify({ type: `urn:homefy:problem:${code}`, status, code, detail }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });

export interface Call {
  /** `GET /api/overview` */
  key: string;
  url: string;
  method: string;
  body: unknown;
  headers: Record<string, string>;
}
type Handler = (call: Call) => Response | Promise<Response>;

/**
 * Troca o `fetch` por um que responde por `MÉTODO /caminho` (sem a query). Rota não simulada falha o teste em vez de
 * devolver algo inventado. Devolve as chamadas feitas, na ordem.
 */
export function mockApi(routes: Record<string, Handler>): {
  calls: Call[];
  to: (key: string) => Call[];
} {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const call: Call = {
        key: `${method} ${url.split('?')[0]}`,
        url,
        method,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        headers: (init?.headers ?? {}) as Record<string, string>,
      };
      calls.push(call);
      const handler = routes[call.key];
      if (!handler) throw new Error(`rota não simulada: ${call.key}`);
      return handler(call);
    }),
  );
  return { calls, to: (key) => calls.filter((c) => c.key === key) };
}

export function renderWithQuery(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000, gcTime: Infinity } },
  });
  // `wrapper` (e não um elemento em volta) para o `rerender` do teste manter o provedor.
  const view = render(ui, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  return { client, ...view };
}

/** O store é um singleton do módulo: cada teste recomeça de "conectando" e sem pedidos da paleta. */
export const resetStore = (): void =>
  useJarvisStore.setState({
    connection: 'connecting',
    armRequest: null,
    killswitchRequest: null,
    submitPrefill: null,
  });

export const overview = (over: Partial<OverviewResponse> = {}): OverviewResponse => ({
  generatedAt: '2026-10-10T12:00:00.000Z',
  environment: 'local',
  connectorsMode: 'fake',
  killswitch: {
    level: 0,
    changedAt: '2026-10-10T11:00:00.000Z',
    changedBy: 'system',
    reason: 'estado inicial',
  },
  ledger: { head: 42, eventsLast24h: 17 },
  approvals: { open: 0, oldestRequestedAt: null, nextExpiresAt: null },
  channels: {
    whatsapp: {
      state: 'idle',
      queued: 0,
      failedLast24h: 0,
      lastSentAt: null,
      lastReceivedAt: null,
      degraded: [],
      cardsToday: 0,
      cardsPerDayMax: 5,
      quietNow: false,
    },
    voice: {
      state: 'needs_cap',
      mode: 'fake',
      capMinutes: null,
      usedSeconds: 0,
      remainingSeconds: null,
      openCall: null,
      idleCloseSeconds: 30,
      wakeWordDefault: false,
    },
  },
  ...over,
});

export const withLevel = (level: 0 | 1 | 2 | 3): OverviewResponse =>
  overview({
    killswitch: {
      level,
      changedAt: '2026-10-10T11:30:00.000Z',
      changedBy: 'operator',
      reason: 'teste',
    },
  });

/** Um evento do Ledger com o payload de exemplo do catálogo (ou o informado). */
export function ledgerEvent(
  seq: number,
  type: EventType,
  options: {
    payload?: Record<string, unknown>;
    actor?: string;
    subject?: { type: string; id: string };
  } = {},
): StreamEvent {
  return {
    seq,
    id: '0197a5c0-0000-7000-8000-000000000001',
    type,
    ts: '2026-10-10T12:00:00.000Z',
    subject: options.subject ?? { type: 'catalog', id: 'c-1' },
    actor: options.actor ?? 'system',
    correlationId: '0197a5c0-0000-7000-8000-000000000002',
    payload: options.payload ?? (EVENT_EXAMPLES[type] as Record<string, unknown>),
  };
}

export const ledgerPage = (...items: StreamEvent[]) => ({ items, nextCursor: null });

// --- Catálogo (M1) ---------------------------------------------------------------------------------

let productSeq = 0;
/** Um produto do catálogo com o que o espelho da Shopify traz; cada teste muda só o que quer provar. */
export function productSummary(over: Partial<ProductSummary> = {}): ProductSummary {
  productSeq += 1;
  const n = String(productSeq).padStart(12, '0');
  return {
    id: `0197a5c0-0000-7000-8000-${n}`,
    shopifyGid: `gid://shopify/Product/${8_100_000_000_000 + productSeq}`,
    handle: `produto-${productSeq}`,
    title: `Produto ${productSeq}`,
    stage: 'PUBLISHED',
    macroStage: 'PUBLISHED',
    shopifyStatus: 'ACTIVE',
    priceCents: 1299,
    hasHtml: true,
    hasText: true,
    mediaCount: 2,
    variantCount: 1,
    inventoryTotal: 10,
    unitCostCents: null,
    hasSupplier: false,
    removed: false,
    stageSince: '2026-10-10T12:00:00.000Z',
    syncedAt: '2026-10-10T12:00:00.000Z',
    flags: ['no_cost', 'no_supplier'],
    ...over,
  };
}

/** Um produto sem página: entra em "Entrada" (INTAKE) e carrega as pendências de HTML e texto. */
export const pendingProduct = (over: Partial<ProductSummary> = {}): ProductSummary =>
  productSummary({
    stage: 'INTAKE',
    macroStage: 'ENTRY',
    hasHtml: false,
    hasText: false,
    flags: ['no_html', 'no_text', 'no_cost', 'no_supplier'],
    ...over,
  });

export const productPage = (items: ProductSummary[], nextCursor: string | null = null) => ({
  items,
  nextCursor,
});

const ZERO_COLUMNS = Object.fromEntries(MACRO_STAGES.map((m) => [m, 0])) as Record<
  MacroStage,
  number
>;

export function pipelineSummary(over: Partial<PipelineSummary> = {}): PipelineSummary {
  return {
    total: 68,
    byMacro: { ...ZERO_COLUMNS, ENTRY: 26, PUBLISHED: 42 },
    pending: { noHtml: 26, noText: 29, draft: 2, noCost: 68, noSupplier: 68 },
    removed: 0,
    lastSync: {
      kind: 'full',
      status: 'succeeded',
      startedAt: '2026-10-10T12:00:00.000Z',
      finishedAt: '2026-10-10T12:00:04.000Z',
      created: 68,
      updated: 0,
      removed: 0,
      error: null,
    },
    ...over,
  };
}

export function productDetail(over: Partial<ProductDetail> = {}): ProductDetail {
  return {
    ...productSummary(),
    vendor: 'Sample Supplier A',
    productType: 'Kitchen',
    tags: ['kitchen', 'bestseller'],
    seoTitle: null,
    seoDescription: null,
    category: null,
    market: 'US',
    sourceUrl: null,
    shippingCostCents: null,
    regulated: false,
    shopifyCreatedAt: '2025-11-01T15:00:00.000Z',
    shopifyUpdatedAt: '2025-11-04T15:00:00.000Z',
    variants: [
      {
        gid: 'gid://shopify/ProductVariant/1',
        sku: 'SMP-001-1',
        title: 'Default Title',
        priceCents: 1299,
        inventoryQty: 10,
      },
    ],
    snapshots: { count: 1, lastAt: '2026-10-10T12:00:00.000Z' },
    timeline: [],
    ...over,
  };
}

// --- Product Engine (M2): decisões, fatos, artefatos e execuções -----------------------------------------

let seq = 0;
/** Um UUID v7 válido e único dentro do teste. */
export const uid = (): string => {
  seq += 1;
  return `0197a5c0-0000-7000-8000-${String(seq).padStart(12, '0')}`;
};

export function policyDecision(over: Partial<PolicyDecisionView> = {}): PolicyDecisionView {
  return {
    id: uid(),
    moment: 'request',
    decision: 'REQUIRE_APPROVAL',
    ruleIds: ['POL-PAGE-001'],
    reason: 'Publicar página está no nível 1 de autonomia: toda página passa por você.',
    failed: [{ fact: 'product.page_matches_shopify', op: 'eq', expected: true, observed: null }],
    facts: { 'audit.verdict': 'PASS', 'audit.html_bytes': 61_440, 'audit.issue_count': 0 },
    policyVersion: 'a1b2c3d4e5f6',
    evaluatedAt: '2026-10-10T12:00:00.000Z',
    ...over,
  };
}

let cardSeq = 213;
export function approvalCard(over: Partial<ApprovalCard> = {}): ApprovalCard {
  cardSeq += 1;
  const productId = uid();
  return {
    shortCode: cardSeq,
    approvalId: uid(),
    proposalId: uid(),
    status: 'awaiting_approval',
    actionType: 'shopify.publish_page',
    risk: 'low',
    moneyAtRiskCents: 0,
    rationale: 'A página passou pelo Auditor (PASS) e está pronta para a loja.',
    requestedAt: '2026-10-10T10:00:00.000Z',
    expiresAt: '2026-10-12T10:00:00.000Z',
    decision: null,
    decidedAt: null,
    decidedVia: null,
    note: null,
    selection: null,
    defersLeft: 2,
    strongRequired: false,
    product: { id: productId, title: 'Organizador de pia', stage: 'STAGED' },
    runId: uid(),
    summary: {
      kind: 'publish_page',
      htmlArtifactId: uid(),
      bytes: 12_595,
      sections: ['promise', 'benefits', 'faq'],
      verdict: 'PASS',
      issueCount: 0,
      assets: [],
    },
    policy: [policyDecision()],
    ...over,
  };
}

type RoundSummaryData = Extract<ApprovalCard['summary'], { kind: 'creative_round' }>;

/** Os três ganchos de um conceito da rodada: o terceiro é só visual (sem fala). */
const roundHooks = (
  prefix: string,
): Array<{ id: string; type: string; line: string; visual: string }> =>
  (['question', 'bold_statement', 'visual_surprise'] as const).map((type, index) => ({
    id: `h${index + 1}`,
    type,
    line: index === 2 ? '' : `${prefix} gancho ${index + 1}`,
    visual: `${prefix} cena ${index + 1}`,
  }));

/** O cartão da rodada de criativos (a porta 4, ADR-043): dois conceitos de três ganchos, o Auditor aprovou. */
export function roundCard(
  over: Partial<ApprovalCard> = {},
  summary: Partial<RoundSummaryData> = {},
): ApprovalCard {
  return approvalCard({
    actionType: 'creatives.approve_round',
    moneyAtRiskCents: 1260,
    rationale:
      'Aprovar a rodada de criativos: 2 conceitos e 6 vídeos, até US$ 12,60 no pior caso. O Auditor já aprovou os roteiros; nenhum vídeo é gerado antes da sua resposta.',
    summary: {
      kind: 'creative_round',
      briefArtifactId: uid(),
      concepts: [
        {
          id: 'c1',
          type: 'new',
          angle: 'Bancada livre - tests: a dor do espaço',
          format: 'Demonstração rápida',
          persona: 'Dona de casa',
          setting: 'Cozinha pequena',
          proofType: 'Antes e depois',
          productionMode: 'PRODUCT_DEMO',
          lengthSeconds: 15,
          hooks: roundHooks('c1'),
        },
        {
          id: 'c2',
          type: 'iteration',
          angle: 'Presente prático - tests: o gancho do presente',
          format: 'Depoimento em primeira pessoa',
          persona: 'Filho que presenteia',
          setting: 'Sala de estar',
          proofType: 'Uso real',
          productionMode: 'AI_PRESENTER_DEMO',
          lengthSeconds: 75,
          hooks: roundHooks('c2'),
        },
      ],
      videos: 6,
      totalSeconds: 270,
      providers: ['fake'],
      worstCaseCents: 1260,
      caps: {
        perVideoCents: 600,
        dailyCents: 10_000,
        perProductMicros: 50_000_000,
        spentTodayCents: 250,
      },
      verdict: 'PASS',
      issueCount: 0,
      ...summary,
    },
    policy: [
      policyDecision({
        ruleIds: ['POL-ROUND-001'],
        reason:
          'Esta ação está no nível 0 de autonomia e só é liberada sozinha a partir do nível 4.',
        failed: [],
        facts: { 'creative.audit_passed': true, 'autonomy.level': 0 },
      }),
    ],
    ...over,
  });
}

export const approvalPage = (items: ApprovalCard[], nextCursor: string | null = null) => ({
  items,
  nextCursor,
});

export function factView(over: Partial<FactView> = {}): FactView {
  return {
    id: uid(),
    key: 'dimensions.width',
    value: '30',
    unit: 'cm',
    class: 'INFERENCE',
    evidence: {
      id: uid(),
      kind: 'supplier_page',
      url: 'https://supplier.example/item/organizer',
      fetchedAt: '2026-10-10T09:00:00.000Z',
    },
    verifiedBy: null,
    verifiedAt: null,
    supersededBy: null,
    createdAt: '2026-10-10T09:05:00.000Z',
    citedBy: 1,
    ...over,
  };
}

export function artifactSummary(over: Partial<ArtifactSummary> = {}): ArtifactSummary {
  return {
    id: uid(),
    kind: 'html',
    version: 1,
    status: 'audited',
    createdAt: '2026-10-10T11:00:00.000Z',
    agent: 'A4',
    taskId: uid(),
    simulated: false,
    ...over,
  };
}

export function artifactDetail(
  over: Partial<ArtifactDetail> = {},
  productId: string = uid(),
): ArtifactDetail {
  return {
    ...artifactSummary(),
    productId,
    content: {
      html: '<h2>Organize a pia</h2><p>Cabe em 30 cm.</p><img src="https://cdn.example/x.jpg" alt="Organizador aberto"><a href="https://evil.example">comprar</a>',
      bytes: 128,
      sections: ['promise', 'benefits'],
      images_used: [],
      missing_assets: [{ need: 'Foto em uso', why: 'A página pede prova visual' }],
      validation_report: { passed: true, errors: [], self_check: [] },
    },
    claims: [],
    page: {
      copyArtifactId: null,
      textRuns: [
        { location: 'promise/h2', text: 'Organize a pia', claimId: null, factIds: [] },
        { location: 'benefits/p', text: 'Cabe em 30 cm.', claimId: 'C-1', factIds: [] },
      ],
    },
    ...over,
  };
}

export function agentTask(over: Partial<AgentTaskView> = {}): AgentTaskView {
  return {
    id: uid(),
    agent: 'A1',
    model: 'sonnet',
    promptVersion: 'a1b2c3d4e5f6',
    status: 'succeeded',
    numTurns: 3,
    inputTokens: 1200,
    outputTokens: 340,
    costUsdMicros: 84_500,
    durationMs: 4200,
    simulated: false,
    error: null,
    createdAt: '2026-10-10T11:00:00.000Z',
    finishedAt: '2026-10-10T11:00:04.000Z',
    ...over,
  };
}

export function runStep(over: Partial<RunStepView> = {}): RunStepView {
  return {
    id: uid(),
    key: 'intake',
    attempt: 1,
    seq: 1,
    status: 'succeeded',
    label: 'TEST',
    failure: null,
    message: null,
    startedAt: '2026-10-10T11:00:00.000Z',
    endedAt: '2026-10-10T11:00:04.000Z',
    outputArtifact: null,
    task: agentTask(),
    proposalId: null,
    ...over,
  };
}

export function runView(over: Partial<RunView> = {}): RunView {
  return {
    id: uid(),
    playbookId: 'PLB-SALES-001',
    playbookVersion: '1.1.0',
    state: 'running',
    currentStep: 'research',
    blockReason: null,
    blockMessage: null,
    startedAt: '2026-10-10T11:00:00.000Z',
    endedAt: null,
    slaDueAt: null,
    costUsdMicros: 84_500,
    canRetry: false,
    canCancel: true,
    lastControl: null,
    steps: [runStep()],
    ...over,
  };
}

// --- Publicação e reversão (M3) -------------------------------------------------------------------------

/** Uma ação do executor numa página (a lista da aba Publicações). Por padrão: publicada, aprovada no cartão #214, com o snapshot de antes. */
export function productAction(over: Partial<ProductActionView> = {}): ProductActionView {
  return {
    id: uid(),
    proposalId: uid(),
    kind: 'publish_page',
    status: 'succeeded',
    startedAt: '2026-10-10T12:00:00.000Z',
    finishedAt: '2026-10-10T12:00:03.000Z',
    error: null,
    failureCode: null,
    approvalCode: 214,
    snapshot: { id: uid(), takenAt: '2026-10-10T11:59:59.000Z', hash: 'ab'.repeat(32) },
    revertsActionId: null,
    canRevert: false,
    cannotRevertReason: null,
    ...over,
  };
}

/** A foto da página como a loja a tinha (o que `GET /api/products/:id/store-page` devolve). */
export function storePage(
  over: Partial<NonNullable<ProductStorePage['page']>> = {},
): ProductStorePage {
  return {
    page: {
      snapshotId: uid(),
      reason: 'nightly',
      takenAt: '2026-10-10T04:00:00.000Z',
      html: '<h2>Página antiga da loja</h2><p>Descrição de antes.</p>',
      seoTitle: null,
      seoDescription: null,
      ...over,
    },
  };
}

/** A proposta com a ação que o executor fez nela (o andamento da execução no cartão). */
export function proposalDetail(over: Partial<ProposalDetail> = {}): ProposalDetail {
  return {
    id: uid(),
    runId: null,
    proposedBy: 'orchestrator',
    actionType: 'shopify.publish_page',
    target: {},
    payload: {},
    rationale: 'A página passou pelo Auditor (PASS) e está pronta para a loja.',
    risk: 'low',
    moneyAtRiskCents: 0,
    status: 'executed',
    expiresAt: '2026-10-12T10:00:00.000Z',
    createdAt: '2026-10-10T10:00:00.000Z',
    decisions: [],
    approval: null,
    action: null,
    ...over,
  };
}

export const proposalAction = (
  over: Partial<NonNullable<ProposalDetail['action']>> = {},
): NonNullable<ProposalDetail['action']> => ({
  id: uid(),
  executor: 'X1',
  status: 'succeeded',
  externalRef: 'gid://shopify/Product/8100000000001',
  startedAt: '2026-10-10T12:00:00.000Z',
  finishedAt: '2026-10-10T12:00:03.000Z',
  error: null,
  reversible: true,
  ...over,
});

/** O jsdom ainda não implementa <dialog>.showModal()/close(): o mínimo que as telas usam (chamar em `beforeEach`). */
export function stubDialog(): void {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

// --- Criativos (M5) --------------------------------------------------------------------------------------

const ALL_CHECKS = [
  'CK-FORMAT',
  'CK-ASPECT',
  'CK-DURATION',
  'CK-SIZE',
  'CK-AUDIO',
  'CK-SCRIPT',
  'CK-DISCLOSURE',
  'CK-NAME',
  'CK-PRODUCT',
  'CK-TEXT',
  'CK-BRANDS',
] as const;
export const passingChecks = (): CreativeView['checks'] =>
  ALL_CHECKS.map((id) => ({ id, result: 'pass' as const, detail: `${id} confere` }));

let creativeSeq = 0;
/** Um vídeo na revisão do dono, com tudo passando; cada teste muda só o que quer provar. */
export function creativeView(over: Partial<CreativeView> = {}): CreativeView {
  creativeSeq += 1;
  const conceptId = over.conceptId ?? 'c1';
  const hookId = over.hookId ?? 'h1';
  return {
    id: uid(),
    productId: '0197a5c0-0000-7000-8000-0000000000b1',
    productTitle: 'Organizador de geladeira',
    name: `organizador-de-geladeira_${conceptId}_${hookId}_v1`,
    status: 'in_review',
    conceptId,
    hookId,
    variant: 1,
    angle: 'Antes e depois - tests: o contraste vende',
    format: 'UGC demonstração',
    persona: 'Dona de casa',
    setting: 'Cozinha',
    proofType: 'demo',
    productionMode: 'AI_PRESENTER_DEMO',
    aiDisclosure: true,
    aiLabelApplied: false,
    provider: 'fake',
    simulated: true,
    hookLine: `Olha só o que cabe aqui ${creativeSeq}`,
    lengthSeconds: 10,
    estimateUsdMicros: 840_000,
    costUsdMicros: 840_000,
    media: { bytes: 200_000, durationMs: 10_000, width: 1080, height: 1920, hasAudio: true },
    checksPassed: true,
    checks: passingChecks(),
    auditVerdict: 'PASS',
    auditIssueCount: 0,
    rejectedBy: null,
    reviewRequiredReason: 'first_in_category',
    reviewReasons: [],
    reviewedAt: null,
    reviewedVia: null,
    failureCode: null,
    failureMessage: null,
    createdAt: '2026-10-10T10:00:00.000Z',
    updatedAt: '2026-10-10T10:05:00.000Z',
    ...over,
  };
}

export function creativeDetail(
  over: Partial<CreativeDetail> = {},
  creative: CreativeView = creativeView(),
): CreativeDetail {
  return {
    creative,
    script: {
      cta: 'Compre agora',
      beats: [
        {
          beat: 'hook',
          time: '0-3s',
          visual: 'Geladeira bagunçada',
          spoken: creative.hookLine,
          onScreen: 'Antes',
          productAction: 'Mostra o organizador',
          facts: 2,
        },
        {
          beat: 'cta',
          time: '3-10s',
          visual: 'Geladeira organizada',
          spoken: 'Compre agora',
          onScreen: '',
          productAction: 'Aponta o link',
          facts: 1,
        },
      ],
      voice: 'feminina, animada',
      captions: true,
      shots: ['plano médio da geladeira'],
      assetsNeeded: [],
    },
    auditIssues: [],
    reviews: [],
    visualSource: 'simulated',
    ...over,
  };
}

/** Todos os onze estados, com zero; `counts({ in_review: 2 })`. */
export const counts = (
  some: Partial<Record<CreativeStatus, number>> = {},
): Record<CreativeStatus, number> =>
  Object.fromEntries(CREATIVE_STATUSES.map((status) => [status, some[status] ?? 0])) as Record<
    CreativeStatus,
    number
  >;

export function creativeProductSummary(
  over: Partial<CreativeProductSummary> = {},
): CreativeProductSummary {
  const byStatus = over.counts ?? counts({ in_review: 2, approved: 1, requested: 3 });
  return {
    productId: uid(),
    title: 'Organizador de geladeira',
    stage: 'CREATIVES',
    total: Object.values(byStatus).reduce((sum, n) => sum + n, 0),
    counts: byStatus,
    run: null,
    canRequest: false,
    lastActivityAt: '2026-10-10T11:00:00.000Z',
    ...over,
  };
}

export const creativesSummary = (products: CreativeProductSummary[], inReview?: number) => ({
  products,
  inReview: inReview ?? products.reduce((sum, product) => sum + product.counts.in_review, 0),
});

export function creativesOptions(
  over: Partial<CreativesOptionsResponse> = {},
): CreativesOptionsResponse {
  return {
    concepts: 5,
    hooksPerConcept: 3,
    defaultProvider: 'kling',
    minApprovedForTest: 3,
    simulated: false,
    providers: [
      {
        id: 'kling',
        commercialUseOk: true,
        verified: false,
        pricePerSecondUsdMicros: 84_000,
        allowedSeconds: [5, 10],
      },
      {
        id: 'veo',
        commercialUseOk: false,
        verified: false,
        pricePerSecondUsdMicros: 400_000,
        allowedSeconds: [4, 6, 8],
      },
    ],
    ...over,
  };
}

export const VIDEO_LIMIT_ITEMS: LimitView[] = [
  {
    key: 'voice.daily_minutes_cap',
    label: 'Teto diário de voz',
    unit: 'minutos por dia',
    min: 0,
    max: 600,
    integer: true,
    value: null,
    updatedAt: null,
    reference: null,
  },
  {
    key: 'ai.video_max_cents',
    label: 'Teto por vídeo',
    unit: 'centavos de dólar por vídeo',
    min: 0,
    max: 10_000,
    integer: true,
    value: null,
    updatedAt: null,
    reference: 600,
  },
  {
    key: 'ai.daily_cap_cents',
    label: 'Teto diário de IA e vídeo',
    unit: 'centavos de dólar por dia',
    min: 0,
    max: 1_000_000,
    integer: true,
    value: null,
    updatedAt: null,
    reference: 4000,
  },
  {
    key: 'ai.cost_per_product_cap_micros',
    label: 'Teto de IA e vídeo por produto',
    unit: 'micro-dólares por produto',
    min: 0,
    max: 10_000_000_000,
    integer: true,
    value: null,
    updatedAt: null,
    reference: null,
  },
  ...(
    [
      [
        'ai.site.image_max_cents',
        'Teto por imagem da página',
        'centavos de dólar por imagem',
        10_000,
      ],
      [
        'ai.site.daily_cap_cents',
        'Teto de imagens da página por dia',
        'centavos de dólar por dia',
        1_000_000,
      ],
      [
        'ai.site.per_product_cap_cents',
        'Teto de imagens da página por produto',
        'centavos de dólar por produto',
        1_000_000,
      ],
    ] as const
  ).map(([key, label, unit, max]): LimitView => ({
    key,
    label,
    unit,
    min: 0,
    max,
    integer: true,
    value: null,
    updatedAt: null,
    reference: null,
  })),
];

/** Os tetos como a Alfred os devolve; `limits({ 'ai.video_max_cents': 600 })` define alguns. */
export const limits = (defined: Record<string, number> = {}): { items: LimitView[] } => ({
  items: VIDEO_LIMIT_ITEMS.map((item) =>
    item.key in defined
      ? { ...item, value: defined[item.key] ?? null, updatedAt: '2026-10-10T12:00:00.000Z' }
      : item,
  ),
});

/** O dossiê de um candidato da Descoberta, completo e honesto; cada teste muda só o que quer provar. */
export function discoveryEvidence(over: Partial<DiscoveryEvidence> = {}): DiscoveryEvidence {
  return {
    ad: {
      platform: 'facebook',
      profile: 'Casa & Cozinha Store',
      creativeKind: 'video',
      summary: 'Uma mão dobra o escorredor e guarda na gaveta.',
      landingUrl: 'https://loja-concorrente.example/produtos/escorredor',
      daysRunning: 73,
    },
    offer: { text: 'Leve 2 e pague 1,5', priceCents: 2990 },
    page: {
      hasVideo: true,
      imageCount: 8,
      structure: ['herói', 'benefícios', 'prova', 'FAQ'],
      triggers: ['social_proof', 'guarantee', 'urgency_timer', 'novo_gatilho'],
      hasReviews: true,
      reviewCount: 128,
      hasUpsell: true,
      hasCrossSell: false,
      copySnapshot: 'Guarde tudo em segundos. Cabe em qualquer gaveta.',
    },
    confidence: 'high',
    limitations: ['Não deu para ver o custo do fornecedor.', 'A página de checkout não abriu.'],
    ...over,
  };
}

let candidateSeq = 0;
export function discoveryCandidate(over: Partial<DiscoveryCandidate> = {}): DiscoveryCandidate {
  candidateSeq += 1;
  return {
    id: uid(),
    source: 'winninghunter',
    sourceUrls: [
      'https://www.facebook.com/ads/library/?id=1',
      'https://loja-concorrente.example/produtos/escorredor?ref=ad',
    ],
    retrievedAt: '2026-10-18T10:00:00.000Z',
    title: `Escorredor dobrável ${candidateSeq}`,
    evidence: discoveryEvidence(),
    score: 82,
    status: 'recommended',
    reason: 'Anúncio há 73 dias, página com prova social e garantia.',
    briefArtifactId: null,
    productId: null,
    ...over,
  };
}

export function discoveryBatch(over: Partial<DiscoveryBatch> = {}): DiscoveryBatch {
  return {
    id: uid(),
    source: 'winninghunter',
    trigger: 'weekly',
    status: 'closed',
    openedAt: '2026-10-18T10:00:00.000Z',
    closedAt: '2026-10-18T10:20:00.000Z',
    target: 10,
    found: 12,
    recommended: 7,
    shortReason: null,
    ...over,
  };
}

export const discoveryView = (
  candidates: DiscoveryCandidate[],
  batch: Partial<DiscoveryBatch> = {},
): DiscoveryBatchView => ({ batch: discoveryBatch(batch), candidates });

// --- Biblioteca (M5b, T-530) ----------------------------------------------------------------------------

const LIBRARY_PRODUCT = {
  productId: '0197a5c0-0000-7000-8000-00000000a001',
  productTitle: 'Escova Elétrica Pro',
};

export const libraryPage = (over: Partial<LibraryPageItem> = {}): LibraryPageItem => ({
  kind: 'page',
  id: uid(),
  ...LIBRARY_PRODUCT,
  createdAt: '2026-10-20T12:00:00.000Z',
  simulated: false,
  version: 1,
  status: 'draft',
  bytes: 2048,
  ...over,
});

export const libraryPageDetail = (
  item: LibraryPageItem,
  html = '<h1>Escova</h1><p>Leve e silenciosa.</p>',
): LibraryPageDetail => ({
  id: item.id,
  productId: item.productId,
  productTitle: item.productTitle,
  createdAt: item.createdAt,
  simulated: item.simulated,
  version: item.version,
  status: item.status,
  html,
  bytes: html.length,
  filename: `escova_pagina_v${item.version}.html`,
});

export const libraryVideo = (over: Partial<LibraryVideoItem> = {}): LibraryVideoItem => ({
  kind: 'video',
  id: uid(),
  ...LIBRARY_PRODUCT,
  createdAt: '2026-10-20T13:00:00.000Z',
  simulated: false,
  name: 'escova_ugc_demo_v1',
  status: 'approved',
  hasMedia: true,
  bytes: 1_572_864,
  aiGenerated: true,
  ...over,
});

export const libraryImage = (over: Partial<LibraryImageItem> = {}): LibraryImageItem => ({
  kind: 'image',
  id: uid(),
  ...LIBRARY_PRODUCT,
  createdAt: '2026-10-20T14:00:00.000Z',
  simulated: false,
  name: 'escova_hero_1',
  slot: 'v1',
  assetKind: 'image',
  provenance: 'authentic',
  status: 'approved',
  mime: 'image/png',
  bytes: 40_960,
  width: 1200,
  height: 800,
  alt: 'Escova elétrica na bancada do banheiro',
  costUsdMicros: null,
  ...over,
});

export const libraryList = (
  items: LibraryListResponse['items'],
  counts: Partial<LibraryListResponse['counts']> = {},
): LibraryListResponse => ({
  items,
  counts: {
    page: items.filter((i) => i.kind === 'page').length,
    image: items.filter((i) => i.kind === 'image').length,
    video: items.filter((i) => i.kind === 'video').length,
    ...counts,
  },
});
