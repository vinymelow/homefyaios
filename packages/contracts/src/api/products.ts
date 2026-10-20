/**
 * DTOs do catálogo (`GET /api/products`, `GET /api/products/:id`, `GET /api/products/summary`), IMPLEMENTATION.md §11.2
 * e §13.2. O Jarvis importa estes mesmos tipos: uma mudança aqui quebra a compilação dos dois lados.
 *
 * No M1 o catálogo vem da Shopify (o "espelho"): título, preço, se a página tem HTML e texto, variantes e estoque. Custo,
 * fornecedor e o estágio do pipeline são do dono e do orquestrador e entram vazios na importação.
 */
import { z } from 'zod';
import { IsoDateTime, NonNegativeCents, PRODUCT_STAGES, ProductStage, Uuid } from '../primitives';
import { StreamEvent } from './stream';

// --- Colunas do Pipeline (macroestágios) ----------------------------------------------------------

export const MACRO_STAGES = [
  'ENTRY',
  'CREATION',
  'BLOCKED',
  'READY',
  'PUBLISHED',
  'CREATIVES',
  'TESTING',
  'SCALING',
  'CLOSED',
] as const;
export const MacroStage = z.enum(MACRO_STAGES);
export type MacroStage = z.infer<typeof MacroStage>;

/**
 * Em qual coluna cada estágio aparece (§13.2: Entrada, Criação, Bloqueado, Pronto para publicar, Publicado, Criativos,
 * Em teste, Escala, Encerrado). A Especificação nomeia as colunas e dá os limites de duas; os demais estágios
 * (`PAUSED_STOCK`, `AD_TEST_READY`, `LEARN`, `FATIGUE`) foram encaixados pelo sentido (RECONCILIATION.md, G-15).
 * `Record` completo: um estágio novo sem coluna não compila.
 */
export const MACRO_STAGE_OF: Readonly<Record<ProductStage, MacroStage>> = {
  SUBMITTED: 'ENTRY',
  INTAKE: 'ENTRY',
  INTELLIGENCE: 'ENTRY',
  RESEARCH: 'ENTRY',
  // O candidato à espera de um dado que falta (M5a, ADR-044): ainda na triagem, na coluna Entrada.
  NEEDS_DATA: 'ENTRY',
  STRATEGY: 'CREATION',
  COPY: 'CREATION',
  PAGE_BUILD: 'CREATION',
  AUDIT: 'CREATION',
  REWORK: 'CREATION',
  BLOCKED: 'BLOCKED',
  PAUSED_STOCK: 'BLOCKED',
  STAGED: 'READY',
  PUBLISHED: 'PUBLISHED',
  CREATIVE_BRIEF: 'CREATIVES',
  CREATIVES: 'CREATIVES',
  CREATIVE_REVIEW: 'CREATIVES',
  AD_TEST_READY: 'TESTING',
  TESTING: 'TESTING',
  LEARN: 'TESTING',
  SCALING: 'SCALING',
  FATIGUE: 'SCALING',
  KILLED: 'CLOSED',
  ARCHIVED: 'CLOSED',
};

export const stagesOfMacro = (macro: MacroStage): ProductStage[] =>
  PRODUCT_STAGES.filter((stage) => MACRO_STAGE_OF[stage] === macro);

// --- Pendências (filtros do Pipeline) -----------------------------------------------------------

/**
 * As pendências que o Pipeline sabe filtrar.
 *  - `no_html`    a página não tem `descriptionHtml` (a pendência do M3: 26 na loja segundo o Blueprint);
 *  - `no_text`    a página não tem texto puro (inclui as que só têm imagem);
 *  - `draft`      rascunho na Shopify;
 *  - `no_cost`    sem custo unitário (sem ele o produto não entra em teste de anúncio, §13.2);
 *  - `no_supplier` sem fornecedor;
 *  - `removed`    sumiu da Shopify (a linha é mantida, INV-006).
 */
export const PRODUCT_FILTERS = [
  'no_html',
  'no_text',
  'draft',
  'no_cost',
  'no_supplier',
  'removed',
] as const;
export const ProductFilter = z.enum(PRODUCT_FILTERS);
export type ProductFilter = z.infer<typeof ProductFilter>;

