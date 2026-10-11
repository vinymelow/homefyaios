// @vitest-environment jsdom
/** Núcleo (§13.1): "está tudo bem e precisa de mim?" em três segundos. */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Nucleo } from '@/components/hud/Nucleo';
import { useJarvisStore } from '@/lib/store';
import {
  json,
  ledgerEvent,
  ledgerPage,
  mockApi,
  overview,
  pipelineSummary,
  problem,
  renderWithQuery,
  resetStore,
  withLevel,
} from './support';

beforeEach(resetStore);
afterEach(() => vi.unstubAllGlobals());

const serve = (data = overview(), feed = ledgerPage(), catalog = pipelineSummary()) =>
  mockApi({
    'GET /api/overview': () => json(200, data),
    'GET /api/ledger': () => json(200, feed),
    'GET /api/products/summary': () => json(200, catalog),
  });

describe('Núcleo: decisões esperando você (§13.1)', () => {
  const NOW = '2026-10-10T12:00:00.000Z';
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW));
  });
  afterEach(() => vi.useRealTimers());

  it('mostra quantos cartões esperam, a idade do mais antigo e quanto falta para o primeiro vencer', async () => {
    serve(
      overview({
        approvals: {
          open: 2,
          oldestRequestedAt: '2026-10-10T09:00:00.000Z',
          nextExpiresAt: '2026-10-10T13:30:00.000Z',
        },
      }),
    );
    renderWithQuery(<Nucleo />);

    const block = await screen.findByRole('link', { name: /2 cartões abertos/ });
    expect(block).toHaveAttribute('href', '/decisions');
    expect(screen.getByTestId('nucleo-approvals-oldest')).toHaveTextContent('o mais antigo há 3 h');
    expect(screen.getByTestId('countdown')).toHaveTextContent('faltam 1 h 30 min');
  });

  it('um cartão só: singular', async () => {
    serve(
      overview({
        approvals: {
          open: 1,
          oldestRequestedAt: '2026-10-10T11:45:00.000Z',
          nextExpiresAt: '2026-10-12T11:45:00.000Z',
        },
      }),
    );
    renderWithQuery(<Nucleo />);
    expect(await screen.findByRole('link', { name: /1 cartão aberto/ })).toBeInTheDocument();
    expect(screen.getByTestId('nucleo-approvals-oldest')).toHaveTextContent('há 15 min');
  });

  it('nenhum cartão: diz "Nenhuma" e não inventa idade nem prazo', async () => {
    serve(overview());
    renderWithQuery(<Nucleo />);
    await screen.findByRole('img');
    expect(screen.getByTestId('nucleo-approvals')).toHaveTextContent('Nenhuma');
    expect(screen.queryByTestId('nucleo-approvals-oldest')).toBeNull();
  });

  it('antes da resposta da Alfred o bloco mostra travessão', () => {
    mockApi({
      'GET /api/overview': () => new Promise<Response>(() => undefined),
      'GET /api/ledger': () => new Promise<Response>(() => undefined),
    });
    renderWithQuery(<Nucleo />);
    expect(screen.getByTestId('nucleo-approvals')).toHaveTextContent('—');
  });

  it('"Novo produto" leva ao formulário (que abre como modal sobre qualquer tela)', async () => {
    serve();
    renderWithQuery(<Nucleo />);
    expect(await screen.findByTestId('nucleo-new-product')).toHaveAttribute('href', '/submit');
  });
});

