// @vitest-environment jsdom
/** A tela Decisões (§13.3): a lista de cartões pelo prazo, com a contagem regressiva e o valor em risco. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DecisionList } from '@/components/decisions/DecisionList';
import { useJarvisStore } from '@/lib/store';
import {
  approvalCard,
  approvalPage,
  json,
  mockApi,
  problem,
  renderWithQuery,
  resetStore,
} from './support';

const NOW = '2026-10-10T12:00:00.000Z';
beforeEach(() => {
  // Só o relógio é fixado: as esperas reais (consultas, eventos do usuário) seguem funcionando.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  resetStore();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const at = (ms: number) => new Date(Date.parse(NOW) + ms).toISOString();
const HOUR = 3_600_000;
const params = (url: string) => new URL(url, 'http://jarvis.test').searchParams;

describe('a fila de cartões abertos', () => {
  it('carregando: esqueleto', () => {
    mockApi({ 'GET /api/approvals': () => new Promise<Response>(() => undefined) });
    renderWithQuery(<DecisionList />);
    expect(screen.getByTestId('decisions-loading')).toBeInTheDocument();
  });

  it('mostra o código, o que será feito, o produto, o risco, o valor em risco e quanto falta', async () => {
    const card = approvalCard({
      shortCode: 214,
      moneyAtRiskCents: 12_345,
      risk: 'medium',
      expiresAt: at(26 * HOUR + 30 * 60_000),
      product: {
        id: '0197a5c0-0000-7000-8000-0000000000a1',
        title: 'Organizador de pia',
        stage: 'STAGED',
      },
    });
    const api = mockApi({ 'GET /api/approvals': () => json(200, approvalPage([card])) });
    renderWithQuery(<DecisionList />);

    const row = await screen.findByTestId('decision-row');
    expect(row).toHaveAttribute('data-code', '214');
    expect(within(row).getByText('#214')).toBeInTheDocument();
    expect(within(row).getByText('Publicar a página do produto')).toBeInTheDocument();
    expect(within(row).getByText('Organizador de pia')).toBeInTheDocument();
    expect(within(row).getByTestId('risk-badge')).toHaveTextContent('Risco médio');
    expect(row).toHaveTextContent('em risco US$ 123,45');
    expect(within(row).getByTestId('countdown')).toHaveTextContent('faltam 1 d 2 h');
    expect(within(row).getByRole('link')).toHaveAttribute('href', '/decisions/214');
    expect(params(api.calls[0]!.url).get('status')).toBe('open');
  });

  it('falta menos de duas horas: o prazo chama a atenção (ícone, texto e atributo, não só cor)', async () => {
    mockApi({
      'GET /api/approvals': () =>
        json(200, approvalPage([approvalCard({ expiresAt: at(90 * 60_000) })])),
    });
    renderWithQuery(<DecisionList />);
    const countdown = await screen.findByTestId('countdown');
    expect(countdown).toHaveTextContent('faltam 1 h 30 min');
    expect(countdown).toHaveAttribute('data-urgent', 'true');
  });

  it('a ordem é a do servidor (o que vence primeiro aparece primeiro) e a lista anuncia cartões novos', async () => {
    const first = approvalCard({ expiresAt: at(2 * HOUR) });
    const second = approvalCard({ expiresAt: at(30 * HOUR) });
    mockApi({ 'GET /api/approvals': () => json(200, approvalPage([first, second])) });
    renderWithQuery(<DecisionList />);

    const list = await screen.findByTestId('decision-list');
    expect(list).toHaveAttribute('aria-live', 'polite');
    expect(
      within(list)
        .getAllByTestId('decision-row')
        .map((row) => row.getAttribute('data-code')),
    ).toEqual([String(first.shortCode), String(second.shortCode)]);
  });

  it('sem cartões: diz que nada espera e que o cartão aparece na hora', async () => {
    mockApi({ 'GET /api/approvals': () => json(200, approvalPage([])) });
    renderWithQuery(<DecisionList />);
    expect(await screen.findByText('Nenhuma decisão esperando você')).toBeInTheDocument();
  });

  it('erro: mostra a mensagem da Alfred e deixa tentar de novo', async () => {
    let attempts = 0;
    mockApi({
      'GET /api/approvals': () => {
        attempts += 1;
        return attempts === 1
          ? problem(500, 'internal', 'A fila não respondeu.')
          : json(200, approvalPage([approvalCard()]));
      },
    });
    const user = userEvent.setup();
    renderWithQuery(<DecisionList />);

    expect(await screen.findByText('A fila não respondeu.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByTestId('decision-row')).toBeInTheDocument();
  });

  it('páginas por cursor: "Carregar mais" traz a seguinte sem repetir', async () => {
    const a = approvalCard();
    const b = approvalCard();
    const api = mockApi({
      'GET /api/approvals': (call) =>
        params(call.url).get('cursor') === 'CURSOR-1'
          ? json(200, approvalPage([b]))
          : json(200, approvalPage([a], 'CURSOR-1')),
    });
    const user = userEvent.setup();
    renderWithQuery(<DecisionList />);

    await screen.findAllByTestId('decision-row');
    expect(screen.getAllByTestId('decision-row')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Carregar mais' }));
    expect(await screen.findAllByTestId('decision-row')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Carregar mais' })).toBeNull();
    expect(params(api.calls.at(-1)!.url).get('cursor')).toBe('CURSOR-1');
  });

  it('com a conexão em tempo real caída avisa que os dados podem estar atrasados', async () => {
    mockApi({ 'GET /api/approvals': () => json(200, approvalPage([approvalCard()])) });
    useJarvisStore.setState({ connection: 'stale' });
    renderWithQuery(<DecisionList />);
    expect(await screen.findByTestId('stale-banner')).toBeInTheDocument();
  });
});

describe('o histórico (Decididas)', () => {
  it('pede os decididos e mostra o que aconteceu com cada um (rejeitado, vencido, negado)', async () => {
    const rejected = approvalCard({
      status: 'rejected',
      decision: 'reject',
      decidedAt: '2026-10-10T11:30:00.000Z',
      decidedVia: 'jarvis',
    });
    const expired = approvalCard({ status: 'expired' });
    const api = mockApi({
      'GET /api/approvals': (call) =>
        params(call.url).get('status') === 'decided'
          ? json(200, approvalPage([rejected, expired]))
          : json(200, approvalPage([])),
    });
    const user = userEvent.setup();
    renderWithQuery(<DecisionList />);
    await screen.findByText('Nenhuma decisão esperando você');

    await user.click(screen.getByRole('tab', { name: 'Decididas' }));
    const rows = await screen.findAllByTestId('decision-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveAttribute('data-status', 'rejected');
    expect(rows[0]).toHaveTextContent('Rejeitada por você');
    expect(rows[0]).toHaveTextContent('12:30'); // 11:30 UTC = 12:30 em Lisboa
    expect(rows[1]).toHaveTextContent('Venceu sem resposta: nada foi feito');
    expect(within(rows[0]!).queryByTestId('countdown')).toBeNull(); // cartão fechado não tem prazo correndo
    expect(params(api.calls.at(-1)!.url).get('status')).toBe('decided');
  });

  it('histórico vazio: diz o que vai aparecer ali', async () => {
    mockApi({ 'GET /api/approvals': () => json(200, approvalPage([])) });
    const user = userEvent.setup();
    renderWithQuery(<DecisionList />);
    await screen.findByText('Nenhuma decisão esperando você');
    await user.click(screen.getByRole('tab', { name: 'Decididas' }));
    expect(await screen.findByText('Nada decidido ainda')).toBeInTheDocument();
  });
});