// --- Lista --------------------------------------------------------------------------------------

export const PRODUCTS_DEFAULT_LIMIT = 100;
export const PRODUCTS_MAX_LIMIT = 200;

export const ProductListQuery = z.object({
  stage: ProductStage.optional(),
  macro: MacroStage.optional(),
  filter: ProductFilter.optional(),
  /** Busca por parte do título ou do handle (sem distinguir maiúsculas). */
  q: z.string().trim().min(1).max(100).optional(),
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,200}$/, 'cursor inválido')
    .optional(),
  limit: z.coerce.number().int().min(1).max(PRODUCTS_MAX_LIMIT).default(PRODUCTS_DEFAULT_LIMIT),
});
export type ProductListQuery = z.infer<typeof ProductListQuery>;

export const ShopifyStatus = z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']);

export const ProductSummary = z.strictObject({
  id: Uuid,
  shopifyGid: z.string().nullable(),
  handle: z.string().nullable(),
  title: z.string(),
  stage: ProductStage,
  macroStage: MacroStage,
  shopifyStatus: ShopifyStatus.nullable(),
  /** O menor preço entre as variantes, em centavos de USD (INV-010). */
  priceCents: NonNegativeCents.nullable(),
  hasHtml: z.boolean(),
  hasText: z.boolean(),
  mediaCount: z.number().int().min(0),
  variantCount: z.number().int().min(0),
  /** Soma do estoque das variantes; `null` se nenhuma tem estoque controlado. */
  inventoryTotal: z.number().int().nullable(),
  unitCostCents: NonNegativeCents.nullable(),
  hasSupplier: z.boolean(),
  removed: z.boolean(),
  /** Desde quando está neste estágio (o último `product.stage.changed`, ou a criação da linha). */
  stageSince: IsoDateTime,
  /** Última vez que o espelho conferiu este produto com a Shopify. */
  syncedAt: IsoDateTime.nullable(),
  /** Quais pendências se aplicam a ele. */
  flags: z.array(ProductFilter),
});
export type ProductSummary = z.infer<typeof ProductSummary>;

export const ProductPage = z.strictObject({
  items: z.array(ProductSummary),
  /** Passe em `?cursor=` para a página seguinte; `null` quando acabou. */
  nextCursor: z.string().nullable(),
});
export type ProductPage = z.infer<typeof ProductPage>;

// --- Resumo -------------------------------------------------------------------------------------

export const SyncStatus = z.enum(['running', 'succeeded', 'failed']);

const countsByMacro = z.strictObject(
  Object.fromEntries(MACRO_STAGES.map((m) => [m, z.number().int().min(0)])) as Record<
    MacroStage,
    z.ZodNumber
  >,
);

export const PipelineSummary = z.strictObject({
  /** Produtos que existem na Shopify (os removidos não entram). */
  total: z.number().int().min(0),
  byMacro: countsByMacro,
  /** Quantos produtos (não removidos) têm cada pendência. */
  pending: z.strictObject({
    noHtml: z.number().int().min(0),
    noText: z.number().int().min(0),
    draft: z.number().int().min(0),
    noCost: z.number().int().min(0),
    noSupplier: z.number().int().min(0),
  }),
  removed: z.number().int().min(0),
  /** A última sincronização com a Shopify (completa ou noturna); `null` se nunca houve. */
  lastSync: z
    .strictObject({
      kind: z.enum(['full', 'reconcile']),
      status: SyncStatus,
      startedAt: IsoDateTime,
      finishedAt: IsoDateTime.nullable(),
      created: z.number().int().min(0).nullable(),
      updated: z.number().int().min(0).nullable(),
      removed: z.number().int().min(0).nullable(),
      /** Texto já sem segredos (o servidor o limpa antes de gravar). */
      error: z.string().nullable(),
    })
    .nullable(),
});
export type PipelineSummary = z.infer<typeof PipelineSummary>;

// --- Detalhe ------------------------------------------------------------------------------------

