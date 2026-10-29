// @vitest-environment jsdom
/** StatusStrip (§12.4): ambiente, modo dos conectores, conexão e kill switch, sempre com ícone E texto. */
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StatusStrip } from '@/components/hud/StatusStrip';
import { LayoutProvider } from '@/lib/layout-context';
import { useJarvisStore } from '@/lib/store';
import {
  json,
  mockApi,
  overview,
  problem,
  renderWithQuery,
  resetStore,
  withLevel,
} from './support';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

beforeEach(() => {
  resetStore();
  pathname = '/';
});
afterEach(() => vi.unstubAllGlobals());

const serve = (data: ReturnType<typeof overview>) =>
  mockApi({ 'GET /api/overview': () => json(200, data) });

describe('StatusStrip', () => {
  it('enquanto o Núcleo carrega: só o caminho da tela e a conexão ("Conectando…"); nada inventado', () => {
    mockApi({ 'GET /api/overview': () => new Promise<Response>(() => undefined) });
    renderWithQuery(<StatusStrip />);

    // M12 (ADR-054): sem o modo informado vale o padrão (voz), e a raiz é o Jarvis.
    expect(screen.getByTestId('status-strip')).toHaveTextContent('Homefy/Jarvis');
    expect(screen.getByTestId('connection-badge')).toHaveTextContent('Conectando…');
    expect(screen.queryByTestId('env-badge')).toBeNull();
    expect(screen.queryByTestId('connectors-badge')).toBeNull();
    expect(screen.getByTestId('killswitch-trigger')).toHaveTextContent('Parar');
  });

  it.each([
    ['local', 'Local'],
    ['staging', 'Homologação'],
    ['production', 'Produção'],
  ] as const)('ambiente %s aparece como "%s"', async (environment, label) => {
    serve(overview({ environment }));
    renderWithQuery(<StatusStrip />);
    expect(await screen.findByTestId('env-badge')).toHaveTextContent(label);
  });

  it.each([
    ['fake', 'Conectores falsos'],
    ['record', 'Gravando respostas reais'],
    ['real', 'Conectores reais'],
  ] as const)('conectores no modo %s dizem "%s" (INV-013: sempre à vista)', async (mode, label) => {
    serve(overview({ connectorsMode: mode }));
    renderWithQuery(<StatusStrip />);
    const badge = await screen.findByTestId('connectors-badge');
    expect(badge).toHaveTextContent(label);
    expect(badge).toHaveAttribute('data-mode', mode);
  });

  it.each([
    ['connecting', 'Conectando…'],
    ['live', 'Ao vivo'],
    ['reconnecting', 'Reconectando…'],
    ['stale', 'Dados atrasados'],
  ] as const)('a conexão %s é escrita ("%s"), e não só colorida', async (status, label) => {
    serve(overview());
    renderWithQuery(<StatusStrip />);
    useJarvisStore.setState({ connection: status });
    await waitFor(() => expect(screen.getByTestId('connection-badge')).toHaveTextContent(label));
    expect(screen.getByTestId('connection-badge')).toHaveAttribute('data-status', status);
  });

  it('a Alfred não responde: o aviso aparece em vez dos selos de ambiente', async () => {
    mockApi({ 'GET /api/overview': () => problem(500, 'internal', 'erro') });
    renderWithQuery(<StatusStrip />);
    expect(await screen.findByTestId('alfred-down')).toHaveTextContent('A Alfred não responde');
    expect(screen.queryByTestId('env-badge')).toBeNull();
  });

  it('a conversa, a voz e o kill switch ficam lado a lado, à direita da faixa', async () => {
    serve(overview());
    renderWithQuery(<StatusStrip />);
    const voice = await screen.findByTestId('voice-trigger');
    const stop = screen.getByTestId('killswitch-trigger');
    const comms = screen.getByTestId('comms-trigger');
    expect(voice).toHaveTextContent('Voz');
    expect(comms).toHaveTextContent('Conversa');
    expect(voice.parentElement).toBe(stop.parentElement);
    expect(comms.parentElement).toBe(stop.parentElement);
    // O kill switch continua por último: parar tem de estar sempre onde o dedo o espera.
    expect(stop.compareDocumentPosition(voice) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(stop.compareDocumentPosition(comms) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it('o botão do kill switch acompanha o nível vindo do Núcleo', async () => {
    serve(withLevel(2));
    renderWithQuery(<StatusStrip />);
    await waitFor(() =>
      expect(screen.getByTestId('killswitch-trigger')).toHaveTextContent(
        'Kill switch · Anúncios pausados',
      ),
    );
  });

  it('é um banner (header) fixo no topo', () => {
    serve(overview());
    renderWithQuery(<StatusStrip />);
    expect(screen.getByRole('banner')).toBe(screen.getByTestId('status-strip'));
  });

  it.each([
    ['/', 'Jarvis'],
    ['/system-control', 'System Control'],
    ['/ajustes', 'Ajustes'],
    ['/nucleo', 'Núcleo'],
    ['/decisions', 'Decisões'],
    ['/decisions/214', 'Decisões'],
    ['/pipeline/0197a5c0', 'Pipeline'],
    ['/creatives', 'Criativos'],
    ['/settings', 'Configurações'],
    ['/submit', 'Novo produto'],
    ['/qualquer-outra', 'Jarvis'],
  ])('em %s o caminho da tela diz "Homefy / %s"', (path, title) => {
    serve(overview());
    pathname = path;
    renderWithQuery(<StatusStrip />);
    expect(screen.getByTestId('status-strip').querySelector('strong')).toHaveTextContent(title);
  });

  it('na barra antiga (JARVIS_LAYOUT=classic) a raiz volta a ser o Núcleo', () => {
    serve(overview());
    pathname = '/';
    renderWithQuery(
      <LayoutProvider layout="classic">
        <StatusStrip />
      </LayoutProvider>,
    );
    expect(screen.getByTestId('status-strip').querySelector('strong')).toHaveTextContent('Núcleo');
  });
});
