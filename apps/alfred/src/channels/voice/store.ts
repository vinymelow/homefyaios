/**
 * O que o Jarvis SABE da loja na conversa (ADR-072 pontos 1 e 2; ADR-069; INV-004, INV-010, INV-011): duas leituras, sem credencial nova.
 *
 *  - `store_catalog`: o espelho do catálogo que o sincronizador mantém (`products`, `product_variants`): quantos produtos por estado, o
 *    estoque, e a ficha de UM produto pelo nome.
 *  - `store_numbers`: o MESMO Painel de `GET /api/dashboard` (`readDashboard`): vendas, margem de contribuição, anúncios e custo do sistema
 *    num período (hoje, 7 ou 30 dias).
 *
 * Só leitura do banco do Alfred. Nenhum número é inventado: onde falta dado, o texto diz que falta e por quê (INV-011). Título de produto
 * veio da loja, então é DADO e entra entre « » (INV-004).
 */
import type { DashboardPeriod, DashboardResponse } from '@homefy/contracts/dashboard';
import type { Queryable } from '@homefy/db';
import { formatSpan, oneLine } from '../format';
import { asData, spokenDollars, spokenMicros } from './speak';

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const PERIOD_LABEL: Record<DashboardPeriod, string> = {
  today: 'Hoje',
  '7d': 'Últimos 7 dias',
  '30d': 'Últimos 30 dias',
};

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'ativo na loja',
  DRAFT: 'em rascunho',
  ARCHIVED: 'arquivado',
};

// --- store_catalog ------------------------------------------------------------------------------------------------------

export interface CatalogStockRow {
  title: string;
  /** Soma do estoque das variantes; `null` quando a loja não informa o estoque de nenhuma. */
  qty: number | null;
}

export interface CatalogSummary {
  active: number;
  draft: number;
  archived: number;
  /** Ativos com estoque informado e zerado. */
  outOfStock: number;
  /** Os ativos com menos estoque (acima de zero), do menor para o maior. */
  lowest: CatalogStockRow[];
  /** A última vez que o sincronizador leu a loja; `null` = o catálogo nunca foi sincronizado. */
  lastSyncedAt: Date | null;
}

/** O retrato do catálogo espelhado. Só conta o que veio da Shopify e não sumiu de lá. */
export async function readCatalogSummary(db: Queryable): Promise<CatalogSummary> {
  const counts = await db.query<{ status: string | null; n: string }>(
    `SELECT shopify_status AS status, count(*) AS n
       FROM products
      WHERE shopify_gid IS NOT NULL AND removed_at IS NULL
      GROUP BY shopify_status`,
  );
  const by = (status: string): number =>
    Number(counts.rows.find((r) => r.status === status)?.n ?? 0);

  const stock = await db.query<{ title: string; qty: string | null }>(
    `SELECT p.title, sum(v.inventory_qty) AS qty
       FROM products p
       LEFT JOIN product_variants v ON v.product_id = p.id AND v.removed_at IS NULL
      WHERE p.shopify_gid IS NOT NULL AND p.removed_at IS NULL AND p.shopify_status = 'ACTIVE'
      GROUP BY p.id, p.title
      ORDER BY sum(v.inventory_qty) ASC NULLS LAST, p.title ASC`,
  );
  const known = stock.rows
    .filter((r) => r.qty !== null)
    .map((r) => ({ title: r.title, qty: Number(r.qty) }));

  const synced = await db.query<{ at: Date | null }>(
    'SELECT max(synced_at) AS at FROM products WHERE shopify_gid IS NOT NULL',
  );

  return {
    active: by('ACTIVE'),
    draft: by('DRAFT'),
    archived: by('ARCHIVED'),
    outOfStock: known.filter((r) => r.qty <= 0).length,
    lowest: known.filter((r) => r.qty > 0).slice(0, 3),
    lastSyncedAt: synced.rows[0]?.at ?? null,
  };
}

export function spokenCatalog(summary: CatalogSummary, now: Date): string {
  if (summary.lastSyncedAt === null) {
    return 'O catálogo da loja ainda não foi sincronizado. Não tenho os produtos para contar. Confira a Shopify em Conexões.';
  }
  const parts: string[] = [];
  parts.push(
    `${plural(summary.active, 'produto ativo', 'produtos ativos')} na loja, ${summary.draft} em rascunho e ${plural(summary.archived, 'arquivado', 'arquivados')}.`,
  );
  if (summary.active > 0) {
    parts.push(
      summary.outOfStock === 0
        ? 'Nenhum ativo com estoque zerado.'
        : `${plural(summary.outOfStock, 'ativo está', 'ativos estão')} com estoque zerado.`,
    );
    if (summary.lowest.length > 0) {
      const names = summary.lowest
        .map((r) => `${asData(r.title, 50)} com ${r.qty ?? 0}`)
        .join(', ');
      parts.push(`Menor estoque: ${names}.`);
    }
  }
  parts.push(`Última leitura da loja: há ${formatSpan(summary.lastSyncedAt, now)}.`);
  return oneLine(parts.join(' '), 1400);
}

export interface CatalogProduct {
  title: string;
  status: string | null;
  priceCents: number | null;
  variants: { title: string | null; qty: number | null }[];
}

export type CatalogProductMatch =
  { kind: 'one'; product: CatalogProduct } | { kind: 'none' } | { kind: 'many'; titles: string[] };

