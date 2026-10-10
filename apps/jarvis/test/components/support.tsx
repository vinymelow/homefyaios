/** Peças dos testes de componente (jsdom): fetch simulado por rota, QueryClient limpo, e fixtures dos contratos. */
import {
  EVENTS,
  MACRO_STAGES,
  type EventType,
  type MacroStage,
  type OverviewResponse,
  type PipelineSummary,
  type ProductDetail,
  type ProductSummary,
  type StreamEvent,
} from '@homefy/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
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

/** O store é um singleton do módulo: cada teste recomeça de "conectando". */
export const resetStore = (): void => useJarvisStore.setState({ connection: 'connecting' });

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
    payload: options.payload ?? (EVENTS[type].example as Record<string, unknown>),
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