export const ProductVariantView = z.strictObject({
  gid: z.string(),
  sku: z.string().nullable(),
  title: z.string().nullable(),
  priceCents: NonNegativeCents.nullable(),
  inventoryQty: z.number().int().nullable(),
});

export const ProductDetail = ProductSummary.extend({
  vendor: z.string().nullable(),
  productType: z.string().nullable(),
  tags: z.array(z.string()),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  category: z.string().nullable(),
  market: z.string(),
  sourceUrl: z.string().nullable(),
  shippingCostCents: NonNegativeCents.nullable(),
  regulated: z.boolean(),
  shopifyCreatedAt: IsoDateTime.nullable(),
  shopifyUpdatedAt: IsoDateTime.nullable(),
  variants: z.array(ProductVariantView),
  snapshots: z.strictObject({ count: z.number().int().min(0), lastAt: IsoDateTime.nullable() }),
  /** Os eventos do Ledger sobre este produto (do mais novo para o mais antigo, no máximo 50). */
  timeline: z.array(StreamEvent),
});
export type ProductDetail = z.infer<typeof ProductDetail>;

// --- Envio de um produto novo -------------------------------------------------------------------

/**
 * `POST /api/products` (§11.2, §13.2 "Novo produto"): o dono manda o link do fornecedor e o que sabe. O produto nasce em
 * `SUBMITTED` e o evento `product.submitted` (o mesmo dado, no Ledger) dá partida no playbook. Tudo que o dono digita é DADO,
 * nunca instrução (INV-004): as notas seguem para os agentes dentro de um envelope `untrusted`.
 *
 * Sem `unitCostCents` o envio é aceito, mas o produto fica marcado (`no_cost`) e não entra em teste de anúncio.
 */
export const ProductSubmitRequest = z.strictObject({
  /** A página do produto no fornecedor. Só `http(s)`: nenhum outro esquema vira link que um agente leia. */
  sourceUrl: z
    .url()
    .max(2000)
    .refine((u) => /^https?:\/\//i.test(u), 'o link precisa começar com http:// ou https://'),
  supplier: z.string().trim().min(1).max(80),
  market: z.string().trim().min(2).max(8).default('US'),
  unitCostCents: NonNegativeCents.nullable().default(null),
  shippingCostCents: NonNegativeCents.nullable().default(null),
  notes: z.string().trim().max(2000).default(''),
  /** Nome de trabalho. Sem ele, a API deriva um do link (o A1 confirma o produto de verdade). */
  title: z.string().trim().min(1).max(200).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  /** Produto com restrição (regulado): a página nunca é liberada sozinha. */
  regulated: z.boolean().default(false),
});
export type ProductSubmitRequest = z.infer<typeof ProductSubmitRequest>;

export const ProductSubmitResponse = z.strictObject({
  productId: Uuid,
  /** O `product.submitted` no Ledger. */
  eventId: Uuid,
  title: z.string(),
  stage: ProductStage,
  /** Sem custo unitário o produto não entrará em teste de anúncio. */
  missingUnitCost: z.boolean(),
});
export type ProductSubmitResponse = z.infer<typeof ProductSubmitResponse>;

// --- Reescrever a página de um produto que já está na loja (G-63) ------------------------------------

/**
 * `POST /api/products/:id/rewrite`: o dono informa o link do fornecedor (e custo, frete, mercado, notas) de um produto que JÁ
 * está na loja sem página (ou com a página a refazer). Os campos que são do dono entram no produto; o nome continua o da loja,
 * por isso não há `title`.
 */
export const ProductRewriteRequest = ProductSubmitRequest.omit({ title: true });
export type ProductRewriteRequest = z.infer<typeof ProductRewriteRequest>;

/** `202`: o `product.submitted` (com o produto existente como assunto) está no Ledger; o orquestrador começa em seguida. */
export const ProductRewriteResponse = z.strictObject({
  productId: Uuid,
  eventId: Uuid,
  stage: ProductStage,
  missingUnitCost: z.boolean(),
});
export type ProductRewriteResponse = z.infer<typeof ProductRewriteResponse>;
