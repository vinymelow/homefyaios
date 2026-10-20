/**
 * Contratos do catálogo (`/api/products`): as colunas do Pipeline cobrem todos os estágios, os filtros e os limites valem,
 * e o formato é estrito (campo a mais é erro). Jarvis e Alfred validam a MESMA forma.
 */
import { describe, expect, it } from 'vitest';
import {
  MACRO_STAGE_OF,
  MACRO_STAGES,
  PRODUCT_FILTERS,
  PRODUCT_STAGES,
  PipelineSummary,
  ProductDetail,
  ProductListQuery,
  ProductPage,
  ProductSummary,
  stagesOfMacro,
} from '../src';

const uuid = '0197a5c0-0000-7000-8000-000000000001';
const summary = {
  id: uuid,
  shopifyGid: 'gid://shopify/Product/8100000000001',
  handle: 'collapsible-silicone-colander',
  title: 'Collapsible Silicone Colander',
  stage: 'INTAKE',
  macroStage: 'ENTRY',
  shopifyStatus: 'ACTIVE',
  priceCents: 1299,
  hasHtml: false,
  hasText: false,
  mediaCount: 3,
  variantCount: 1,
  inventoryTotal: 42,
  unitCostCents: null,
  hasSupplier: false,
  removed: false,
  stageSince: '2026-10-10T12:00:00.000Z',
  syncedAt: '2026-10-10T12:00:00.000Z',
  flags: ['no_html', 'no_text', 'no_cost', 'no_supplier'],
};

describe('colunas do Pipeline (§13.2)', () => {
  it('todo estágio tem uma coluna, e toda coluna tem ao menos um estágio', () => {
    expect(Object.keys(MACRO_STAGE_OF).sort()).toEqual([...PRODUCT_STAGES].sort());
    for (const macro of MACRO_STAGES) expect(stagesOfMacro(macro).length, macro).toBeGreaterThan(0);
    expect(stagesOfMacro('ENTRY')).toEqual([
      'SUBMITTED',
      'INTAKE',
      'INTELLIGENCE',
      'RESEARCH',
      'NEEDS_DATA',
    ]);
    expect(stagesOfMacro('CREATION')).toEqual([
      'STRATEGY',
      'COPY',
      'PAGE_BUILD',
      'AUDIT',
      'REWORK',
    ]);
  });

  it('as colunas são as nove da Especificação, na ordem do fluxo', () => {
    expect([...MACRO_STAGES]).toEqual([
      'ENTRY',
      'CREATION',
      'BLOCKED',
      'READY',
      'PUBLISHED',
      'CREATIVES',
      'TESTING',
      'SCALING',
      'CLOSED',
    ]);
  });

  it('o que o M1 importa cai onde o dono espera: sem página em Entrada, com página em Publicado', () => {
    expect(MACRO_STAGE_OF.INTAKE).toBe('ENTRY');
    expect(MACRO_STAGE_OF.PUBLISHED).toBe('PUBLISHED');
    expect(MACRO_STAGE_OF.ARCHIVED).toBe('CLOSED');
  });
});

describe('ProductListQuery', () => {
  it('padrões: 100 por página; sem filtro', () => {
    expect(ProductListQuery.parse({})).toEqual({ limit: 100 });
  });

  it('aceita os filtros e recusa o que não existe', () => {
    for (const filter of PRODUCT_FILTERS) {
      expect(ProductListQuery.parse({ filter })).toMatchObject({ filter });
    }
    expect(ProductListQuery.safeParse({ filter: 'sem_html' }).success).toBe(false);
    expect(ProductListQuery.safeParse({ stage: 'PUBLISHEDD' }).success).toBe(false);
    expect(ProductListQuery.safeParse({ macro: 'ENTRADA' }).success).toBe(false);
  });

  it('limite entre 1 e 200 (vem como texto na URL); busca não vazia; cursor opaco', () => {
    expect(ProductListQuery.parse({ limit: '50' }).limit).toBe(50);
    for (const limit of ['0', '201', 'x', '1.5']) {
      expect(ProductListQuery.safeParse({ limit }).success, limit).toBe(false);
    }
    expect(ProductListQuery.parse({ q: '  colander  ' }).q).toBe('colander');
    expect(ProductListQuery.safeParse({ q: '   ' }).success).toBe(false);
    expect(ProductListQuery.safeParse({ cursor: 'a b' }).success).toBe(false);
    expect(ProductListQuery.safeParse({ cursor: 'eyJ0IjoiMSJ9' }).success).toBe(true);
  });
});

describe('ProductSummary e ProductPage', () => {
  it('um produto válido passa, e campo a mais é erro (estrito)', () => {
    expect(ProductSummary.parse(summary)).toEqual(summary);
    expect(ProductSummary.safeParse({ ...summary, extra: 1 }).success).toBe(false);
  });

  it('dinheiro é inteiro (INV-010) e não negativo', () => {
    expect(ProductSummary.safeParse({ ...summary, priceCents: 12.99 }).success).toBe(false);
    expect(ProductSummary.safeParse({ ...summary, priceCents: -1 }).success).toBe(false);
    expect(ProductSummary.safeParse({ ...summary, unitCostCents: 0.5 }).success).toBe(false);
  });

  it('a página tem cursor ou null', () => {
    expect(ProductPage.parse({ items: [summary], nextCursor: null }).nextCursor).toBeNull();
    expect(ProductPage.parse({ items: [], nextCursor: 'abc' }).nextCursor).toBe('abc');
    expect(ProductPage.safeParse({ items: [] }).success).toBe(false);
  });
});

describe('PipelineSummary', () => {
  const byMacro = Object.fromEntries(MACRO_STAGES.map((m) => [m, 0]));
  const base = {
    total: 68,
    byMacro: { ...byMacro, ENTRY: 26, PUBLISHED: 42 },
    pending: { noHtml: 26, noText: 29, draft: 2, noCost: 68, noSupplier: 68 },
    removed: 0,
    lastSync: null,
  };

  it('tem uma contagem para cada coluna e uma para cada pendência', () => {
    expect(PipelineSummary.parse(base)).toEqual(base);
    expect(PipelineSummary.safeParse({ ...base, byMacro: { ENTRY: 1 } }).success).toBe(false);
  });

  it('descreve a última sincronização', () => {
    const lastSync = {
      kind: 'reconcile',
      status: 'succeeded',
      startedAt: '2026-10-10T09:00:00.000Z',
      finishedAt: '2026-10-10T09:00:04.000Z',
      created: 0,
      updated: 0,
      removed: 0,
      error: null,
    };
    expect(PipelineSummary.parse({ ...base, lastSync }).lastSync).toEqual(lastSync);
    expect(
      PipelineSummary.safeParse({ ...base, lastSync: { ...lastSync, status: 'ok' } }).success,
    ).toBe(false);
  });
});

describe('ProductDetail', () => {
  it('estende o resumo com variantes, instantâneos e a linha do tempo do Ledger', () => {
    const detail = {
      ...summary,
      vendor: 'Sample Supplier A',
      productType: 'Kitchen',
      tags: ['kitchen'],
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
          sku: null,
          title: 'Default Title',
          priceCents: 1299,
          inventoryQty: 42,
        },
      ],
      snapshots: { count: 1, lastAt: '2026-10-10T12:00:00.000Z' },
      timeline: [],
    };
    expect(ProductDetail.parse(detail)).toEqual(detail);
    expect(ProductDetail.safeParse({ ...detail, variants: [{ gid: 'x' }] }).success).toBe(false);
  });
});
