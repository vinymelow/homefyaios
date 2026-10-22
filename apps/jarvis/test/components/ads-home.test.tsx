// @vitest-environment jsdom
/**
 * A tela Anúncios (M6, T-610): as contas com a defasagem do dado, o que o Alfred TERIA feito (modo sombra) com a resposta do dono, o
 * relatório de concordância e uma linha por produto. Os quatro estados, os números em inteiros e, acima de tudo, que "concordo" só
 * REGISTRA (nada é executado) e que dado velho aparece como velho.
 */
import type { AdsOverview, ShadowRecord, ShadowReport } from '@homefy/contracts/ads';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdsHome } from '@/components/ads/AdsHome';
import { useJarvisStore } from '@/lib/store';
import { json, mockApi, problem, renderWithQuery, resetStore, uid } from './support';

beforeEach(() => resetStore());
afterEach(() => vi.unstubAllGlobals());

const OVERVIEW = 'GET /api/ads/overview';
const OPEN = 'GET /api/ads/shadow';
const REPORT = 'GET /api/ads/shadow/report';
const RETRO = 'GET /api/insights/retro';

const totals = (over: Partial<AdsOverview['products'][number]['metrics']> = {}) => ({
  days: 2,
  lastDay: '2026-10-20',
  spendCents: 3765,
  impressions: 82_400,
  clicks: 960,
  addToCarts: 62,
  purchases: 4,
  revenueCents: 11_960,
  cpaCents: 942,
  roasMilli: 3176,
  ctrBps: 116,
  frequencyMilli: 1420,
  ...over,
});

const productId = uid();
const shadowId = uid();

const overview = (over: Partial<AdsOverview> = {}): AdsOverview => ({
  asOf: '2026-10-21T18:00:00.000Z',
  windowDays: 7,
  accounts: [
    {
      platform: 'meta',
      externalId: 'act_1000000000001',
      name: 'Homefy',
      currency: 'USD',
      state: 'active',
      ingestible: true,
      lastMetricsAt: '2026-10-21T15:00:00.000Z',
      metricsAgeMinutes: 180,
      stale: false,
    },
  ],
  products: [
    {
      productId,
      title: 'Escorredor de silicone',
      stage: 'TESTING',
      campaigns: 1,
      adsets: 1,
      ads: 1,
      active: 0,
      paused: 3,
      e1State: 'KILL',
      metrics: totals(),
      breakevenCpaCents: 1843,
      lastShadow: null,
      openShadow: 1,
    },
  ],
  shadow: { open: 1, answered: 0 },
  ...over,
});

const record = (over: Partial<ShadowRecord> = {}): ShadowRecord => ({
  id: shadowId,
  rule: 'kill.no_purchase',
  action: 'pause',
  platform: 'meta',
  entityExternalId: 's1',
  level: 'adset',
  productId,
  fromState: 'TEST',
  toState: 'KILL',
  facts: { spendCents: 2765, purchases: 0 },
  summary: 'Pausaria o conjunto: US$ 27,65 gastos, 0 compras.',
  firedAt: '2026-10-21T15:05:00.000Z',
  answer: null,
  answeredAt: null,
  ...over,
});

const report = (over: Partial<ShadowReport> = {}): ShadowReport => ({
  since: '2026-10-21T15:05:00.000Z',
  totalFired: 1,
  answered: 0,
  agreementBps: null,
  rows: [
    {
      rule: 'kill.no_purchase',
      fired: 1,
      agree: 0,
      disagree: 0,
      unanswered: 1,
      agreementBps: null,
    },
  ],
  inactive: [{ rule: 'scale.step', missing: ['ads.rule.scale_step_bps'] }],
  ...over,
});

const serve = (
  data: { overview?: AdsOverview; open?: ShadowRecord[]; report?: ShadowReport } = {},
  extra: Parameters<typeof mockApi>[0] = {},
) =>
  mockApi({
    [OVERVIEW]: () => json(200, data.overview ?? overview()),
    [OPEN]: () => json(200, { items: data.open ?? [record()] }),
    [REPORT]: () => json(200, data.report ?? report()),
    [RETRO]: () => json(200, { retro: null }),
    ...extra,
  });