describe('Núcleo', () => {
  it('carregando: esqueleto no lugar do anel e travessões nos números', () => {
    mockApi({
      'GET /api/overview': () => new Promise<Response>(() => undefined),
      'GET /api/ledger': () => new Promise<Response>(() => undefined),
    });
    renderWithQuery(<Nucleo />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByTestId('nucleo-killswitch')).toHaveTextContent('—');
    expect(screen.getByTestId('nucleo-events24h')).toHaveTextContent('—');
  });

  it('tudo normal: anel em repouso, kill switch "Normal" e o pulso do Ledger', async () => {
    serve(overview({ ledger: { head: 99, eventsLast24h: 17 } }));
    renderWithQuery(<Nucleo />);

    const ring = await screen.findByRole('img');
    expect(ring).toHaveAttribute('data-state', 'idle');
    expect(screen.getByTestId('nucleo-killswitch')).toHaveTextContent('Normal');
    expect(screen.getByTestId('nucleo-events24h')).toHaveTextContent('17');
  });

  it.each([1, 2, 3] as const)(
    'kill switch no nível %i: o anel vira alerta e o nível é escrito',
    async (level) => {
      serve(withLevel(level));
      renderWithQuery(<Nucleo />);

      const ring = await screen.findByRole('img');
      expect(ring).toHaveAttribute('data-state', 'alert');
      expect(ring).toHaveAccessibleName(new RegExp(`nível ${level}`));
    },
  );

  it('M1: o bloco do catálogo mostra o total e quantos não têm HTML, e leva ao Pipeline', async () => {
    serve();
    renderWithQuery(<Nucleo />);

    const block = await screen.findByRole('link', { name: /68 produtos/ });
    expect(block).toHaveAttribute('href', '/pipeline');
    expect(screen.getByTestId('nucleo-catalog')).toHaveTextContent('68 produtos · 26 sem HTML');
  });

  it('M1: sem resumo do catálogo (ainda carregando ou fora do ar) o bloco mostra travessão e o Núcleo segue', async () => {
    mockApi({
      'GET /api/overview': () => json(200, overview()),
      'GET /api/ledger': () => json(200, ledgerPage()),
      'GET /api/products/summary': () => problem(500, 'internal', 'falhou'),
    });
    renderWithQuery(<Nucleo />);
    expect(await screen.findByRole('img')).toHaveAttribute('data-state', 'idle');
    expect(screen.getByTestId('nucleo-catalog')).toHaveTextContent('—');
  });

  it('mostra o feed do Ledger logo abaixo', async () => {
    serve(overview(), ledgerPage(ledgerEvent(1, 'catalog.synced')));
    renderWithQuery(<Nucleo />);
    expect(await screen.findByTestId('event-item')).toHaveTextContent('Catálogo sincronizado');
  });

  it('o aviso de dados atrasados só aparece com a conexão em "stale" e some quando ela volta', async () => {
    serve();
    renderWithQuery(<Nucleo />);
    await screen.findByRole('img');
    expect(screen.queryByTestId('stale-banner')).toBeNull();

    useJarvisStore.setState({ connection: 'reconnecting' });
    expect(screen.queryByTestId('stale-banner')).toBeNull(); // reconectando não é "atrasado"

    useJarvisStore.setState({ connection: 'stale' });
    expect(await screen.findByTestId('stale-banner')).toHaveTextContent(
      'As decisões ficam desativadas',
    );

    useJarvisStore.setState({ connection: 'live' });
    await waitFor(() => expect(screen.queryByTestId('stale-banner')).toBeNull());
  });

  it('erro no Núcleo: mensagem e "Tentar de novo" (o feed segue independente)', async () => {
    let attempts = 0;
    mockApi({
      'GET /api/overview': () => {
        attempts += 1;
        return attempts === 1 ? problem(500, 'internal', 'Falhou.') : json(200, overview());
      },
      'GET /api/ledger': () => json(200, ledgerPage(ledgerEvent(1, 'catalog.synced'))),
    });
    const user = userEvent.setup();
    renderWithQuery(<Nucleo />);

    expect(await screen.findByText('Falhou.')).toBeInTheDocument();
    expect(await screen.findByTestId('event-item')).toBeInTheDocument(); // o feed não depende do Núcleo
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByRole('img')).toBeInTheDocument();
  });

  it('o bloco de números é uma lista de definição válida (dt/dd) e o aviso de marcos fica fora dela', async () => {
    serve();
    renderWithQuery(<Nucleo />);
    const blocks = await screen.findByTestId('nucleo-blocks');
    expect(blocks.tagName).toBe('DL');
    for (const child of Array.from(blocks.children)) {
      expect(child.tagName).toBe('DIV');
      expect(child.querySelectorAll('dt')).toHaveLength(1);
      expect(child.querySelectorAll('dd')).toHaveLength(1);
    }
    expect(blocks).not.toContainElement(screen.getByText(/aparecem aqui conforme cada marco/));
  });
});
