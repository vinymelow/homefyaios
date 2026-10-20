// @vitest-environment jsdom
/**
 * Os criativos de um produto (§13.5, T-511): a matriz (conceitos nas linhas, ganchos nas colunas, cada célula com o estado, as
 * checagens, o veredito do Auditor e o custo), o custo por vídeo APROVADO, a barra de 70% das checagens e o que o dono pode fazer.
 * O vídeo do provedor falso nunca se passa por verdadeiro (ADR-041 ponto 13).
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductCreatives } from '@/components/creatives/ProductCreatives';
import {
  counts,
  creativeDetail,
  creativeProductSummary,
  creativesSummary,
  creativeView,
  creativesOptions,
  json,
  limits,
  mockApi,
  passingChecks,
  problem,
  renderWithQuery,
  resetStore,
  stubDialog,
} from './support';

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

const PRODUCT = '0197a5c0-0000-7000-8000-0000000000b1';

/** 2 conceitos × 3 ganchos: um aprovado, um na revisão, um reprovado nas checagens, um que ainda nem saiu. */
const videos = [
  creativeView({
    productId: PRODUCT,
    conceptId: 'c1',
    hookId: 'h1',
    status: 'approved',
    reviewedVia: 'auto',
  }),
  creativeView({ productId: PRODUCT, conceptId: 'c1', hookId: 'h2', status: 'in_review' }),
  creativeView({
    productId: PRODUCT,
    conceptId: 'c1',
    hookId: 'h3',
    status: 'rejected',
    rejectedBy: 'checks',
    checksPassed: false,
    checks: passingChecks().map((check) =>
      check.id === 'CK-ASPECT'
        ? { ...check, result: 'fail' as const, detail: 'proporção 16:9; o pedido era 9:16' }
        : check,
    ),
    auditVerdict: null,
    auditIssueCount: null,
    reviewRequiredReason: null,
  }),
  creativeView({
    productId: PRODUCT,
    conceptId: 'c2',
    hookId: 'h1',
    angle: 'Prova social - tests: depoimento convence',
    status: 'requested',
    media: null,
    costUsdMicros: null,
    checks: [],
    checksPassed: null,
    auditVerdict: null,
    auditIssueCount: null,
    reviewRequiredReason: null,
  }),
];

const REPORT = {
  by: 'provider' as const,
  groups: [
    {
      key: 'fake',
      requested: 4,
      generated: 3,
      failed: 0,
      checksPassed: 2,
      auditPassed: 2,
      approved: 1,
      rejected: 1,
      costUsdMicros: 2_520_000,
      costPerGeneratedUsdMicros: 840_000,
      costPerApprovedUsdMicros: 2_520_000,
      avgSecondsToReady: 42,
    },
  ],
  totals: {
    requested: 4,
    generated: 3,
    failed: 0,
    checksPassed: 2,
    auditPassed: 2,
    approved: 1,
    rejected: 1,
    costUsdMicros: 2_520_000,
    costPerGeneratedUsdMicros: 840_000,
    costPerApprovedUsdMicros: 2_520_000,
    avgSecondsToReady: 42,
  },
};

const summaryOf = (over = {}) =>
  creativesSummary([
    creativeProductSummary({
      productId: PRODUCT,
      counts: counts({ approved: 1, in_review: 1, rejected: 1, requested: 1 }),
      run: {
        id: '0197a5c0-0000-7000-8000-0000000000a1',
        state: 'running',
        step: 'produce',
        blockReason: null,
      },
      ...over,
    }),
  ]);

function serve(extra: Parameters<typeof mockApi>[0] = {}, items = videos, summary = summaryOf()) {
  return mockApi({
    'GET /api/creatives/summary': () => json(200, summary),
    'GET /api/creatives': () => json(200, { items, nextCursor: null }),
    'GET /api/creatives/report': () => json(200, REPORT),
    'GET /api/creatives/options': () => json(200, creativesOptions()),
    'GET /api/limits': () => json(200, limits()),
    ...extra,
  });
}

