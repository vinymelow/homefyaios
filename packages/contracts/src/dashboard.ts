/**
 * O Painel do Jarvis (ADR-069; T-1532): os números principais do negócio num período (hoje, 7 ou 30 dias), lidos do Ledger e das tabelas que
 * já existem: vendas (`shopify.order.paid` e reembolsos), a MARGEM DE CONTRIBUIÇÃO (o mesmo motor da retro semanal, `week-margin.ts`), os
 * anúncios (`metrics_daily`), o custo de IA e de mídia do sistema (`cost_ledger`) e os produtos no caminho do anúncio.
 *
 * Só leitura. Dinheiro em centavos de USD, custo do sistema em micro-dólares, razões em pontos-base ou milésimos (INV-010). Faltou um custo,
 * frete ou taxa: a margem vem `missing` com o que falta, nunca um número inventado (INV-011).
 */
import { z } from 'zod';
import { IsoDate, IsoDateTime, ProductStage, Uuid } from './primitives';

const strict = z.strictObject;
const Int = z.number().int().safe();
const NonNeg = Int.min(0);

export const DASHBOARD_PERIODS = ['today', '7d', '30d'] as const;
export const DashboardPeriod = z.enum(DASHBOARD_PERIODS);
export type DashboardPeriod = z.infer<typeof DashboardPeriod>;

export const DashboardQuery = strict({ period: DashboardPeriod.default('today') });

export const DashboardMargin = z.discriminatedUnion('status', [
  strict({
    status: z.literal('missing'),
    /** Os campos que faltam (`product.unit_cost:<id>`, `ads.economics.payment_fee_bps`, ...). */
    missing: z.array(z.string().min(1).max(200)).max(200),
  }),
  strict({
    status: z.literal('ok'),
    revenueCents: Int,
    refundsCents: NonNeg,
    cogsCents: NonNeg,
    shippingCents: NonNeg,
    feesCents: NonNeg,
    adSpendCents: NonNeg,
    contributionCents: Int,
    /** A margem sobre a receita, em pontos-base (2350 = 23,5%). */
    contributionBps: Int,
    /** Receita da loja sobre gasto de anúncio, em milésimos; `null` sem gasto. */
    merMilli: NonNeg.nullable(),
  }),
]);
export type DashboardMargin = z.infer<typeof DashboardMargin>;

export const DashboardProduct = strict({
  productId: Uuid,
  title: z.string().min(1).max(300),
  stage: ProductStage,
  unitsSold: NonNeg,
  /** Receita das linhas de pedido deste produto (preço × quantidade), antes de reembolso. */
  revenueCents: NonNeg,
  adSpendCents: NonNeg,
  purchases: NonNeg,
  /** O CPA de equilíbrio do E2; `null` quando falta custo, preço ou taxa. */
  breakevenCpaCents: NonNeg.nullable(),
});
export type DashboardProduct = z.infer<typeof DashboardProduct>;

export const DashboardResponse = strict({
  generatedAt: IsoDateTime,
  period: strict({
    key: DashboardPeriod,
    /** Primeiro e último dia civil no fuso da LOJA (o dia de vendas segue a loja). */
    from: IsoDate,
    to: IsoDate,
    timeZone: z.string().min(1).max(64),
  }),
  sales: strict({
    orders: NonNeg,
    units: NonNeg,
    /** Soma dos totais pagos, antes de reembolso. */
    grossCents: NonNeg,
    refundsCents: NonNeg,
    /** Ticket médio (bruto ÷ pedidos), arredondado para baixo; `null` sem pedido. */
    averageOrderCents: NonNeg.nullable(),
    /** O último pedido pago que o Alfred viu, em qualquer período; `null` = nunca chegou pedido (Shopify não conectada ou sem venda). */
    lastOrderAt: IsoDateTime.nullable(),
  }),
  margin: DashboardMargin,
  ads: strict({
    /** Há conta de anúncio espelhada? Sem conta, o bloco mostra "não conectado" em vez de zeros. */
    connected: z.boolean(),
    spendCents: NonNeg,
    purchases: NonNeg,
    /** Receita que a PLATAFORMA atribui a si mesma (não é a da loja). */
    platformRevenueCents: NonNeg,
    /** Receita atribuída ÷ gasto, em milésimos; `null` sem gasto. */
    roasMilli: NonNeg.nullable(),
    /** Gasto ÷ compras; `null` sem compra. */
    cpaCents: NonNeg.nullable(),
    /** Dias do período cujo número ainda pode mudar (o dia não fechou na conta). */
    openDays: NonNeg,
    lastMetricsAt: IsoDateTime.nullable(),
    stale: z.boolean(),
  }),
  systemCost: strict({
    /** O que o sistema gastou no período (IA, mídia gerada, raspagem), em micro-dólares. */
    totalMicros: NonNeg,
    byProvider: z.array(strict({ provider: z.string().min(1).max(64), micros: NonNeg })).max(50),
  }),
  /** Os produtos no caminho do anúncio (página no ar em diante) ou com venda ou gasto no período. */
  products: z.array(DashboardProduct).max(200),
});
export type DashboardResponse = z.infer<typeof DashboardResponse>;
