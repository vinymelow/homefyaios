// @vitest-environment jsdom
/** Núcleo (§13.1): "está tudo bem e precisa de mim?" em três segundos. */
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Nucleo } from '@/components/hud/Nucleo';
import { useJarvisStore } from '@/lib/store';
import { createVoiceController } from '@/lib/voice/controller';
import { VoiceProvider } from '@/lib/voice/provider';
import type { VoiceTransport, VoiceTransportHandlers } from '@/lib/voice/transport';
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

describe('Núcleo: o anel acompanha a conversa por voz (§12.4)', () => {
  const CALL = '0197a5c0-0000-7000-8000-0000000000c1';

  /** Uma conversa já ativa, com o transporte conduzido à mão para pôr o anel em cada estado. */
  async function talking(data = overview()) {
    serve(data);
    let handlers!: VoiceTransportHandlers;
    const transport: VoiceTransport = {
      kind: 'fake',
      connect: async (_joinUrl, next) => {
        handlers = next;
        next.onStatus('idle');
      },
      setTalking: () => undefined,
      sendText: () => undefined,
      disconnect: async () => undefined,
    };
    const controller = createVoiceController({
      createSession: async () => ({
        callId: CALL,
        joinUrl: `fake:${CALL}`,
        expiresAt: '2026-10-10T12:10:00.000Z',
        mode: 'fake',
      }),
      endSession: async () => undefined,
      reportHeard: async () => undefined,
      createTransport: async () => transport,
      storage: null,
    });
    renderWithQuery(
      <VoiceProvider controller={controller}>
        <Nucleo />
      </VoiceProvider>,
    );
    await screen.findByRole('img');
    await act(() => controller.start({ handsFree: false }));
    return {
      controller,
      status: (s: Parameters<VoiceTransportHandlers['onStatus']>[0]) =>
        act(() => handlers.onStatus(s)),
    };
  }

  it('o Jarvis fala: o anel diz "FALANDO"; volta ao repouso quando ele cala', async () => {
    const { status } = await talking();
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'idle');

    status('speaking');
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'speaking');
    expect(screen.getByText('FALANDO')).toBeInTheDocument();

    status('idle');
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'idle');
  });

  it('pensando: o anel trabalha e diz "PENSANDO" (e não "0 tarefas em andamento")', async () => {
    const { status } = await talking();
    status('thinking');
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'working');
    expect(screen.getByText('PENSANDO')).toBeInTheDocument();
    expect(screen.queryByText(/tarefas em andamento/)).toBeNull();
  });

  it('ouvindo SÓ com o microfone aberto: aguardando com o microfone fechado o anel fica em repouso', async () => {
    const { controller, status } = await talking();
    status('listening');
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'idle');

    act(() => controller.setTalking(true));
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'listening');
    expect(screen.getByText('OUVINDO')).toBeInTheDocument();
  });

  it('o alerta do kill switch vale mais que a conversa: o nível continua escrito no anel', async () => {
    const { status } = await talking(withLevel(2));
    status('speaking');
    const ring = screen.getByRole('img');
    expect(ring).toHaveAttribute('data-state', 'alert');
    expect(ring).toHaveAccessibleName(/nível 2/);
  });

  it('encerrada a conversa, o anel volta ao repouso', async () => {
    const { controller, status } = await talking();
    status('speaking');
    await act(() => controller.end());
    expect(screen.getByRole('img')).toHaveAttribute('data-state', 'idle');
  });
});
