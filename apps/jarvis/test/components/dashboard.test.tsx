// @vitest-environment jsdom
/**
 * O Painel (ADR-069; T-1532): os números principais por período, a margem de contribuição (ou o que falta para ela), os anúncios e os produtos.
 * Sem Shopify conectada, diz isso em vez de mostrar zeros como se fossem venda nenhuma.
 */
import type { DashboardResponse } from '@homefy/contracts/dashboard';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard } from '@/components/dashboard/Dashboard';
import { json, mockApi, renderWithQuery, resetStore, uid } from './support';

beforeEach(() => resetStore());
afterEach(() => vi.unstubAllGlobals());

const ROUTE = 'GET /api/dashboard';
const productId = uid();

const base = (over: Partial<DashboardResponse> = {}): DashboardResponse => ({
  generatedAt: '2026-12-05T18:00:00.000Z',
  period: { key: 'today', from: '2026-12-05', to: '2026-12-05', timeZone: 'America/Denver' },
  sales: {
    orders: 3,
    units: 4,
    grossCents: 15_960,
    refundsCents: 0,
    averageOrderCents: 5320,
    lastOrderAt: '2026-12-05T17:40:00.000Z',
  },
  margin: {
    status: 'ok',
    revenueCents: 15_960,
    refundsCents: 0,
    cogsCents: 4000,
    shippingCents: 1200,
    feesCents: 553,
    adSpendCents: 6000,
    contributionCents: 4207,
    contributionBps: 2635,
    merMilli: 2660,
  },
  ads: {
    connected: true,
    spendCents: 6000,
    purchases: 3,
    platformRevenueCents: 14_000,
    roasMilli: 2333,
    cpaCents: 2000,
    openDays: 1,
    lastMetricsAt: '2026-12-05T15:20:00.000Z',
    stale: false,
  },
  systemCost: {
    totalMicros: 1_250_000,
    byProvider: [{ provider: 'anthropic', micros: 1_250_000 }],
  },
  products: [
    {
      productId,
      title: 'Curlify',
      stage: 'TESTING',
      unitsSold: 4,
      revenueCents: 15_960,
      adSpendCents: 6000,
      purchases: 3,
      breakevenCpaCents: 2500,
    },
  ],
  ...over,
});

describe('Painel', () => {
  it('mostra vendas, margem de contribuição, anúncios, custo do sistema e o produto', async () => {
    mockApi({ [ROUTE]: () => json(200, base()) });
    renderWithQuery(<Dashboard />);
    await screen.findByTestId('dashboard');
    expect(screen.getByTestId('tile-sales')).toHaveTextContent('159,60');
    expect(screen.getByTestId('tile-sales')).toHaveTextContent('3 pedidos');
    expect(screen.getByTestId('tile-margin')).toHaveTextContent('42,07');
    expect(screen.getByTestId('tile-margin')).toHaveTextContent('26,3%');
    expect(screen.getByTestId('tile-ads')).toHaveTextContent('ROAS 2,3×');
    expect(screen.getByTestId('margin-open-days')).toHaveTextContent('1 dia');
    expect(screen.queryByTestId('dashboard-no-orders')).toBeNull();
    const row = screen.getByTestId(`product-${productId}`);
    expect(within(row).getByText('Curlify')).toBeInTheDocument();
    expect(row).toHaveTextContent('abaixo do equilíbrio'); // CPA 20,00 contra 25,00
  });

  it('margem negativa aparece com sinal', async () => {
    mockApi({
      [ROUTE]: () =>
        json(
          200,
          base({
            margin: {
              ...(base().margin as Extract<DashboardResponse['margin'], { status: 'ok' }>),
              contributionCents: -500,
              contributionBps: -313,
            },
          }),
        ),
    });
    renderWithQuery(<Dashboard />);
    expect(await screen.findByTestId('tile-margin')).toHaveTextContent('−3,1%');
  });

  it('sem custo cadastrado: diz o que falta, com o nome do produto, em vez de um número', async () => {
    mockApi({
      [ROUTE]: () =>
        json(
          200,
          base({
            margin: {
              status: 'missing',
              missing: [`product.unit_cost:${productId}`, 'ads.economics.taxes_bps'],
            },
          }),
        ),
    });
    renderWithQuery(<Dashboard />);
    const missing = await screen.findByTestId('margin-missing');
    expect(missing).toHaveTextContent('custo do produto (Curlify)');
    expect(missing).toHaveTextContent('impostos sobre a venda');
    expect(screen.getByTestId('tile-margin')).toHaveTextContent('—');
  });

  it('sem Shopify nem Meta: avisa que falta conectar', async () => {
    mockApi({
      [ROUTE]: () =>
        json(
          200,
          base({
            sales: {
              orders: 0,
              units: 0,
              grossCents: 0,
              refundsCents: 0,
              averageOrderCents: null,
              lastOrderAt: null,
            },
            ads: {
              ...base().ads,
              connected: false,
              spendCents: 0,
              purchases: 0,
              platformRevenueCents: 0,
              roasMilli: null,
              cpaCents: null,
              openDays: 0,
              lastMetricsAt: null,
            },
            products: [],
          }),
        ),
    });
    renderWithQuery(<Dashboard />);
    expect(await screen.findByTestId('dashboard-no-orders')).toHaveTextContent('Conecte a Shopify');
    expect(screen.getByTestId('ads-not-connected')).toBeInTheDocument();
    expect(screen.getByTestId('tile-ads')).toHaveTextContent('Sem conta');
  });

  it('trocar o período pede o período certo à API', async () => {
    const api = mockApi({
      [ROUTE]: (call) => {
        const period = new URL(call.url, 'http://x').searchParams.get('period') ?? 'today';
        return json(200, base({ period: { ...base().period, key: period as 'today' } }));
      },
    });
    renderWithQuery(<Dashboard />);
    await screen.findByTestId('dashboard');
    await userEvent.click(screen.getByRole('tab', { name: '30 dias' }));
    await vi.waitFor(() =>
      expect(api.to(ROUTE).some((c) => c.url.includes('period=30d'))).toBe(true),
    );
  });
});
