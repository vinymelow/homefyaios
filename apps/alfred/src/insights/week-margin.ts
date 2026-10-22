/**
 * A margem de contribuição da SEMANA (M7; AGENTS-MANUAL §13; skill `weekly-retro`; ROADMAP T-711): receita dos pedidos pagos (já sem
 * reembolso), menos custo do produto, frete, taxas e gasto de anúncio. Função PURA em inteiros (INV-010): dinheiro é centavo, taxa é
 * ponto-base, e todo custo é arredondado PARA CIMA (a margem nunca sai maior do que é). É daqui que o A8 tira os números do relatório: a ficha
 * manda "todo número vem de uma ferramenta", e o contrato `InsightReport` confere que a margem FECHA.
 *
 * Regra de ouro (INV-011, a mesma do E2): faltou custo, frete ou qualquer taxa de um item vendido, o resultado é `missing` e nenhum número é
 * inventado. A retro diz o que falta em vez de uma margem bonita e falsa.
 *
 * Definições (RECONCILIATION G-177):
 *  - receita = soma do total pago de cada pedido (`shopify.order.paid`) menos os reembolsos (`shopify.refund.created`) da semana;
 *  - custo do produto e frete = por UNIDADE vendida (`product.unit_cost_cents`, `product.shipping_cost_cents`), como o E2 os trata por venda;
 *  - taxas = taxa percentual sobre o total de cada pedido (arredondada para cima) + a parte fixa por pedido + os impostos sobre a venda, se o
 *    dono os definiu (o E2 também os desconta);
 *  - gasto de anúncio = o gasto dos dias FECHADOS da plataforma na semana; dia aberto não conta e fica dito.
 */

export interface WeekOrderLine {
  /** O produto da variante vendida; `null` se a variante não está no espelho do catálogo. */
  productId: string | null;
  quantity: number;
  unitPriceCents: number;
}

export interface WeekOrder {
  totalCents: number;
  lines: readonly WeekOrderLine[];
}

export interface WeekProductCost {
  unitCostCents: number | null;
  shippingCostCents: number | null;
}

export interface WeekEconomics {
  paymentFeeBps: number | null;
  paymentFeeFixedCents: number | null;
  taxesBps: number | null;
}

export interface WeekMarginInput {
  orders: readonly WeekOrder[];
  /** Soma dos reembolsos da semana, em centavos. */
  refundsCents: number;
  /** O custo de cada produto vendido (por id). */
  products: ReadonlyMap<string, WeekProductCost>;
  economics: WeekEconomics;
  /** O gasto dos dias FECHADOS da semana, em centavos, e quantos dias ainda estavam abertos na última coleta. */
  adSpendCents: number;
  openAdDays: number;
}

export type WeekMarginResult =
  | { status: 'missing'; missing: string[] }
  | {
      status: 'ok';
      orders: number;
      units: number;
      revenueCents: number;
      refundsCents: number;
      cogsCents: number;
      shippingCents: number;
      feesCents: number;
      adSpendCents: number;
      contributionCents: number;
      /** A margem sobre a receita, em pontos-base (2350 = 23,5%); 0 sem receita. */
      contributionBps: number;
      /** Receita sobre gasto de anúncio, em milésimos (3330 = 3,33); `null` sem gasto. */
      merMilli: number | null;
      openAdDays: number;
    };

const ceilDiv = (numerator: number, denominator: number): number =>
  Math.floor((numerator + denominator - 1) / denominator);

/** Arredonda para cima, em inteiros: `base × bps ÷ 10 000`. */
const feeOf = (baseCents: number, bps: number): number => ceilDiv(baseCents * bps, 10_000);

export function computeWeekMargin(input: WeekMarginInput): WeekMarginResult {
  const missing = new Set<string>();
  const { economics } = input;
  if (input.orders.length > 0) {
    if (economics.paymentFeeBps === null) missing.add('ads.economics.payment_fee_bps');
    if (economics.paymentFeeFixedCents === null)
      missing.add('ads.economics.payment_fee_fixed_cents');
    if (economics.taxesBps === null) missing.add('ads.economics.taxes_bps');
  }

  let units = 0;
  let cogs = 0;
  let shipping = 0;
  let gross = 0;
  for (const order of input.orders) {
    gross += order.totalCents;
    for (const line of order.lines) {
      units += line.quantity;
      const product = line.productId === null ? undefined : input.products.get(line.productId);
      if (product === undefined) {
        missing.add('product.unknown_variant');
        continue;
      }
      if (product.unitCostCents === null) missing.add(`product.unit_cost:${line.productId}`);
      else cogs += product.unitCostCents * line.quantity;
      if (product.shippingCostCents === null)
        missing.add(`product.shipping_cost:${line.productId}`);
      else shipping += product.shippingCostCents * line.quantity;
    }
  }
  if (missing.size > 0) return { status: 'missing', missing: [...missing].sort() };

  let fees = 0;
  const { paymentFeeBps, paymentFeeFixedCents, taxesBps } = economics;
  for (const order of input.orders) {
    fees += feeOf(order.totalCents, paymentFeeBps ?? 0) + (paymentFeeFixedCents ?? 0);
    fees += feeOf(order.totalCents, taxesBps ?? 0);
  }

  const revenue = gross - input.refundsCents;
  const contribution = revenue - cogs - shipping - fees - input.adSpendCents;
  return {
    status: 'ok',
    orders: input.orders.length,
    units,
    revenueCents: revenue,
    refundsCents: input.refundsCents,
    cogsCents: cogs,
    shippingCents: shipping,
    feesCents: fees,
    adSpendCents: input.adSpendCents,
    contributionCents: contribution,
    contributionBps: revenue > 0 ? Math.trunc((contribution * 10_000) / revenue) : 0,
    merMilli: input.adSpendCents > 0 ? Math.trunc((revenue * 1000) / input.adSpendCents) : null,
    openAdDays: input.openAdDays,
  };
}