/** UM produto pelo pedaço do título ou pelo handle. Mais de um casa: devolve os nomes para o dono escolher. */
export async function findCatalogProduct(db: Queryable, ref: string): Promise<CatalogProductMatch> {
  const needle = ref.replace(/[\\%_]/g, (c) => `\\${c}`);
  const { rows } = await db.query<{
    id: string;
    title: string;
    status: string | null;
    price_cents: string | null;
  }>(
    `SELECT id, title, shopify_status AS status, price_cents
       FROM products
      WHERE shopify_gid IS NOT NULL AND removed_at IS NULL
        AND (title ILIKE '%' || $1 || '%' OR handle ILIKE '%' || $1 || '%')
      ORDER BY (shopify_status = 'ACTIVE') DESC, updated_at DESC
      LIMIT 6`,
    [needle],
  );
  if (rows.length === 0) return { kind: 'none' };
  if (rows.length > 1) return { kind: 'many', titles: rows.map((r) => r.title) };
  const row = rows[0] as (typeof rows)[number];
  const variants = await db.query<{ title: string | null; qty: number | null }>(
    `SELECT title, inventory_qty AS qty
       FROM product_variants
      WHERE product_id = $1 AND removed_at IS NULL
      ORDER BY title ASC NULLS FIRST
      LIMIT 12`,
    [row.id],
  );
  return {
    kind: 'one',
    product: {
      title: row.title,
      status: row.status,
      priceCents: row.price_cents === null ? null : Number(row.price_cents),
      variants: variants.rows,
    },
  };
}

export function spokenCatalogProduct(ref: string, match: CatalogProductMatch): string {
  if (match.kind === 'none') return `Não achei nenhum produto da loja com ${asData(ref, 60)}.`;
  if (match.kind === 'many') {
    const names = match.titles
      .slice(0, 5)
      .map((t) => asData(t, 50))
      .join(', ');
    return `Há mais de um produto com ${asData(ref, 60)}: ${names}. Qual deles?`;
  }
  const p = match.product;
  const parts: string[] = [];
  const status = p.status === null ? 'sem estado' : (STATUS_LABEL[p.status] ?? 'sem estado');
  parts.push(`${asData(p.title, 80)}: ${status}.`);
  parts.push(
    p.priceCents === null ? 'Preço: sem dados.' : `Preço: ${spokenDollars(p.priceCents)}.`,
  );
  const known = p.variants.filter((v) => v.qty !== null);
  if (known.length === 0) {
    parts.push('Estoque: sem dados.');
  } else {
    const total = known.reduce((sum, v) => sum + (v.qty ?? 0), 0);
    parts.push(`Estoque: ${total} no total.`);
    if (known.length > 1) {
      const each = known
        .slice(0, 6)
        .map((v) => `${asData(v.title ?? 'sem nome', 30)} ${v.qty ?? 0}`)
        .join(', ');
      parts.push(`Por variante: ${each}.`);
    }
  }
  return oneLine(parts.join(' '), 1400);
}

// --- store_numbers ------------------------------------------------------------------------------------------------------

const percentFromBps = (bps: number): string =>
  (bps / 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 });

const ratioFromMilli = (milli: number): string =>
  (milli / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/** O Painel falado: vendas, margem, anúncios, custo do sistema e os produtos que mais venderam. */
export function spokenNumbers(d: DashboardResponse): string {
  const parts: string[] = [];
  const label = PERIOD_LABEL[d.period.key];
  const { sales } = d;

  if (sales.lastOrderAt === null) {
    parts.push(
      `${label}: nenhum pedido chegou ao Alfred ainda. Só vejo os pedidos pagos depois que a loja foi conectada.`,
    );
  } else if (sales.orders === 0) {
    parts.push(`${label}: nenhum pedido pago.`);
  } else {
    const average =
      sales.averageOrderCents === null
        ? ''
        : `, ticket médio de ${spokenDollars(sales.averageOrderCents)}`;
    parts.push(
      `${label}: ${plural(sales.orders, 'pedido pago', 'pedidos pagos')}, ${plural(sales.units, 'unidade', 'unidades')}, ${spokenDollars(sales.grossCents)} em vendas${average}.`,
    );
    if (sales.refundsCents > 0) parts.push(`Reembolsos: ${spokenDollars(sales.refundsCents)}.`);
  }

  if (d.margin.status === 'ok') {
    parts.push(
      `Margem de contribuição: ${spokenDollars(Math.abs(d.margin.contributionCents))}${
        d.margin.contributionCents < 0 ? ' negativos' : ''
      }, ${percentFromBps(d.margin.contributionBps)} por cento da receita.`,
    );
  } else if (sales.orders > 0) {
    parts.push(
      `Margem: sem dados. Faltam ${plural(d.margin.missing.length, 'informação', 'informações')} de custo, frete ou taxa.`,
    );
  }

  if (!d.ads.connected) {
    parts.push('Anúncios: conta não conectada, sem dados de gasto.');
  } else {
    const roas =
      d.ads.roasMilli === null ? '' : `, ROAS da plataforma ${ratioFromMilli(d.ads.roasMilli)}`;
    const cpa = d.ads.cpaCents === null ? '' : `, CPA de ${spokenDollars(d.ads.cpaCents)}`;
    parts.push(
      `Anúncios: ${spokenDollars(d.ads.spendCents)} gastos, ${plural(d.ads.purchases, 'compra', 'compras')}${cpa}${roas}.`,
    );
    if (d.ads.stale) parts.push('Os números de anúncio estão atrasados.');
  }

  parts.push(`Custo do sistema: ${spokenMicros(d.systemCost.totalMicros)}.`);

  const top = [...d.products]
    .filter((p) => p.unitsSold > 0)
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .slice(0, 3);
  if (top.length > 0) {
    const names = top
      .map((p) => `${asData(p.title, 50)} com ${plural(p.unitsSold, 'unidade', 'unidades')}`)
      .join(', ');
    parts.push(`Mais vendidos: ${names}.`);
  }
  return oneLine(parts.join(' '), 1400);
}
