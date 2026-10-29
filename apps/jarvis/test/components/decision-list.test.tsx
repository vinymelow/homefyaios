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
  window.localStorage.clear();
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
    // O prazo aparece no cartão e, mais acima, no cabeçalho do bloco (quando vence o primeiro).
    const countdown = within(await screen.findByTestId('decision-row')).getByTestId('countdown');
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

describe('os blocos de departamento (ADR-042)', () => {
  const page = (...cards: ReturnType<typeof approvalCard>[]) =>
    mockApi({ 'GET /api/approvals': () => json(200, approvalPage(cards)) });

  it('agrupa os cartões por departamento, na ordem do caminho do produto (ADR-054), e cada bloco diz o nome, o que faz e quantos tem', async () => {
    page(
      approvalCard({ actionType: 'video.generate', expiresAt: at(3 * HOUR) }),
      approvalCard({ actionType: 'shopify.publish_page', expiresAt: at(30 * HOUR) }),
      approvalCard({ actionType: 'shopify.update_description', expiresAt: at(40 * HOUR) }),
    );
    renderWithQuery(<DecisionList />);

    const blocks = await screen.findAllByTestId('department-block');
    expect(blocks.map((block) => block.getAttribute('data-department'))).toEqual([
      'page_builder',
      'generate_2',
    ]);
    const [paginas, criativos] = blocks;
    expect(within(paginas!).getByRole('heading', { level: 2 })).toHaveTextContent('Page Builder');
    expect(paginas).toHaveTextContent('Páginas montadas, auditadas e publicadas');
    expect(within(paginas!).getByTestId('department-count')).toHaveTextContent('2 cartões');
    expect(within(criativos!).getByTestId('department-count')).toHaveTextContent('1 cartão');
  });

  it('o cabeçalho do bloco mostra quando vence o primeiro cartão dele (e chama a atenção abaixo de duas horas)', async () => {
    page(
      approvalCard({ actionType: 'shopify.publish_page', expiresAt: at(30 * HOUR) }),
      approvalCard({ actionType: 'shopify.publish_page', expiresAt: at(90 * 60_000) }),
    );
    renderWithQuery(<DecisionList />);

    const [block] = await screen.findAllByTestId('department-block');
    const head = within(block!).getByRole('button', { name: /Page Builder/ });
    expect(within(head).getByTestId('countdown')).toHaveTextContent('faltam 1 h 30 min');
    expect(within(head).getByTestId('countdown')).toHaveAttribute('data-urgent', 'true');
  });

  it('um tipo de ação que o Jarvis não conhece aparece em "Outras decisões", e o cartão não some', async () => {
    page(approvalCard({ actionType: 'payments.refund' }));
    renderWithQuery(<DecisionList />);

    const [block] = await screen.findAllByTestId('department-block');
    expect(block).toHaveAttribute('data-department', 'outras');
    expect(block).toHaveTextContent('Outras decisões');
    expect(within(block!).getAllByTestId('decision-row')).toHaveLength(1);
  });

  it('clicar no cabeçalho recolhe o bloco (aria-expanded e o conteúdo escondido) e abre de novo', async () => {
    page(approvalCard({ actionType: 'shopify.publish_page' }));
    const user = userEvent.setup();
    renderWithQuery(<DecisionList />);

    const head = await screen.findByRole('button', { name: /Page Builder/ });
    expect(head).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('decision-row')).toBeVisible();

    await user.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('decision-row')).not.toBeVisible();

    await user.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('decision-row')).toBeVisible();
  });

  it('o navegador lembra o bloco recolhido (outra visita à tela abre do mesmo jeito)', async () => {
    page(approvalCard({ actionType: 'video.generate' }));
    const user = userEvent.setup();
    const first = renderWithQuery(<DecisionList />);
    await user.click(await screen.findByRole('button', { name: /Generate 2/ }));
    expect(window.localStorage.getItem('jarvis.decisions.collapsed')).toBe('["generate_2"]');
    first.unmount();

    renderWithQuery(<DecisionList />);
    expect(await screen.findByRole('button', { name: /Generate 2/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('um valor ilegível no armazenamento é ignorado: tudo abre', async () => {
    window.localStorage.setItem('jarvis.decisions.collapsed', '{não é uma lista');
    page(approvalCard({ actionType: 'shopify.publish_page' }));
    renderWithQuery(<DecisionList />);
    expect(await screen.findByRole('button', { name: /Page Builder/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('sem armazenamento (janela privada, dados bloqueados) o bloco recolhe do mesmo jeito, só na memória', async () => {
    page(approvalCard({ actionType: 'shopify.publish_page' }));
    const user = userEvent.setup();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('cheio', 'QuotaExceededError');
    });
    renderWithQuery(<DecisionList />);
    const head = await screen.findByRole('button', { name: /Page Builder/ });
    await user.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'false');
    setItem.mockRestore();
  });

  it('o histórico (Decididas) também se agrupa por departamento, sem prazo no cabeçalho', async () => {
    const decided = (type: string) =>
      approvalCard({
        actionType: type,
        status: 'rejected',
        decision: 'reject',
        decidedAt: '2026-10-10T11:30:00.000Z',
        decidedVia: 'jarvis',
      });
    mockApi({
      'GET /api/approvals': (call) =>
        params(call.url).get('status') === 'decided'
          ? json(200, approvalPage([decided('shopify.publish_page'), decided('video.generate')]))
          : json(200, approvalPage([])),
    });
    const user = userEvent.setup();
    renderWithQuery(<DecisionList />);
    await screen.findByText('Nenhuma decisão esperando você');

    await user.click(screen.getByRole('tab', { name: 'Decididas' }));
    const blocks = await screen.findAllByTestId('department-block');
    expect(blocks.map((b) => b.getAttribute('data-department'))).toEqual([
      'page_builder',
      'generate_2',
    ]);
    expect(within(blocks[0]!).queryByTestId('countdown')).toBeNull();
  });

  it('a ordem dentro do bloco é a do servidor (o prazo que vence primeiro)', async () => {
    const first = approvalCard({ actionType: 'shopify.publish_page', expiresAt: at(2 * HOUR) });
    const other = approvalCard({ actionType: 'video.generate', expiresAt: at(3 * HOUR) });
    const second = approvalCard({ actionType: 'shopify.publish_page', expiresAt: at(30 * HOUR) });
    page(first, other, second);
    renderWithQuery(<DecisionList />);

    const [paginas] = await screen.findAllByTestId('department-block');
    expect(
      within(paginas!)
        .getAllByTestId('decision-row')
        .map((row) => row.getAttribute('data-code')),
    ).toEqual([String(first.shortCode), String(second.shortCode)]);
  });
});
