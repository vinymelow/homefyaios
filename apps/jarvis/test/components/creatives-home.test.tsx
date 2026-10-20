// @vitest-environment jsdom
/**
 * A tela Criativos (§13.5, T-511): a fila de vídeos que esperam o dono, os tetos e um cartão por produto. Os quatro estados
 * padronizados (carregando, vazio, erro e atrasado) e o que o dono pode fazer em cada produto (abrir a matriz, rever, pedir uma rodada).
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreativesHome } from '@/components/creatives/CreativesHome';
import { useJarvisStore } from '@/lib/store';
import {
  counts,
  creativeDetail,
  creativeProductSummary,
  creativeView,
  creativesOptions,
  creativesSummary,
  json,
  limits,
  mockApi,
  problem,
  renderWithQuery,
  resetStore,
  stubDialog,
} from './support';

// O modo revisão é um pedaço carregado sob demanda: no teste vem inteiro, na hora.
vi.mock('next/dynamic', async () => {
  const { ReviewMode } = await import('@/components/creatives/ReviewMode');
  return { default: () => ReviewMode };
});

beforeEach(() => {
  resetStore();
  stubDialog();
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  HTMLMediaElement.prototype.pause = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

const busy = creativeProductSummary({
  title: 'Organizador de geladeira',
  counts: counts({ in_review: 6, requested: 4, approved: 1, rejected: 3, failed: 1 }),
  run: {
    id: '0197a5c0-0000-7000-8000-0000000000a1',
    state: 'running',
    step: 'produce',
    blockReason: null,
  },
});
const ready = creativeProductSummary({
  title: 'Cesto de roupa',
  stage: 'PUBLISHED',
  counts: counts(),
  canRequest: true,
  lastActivityAt: null,
});

function serve(products = [busy, ready], extra: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    'GET /api/creatives/summary': () => json(200, creativesSummary(products)),
    'GET /api/limits': () => json(200, limits()),
    'GET /api/creatives/options': () => json(200, creativesOptions()),
    ...extra,
  });
}

describe('os quatro estados', () => {
  it('carregando: esqueletos, sem números inventados', () => {
    mockApi({
      'GET /api/creatives/summary': () => new Promise<Response>(() => undefined),
      'GET /api/limits': () => new Promise<Response>(() => undefined),
    });
    renderWithQuery(<CreativesHome />);
    expect(screen.getByTestId('creatives-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('review-callout')).toBeNull();
  });

  it('erro: a mensagem da Alfred e "Tentar de novo"', async () => {
    let attempts = 0;
    mockApi({
      'GET /api/creatives/summary': () => {
        attempts += 1;
        return attempts === 1
          ? problem(500, 'internal', 'A Alfred não conseguiu ler os criativos.')
          : json(200, creativesSummary([busy]));
      },
      'GET /api/limits': () => json(200, limits()),
    });
    const user = userEvent.setup();
    renderWithQuery(<CreativesHome />);
    await user.click(await screen.findByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByTestId('creatives-products')).toBeInTheDocument();
  });

  it('vazio: diz o que falta e o que fazer', async () => {
    serve([]);
    renderWithQuery(<CreativesHome />);
    expect(await screen.findByText('Nenhum produto com criativos ainda')).toBeInTheDocument();
    expect(screen.getByText(/uma página for ao ar/)).toBeInTheDocument();
  });

  it('atrasado: a faixa avisa e "Revisar agora" fica desativado', async () => {
    serve();
    useJarvisStore.setState({ connection: 'stale' });
    renderWithQuery(<CreativesHome />);
    expect(await screen.findByTestId('stale-banner')).toBeInTheDocument();
    expect(await screen.findByTestId('review-all')).toBeDisabled();
  });
});

describe('a fila de revisão', () => {
  it('diz quantos vídeos esperam o dono (singular, plural e nenhum)', async () => {
    serve([busy]);
    const { unmount } = renderWithQuery(<CreativesHome />);
    expect(await screen.findByText('6 vídeos esperam a sua revisão')).toBeInTheDocument();
    expect(screen.getByTestId('review-all')).toBeEnabled();
    unmount();

    mockApi({
      'GET /api/creatives/summary': () =>
        json(200, creativesSummary([creativeProductSummary({ counts: counts({ in_review: 1 }) })])),
      'GET /api/limits': () => json(200, limits()),
    });
    const second = renderWithQuery(<CreativesHome />);
    expect(await screen.findByText('1 vídeo espera a sua revisão')).toBeInTheDocument();
    second.unmount();

    serve([ready]);
    renderWithQuery(<CreativesHome />);
    expect(await screen.findByText('Nenhum vídeo espera a sua revisão')).toBeInTheDocument();
    expect(screen.getByTestId('review-all')).toBeDisabled();
  });

  it('"Revisar agora" busca TODOS os vídeos na revisão e abre o modo revisão no primeiro', async () => {
    const first = creativeView({ hookLine: 'Gancho da fila' });
    const second = creativeView({ conceptId: 'c2' });
    const api = serve([busy], {
      'GET /api/creatives': () => json(200, { items: [first, second], nextCursor: null }),
      [`GET /api/creatives/${first.id}`]: () => json(200, creativeDetail({}, first)),
      [`GET /api/creatives/${second.id}`]: () => json(200, creativeDetail({}, second)),
    });
    const user = userEvent.setup();
    renderWithQuery(<CreativesHome />);
    await user.click(await screen.findByTestId('review-all'));

    const mode = await screen.findByTestId('review-mode');
    expect(within(mode).getByTestId('review-progress')).toHaveTextContent('Vídeo 1 de 2');
    expect(within(mode).getByText(/Gancho da fila/)).toBeInTheDocument();
    const list = api.to('GET /api/creatives')[0];
    expect(new URL(list?.url ?? '', 'http://x').searchParams.get('status')).toBe('in_review');
    expect(new URL(list?.url ?? '', 'http://x').searchParams.get('product')).toBeNull();
  });

  it('"Revisar" de um produto só pede os vídeos DELE', async () => {
    const video = creativeView();
    const api = serve([busy], {
      'GET /api/creatives': () => json(200, { items: [video], nextCursor: null }),
      [`GET /api/creatives/${video.id}`]: () => json(200, creativeDetail({}, video)),
    });
    const user = userEvent.setup();
    renderWithQuery(<CreativesHome />);
    await user.click(await screen.findByTestId(`review-product-${busy.productId}`));
    await screen.findByTestId('review-mode');
    const url = new URL(api.to('GET /api/creatives')[0]?.url ?? '', 'http://x');
    expect(url.searchParams.get('product')).toBe(busy.productId);
  });

  it('se alguém decidiu tudo em outro aparelho (a fila veio vazia), volta à tela em vez de abrir uma revisão vazia', async () => {
    serve([busy], { 'GET /api/creatives': () => json(200, { items: [], nextCursor: null }) });
    const user = userEvent.setup();
    renderWithQuery(<CreativesHome />);
    await user.click(await screen.findByTestId('review-all'));
    await waitFor(() => expect(screen.queryByTestId('review-mode')).toBeNull());
    expect(screen.getByTestId('review-callout')).toBeInTheDocument();
  });
});

describe('um cartão por produto', () => {
  it('o produto com vídeos: contagem em palavras, a rodada que anda e os botões', async () => {
    serve();
    renderWithQuery(<CreativesHome />);
    const card = await screen.findByTestId(`creatives-product-${busy.productId}`);
    expect(within(card).getByRole('link', { name: 'Organizador de geladeira' })).toHaveAttribute(
      'href',
      `/creatives/${busy.productId}`,
    );
    expect(within(card).getByTestId('creatives-counts')).toHaveTextContent(
      '15 vídeos: 6 na sua revisão · 4 em produção · 1 aprovado · 3 rejeitados · 1 não saíram',
    );
    expect(within(card).getByTestId('run-line')).toHaveTextContent('Os vídeos estão sendo gerados');
    expect(within(card).getByRole('link', { name: 'Ver a execução' })).toHaveAttribute(
      'href',
      `/pipeline/${busy.productId}?aba=execucoes`,
    );
    expect(within(card).getByRole('link', { name: 'Abrir a matriz' })).toBeInTheDocument();
    expect(within(card).getByTestId(`review-product-${busy.productId}`)).toHaveTextContent(
      'Revisar (6)',
    );
    // Rodada andando: não dá para pedir outra.
    expect(within(card).queryByTestId(`request-product-${busy.productId}`)).toBeNull();
  });

  it('uma rodada que parou chama a atenção e leva à execução', async () => {
    const stopped = creativeProductSummary({
      counts: counts({ requested: 15 }),
      run: {
        id: '0197a5c0-0000-7000-8000-0000000000a2',
        state: 'blocked',
        step: 'script_audit',
        blockReason: 'audit_blocked',
      },
    });
    serve([stopped]);
    renderWithQuery(<CreativesHome />);
    const line = await screen.findByTestId('run-line');
    expect(line).toHaveAttribute('data-state', 'blocked');
    expect(line).toHaveTextContent('A rodada parou (audit_blocked)');
  });

  it('a rodada que espera o cartão do dono (a porta 4) diz isso e leva às Decisões, onde se aprova', async () => {
    const waiting = creativeProductSummary({
      counts: counts({}),
      run: {
        id: '0197a5c0-0000-7000-8000-0000000000a3',
        state: 'waiting',
        step: 'approve_round',
        blockReason: null,
      },
    });
    serve([waiting]);
    renderWithQuery(<CreativesHome />);
    const line = await screen.findByTestId('run-line');
    expect(line).toHaveAttribute('data-state', 'waiting');
    expect(line).toHaveTextContent('Esperando a sua aprovação da rodada');
    expect(within(line).getByTestId('run-decision-link')).toHaveAttribute('href', '/decisions');
    // as outras esperas não têm o atalho
    expect(within(line).getByRole('link', { name: 'Ver a execução' })).toBeInTheDocument();
  });

  it('o produto pronto para pedir (página no ar, nenhum vídeo): o botão "Pedir criativos" abre o diálogo', async () => {
    serve([ready]);
    const user = userEvent.setup();
    renderWithQuery(<CreativesHome />);
    const card = await screen.findByTestId(`creatives-product-${ready.productId}`);
    expect(within(card).getByTestId('creatives-counts')).toHaveTextContent(
      'Nenhum vídeo ainda. A página está no ar: dá para pedir a primeira rodada.',
    );
    expect(within(card).queryByRole('link', { name: 'Abrir a matriz' })).toBeNull();
    await user.click(within(card).getByTestId(`request-product-${ready.productId}`));
    expect(await screen.findByTestId('request-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('request-product')).toHaveTextContent('Cesto de roupa');
  });

  it('um produto com vídeos e sem rodada andando oferece "Pedir outra rodada"', async () => {
    const idle = creativeProductSummary({ counts: counts({ approved: 3 }), canRequest: true });
    serve([idle]);
    renderWithQuery(<CreativesHome />);
    expect(await screen.findByTestId(`request-product-${idle.productId}`)).toHaveTextContent(
      'Pedir outra rodada',
    );
  });
});

describe('os tetos moram na mesma tela', () => {
  it('o painel dos três tetos aparece com o aviso de que sem eles nada é gerado', async () => {
    serve();
    renderWithQuery(<CreativesHome />);
    expect(await screen.findByTestId('caps-missing')).toHaveTextContent('nenhum vídeo é gerado');
  });
});