describe('os estados', () => {
  it('carregando: esqueletos, sem número inventado', () => {
    mockApi({ [OVERVIEW]: () => new Promise<Response>(() => undefined) });
    renderWithQuery(<AdsHome />);
    expect(screen.getByTestId('ads-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('ads-accounts')).toBeNull();
  });

  it('erro: a mensagem da Alfred e "Tentar de novo"', async () => {
    let attempts = 0;
    serve(
      {},
      {
        [OVERVIEW]: () => {
          attempts += 1;
          return attempts === 1
            ? problem(500, 'internal', 'A Alfred não conseguiu ler os anúncios.')
            : json(200, overview());
        },
      },
    );
    const user = userEvent.setup();
    renderWithQuery(<AdsHome />);
    expect(await screen.findByText('A Alfred não conseguiu ler os anúncios.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByTestId('ads-accounts')).toBeInTheDocument();
  });

  it('sem conta conectada: diz o que falta (P1) e não mostra tabela', async () => {
    serve({
      overview: overview({ accounts: [], products: [], shadow: { open: 0, answered: 0 } }),
      open: [],
      report: report({ rows: [], totalFired: 0, inactive: [] }),
    });
    renderWithQuery(<AdsHome />);
    expect(await screen.findByTestId('ads-no-account')).toHaveTextContent('pendência P1');
    expect(screen.getByTestId('ads-no-products')).toBeInTheDocument();
    expect(await screen.findByTestId('shadow-empty')).toBeInTheDocument();
    expect(await screen.findByTestId('concordance-empty')).toBeInTheDocument();
  });

  it('atrasado: a faixa avisa e as respostas ficam desativadas', async () => {
    serve();
    useJarvisStore.setState({ connection: 'stale' });
    renderWithQuery(<AdsHome />);
    expect(await screen.findByTestId('stale-banner')).toBeInTheDocument();
    expect(await screen.findByTestId('shadow-agree')).toBeDisabled();
  });
});

describe('a defasagem do dado', () => {
  it('mostra há quanto tempo a conta foi lida; dado velho é marcado e a escala fica parada', async () => {
    serve({
      overview: overview({
        accounts: [
          {
            ...overview().accounts[0]!,
            metricsAgeMinutes: 300,
            lastMetricsAt: '2026-10-21T13:00:00.000Z',
            stale: true,
          },
        ],
      }),
    });
    renderWithQuery(<AdsHome />);
    const account = await screen.findByTestId('account-act_1000000000001');
    expect(account).toHaveAttribute('data-stale', 'yes');
    expect(within(account).getByTestId('account-age')).toHaveTextContent('Lida há 5 h');
    expect(within(account).getByTestId('account-stale')).toHaveTextContent('sem escala');
  });

  it('conta fora do dólar sem a taxa: avisa e não diz que foi lida', async () => {
    serve({
      overview: overview({
        accounts: [
          {
            ...overview().accounts[0]!,
            currency: 'EUR',
            ingestible: false,
            metricsAgeMinutes: null,
            lastMetricsAt: null,
            stale: true,
          },
        ],
      }),
    });
    renderWithQuery(<AdsHome />);
    expect(await screen.findByTestId('account-not-ingestible')).toHaveTextContent('Em EUR');
    expect(screen.queryByTestId('account-age')).toBeNull();
  });
});

describe('os números do produto', () => {
  it('gasto, compras, CPA, ROAS e CTR em formato legível, e o CPA contra o equilíbrio', async () => {
    serve();
    renderWithQuery(<AdsHome />);
    const row = await screen.findByTestId(`ads-product-${productId}`);
    expect(within(row).getByTestId('metric-spend')).toHaveTextContent('US$ 37,65');
    expect(within(row).getByTestId('metric-purchases')).toHaveTextContent('4');
    expect(within(row).getByTestId('metric-cpa')).toHaveTextContent('US$ 9,42');
    expect(within(row).getByTestId('metric-roas')).toHaveTextContent('3,1×');
    expect(within(row).getByTestId('metric-ctr')).toHaveTextContent('1,1%');
    expect(within(row).getByTestId('ads-cpa-verdict')).toHaveTextContent(
      'US$ 9,01 abaixo do equilíbrio',
    );
    expect(within(row).getByTestId('ads-e1-state')).toHaveTextContent('Para cortar');
    expect(within(row).getByTestId('ads-open-shadow')).toHaveTextContent('1 registro a responder');
    expect(within(row).getByRole('link')).toHaveAttribute('href', `/anuncios/${productId}`);
  });

  it('sem margem, a linha diz que falta definir em vez de inventar um equilíbrio', async () => {
    const base = overview();
    serve({
      overview: overview({
        products: [{ ...base.products[0]!, breakevenCpaCents: null }],
      }),
    });
    renderWithQuery(<AdsHome />);
    expect(await screen.findByTestId('ads-cpa-verdict')).toHaveTextContent(
      'Falta definir a margem',
    );
  });
});

describe('o que o Alfred faria (modo sombra)', () => {
  it('mostra o registro com os números e diz que responder não executa nada', async () => {
    serve();
    renderWithQuery(<AdsHome />);
    const card = await screen.findByTestId(`shadow-${shadowId}`);
    expect(within(card).getByTestId('shadow-summary')).toHaveTextContent('Pausaria o conjunto');
    expect(card).toHaveTextContent('Gasto');
    expect(card).toHaveTextContent('US$ 27,65');
    expect(card).toHaveTextContent('nada é executado');
  });

  it('"Concordo" só registra a resposta: um POST, nenhuma ação, e as consultas são relidas', async () => {
    let answered = false;
    const api = serve(
      {},
      {
        [OPEN]: () => json(200, { items: answered ? [] : [record()] }),
        [`POST /api/ads/shadow/${shadowId}/answer`]: () => {
          answered = true;
          return json(200, { id: shadowId, answer: 'agree' });
        },
      },
    );
    const user = userEvent.setup();
    renderWithQuery(<AdsHome />);
    await user.click(await screen.findByTestId('shadow-agree'));
    expect(await screen.findByTestId('shadow-empty')).toBeInTheDocument();
    const posts = api.calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({ answer: 'agree' });
    expect(posts[0]?.headers['idempotency-key']).toBeTruthy();
    expect(api.calls.some((c) => /\/api\/(actions|approvals|killswitch)/.test(c.url))).toBe(false);
  });

  it('resposta que a Alfred recusou: diz que não registrou', async () => {
    serve(
      {},
      {
        [`POST /api/ads/shadow/${shadowId}/answer`]: () =>
          problem(409, 'ads.shadow_answer_final', 'Você já respondeu a este registro.'),
      },
    );
    const user = userEvent.setup();
    renderWithQuery(<AdsHome />);
    await user.click(await screen.findByTestId('shadow-disagree'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não consegui registrar');
  });
});

describe('o relatório de concordância', () => {
  it('por regra, e as regras que ainda não rodam dizem qual número falta', async () => {
    serve({
      report: report({
        totalFired: 4,
        answered: 3,
        agreementBps: 6667,
        rows: [
          {
            rule: 'kill.no_purchase',
            fired: 4,
            agree: 2,
            disagree: 1,
            unanswered: 1,
            agreementBps: 6667,
          },
        ],
      }),
    });
    renderWithQuery(<AdsHome />);
    expect(await screen.findByTestId('concordance-total')).toHaveTextContent('66%');
    expect(screen.getByTestId('rule-kill.no_purchase')).toHaveTextContent('2 concordo');
    const inactive = screen.getByTestId('concordance-inactive');
    expect(inactive).toHaveTextContent('ads.rule.scale_step_bps');
    expect(
      within(inactive).getByRole('link', { name: 'Definir em Configurações' }),
    ).toHaveAttribute('href', '/settings');
  });
});

describe('a retro da semana (M7, T-713)', () => {
  const retro = {
    id: uid(),
    windowKey: 'week-ending-2026-10-25',
    createdAt: '2026-10-26T07:00:00.000Z',
    period: { from: '2026-10-19', to: '2026-10-25', timezone: 'America/Denver' },
    headline: 'A semana deixou US$ 78,00 de margem de contribuição (19,5%)',
    margin: {
      revenueCents: 40_000,
      cogsCents: 12_000,
      shippingCents: 4_500,
      feesCents: 1_700,
      adSpendCents: 14_000,
      contributionCents: 7_800,
      contributionPct: 19.5,
      mer: 2.857,
      vsBaseline: '+9,5 pontos contra a semana anterior (10,0%).',
    },
    ownerNote: [
      'A semana deixou US$ 78,00.',
      'Contra a anterior: +9,5 pontos.',
      'Falta funil por produto.',
    ],
    dataGaps: ['Funil por produto: ainda não há ferramenta.'],
    experiments: [
      { hypothesis: 'Trocar o gancho do c1', metric: 'taxa de gancho', durationDays: 3 },
    ],
  };

  it('sem retro, diz quando ela roda e não inventa número', async () => {
    serve();
    renderWithQuery(<AdsHome />);
    expect(await screen.findByTestId('retro-empty')).toHaveTextContent('madrugada de segunda');
    expect(screen.queryByTestId('retro-margin')).toBeNull();
  });

  it('com retro: a margem em dólares a partir dos centavos, as três frases, o que faltou ver e os experimentos (só proposta)', async () => {
    serve({}, { [RETRO]: () => json(200, { retro }) });
    renderWithQuery(<AdsHome />);
    expect(await screen.findByTestId('retro-headline')).toHaveTextContent('US$ 78,00');
    const margin = screen.getByTestId('retro-margin');
    expect(within(margin).getByText('US$ 400,00')).toBeInTheDocument(); // receita
    expect(within(margin).getByText('US$ 140,00')).toBeInTheDocument(); // anúncios
    expect(screen.getByTestId('retro-contribution')).toHaveTextContent('US$ 78,00 · 19,5%');
    expect(within(screen.getByTestId('retro-note')).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByTestId('retro-vs')).toHaveTextContent('2,86');
    expect(screen.getByTestId('retro-gaps')).toHaveTextContent('Funil por produto');
    expect(screen.getByTestId('retro-experiments')).toHaveTextContent('nada roda sozinho');
    expect(screen.getByText('19/10 a 25/10')).toBeInTheDocument();
  });

  it('sem gasto de anúncio, não mostra "receita por dólar"', async () => {
    serve(
      {},
      { [RETRO]: () => json(200, { retro: { ...retro, margin: { ...retro.margin, mer: null } } }) },
    );
    renderWithQuery(<AdsHome />);
    expect(await screen.findByTestId('retro-vs')).toHaveTextContent(
      'Sem gasto de anúncio na semana',
    );
  });
});
