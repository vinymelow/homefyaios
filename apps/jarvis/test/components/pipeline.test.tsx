// @vitest-environment jsdom
/**
 * O Pipeline (§13.2, T-105): colunas por macroestágio, as pendências à vista e o filtro "sem HTML" que lista exatamente os
 * produtos pendentes. Os quatro estados padronizados: carregando, vazio, erro e atrasado.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Pipeline } from '@/components/pipeline/Pipeline';
import { useJarvisStore } from '@/lib/store';
import {
  json,
  mockApi,
  pendingProduct,
  pipelineSummary,
  problem,
  productPage,
  productSummary,
  renderWithQuery,
  resetStore,
} from './support';

// O filtro mora na URL: os testes controlam `?filter=` e observam o `replace` que o quadro pede.
const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace }),
  useSearchParams: () => nav.params,
}));

beforeEach(() => {
  resetStore();
  nav.params = new URLSearchParams();
  nav.replace.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const pending = [
  pendingProduct({ title: 'Escorredor dobrável' }),
  pendingProduct({ title: 'Tapete de pia' }),
];
const published = [
  productSummary({ title: 'Porta-temperos' }),
  productSummary({
    title: 'Cesto de roupa',
    priceCents: 2450,
    variantCount: 3,
    inventoryTotal: null,
  }),
  productSummary({
    title: 'Luminária (rascunho)',
    shopifyStatus: 'DRAFT',
    stage: 'INTAKE',
    macroStage: 'ENTRY',
    hasHtml: false,
    hasText: false,
    flags: ['no_html', 'no_text', 'draft'],
  }),
];

function serve(
  over: {
    summary?: ReturnType<typeof pipelineSummary>;
    items?: ReturnType<typeof productSummary>[];
  } = {},
) {
  return mockApi({
    'GET /api/products/summary': () => json(200, over.summary ?? pipelineSummary()),
    'GET /api/products': () => json(200, productPage(over.items ?? [...pending, ...published])),
  });
}

const column = (macro: string) => screen.getByTestId(`column-${macro}`);

describe('o quadro', () => {
  it('carregando: esqueletos no lugar das colunas, sem números inventados', () => {
    mockApi({
      'GET /api/products/summary': () => new Promise<Response>(() => undefined),
      'GET /api/products': () => new Promise<Response>(() => undefined),
    });
    renderWithQuery(<Pipeline />);
    expect(screen.getByTestId('pipeline-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('product-card')).toBeNull();
  });

  it('as nove colunas da Especificação, em ordem, e cada produto na sua', async () => {
    serve();
    renderWithQuery(<Pipeline />);
    await screen.findAllByTestId('product-card');

    const names = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent?.replace(/\d+$/, ''));
    expect(names).toEqual([
      'Entrada',
      'Criação',
      'Bloqueado',
      'Pronto para publicar',
      'Publicado',
      'Criativos',
      'Em teste',
      'Escala',
      'Encerrado',
    ]);
    expect(within(column('ENTRY')).getAllByTestId('product-card')).toHaveLength(3);
    expect(within(column('PUBLISHED')).getAllByTestId('product-card')).toHaveLength(2);
    expect(screen.getByTestId('count-ENTRY')).toHaveTextContent('3');
    expect(screen.getByTestId('count-PUBLISHED')).toHaveTextContent('2');
    expect(screen.getByTestId('count-TESTING')).toHaveTextContent('0');
  });

  it('o cartão: título que leva ao detalhe, estágio, situação, preço em dólar, variantes e estoque', async () => {
    serve({ items: [published[1]!] });
    renderWithQuery(<Pipeline />);

    const card = await screen.findByTestId('product-card');
    const link = within(card).getByRole('link', { name: 'Cesto de roupa' });
    expect(link).toHaveAttribute('href', `/pipeline/${published[1]!.id}`);
    expect(within(card).getByTestId('stage-badge')).toHaveTextContent('Publicado');
    expect(card).toHaveTextContent('Ativo');
    expect(card).toHaveTextContent('a partir de US$ 24,50');
    expect(card).toHaveTextContent('3 variantes');
    expect(card).toHaveTextContent('estoque não controlado');
  });

  it('as pendências da página aparecem em texto no cartão (sem HTML, sem texto, rascunho)', async () => {
    serve();
    renderWithQuery(<Pipeline />);
    await screen.findAllByTestId('product-card');

    const draft = screen.getByRole('link', { name: 'Luminária (rascunho)' }).closest('article')!;
    const flags = within(draft)
      .getAllByTestId('card-flag')
      .map((f) => f.textContent);
    expect(flags).toEqual(['Sem HTML', 'Sem texto', 'Rascunho']);
    // Quem tem a página completa não leva selo nenhum (custo e fornecedor valem para todos: seriam só ruído).
    const ok = screen.getByRole('link', { name: 'Porta-temperos' }).closest('article')!;
    expect(within(ok).queryAllByTestId('card-flag')).toHaveLength(0);
  });
});

describe('o filtro de pendência (T-105)', () => {
  it('os botões mostram a contagem do resumo, e o dos "Todos" está marcado quando não há filtro', async () => {
    serve();
    renderWithQuery(<Pipeline />);
    await screen.findAllByTestId('product-card');

    expect(screen.getByTestId('chip-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Sem HTML/ })).toHaveTextContent('26');
    expect(screen.getByRole('button', { name: /Sem texto/ })).toHaveTextContent('29');
    expect(screen.getByRole('button', { name: /Rascunho/ })).toHaveTextContent('2');
    expect(screen.getByRole('button', { name: /Sem custo/ })).toHaveTextContent('68');
    expect(screen.getByRole('button', { name: /Sem fornecedor/ })).toHaveTextContent('68');
  });

  it('clicar em "Sem HTML" põe o filtro na URL (e "Todos" o tira)', async () => {
    serve();
    renderWithQuery(<Pipeline />);
    await screen.findAllByTestId('product-card');

    await userEvent.click(screen.getByRole('button', { name: /Sem HTML/ }));
    expect(nav.replace).toHaveBeenLastCalledWith('/pipeline?filter=no_html', { scroll: false });
    await userEvent.click(screen.getByTestId('chip-all'));
    expect(nav.replace).toHaveBeenLastCalledWith('/pipeline', { scroll: false });
  });

  it('com ?filter=no_html pede ao servidor SÓ os pendentes e mostra exatamente os que ele devolve', async () => {
    nav.params = new URLSearchParams('filter=no_html');
    const api = serve({ items: pending });
    renderWithQuery(<Pipeline />);

    const cards = await screen.findAllByTestId('product-card');
    expect(cards).toHaveLength(2);
    expect(api.to('GET /api/products')[0]?.url).toContain('filter=no_html');
    expect(screen.getByTestId('chip-no_html')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('chip-all')).toHaveAttribute('aria-pressed', 'false');
    expect(within(column('PUBLISHED')).queryAllByTestId('product-card')).toHaveLength(0);
    expect(screen.getByTestId('shown-count')).toHaveTextContent('2 produtos');
  });

  it('filtro inválido na URL é ignorado (mostra tudo)', async () => {
    nav.params = new URLSearchParams('filter=qualquer-coisa');
    const api = serve();
    renderWithQuery(<Pipeline />);
    await screen.findAllByTestId('product-card');
    expect(api.to('GET /api/products')[0]?.url).not.toContain('filter=');
  });

  it('filtro sem resultado: estado vazio que explica e manda tirar o filtro', async () => {
    nav.params = new URLSearchParams('filter=removed');
    serve({ items: [] });
    renderWithQuery(<Pipeline />);
    expect(await screen.findByText('Nenhum produto com esta pendência')).toBeInTheDocument();
  });
});

describe('a busca', () => {
  it('filtra na hora, no cliente, por título ou handle, e mostra "x de y"', async () => {
    const api = serve();
    renderWithQuery(<Pipeline />);
    await screen.findAllByTestId('product-card');

    await userEvent.type(screen.getByTestId('product-search'), 'cesto');
    expect(screen.getAllByTestId('product-card')).toHaveLength(1);
    expect(screen.getByTestId('shown-count')).toHaveTextContent('1 de 5 produtos');
    // Não foi ao servidor de novo: a busca é do cliente.
    expect(api.to('GET /api/products')).toHaveLength(1);

    // Casa também pelo handle, sem distinguir maiúsculas.
    await userEvent.clear(screen.getByTestId('product-search'));
    await userEvent.type(screen.getByTestId('product-search'), 'PRODUTO-');
    expect(screen.getAllByTestId('product-card')).toHaveLength(5);

    await userEvent.clear(screen.getByTestId('product-search'));
    await userEvent.type(screen.getByTestId('product-search'), 'zzz');
    expect(screen.queryAllByTestId('product-card')).toHaveLength(0);
    expect(screen.getByTestId('shown-count')).toHaveTextContent('0 de 5 produtos');
  });
});

describe('o catálogo todo, página por página', () => {
  it('segue o cursor até a última página e só então mostra o quadro', async () => {
    let call = 0;
    const api = mockApi({
      'GET /api/products/summary': () => json(200, pipelineSummary()),
      'GET /api/products': () =>
        json(
          200,
          call++ === 0 ? productPage([pending[0]!], 'proxima') : productPage([pending[1]!]),
        ),
    });
    renderWithQuery(<Pipeline />);

    expect(await screen.findAllByTestId('product-card')).toHaveLength(2);
    const urls = api.to('GET /api/products').map((c) => c.url);
    expect(urls).toHaveLength(2);
    expect(urls[0]).not.toContain('cursor=');
    expect(urls[1]).toContain('cursor=proxima');
  });
});

describe('a última sincronização', () => {
  it('deu certo: ícone e texto, com os números do catálogo', async () => {
    serve();
    renderWithQuery(<Pipeline />);
    const line = await screen.findByTestId('sync-status');
    await waitFor(() => expect(line).toHaveAttribute('data-status', 'succeeded'));
    expect(line).toHaveTextContent('68 produtos · 26 sem HTML · sincronizado com a Shopify em');
  });

  it('falhou: o motivo aparece junto, com ícone de alerta', async () => {
    serve({
      summary: pipelineSummary({
        lastSync: {
          kind: 'reconcile',
          status: 'failed',
          startedAt: '2026-10-11T09:00:00.000Z',
          finishedAt: '2026-10-11T09:00:03.000Z',
          created: null,
          updated: null,
          removed: null,
          error: 'o token de LEITURA tem escopo de escrita (write_products)',
        },
      }),
    });
    renderWithQuery(<Pipeline />);
    const line = await screen.findByTestId('sync-status');
    await waitFor(() => expect(line).toHaveAttribute('data-status', 'failed'));
    expect(line).toHaveTextContent('a última sincronização falhou');
    expect(line).toHaveTextContent('escopo de escrita');
  });

  it('nunca sincronizou ou está sincronizando', async () => {
    serve({ summary: pipelineSummary({ lastSync: null }) });
    const first = renderWithQuery(<Pipeline />);
    expect(await screen.findByText(/ainda não sincronizado com a Shopify/)).toBeInTheDocument();
    first.unmount();

    serve({
      summary: pipelineSummary({
        lastSync: {
          kind: 'full',
          status: 'running',
          startedAt: '2026-10-10T12:00:00.000Z',
          finishedAt: null,
          created: null,
          updated: null,
          removed: null,
          error: null,
        },
      }),
    });
    renderWithQuery(<Pipeline />);
    expect(await screen.findByText(/sincronizando com a Shopify/)).toBeInTheDocument();
  });
});

describe('estados padronizados', () => {
  it('vazio (catálogo nunca sincronizado): explica o que fazer', async () => {
    serve({
      items: [],
      summary: pipelineSummary({ total: 0, byMacro: pipelineSummary().byMacro, lastSync: null }),
    });
    renderWithQuery(<Pipeline />);
    expect(await screen.findByText('Nenhum produto ainda')).toBeInTheDocument();
    expect(screen.getByText(/sincronizado com a Shopify quando o Alfred sobe/)).toBeInTheDocument();
  });

  it('erro: a mensagem do problem+json e o botão de tentar de novo, que relê', async () => {
    let fail = true;
    const api = mockApi({
      'GET /api/products/summary': () => json(200, pipelineSummary()),
      'GET /api/products': () =>
        fail
          ? problem(500, 'internal', 'A Alfred não conseguiu ler o catálogo.')
          : json(200, productPage(pending)),
    });
    renderWithQuery(<Pipeline />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A Alfred não conseguiu ler o catálogo.',
    );

    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findAllByTestId('product-card')).toHaveLength(2);
    expect(api.to('GET /api/products').length).toBeGreaterThanOrEqual(2);
  });

  it('atrasado: a faixa de dados atrasados aparece quando o tempo real cai', async () => {
    serve();
    renderWithQuery(<Pipeline />);
    await screen.findAllByTestId('product-card');
    expect(screen.queryByTestId('stale-banner')).toBeNull();

    useJarvisStore.setState({ connection: 'stale' });
    expect(await screen.findByTestId('stale-banner')).toBeInTheDocument();
  });

  it('o quadro rola com o teclado (região com foco) e tem nome acessível', async () => {
    serve();
    renderWithQuery(<Pipeline />);
    await screen.findAllByTestId('product-card');
    const region = screen.getByRole('region', { name: 'Quadro do pipeline' });
    expect(region).toHaveAttribute('tabindex', '0');
  });
});
