'use client';

/**
 * O Painel (ADR-069; T-1532): a consulta e os rótulos. A chave fica sob `['dashboard']`, que o SSE invalida a cada pedido, reembolso, coleta de
 * métricas e custo novo (`lib/invalidate.ts`); e relê a cada minuto como reserva, porque o dia aberto muda mesmo sem evento.
 */
import { DashboardResponse, type DashboardPeriod } from '@homefy/contracts/dashboard';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from './api';

export const DASHBOARD_REFRESH_MS = 60_000;

export const useDashboard = (period: DashboardPeriod) =>
  useQuery({
    queryKey: ['dashboard', period],
    queryFn: () => apiGet(`/api/dashboard?period=${period}`, DashboardResponse),
    refetchInterval: DASHBOARD_REFRESH_MS,
  });

export const PERIOD_LABEL: Record<DashboardPeriod, string> = {
  today: 'Hoje',
  '7d': '7 dias',
  '30d': '30 dias',
};

/** Pontos-base com sinal → `23,5%` ou `−4,2%` (uma casa, truncada para zero). */
export function signedBpsLabel(bps: number): string {
  const sign = bps < 0 ? '−' : '';
  const tenths = Math.trunc(Math.abs(bps) / 10);
  return `${sign}${Math.trunc(tenths / 10)},${tenths % 10}%`;
}

/** O que falta para a margem fechar, em palavras do dono. `titles` dá o nome do produto pelo id. */
export function missingLabel(key: string, titles: ReadonlyMap<string, string>): string {
  const [field, id] = key.split(':');
  const name = id === undefined ? '' : (titles.get(id) ?? 'um produto vendido');
  switch (field) {
    case 'product.unit_cost':
      return `custo do produto (${name})`;
    case 'product.shipping_cost':
      return `custo do frete (${name})`;
    case 'product.unknown_variant':
      return 'uma variante vendida que não está no catálogo do Alfred';
    case 'ads.economics.payment_fee_bps':
      return 'taxa do pagamento (%)';
    case 'ads.economics.payment_fee_fixed_cents':
      return 'taxa fixa por pedido';
    case 'ads.economics.taxes_bps':
      return 'impostos sobre a venda (%)';
    default:
      return key;
  }
}
