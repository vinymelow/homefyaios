// @vitest-environment jsdom
/**
 * A aba Criativos do produto (§13.5, T-511): o resumo, a rodada que anda e os dois atalhos do dono (revisar o que espera, pedir
 * criativos) sem sair do produto. A matriz inteira fica na tela Criativos; aqui só há o necessário para pedir e acompanhar. Pedir
 * só aparece quando a Alfred diz que o produto pode (a página está no ar e nenhuma rodada anda); e sem o tempo real não se decide
 * nada (INV-011).
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductCreativesTab } from '@/components/creatives/ProductCreativesTab';
import type { CreativeRunView } from '@homefy/contracts';
import { useJarvisStore } from '@/lib/store';
import {
  counts,
  creativeProductSummary,
  creativesOptions,
  creativesSummary,
  creativeView,
  json,
  limits,
  mockApi,
  problem,
  renderWithQuery,
  resetStore,
  stubDialog,
} from './support';

beforeEach(() => {
  resetStore();
  stubDialog();
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  HTMLMediaElement.prototype.pause = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

const PRODUCT = '0197a5c0-0000-7000-8000-0000000000b1';

function serve(
  summary: ReturnType<typeof creativesSummary> | Response,
  routes: Parameters<typeof mockApi>[0] = {},
) {
  return mockApi({
    'GET /api/creatives/summary': () =>
      summary instanceof Response ? summary : json(200, summary),
    'GET /api/creatives/options': () => json(200, creativesOptions()),
    'GET /api/limits': () =>
      json(
        200,
        limits({
          'ai.video_max_cents': 600,
          'ai.daily_cap_cents': 4000,
          'ai.cost_per_product_cap_micros': 8_000_000,
        }),
      ),
    ...routes,
  });
}

const tab = () =>
  renderWithQuery(<ProductCreativesTab productId={PRODUCT} title="Cesto de roupa" />);

const RUNNING: CreativeRunView = {
  id: '0197a5c0-0000-7000-8000-0000000000c1',
  state: 'running',
  step: 'produce',
  blockReason: null,
};

describe('o resumo', () => {
  it('conta os vídeos por estado, em palavras, e aponta para a matriz', async () => {
    serve(
      creativesSummary([
        creativeProductSummary({
          productId: PRODUCT,
          counts: counts({ in_review: 2, approved: 1, requested: 3 }),
          total: 6,
        }),
      ]),
    );
    tab();
    const root = await screen.findByTestId('product-creatives-tab');
    expect(root).toHaveTextContent('6 vídeos:');
    expect(root).toHaveTextContent('2 na sua revisão · 3 em produção · 1 aprovado');
    expect(within(root).getByTestId('open-matrix')).toHaveAttribute(
      'href',
      `/creatives/${PRODUCT}`,
    );
  });

  it('um vídeo só, no singular', async () => {
    serve(
      creativesSummary([
        creativeProductSummary({
          productId: PRODUCT,
          counts: counts({ approved: 1 }),
          total: 1,
        }),
      ]),
    );
    tab();
    expect(await screen.findByTestId('product-creatives-tab')).toHaveTextContent('1 vídeo:');
  });

  it('sem vídeo ainda: diz isso, sem link para uma matriz vazia, e oferece pedir', async () => {
    serve(
      creativesSummary([
        creativeProductSummary({
          productId: PRODUCT,
          counts: counts(),
          total: 0,
          canRequest: true,
        }),
      ]),
    );
    tab();
    const root = await screen.findByTestId('product-creatives-tab');
    expect(root).toHaveTextContent('Nenhum vídeo ainda.');
    expect(within(root).queryByTestId('open-matrix')).toBeNull();
    expect(within(root).getByTestId('tab-request')).toHaveTextContent('Pedir criativos');
  });

  it('a rodada que anda mostra o passo e leva à execução; parada, diz o código', async () => {
    serve(
      creativesSummary([creativeProductSummary({ productId: PRODUCT, run: RUNNING, total: 3 })]),
    );
    tab();
    const line = await screen.findByTestId('run-line');
    expect(line).toHaveAttribute('data-state', 'running');
    expect(line).toHaveTextContent('Os vídeos estão sendo gerados.');
    expect(within(line).getByRole('link', { name: 'Ver a execução' })).toHaveAttribute(
      'href',
      `/pipeline/${PRODUCT}?aba=execucoes`,
    );
  });

  it('uma rodada parada fica em destaque com o motivo', async () => {
    serve(
      creativesSummary([
        creativeProductSummary({
          productId: PRODUCT,
          run: { ...RUNNING, state: 'blocked', blockReason: 'cap_missing' },
          total: 3,
        }),
      ]),
    );
    tab();
    const line = await screen.findByTestId('run-line');
    expect(line).toHaveAttribute('data-state', 'blocked');
    expect(line).toHaveTextContent('A rodada parou (cap_missing).');
  });
});

describe('um produto sem criativos', () => {
  it('fora da lista (a página ainda não está no ar): explica quando eles começam', async () => {
    serve(creativesSummary([creativeProductSummary()]));
    tab();
    expect(await screen.findByText('Ainda não há criativos para este produto')).toBeInTheDocument();
    expect(screen.queryByTestId('product-creatives-tab')).toBeNull();
  });
});

describe('carregando e falhando', () => {
  it('enquanto a lista não chega mostra um esqueleto, sem botão nenhum', () => {
    serve(creativesSummary([]), {
      'GET /api/creatives/summary': () => new Promise<Response>(() => undefined),
    });
    tab();
    expect(screen.queryByTestId('product-creatives-tab')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('se a Alfred falha, o erro aparece com "Tentar de novo" e a leitura é refeita', async () => {
    let attempts = 0;
    const api = serve(creativesSummary([]), {
      'GET /api/creatives/summary': () => {
        attempts += 1;
        return attempts === 1
          ? problem(500, 'internal', 'A Alfred não conseguiu ler os criativos.')
          : json(
              200,
              creativesSummary([
                creativeProductSummary({
                  productId: PRODUCT,
                  counts: counts({ approved: 2 }),
                  total: 2,
                }),
              ]),
            );
      },
    });
    const user = userEvent.setup();
    tab();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A Alfred não conseguiu ler os criativos.',
    );
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByTestId('product-creatives-tab')).toHaveTextContent('2 vídeos:');
    expect(api.to('GET /api/creatives/summary')).toHaveLength(2);
  });
});

describe('os atalhos do dono', () => {
  it('com vídeos esperando, "Revisar (n)" abre o modo revisão só deste produto', async () => {
    const waiting = creativeView({ productId: PRODUCT });
    const api = serve(
      creativesSummary([
        creativeProductSummary({
          productId: PRODUCT,
          counts: counts({ in_review: 1 }),
          total: 1,
        }),
      ]),
      {
        'GET /api/creatives': () => json(200, { items: [waiting], nextCursor: null }),
      },
    );
    const user = userEvent.setup();
    tab();
    const button = await screen.findByTestId('tab-review');
    expect(button).toHaveTextContent('Revisar (1)');
    await user.click(button);
    expect(await screen.findByTestId('review-mode')).toBeInTheDocument();
    const asked = api
      .to('GET /api/creatives')
      .map((call) => new URL(call.url, 'http://x').searchParams);
    expect(asked.some((p) => p.get('status') === 'in_review' && p.get('product') === PRODUCT)).toBe(
      true,
    );
  });

  it('sem nada esperando não há "Revisar"', async () => {
    serve(
      creativesSummary([
        creativeProductSummary({ productId: PRODUCT, counts: counts({ approved: 2 }), total: 2 }),
      ]),
    );
    tab();
    await screen.findByTestId('product-creatives-tab');
    expect(screen.queryByTestId('tab-review')).toBeNull();
  });

  it('"Pedir criativos" abre o diálogo do pedido com o título do produto', async () => {
    serve(
      creativesSummary([
        creativeProductSummary({
          productId: PRODUCT,
          counts: counts(),
          total: 0,
          canRequest: true,
        }),
      ]),
    );
    const user = userEvent.setup();
    tab();
    await user.click(await screen.findByTestId('tab-request'));
    expect(await screen.findByTestId('request-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('request-product')).toHaveTextContent('Cesto de roupa');
  });

  it('com vídeos já feitos o pedido vira "Pedir outra rodada", em segundo plano', async () => {
    serve(
      creativesSummary([
        creativeProductSummary({
          productId: PRODUCT,
          counts: counts({ approved: 3 }),
          total: 3,
          canRequest: true,
        }),
      ]),
    );
    tab();
    expect(await screen.findByTestId('tab-request')).toHaveTextContent('Pedir outra rodada');
  });

  it('com a rodada andando, ou a página fora do ar, não há como pedir (a Alfred é quem diz)', async () => {
    serve(
      creativesSummary([
        creativeProductSummary({
          productId: PRODUCT,
          counts: counts({ requested: 2 }),
          total: 2,
          run: RUNNING,
          canRequest: false,
        }),
      ]),
    );
    tab();
    await screen.findByTestId('product-creatives-tab');
    expect(screen.queryByTestId('tab-request')).toBeNull();
  });

  it('sem o tempo real o "Revisar" fica desativado (§12.2)', async () => {
    serve(
      creativesSummary([
        creativeProductSummary({
          productId: PRODUCT,
          counts: counts({ in_review: 2 }),
          total: 2,
        }),
      ]),
    );
    tab();
    expect(await screen.findByTestId('tab-review')).toBeEnabled();
    useJarvisStore.setState({ connection: 'stale' });
    expect(await screen.findByTestId('tab-review')).toBeDisabled();
  });
});