describe('o cabeçalho', () => {
  it('o título, a contagem em palavras, a rodada que anda e o caminho de volta', async () => {
    serve();
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    expect(await screen.findByTestId('product-creatives-title')).toHaveTextContent(
      'Organizador de geladeira',
    );
    expect(screen.getByTestId('product-creatives-counts')).toHaveTextContent(
      '1 na sua revisão · 1 em produção · 1 aprovado · 1 rejeitado',
    );
    expect(screen.getByTestId('run-line')).toHaveTextContent('Os vídeos estão sendo gerados');
    expect(screen.getByRole('link', { name: 'Criativos' })).toHaveAttribute('href', '/creatives');
    expect(screen.getByRole('link', { name: 'Ver o produto' })).toHaveAttribute(
      'href',
      `/pipeline/${PRODUCT}`,
    );
  });

  it('carregando: esqueletos', () => {
    mockApi({
      'GET /api/creatives/summary': () => new Promise<Response>(() => undefined),
      'GET /api/creatives': () => new Promise<Response>(() => undefined),
    });
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    expect(screen.getByTestId('product-creatives-loading')).toBeInTheDocument();
  });

  it('erro: a mensagem e "Tentar de novo"', async () => {
    mockApi({
      'GET /api/creatives/summary': () => problem(500, 'internal', 'falhou'),
      'GET /api/creatives': () => json(200, { items: [], nextCursor: null }),
    });
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    expect(await screen.findByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
  });

  it('um produto que nem tem criativos nem está pronto para pedir', async () => {
    serve({}, [], creativesSummary([]));
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    expect(await screen.findByText('Este produto não tem criativos')).toBeInTheDocument();
  });
});

describe('a matriz', () => {
  it('os conceitos nas linhas (com o que cada um testa), os ganchos nas colunas e cada célula com o que importa', async () => {
    serve();
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    const matrix = await screen.findByTestId('matrix');
    const rows = within(matrix)
      .getAllByRole('listitem', { name: '' })
      .filter((item) => item.getAttribute('data-testid')?.startsWith('concept-'));
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      'concept-c1',
      'concept-c2',
    ]);

    const c1 = screen.getByTestId('concept-c1');
    expect(c1).toHaveTextContent('c1 · Antes e depois');
    expect(c1).toHaveTextContent('Testa: o contraste vende.');
    expect(screen.getByTestId('concept-c2')).toHaveTextContent('Testa: depoimento convence.');

    const approved = screen.getByTestId(`video-${videos[0]?.id}`);
    expect(approved).toHaveAttribute('data-status', 'approved');
    expect(approved).toHaveTextContent('Gancho 1');
    expect(approved).toHaveTextContent('Aprovado');
    expect(approved).toHaveTextContent('Checagens 11/11');
    expect(approved).toHaveTextContent('Auditor: passou');
    expect(approved).toHaveTextContent('US$ 0,8400');
    // O provedor falso nunca se passa por verdadeiro.
    expect(within(approved).getByTestId('simulated-badge')).toBeInTheDocument();

    const rejected = screen.getByTestId(`video-${videos[2]?.id}`);
    expect(rejected).toHaveTextContent('Rejeitado');
    expect(rejected).toHaveTextContent('1 reprovou nas checagens');

    // Ainda não saiu: sem checagens nem veredito, e o custo é a ESTIMATIVA (com til), não um gasto.
    const waiting = screen.getByTestId(`video-${videos[3]?.id}`);
    expect(waiting).toHaveTextContent('Pedido');
    expect(waiting).toHaveTextContent('~US$ 0,8400');
    expect(within(waiting).queryByTestId('checks-badge')).toBeNull();
    expect(within(waiting).queryByTestId('audit-badge')).toBeNull();
  });

  it('o gancho que falta aparece como "sem vídeo", não como buraco', async () => {
    serve();
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    expect(await screen.findByTestId('cell-c2-h2')).toHaveTextContent('Gancho 2: sem vídeo');
  });

  it('com dois provedores (bake-off) cada célula diz de quem é o vídeo', async () => {
    const both = [
      creativeView({ productId: PRODUCT, provider: 'kling', simulated: false, variant: 1 }),
      creativeView({ productId: PRODUCT, provider: 'veo', simulated: false, variant: 2 }),
    ];
    serve({}, both);
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    const cell = await screen.findByTestId('cell-c1-h1');
    expect(cell).toHaveTextContent('Kling · v1');
    expect(cell).toHaveTextContent('Veo (Google) · v2');
    // O vídeo de um provedor de verdade não leva o selo de simulado.
    expect(within(cell).queryByTestId('simulated-badge')).toBeNull();
  });

  it('o vídeo da Kling falsa de rede (conectores falsos) também leva o selo de simulado: o provedor que fala o protocolo não o torna de verdade', async () => {
    serve({}, [creativeView({ productId: PRODUCT, provider: 'kling', simulated: true })]);
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    const cell = await screen.findByTestId('cell-c1-h1');
    expect(within(cell).getByTestId('simulated-badge')).toBeInTheDocument();
  });

  it('um produto com a rodada pedida mas sem vídeo ainda mostra o que esperar', async () => {
    serve({}, [], summaryOf({ counts: counts() }));
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    expect(await screen.findByTestId('product-creatives-counts')).toHaveTextContent(
      'Nenhum vídeo ainda',
    );
    expect(screen.getByText(/Quando o Alfred planejar a rodada/)).toBeInTheDocument();
    expect(screen.queryByTestId('matrix')).toBeNull();
  });
});

