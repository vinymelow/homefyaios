/**
 * `GET /api/products` (a lista do Pipeline), `GET /api/products/summary` (os números das colunas e das pendências) e
 * `GET /api/products/:id` (o detalhe), IMPLEMENTATION.md §11.2 e §13.2. Só leitura: o Jarvis lê estas rotas e o SSE só diz
 * QUANDO reler (§11.3). Quem escreve o catálogo é o sincronizador (`jobs/catalog`), nunca a API.
 *
 * A lista é paginada por cursor (`?cursor=&limit=`, nunca por número de página, §11.1), em ordem estável de importação. O
 * cursor é opaco para o cliente: leva o instante de criação (com microssegundos, como texto, para não perder precisão) e o
 * id da última linha.
 */
import {
  MACRO_STAGE_OF,
  MACRO_STAGES,
  PipelineSummary,
  ProductDetail,
  ProductListQuery,
  ProductPage,
  stagesOfMacro,
  type MacroStage,
  type ProductFilter,
  type ProductStage,
  type ProductSummary,
} from '@homefy/contracts';
import { NotFoundError, ValidationError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { EVENT_COLUMNS, toStreamEvent } from '../../stream/hub';

const TIMELINE_LIMIT = 50;

interface SummaryRow {
  id: string;
  shopify_gid: string | null;
  handle: string | null;
  title: string;
  stage: ProductStage;
  shopify_status: 'ACTIVE' | 'DRAFT' | 'ARCHIVED' | null;
  price_cents: number | null;
  has_html: boolean;
  has_text: boolean;
  media_count: number;
  unit_cost_cents: number | null;
  supplier_id: string | null;
  created_at_text: string;
  synced_at: Date | null;
  removed_at: Date | null;
  variant_count: number;
  inventory_total: number | null;
  stage_since: Date;
}

/** As colunas do resumo, com a contagem de variantes, o estoque somado e "desde quando está neste estágio". */
const SUMMARY_SELECT = `
  p.id, p.shopify_gid, p.handle, p.title, p.stage, p.shopify_status, p.price_cents, p.has_html, p.has_text,
  p.media_count, p.unit_cost_cents, p.supplier_id, p.created_at::text AS created_at_text, p.synced_at, p.removed_at,
  v.variant_count, v.inventory_total,
  coalesce(s.since, p.created_at) AS stage_since`;

const SUMMARY_FROM = `
  FROM products p
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS variant_count, sum(inventory_qty)::int AS inventory_total
      FROM product_variants WHERE product_id = p.id AND removed_at IS NULL
  ) v ON true
  LEFT JOIN LATERAL (
    SELECT max(ts) AS since FROM events
     WHERE subject_type = 'product' AND subject_id = p.id::text AND type = 'product.stage.changed'
  ) s ON true`;

function flagsOf(row: SummaryRow): ProductFilter[] {
  const flags: ProductFilter[] = [];
  if (!row.has_html) flags.push('no_html');
  if (!row.has_text) flags.push('no_text');
  if (row.shopify_status === 'DRAFT') flags.push('draft');
  if (row.unit_cost_cents === null) flags.push('no_cost');
  if (row.supplier_id === null) flags.push('no_supplier');
  if (row.removed_at !== null) flags.push('removed');
  return flags;
}

function toSummary(row: SummaryRow): ProductSummary {
  return {
    id: row.id,
    shopifyGid: row.shopify_gid,
    handle: row.handle,
    title: row.title,
    stage: row.stage,
    macroStage: MACRO_STAGE_OF[row.stage],
    shopifyStatus: row.shopify_status,
    priceCents: row.price_cents,
    hasHtml: row.has_html,
    hasText: row.has_text,
    mediaCount: row.media_count,
    variantCount: row.variant_count,
    inventoryTotal: row.inventory_total,
    unitCostCents: row.unit_cost_cents,
    hasSupplier: row.supplier_id !== null,
    removed: row.removed_at !== null,
    stageSince: row.stage_since.toISOString(),
    syncedAt: row.synced_at?.toISOString() ?? null,
    flags: flagsOf(row),
  };
}

/** O que a pendência pede no SQL. `removed` é tratado à parte: sem ele, produto removido nunca aparece. */
const FILTER_SQL: Record<Exclude<ProductFilter, 'removed'>, string> = {
  no_html: 'NOT p.has_html',
  no_text: 'NOT p.has_text',
  draft: `p.shopify_status = 'DRAFT'`,
  no_cost: 'p.unit_cost_cents IS NULL',
  no_supplier: 'p.supplier_id IS NULL',
};

const Cursor = z.strictObject({ t: z.string().min(1).max(40), i: z.uuid() });

const encodeCursor = (createdAtText: string, id: string): string =>
  Buffer.from(JSON.stringify({ t: createdAtText, i: id })).toString('base64url');

function decodeCursor(raw: string): z.infer<typeof Cursor> {
  try {
    return Cursor.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    throw new ValidationError('products.bad_cursor', 'cursor inválido');
  }
}

/** Escapa `%`, `_` e `\` para a busca por trecho tratar o texto do dono como texto, nunca como padrão. */
const escapeLike = (text: string): string => text.replace(/[\\%_]/g, (c) => `\\${c}`);

export function registerProductRoutes(api: FastifyInstance, deps: { pool: Pool }): void {
  const { pool } = deps;

  api.get('/products', async (request) => {
    const query = ProductListQuery.parse(request.query);
    const where: string[] = [
      query.filter === 'removed' ? 'p.removed_at IS NOT NULL' : 'p.removed_at IS NULL',
    ];
    const params: unknown[] = [];
    const param = (value: unknown): string => `$${params.push(value)}`;

    if (query.filter && query.filter !== 'removed') where.push(FILTER_SQL[query.filter]);
    if (query.stage) where.push(`p.stage = ${param(query.stage)}::product_stage`);
    if (query.macro)
      where.push(`p.stage = ANY(${param(stagesOfMacro(query.macro))}::product_stage[])`);
    if (query.q) {
      const like = param(`%${escapeLike(query.q)}%`);
      where.push(`(p.title ILIKE ${like} OR p.handle ILIKE ${like})`);
    }
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor);
      where.push(
        `(p.created_at, p.id) > (${param(cursor.t)}::timestamptz, ${param(cursor.i)}::uuid)`,
      );
    }

    const { rows } = await pool.query<SummaryRow>(
      `SELECT ${SUMMARY_SELECT} ${SUMMARY_FROM}
        WHERE ${where.join(' AND ')}
        ORDER BY p.created_at, p.id
        LIMIT ${param(query.limit + 1)}`, // uma a mais para saber se há próxima página
      params,
    );
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return ProductPage.parse({
      items: page.map(toSummary),
      nextCursor:
        rows.length > query.limit && last ? encodeCursor(last.created_at_text, last.id) : null,
    });
  });

  api.get('/products/summary', async () => {
    const [counts, stages, sync] = await Promise.all([
      pool.query<{
        total: number;
        removed: number;
        no_html: number;
        no_text: number;
        draft: number;
        no_cost: number;
        no_supplier: number;
      }>(
        `SELECT
           count(*) FILTER (WHERE removed_at IS NULL)::int AS total,
           count(*) FILTER (WHERE removed_at IS NOT NULL)::int AS removed,
           count(*) FILTER (WHERE removed_at IS NULL AND NOT has_html)::int AS no_html,
           count(*) FILTER (WHERE removed_at IS NULL AND NOT has_text)::int AS no_text,
           count(*) FILTER (WHERE removed_at IS NULL AND shopify_status = 'DRAFT')::int AS draft,
           count(*) FILTER (WHERE removed_at IS NULL AND unit_cost_cents IS NULL)::int AS no_cost,
           count(*) FILTER (WHERE removed_at IS NULL AND supplier_id IS NULL)::int AS no_supplier
         FROM products`,
      ),
      pool.query<{ stage: ProductStage; n: number }>(
        `SELECT stage, count(*)::int AS n FROM products WHERE removed_at IS NULL GROUP BY stage`,
      ),
      pool.query<{
        kind: 'full' | 'reconcile';
        status: 'running' | 'succeeded' | 'failed';
        started_at: Date;
        finished_at: Date | null;
        created: number | null;
        updated: number | null;
        removed: number | null;
        error: string | null;
      }>(
        `SELECT kind, status, started_at, finished_at, created, updated, removed, error
           FROM catalog_syncs ORDER BY started_at DESC, id DESC LIMIT 1`,
      ),
    ]);

    const byMacro = Object.fromEntries(MACRO_STAGES.map((m) => [m, 0])) as Record<
      MacroStage,
      number
    >;
    for (const { stage, n } of stages.rows) byMacro[MACRO_STAGE_OF[stage]] += n;
    const c = counts.rows[0];
    const last = sync.rows[0];
    return PipelineSummary.parse({
      total: c?.total ?? 0,
      byMacro,
      pending: {
        noHtml: c?.no_html ?? 0,
        noText: c?.no_text ?? 0,
        draft: c?.draft ?? 0,
        noCost: c?.no_cost ?? 0,
        noSupplier: c?.no_supplier ?? 0,
      },
      removed: c?.removed ?? 0,
      lastSync: last
        ? {
            kind: last.kind,
            status: last.status,
            startedAt: last.started_at.toISOString(),
            finishedAt: last.finished_at?.toISOString() ?? null,
            created: last.created,
            updated: last.updated,
            removed: last.removed,
            error: last.error,
          }
        : null,
    });
  });

  api.get('/products/:id', async (request) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const found = await pool.query<
      SummaryRow & {
        vendor: string | null;
        product_type: string | null;
        tags: string[];
        seo_title: string | null;
        seo_description: string | null;
        category: string | null;
        market: string;
        source_url: string | null;
        shipping_cost_cents: number | null;
        regulated: boolean;
        shopify_created_at: Date | null;
        shopify_updated_at: Date | null;
      }
    >(
      `SELECT ${SUMMARY_SELECT}, p.vendor, p.product_type, p.tags, p.seo_title, p.seo_description, p.category, p.market,
              p.source_url, p.shipping_cost_cents, p.regulated, p.shopify_created_at, p.shopify_updated_at
         ${SUMMARY_FROM} WHERE p.id = $1`,
      [id],
    );
    const row = found.rows[0];
    if (!row) throw new NotFoundError('product.not_found', 'produto não encontrado');

    const subjectIds = row.shopify_gid ? [row.id, row.shopify_gid] : [row.id];
    const [variants, snapshots, timeline] = await Promise.all([
      pool.query<{
        shopify_gid: string;
        sku: string | null;
        title: string | null;
        price_cents: number | null;
        inventory_qty: number | null;
      }>(
        `SELECT shopify_gid, sku, title, price_cents, inventory_qty FROM product_variants
          WHERE product_id = $1 AND removed_at IS NULL ORDER BY shopify_gid`,
        [id],
      ),
      pool.query<{ n: number; last_at: Date | null }>(
        `SELECT count(*)::int AS n, max(taken_at) AS last_at FROM shopify_snapshots WHERE product_id = $1`,
        [id],
      ),
      pool.query<Parameters<typeof toStreamEvent>[0]>(
        `SELECT ${EVENT_COLUMNS} FROM events
          WHERE subject_type = 'product' AND subject_id = ANY($1::text[])
          ORDER BY seq DESC LIMIT ${TIMELINE_LIMIT}`,
        [subjectIds],
      ),
    ]);

    return ProductDetail.parse({
      ...toSummary(row),
      vendor: row.vendor,
      productType: row.product_type,
      tags: row.tags,
      seoTitle: row.seo_title,
      seoDescription: row.seo_description,
      category: row.category,
      market: row.market,
      sourceUrl: row.source_url,
      shippingCostCents: row.shipping_cost_cents,
      regulated: row.regulated,
      shopifyCreatedAt: row.shopify_created_at?.toISOString() ?? null,
      shopifyUpdatedAt: row.shopify_updated_at?.toISOString() ?? null,
      variants: variants.rows.map((v) => ({
        gid: v.shopify_gid,
        sku: v.sku,
        title: v.title,
        priceCents: v.price_cents,
        inventoryQty: v.inventory_qty,
      })),
      snapshots: {
        count: snapshots.rows[0]?.n ?? 0,
        lastAt: snapshots.rows[0]?.last_at?.toISOString() ?? null,
      },
      timeline: timeline.rows.flatMap((event) => {
        const parsed = toStreamEvent(event);
        return parsed ? [parsed] : [];
      }),
    });
  });
}