describe('custo e qualidade', () => {
  it('quanto custou, o custo por vídeo APROVADO e quantos passaram em TODAS as checagens', async () => {
    serve();
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    const panel = await screen.findByTestId('report-panel');
    expect(within(panel).getByTestId('report-checks')).toHaveTextContent('2 de 3 (67%)');
    expect(within(panel).getByTestId('report-cost')).toHaveTextContent('US$ 2,5200');
    expect(within(panel).getByTestId('report-cost-approved')).toHaveTextContent('US$ 2,5200');
    expect(within(panel).getByText('3 de 4 pedidos')).toBeInTheDocument();
    // Um provedor só: sem tabela de comparação.
    expect(within(panel).queryByTestId('report-providers')).toBeNull();
  });

  it('sem nenhum aprovado a média não se inventa', async () => {
    const none = {
      ...REPORT,
      totals: { ...REPORT.totals, approved: 0, costPerApprovedUsdMicros: null },
    };
    serve({ 'GET /api/creatives/report': () => json(200, none) });
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    expect(await screen.findByTestId('report-cost-approved')).toHaveTextContent(
      'ainda sem aprovado',
    );
  });

  it('com dois provedores: a comparação lado a lado (o bake-off)', async () => {
    const group = (key: string, approved: number, cost: number) => ({
      ...REPORT.groups[0]!,
      key,
      approved,
      costUsdMicros: cost,
      costPerApprovedUsdMicros: approved === 0 ? null : Math.ceil(cost / approved),
    });
    serve({
      'GET /api/creatives/report': () =>
        json(200, {
          ...REPORT,
          groups: [group('kling', 2, 3_000_000), group('veo', 0, 9_000_000)],
        }),
    });
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    const table = await screen.findByTestId('report-providers');
    expect(within(table).getByTestId('report-provider-kling')).toHaveTextContent('US$ 1,5000');
    // Sem aprovado não há custo por aprovado (traço), mesmo com o custo alto.
    expect(within(table).getByTestId('report-provider-veo')).toHaveTextContent('US$ 9,0000');
    expect(within(table).getByTestId('report-provider-veo')).toHaveTextContent('—');
  });

  it('sem nenhum pedido, nenhum painel', async () => {
    serve({
      'GET /api/creatives/report': () =>
        json(200, {
          by: 'provider',
          groups: [],
          totals: { ...REPORT.totals, requested: 0, generated: 0 },
        }),
    });
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    await screen.findByTestId('matrix');
    expect(screen.queryByTestId('report-panel')).toBeNull();
  });
});

describe('o que o dono faz aqui', () => {
  it('tocar numa célula abre o vídeo por inteiro', async () => {
    const target = videos[1]!;
    serve({ [`GET /api/creatives/${target.id}`]: () => json(200, creativeDetail({}, target)) });
    const user = userEvent.setup();
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    await user.click(await screen.findByTestId(`video-${target.id}`));
    const detail = await screen.findByTestId('video-detail');
    expect(within(detail).getByRole('heading', { name: target.name })).toBeInTheDocument();
    expect(
      within(await screen.findByTestId('video-detail')).getByTestId('creative-video'),
    ).toHaveAttribute('src', `/api/creatives/${target.id}/media`);
  });

  it('"Revisar" abre o modo revisão só com os vídeos DESTE produto', async () => {
    const queue = [videos[1]!];
    const api = serve({
      'GET /api/creatives': (call) =>
        new URL(call.url, 'http://x').searchParams.get('status') === 'in_review'
          ? json(200, { items: queue, nextCursor: null })
          : json(200, { items: videos, nextCursor: null }),
      [`GET /api/creatives/${queue[0]!.id}`]: () => json(200, creativeDetail({}, queue[0]!)),
    });
    const user = userEvent.setup();
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    await user.click(await screen.findByTestId('review-product'));
    expect(await screen.findByTestId('review-mode')).toBeInTheDocument();
    const urls = api
      .to('GET /api/creatives')
      .map((call) => new URL(call.url, 'http://x').searchParams);
    expect(urls.some((p) => p.get('status') === 'in_review' && p.get('product') === PRODUCT)).toBe(
      true,
    );
  });

  it('sem rodada andando, "Pedir outra rodada" abre o diálogo do pedido', async () => {
    serve({}, videos, summaryOf({ run: null, canRequest: true }));
    const user = userEvent.setup();
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    await user.click(await screen.findByTestId('request-open'));
    expect(await screen.findByTestId('request-dialog')).toBeInTheDocument();
  });

  it('com a rodada andando não há "Pedir outra rodada"', async () => {
    serve();
    renderWithQuery(<ProductCreatives productId={PRODUCT} />);
    await screen.findByTestId('matrix');
    expect(screen.queryByTestId('request-open')).toBeNull();
  });
});
