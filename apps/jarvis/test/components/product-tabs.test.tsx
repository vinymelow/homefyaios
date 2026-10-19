// @vitest-environment jsdom
/**
 * O detalhe do produto em abas (§13.2): Visão geral, Página, Fatos, Artefatos e Execuções. O critério do T-213: ver a frase
 * destacada e os fatos que a sustentam. Cada aba busca os seus dados só ao abrir.
 *   INV-004  o HTML do artefato vem de conteúdo de fora: roda em `iframe sandbox=""`, sem imagens nem links ativos;
 *   INV-011  com os dados possivelmente atrasados, as ações (confirmar, repetir, cancelar) ficam desativadas.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductDetailView } from '@/components/pipeline/ProductDetailView';
import { useJarvisStore } from '@/lib/store';
import {
  agentTask,
  artifactDetail,
  artifactSummary,
  counts,
  creativeProductSummary,
  creativesSummary,
  factView,
  json,
  mockApi,
  problem,
  productDetail,
  renderWithQuery,
  resetStore,
  runStep,
  runView,
  storePage,
  uid,
} from './support';

beforeEach(() => {
  resetStore();
  window.history.replaceState(null, '', '/');
});
afterEach(() => vi.unstubAllGlobals());

const ID = '0197a5c0-0000-7000-8000-000000000abc';
const detail = (over = {}) => json(200, productDetail({ id: ID, ...over }));
const setup = (props: Partial<Parameters<typeof ProductDetailView>[0]> = {}) => {
  const user = userEvent.setup();
  return { user, ...renderWithQuery(<ProductDetailView id={ID} {...props} />) };
};
const query = (url: string) => new URL(url, 'http://jarvis.test').searchParams;

describe('as abas', () => {
  it('sete abas; a Visão geral abre primeiro e as outras NÃO buscam nada antes de abrir', async () => {
    const api = mockApi({ [`GET /api/products/${ID}`]: () => detail() });
    setup();
    await screen.findByTestId('detail-title');

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      'Visão geral',
      'Página',
      'Fatos',
      'Artefatos',
      'Publicações',
      'Criativos',
      'Execuções',
    ]);
    expect(screen.getByTestId('tab-geral')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('panel-geral')).toHaveAttribute('role', 'tabpanel');
    expect(api.calls.map((c) => c.key)).toEqual([`GET /api/products/${ID}`]);
  });

  it('a aba pedida na URL abre direto', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () => json(200, { items: [] }),
    });
    setup({ initialTab: 'execucoes' });
    expect(await screen.findByText('Nenhuma execução ainda')).toBeInTheDocument();
    expect(screen.getByTestId('tab-execucoes')).toHaveAttribute('aria-selected', 'true');
  });

  it('a aba Criativos é baixada só ao abrir (fora da primeira carga do detalhe): nada é pedido antes, e depois mostra o resumo', async () => {
    const api = mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      'GET /api/creatives/summary': () =>
        json(
          200,
          creativesSummary([
            creativeProductSummary({ productId: ID, counts: counts({ approved: 2 }), total: 2 }),
          ]),
        ),
    });
    const { user } = setup();
    await screen.findByTestId('detail-title');
    expect(api.calls.map((c) => c.key)).toEqual([`GET /api/products/${ID}`]);

    await user.click(screen.getByTestId('tab-criativos'));
    const tab = await screen.findByTestId('product-creatives-tab', undefined, { timeout: 10_000 });
    expect(tab).toHaveTextContent('2 vídeos:');
    expect(api.calls.map((c) => c.key)).toContain('GET /api/creatives/summary');
  });

  it('trocar de aba mantém o endereço em dia (?aba=) para copiar e recarregar', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [] }),
    });
    const { user } = setup();
    await screen.findByTestId('detail-title');

    await user.click(screen.getByTestId('tab-fatos'));
    expect(window.location.search).toBe('?aba=fatos');
    await user.click(screen.getByTestId('tab-geral'));
    expect(window.location.search).toBe('');
  });

  it('setas, Home e End movem o foco entre as abas (e só a ativa entra na ordem do Tab)', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [] }),
      [`GET /api/products/${ID}/runs`]: () => json(200, { items: [] }),
    });
    const { user } = setup();
    await screen.findByTestId('detail-title');

    screen.getByTestId('tab-geral').focus();
    expect(screen.getByTestId('tab-pagina')).toHaveAttribute('tabindex', '-1');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByTestId('tab-pagina')).toHaveFocus();
    expect(screen.getByTestId('tab-pagina')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(screen.getByTestId('tab-execucoes')).toHaveFocus();
    await user.keyboard('{ArrowRight}'); // volta ao começo
    expect(screen.getByTestId('tab-geral')).toHaveFocus();
    await user.keyboard('{ArrowLeft}'); // e ao fim
    expect(screen.getByTestId('tab-execucoes')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByTestId('tab-geral')).toHaveFocus();
  });
});

describe('aba Fatos', () => {
  const unverified = factView({
    key: 'dimensions.width',
    value: '30',
    unit: 'cm',
    class: 'INFERENCE',
  });
  const verified = factView({
    key: 'material',
    value: 'aço inox',
    unit: null,
    class: 'FACT',
    verifiedBy: 'operator',
    verifiedAt: '2026-10-10T11:00:00.000Z',
    citedBy: 2,
  });

  it('chave, valor com unidade, classe, fonte e "Confirmar"; o já confirmado mostra quando', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [unverified, verified] }),
    });
    setup({ initialTab: 'fatos' });

    const rows = await screen.findAllByTestId('fact-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('dimensions.width');
    expect(rows[0]).toHaveTextContent('30 cm');
    expect(within(rows[0]!).getByTestId('fact-class')).toHaveTextContent('Inferência');
    expect(within(rows[0]!).getByRole('link', { name: 'supplier.example' })).toHaveAttribute(
      'href',
      'https://supplier.example/item/organizer',
    );
    expect(
      within(rows[0]!).getByRole('button', { name: 'Confirmar o fato dimensions.width' }),
    ).toBeEnabled();

    expect(within(rows[1]!).getByTestId('fact-class')).toHaveTextContent('Fato');
    expect(within(rows[1]!).getByTestId('fact-confirmed')).toHaveTextContent('confirmado por você');
    expect(within(rows[1]!).queryByRole('button')).toBeNull();
    expect(screen.getByTestId('facts-count')).toHaveTextContent('2 fatos · 1 confirmado por você');
  });

  it('o endereço da fonte só vira link se for http(s): qualquer outro esquema aparece como texto', async () => {
    const odd = factView({
      key: 'a',
      evidence: {
        id: uid(),
        kind: 'supplier_page',
        url: 'javascript:alert(1)',
        fetchedAt: '2026-10-10T09:00:00.000Z',
      },
    });
    const none = factView({ key: 'b', evidence: null });
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [odd, none] }),
    });
    setup({ initialTab: 'fatos' });

    const rows = await screen.findAllByTestId('fact-row');
    expect(within(rows[0]!).queryByRole('link')).toBeNull();
    expect(rows[0]).toHaveTextContent('supplier_page');
    expect(rows[1]).toHaveTextContent('sem fonte registrada');
  });

  it('Confirmar: pede à Alfred, avisa e a lista relida mostra o fato novo confirmado', async () => {
    let done = false;
    const api = mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: () =>
        json(200, {
          items: [
            done
              ? {
                  ...unverified,
                  id: uid(),
                  class: 'FACT',
                  verifiedBy: 'operator',
                  verifiedAt: '2026-10-10T12:00:00.000Z',
                }
              : unverified,
          ],
        }),
      [`POST /api/products/${ID}/facts/${unverified.id}/verify`]: () => {
        done = true;
        return json(200, {
          fact: {
            ...unverified,
            id: uid(),
            class: 'FACT',
            verifiedBy: 'operator',
            verifiedAt: '2026-10-10T12:00:00.000Z',
          },
          replaced: unverified.id,
        });
      },
    });
    const { user } = setup({ initialTab: 'fatos' });

    await user.click(await screen.findByTestId('fact-confirm'));

    await waitFor(() =>
      expect(screen.getByTestId('facts-status')).toHaveTextContent(
        'Fato dimensions.width confirmado.',
      ),
    );
    expect(api.to(`POST /api/products/${ID}/facts/${unverified.id}/verify`)).toHaveLength(1);
    expect(await screen.findByTestId('fact-confirmed')).toBeInTheDocument();
    expect(screen.queryByTestId('fact-confirm')).toBeNull();
  });

  it('a Alfred recusa (o fato já foi substituído): a mensagem dela aparece', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [unverified] }),
      [`POST /api/products/${ID}/facts/${unverified.id}/verify`]: () =>
        problem(409, 'fact.superseded', 'Este fato já foi substituído por outro.'),
    });
    const { user } = setup({ initialTab: 'fatos' });
    await user.click(await screen.findByTestId('fact-confirm'));
    expect(await screen.findByTestId('facts-error')).toHaveTextContent(
      'Este fato já foi substituído por outro.',
    );
  });

  it('o histórico traz os fatos substituídos, sem botão, e pede ?history=1', async () => {
    const old = factView({ key: 'dimensions.width', supersededBy: uid() });
    const api = mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: (call) =>
        json(200, {
          items: query(call.url).get('history') === '1' ? [unverified, old] : [unverified],
        }),
    });
    const { user } = setup({ initialTab: 'fatos' });
    await screen.findAllByTestId('fact-row');
    expect(screen.getAllByTestId('fact-row')).toHaveLength(1);

    await user.click(screen.getByTestId('facts-history'));
    await waitFor(() => expect(screen.getAllByTestId('fact-row')).toHaveLength(2));
    const replaced = screen.getAllByTestId('fact-row')[1]!;
    expect(replaced).toHaveAttribute('data-replaced', 'true');
    expect(replaced).toHaveTextContent('substituído');
    expect(within(replaced).queryByRole('button')).toBeNull();
    expect(api.calls.at(-1)!.url).toContain('history=1');
    // O resumo conta só os ativos.
    expect(screen.getByTestId('facts-count')).toHaveTextContent('1 fato');
  });

  it('sem fatos: explica de onde eles vêm', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [] }),
    });
    setup({ initialTab: 'fatos' });
    expect(await screen.findByText('Nenhum fato ainda')).toBeInTheDocument();
  });

  it('com a conexão em tempo real caída, "Confirmar" fica desativado', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [unverified] }),
    });
    useJarvisStore.setState({ connection: 'stale' });
    setup({ initialTab: 'fatos' });
    expect(await screen.findByTestId('fact-confirm')).toBeDisabled();
    expect(screen.getByTestId('facts-disabled')).toBeInTheDocument();
  });

  it('erro ao carregar: mensagem e tentar de novo', async () => {
    let attempts = 0;
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/facts`]: () => {
        attempts += 1;
        return attempts === 1
          ? problem(500, 'internal', 'Fatos fora do ar.')
          : json(200, { items: [unverified] });
      },
    });
    const { user } = setup({ initialTab: 'fatos' });
    expect(await screen.findByText('Fatos fora do ar.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByTestId('fact-row')).toBeInTheDocument();
  });
});

describe('aba Página (T-213: a frase destacada e os fatos que a sustentam)', () => {
  const V1 = '0197a5c0-0000-7000-8000-0000000000d1';
  const V2 = '0197a5c0-0000-7000-8000-0000000000d2';
  const width = factView({
    id: '0197a5c0-0000-7000-8000-0000000000f1',
    key: 'dimensions.width',
    value: '30',
    unit: 'cm',
    class: 'FACT',
    verifiedBy: 'operator',
  });
  const material = factView({
    id: '0197a5c0-0000-7000-8000-0000000000f2',
    key: 'material',
    value: 'aço inox',
    unit: null,
    class: 'INFERENCE',
  });

  function serve(
    over: {
      artifacts?: unknown[];
      detail?: Record<string, unknown>;
      storePage?: Response | (() => Response);
    } = {},
  ) {
    const v2 = artifactSummary({
      id: V2,
      version: 2,
      status: 'audited',
      createdAt: '2026-10-10T12:00:00.000Z',
    });
    const v1 = artifactSummary({
      id: V1,
      version: 1,
      status: 'rejected',
      createdAt: '2026-10-10T11:00:00.000Z',
      simulated: true,
    });
    return mockApi({
      [`GET /api/products/${ID}`]: () => detail(over.detail),
      [`GET /api/products/${ID}/artifacts`]: () => json(200, { items: over.artifacts ?? [v2, v1] }),
      [`GET /api/artifacts/${V2}`]: () =>
        json(
          200,
          artifactDetail(
            {
              ...v2,
              page: {
                copyArtifactId: null,
                textRuns: [
                  { location: 'promise/h2', text: 'Organize a pia', claimId: null, factIds: [] },
                  {
                    location: 'specs/li[1]',
                    text: 'Largura: 30 cm',
                    claimId: 'C-1',
                    factIds: [width.id, material.id],
                  },
                  {
                    location: 'benefits/p',
                    text: 'Aguenta qualquer peso',
                    claimId: 'C-2',
                    factIds: [],
                  },
                ],
              },
            },
            ID,
          ),
        ),
      [`GET /api/artifacts/${V1}`]: () =>
        json(
          200,
          artifactDetail(
            {
              ...v1,
              content: {
                html: '<p>versão antiga</p>',
                bytes: 20,
                sections: [],
                missing_assets: [],
              },
            },
            ID,
          ),
        ),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [width, material] }),
      [`GET /api/products/${ID}/store-page`]: () =>
        typeof over.storePage === 'function'
          ? over.storePage()
          : (over.storePage ?? json(200, storePage())),
    });
  }

  it('mostra a versão mais nova, num iframe sem scripts, com imagens e links neutralizados (INV-004)', async () => {
    serve();
    setup({ initialTab: 'pagina' });

    const frame = (await screen.findByTestId('page-preview')) as HTMLIFrameElement;
    expect(frame).toHaveAttribute('sandbox', ''); // todas as restrições: sem scripts, formulários, popups nem origem
    expect(frame.getAttribute('title')).toContain('versão 2');
    const doc = frame.getAttribute('srcdoc') ?? '';
    expect(doc).toContain('<link rel="stylesheet" href="/page-preview.css">');
    expect(doc).toContain('Organize a pia');
    expect(doc).not.toContain('cdn.example'); // a imagem externa virou um quadro com o texto alternativo
    expect(doc).toContain('Organizador aberto');
    expect(doc).not.toContain('evil.example'); // o link perdeu o destino
    expect(doc).not.toMatch(/<script/i);
    expect(screen.getByTestId('page-version')).toHaveValue(V2);
  });

  it('as três larguras da pré-visualização (375, 768 e 1280 px)', async () => {
    serve();
    const { user } = setup({ initialTab: 'pagina' });
    const frame = await screen.findByTestId('page-preview');
    expect(frame).toHaveAttribute('data-width', '375');
    expect(frame).toHaveStyle({ width: '375px' });

    await user.click(screen.getByTestId('preview-width-768'));
    expect(frame).toHaveAttribute('data-width', '768');
    expect(screen.getByTestId('preview-width-768')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('preview-width-375')).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByTestId('preview-width-1280'));
    expect(frame).toHaveStyle({ width: '1280px' });
  });

  it('passar o mouse numa frase a destaca e mostra os fatos que a sustentam, com a classe de cada um', async () => {
    serve();
    const { user } = setup({ initialTab: 'pagina' });
    const phrases = await screen.findAllByTestId('phrase');
    expect(phrases).toHaveLength(3);
    expect(screen.getByTestId('phrase-facts')).toHaveTextContent('Passe o mouse');

    await user.hover(phrases[1]!);
    expect(phrases[1]).toHaveAttribute('data-active', 'true');
    expect(phrases[0]).toHaveAttribute('data-active', 'false');
    const facts = await screen.findAllByTestId('phrase-fact');
    expect(facts.map((f) => f.getAttribute('data-fact-key'))).toEqual([
      'dimensions.width',
      'material',
    ]);
    expect(facts[0]).toHaveTextContent('30 cm');
    expect(within(facts[0]!).getByTestId('fact-class')).toHaveTextContent('Fato');
    expect(facts[0]).toHaveTextContent('confirmado por você');
    expect(within(facts[1]!).getByTestId('fact-class')).toHaveTextContent('Inferência');
    expect(phrases[1]).toHaveTextContent('C-1 · 2 fatos');

    await user.unhover(phrases[1]!);
    expect(screen.getByTestId('phrase-facts')).toHaveTextContent('Passe o mouse');
  });

  it('o foco do teclado faz o mesmo, e clicar fixa a frase', async () => {
    serve();
    const { user } = setup({ initialTab: 'pagina' });
    const phrases = await screen.findAllByTestId('phrase');

    await user.tab(); // primeiro foco da página cai nas abas; vai até a primeira frase
    phrases[1]!.focus();
    expect(await screen.findAllByTestId('phrase-fact')).toHaveLength(2);

    await user.click(phrases[1]!);
    expect(phrases[1]).toHaveAttribute('aria-pressed', 'true');
    await user.unhover(phrases[1]!);
    phrases[0]!.focus();
    phrases[0]!.blur();
    // Fixada: continua mostrando os fatos mesmo sem mouse nem foco.
    expect(screen.getAllByTestId('phrase-fact')).toHaveLength(2);
    await user.click(phrases[1]!); // clicar de novo solta
    expect(phrases[1]).toHaveAttribute('aria-pressed', 'false');
  });

  it('frase da copy SEM fato é marcada (o Auditor a vetaria); linha de estrutura diz que não cita fato', async () => {
    serve();
    const { user } = setup({ initialTab: 'pagina' });
    const phrases = await screen.findAllByTestId('phrase');

    expect(within(phrases[2]!).getByTestId('phrase-link')).toHaveTextContent(
      'C-2 · sem fato ligado',
    );
    await user.hover(phrases[2]!);
    expect(screen.getByTestId('phrase-facts')).toHaveTextContent('nenhum fato a sustenta');

    expect(within(phrases[0]!).getByTestId('phrase-link')).toHaveTextContent('estrutura da página');
    await user.hover(phrases[0]!);
    expect(screen.getByTestId('phrase-facts')).toHaveTextContent('não vem de uma frase da copy');
  });

  it('um fato citado que já não está na lista aparece como removido, nunca quebra a tela', async () => {
    const api = serve();
    void api;
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/artifacts`]: () =>
        json(200, { items: [artifactSummary({ id: V2, version: 2 })] }),
      [`GET /api/artifacts/${V2}`]: () =>
        json(
          200,
          artifactDetail(
            {
              id: V2,
              page: {
                copyArtifactId: null,
                textRuns: [{ location: 'specs/li', text: 'x', claimId: 'C-1', factIds: [uid()] }],
              },
            },
            ID,
          ),
        ),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [] }),
    });
    const { user } = setup({ initialTab: 'pagina' });
    await user.hover(await screen.findByTestId('phrase'));
    expect(await screen.findByTestId('phrase-fact')).toHaveTextContent('Fato removido');
  });

  it('o que faltou para a página ficar completa vem listado para o dono providenciar', async () => {
    serve();
    setup({ initialTab: 'pagina' });
    const missing = await screen.findByTestId('page-missing-assets');
    expect(missing).toHaveTextContent('Foto em uso');
    expect(missing).toHaveTextContent('A página pede prova visual');
    expect(screen.getByTestId('page-sections')).toHaveTextContent('Promessa, Benefícios');
  });

  it('escolher outra versão busca aquela versão; versão simulada diz que nenhum modelo real escreveu', async () => {
    const api = serve();
    const { user } = setup({ initialTab: 'pagina' });
    await screen.findByTestId('page-preview');
    expect(screen.queryByTestId('page-simulated')).toBeNull();

    await user.selectOptions(screen.getByTestId('page-version'), V1);
    await waitFor(() =>
      expect(
        (screen.getByTestId('page-preview') as HTMLIFrameElement).getAttribute('srcdoc'),
      ).toContain('versão antiga'),
    );
    expect(screen.getByTestId('page-simulated')).toHaveTextContent('Modo falso');
    expect(api.to(`GET /api/artifacts/${V1}`)).toHaveLength(1);
  });

  it('o link do cartão da decisão abre a versão exata que está sendo decidida', async () => {
    serve();
    setup({ initialTab: 'pagina', versionId: V1 });
    await waitFor(() => expect(screen.getByTestId('page-version')).toHaveValue(V1));
  });

  it('sem página ainda: explica de onde ela nasce', async () => {
    serve({ artifacts: [artifactSummary({ kind: 'copy' })] });
    setup({ initialTab: 'pagina' });
    expect(await screen.findByText('Este produto ainda não tem página')).toBeInTheDocument();
  });

  it('o produto que já tem descrição na Shopify oferece a comparação, e a loja só é consultada quando o dono a abre', async () => {
    const api = serve({ detail: { hasHtml: true } });
    setup({ initialTab: 'pagina' });

    const note = await screen.findByTestId('page-existing-note');
    expect(note).toHaveTextContent('Nada vai para a loja sem a sua aprovação');
    expect(screen.getByTestId('compare-toggle')).toHaveAttribute('aria-expanded', 'false');
    await screen.findByTestId('page-preview');
    expect(api.to(`GET /api/products/${ID}/store-page`)).toHaveLength(0);
    expect(screen.queryByTestId('store-page')).toBeNull();
  });

  it('produto sem descrição na loja não oferece comparação (não há página de antes)', async () => {
    serve({ detail: { hasHtml: false } });
    setup({ initialTab: 'pagina' });
    await screen.findByTestId('page-preview');
    expect(screen.queryByTestId('page-existing-note')).toBeNull();
    expect(screen.queryByTestId('compare-toggle')).toBeNull();
  });

  it('comparar: a página da loja (da última foto, com a data) fica ao lado da nova, as duas em iframe sem scripts (G-71, INV-004)', async () => {
    const api = serve({
      storePage: json(200, storePage({ takenAt: '2026-10-10T04:00:00.000Z', reason: 'nightly' })),
    });
    const { user } = setup({ initialTab: 'pagina' });
    await screen.findByTestId('page-preview');

    await user.click(screen.getByTestId('compare-toggle'));
    expect(screen.getByTestId('compare-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('compare-toggle')).toHaveTextContent('Esconder a página da loja');

    const store = await screen.findByTestId('store-page');
    expect(within(store).getByRole('heading', { name: 'Na loja agora' })).toBeInTheDocument();
    const taken = await within(store).findByTestId('store-page-taken');
    expect(taken).toHaveTextContent('Foto de');
    expect(taken).toHaveTextContent('da conferência noturna');
    expect(taken).toHaveTextContent('esta foto está atrasada');
    expect(within(taken).getByText(/\d{2}\/\d{2}/)).toBeInTheDocument();

    const frames = screen.getAllByTestId('page-preview') as HTMLIFrameElement[];
    expect(frames).toHaveLength(2);
    for (const frame of frames) expect(frame).toHaveAttribute('sandbox', '');
    const docs = frames.map((frame) => frame.getAttribute('srcdoc') ?? '');
    expect(docs.some((doc) => doc.includes('Página antiga da loja'))).toBe(true);
    expect(docs.some((doc) => doc.includes('Organize a pia'))).toBe(true);
    expect(screen.getByRole('heading', { name: /Página nova/ })).toHaveTextContent('versão 2');
    // As frases e os fatos continuam na tela, agora abaixo das duas páginas.
    expect(screen.getAllByTestId('phrase')).toHaveLength(3);
    expect(api.to(`GET /api/products/${ID}/store-page`)).toHaveLength(1);

    await user.click(screen.getByTestId('compare-toggle'));
    expect(screen.queryByTestId('store-page')).toBeNull();
    expect(screen.getAllByTestId('page-preview')).toHaveLength(1);
  });

  it('a foto veio de um instante antes de uma escrita do executor: o texto diz isso', async () => {
    serve({ storePage: json(200, storePage({ reason: 'pre_write' })) });
    const { user } = setup({ initialTab: 'pagina' });
    await user.click(await screen.findByTestId('compare-toggle'));
    expect(await screen.findByTestId('store-page-taken')).toHaveTextContent(
      'um instante antes de uma escrita do executor',
    );
  });

  it('a loja não tinha descrição na hora da foto: diz isso em vez de mostrar um quadro vazio', async () => {
    serve({ storePage: json(200, storePage({ html: '   ' })) });
    const { user } = setup({ initialTab: 'pagina' });
    await user.click(await screen.findByTestId('compare-toggle'));
    expect(await screen.findByTestId('store-page-empty')).toHaveTextContent('não tinha descrição');
    expect(screen.getAllByTestId('page-preview')).toHaveLength(1);
  });

  it('sem foto da loja: diz que a próxima conferência guarda uma', async () => {
    serve({ storePage: json(200, { page: null }) });
    const { user } = setup({ initialTab: 'pagina' });
    await user.click(await screen.findByTestId('compare-toggle'));
    expect(await screen.findByTestId('store-page-none')).toHaveTextContent(
      'próxima conferência da loja guarda uma',
    );
  });

  it('erro ao buscar a foto da loja: mensagem e tentar de novo, sem derrubar a página nova', async () => {
    serve({ storePage: () => problem(500, 'internal', 'A foto da loja está fora do ar.') });
    const { user } = setup({ initialTab: 'pagina' });
    await user.click(await screen.findByTestId('compare-toggle'));
    const store = await screen.findByTestId('store-page');
    expect(await within(store).findByText('A foto da loja está fora do ar.')).toBeInTheDocument();
    expect(within(store).getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
    expect(screen.getAllByTestId('page-preview')).toHaveLength(1);
  });

  it('conteúdo que não é uma página (HTML): mensagem em vez de tela quebrada', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/artifacts`]: () =>
        json(200, { items: [artifactSummary({ id: V2 })] }),
      [`GET /api/artifacts/${V2}`]: () =>
        json(200, artifactDetail({ id: V2, content: { outra: 'coisa' } }, ID)),
      [`GET /api/products/${ID}/facts`]: () => json(200, { items: [] }),
    });
    setup({ initialTab: 'pagina' });
    expect(await screen.findByText('Não deu para ler esta página')).toBeInTheDocument();
  });

  it('erro ao carregar as versões: mensagem e tentar de novo', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/artifacts`]: () =>
        problem(500, 'internal', 'Artefatos fora do ar.'),
    });
    setup({ initialTab: 'pagina' });
    expect(await screen.findByText('Artefatos fora do ar.')).toBeInTheDocument();
  });
});

describe('aba Artefatos', () => {
  const COPY = '0197a5c0-0000-7000-8000-0000000000c1';
  const HTML = '0197a5c0-0000-7000-8000-0000000000c2';
  const copy = artifactSummary({
    id: COPY,
    kind: 'copy',
    version: 3,
    agent: 'A3',
    simulated: true,
    status: 'draft',
  });
  const html = artifactSummary({ id: HTML, kind: 'html', version: 1, agent: 'A4' });

  function serve() {
    return mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/artifacts`]: () => json(200, { items: [copy, html] }),
      [`GET /api/artifacts/${COPY}`]: () =>
        json(
          200,
          artifactDetail(
            {
              ...copy,
              content: { headline: 'Organize a pia' },
              claims: [
                { claimId: 'C-1', text: 'Cabe em 30 cm', factIds: [uid()] },
                { claimId: 'C-2', text: 'Aguenta qualquer peso', factIds: [] },
              ],
              page: null,
            },
            ID,
          ),
        ),
      [`GET /api/artifacts/${HTML}`]: () => json(200, artifactDetail({ ...html }, ID)),
    });
  }

  it('lista todas as versões com tipo, estado, quem fez, quando e a marca de simulado', async () => {
    serve();
    setup({ initialTab: 'artefatos' });

    const rows = await screen.findAllByTestId('artifact-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Texto (copy) v3');
    expect(rows[0]).toHaveTextContent('Rascunho');
    expect(rows[0]).toHaveTextContent('Estrategista e Redator');
    expect(rows[0]).toHaveTextContent('simulado');
    expect(rows[1]).toHaveTextContent('Página (HTML) v1');
    expect(rows[1]).not.toHaveTextContent('simulado');
    expect(screen.getByTestId('artifact-viewer')).toHaveTextContent('Escolha uma versão');
  });

  it('a copy abre com as frases e quantos fatos sustentam cada uma; o JSON fica à mão', async () => {
    serve();
    const { user } = setup({ initialTab: 'artefatos' });
    await user.click((await screen.findAllByTestId('artifact-row'))[0]!);

    const claims = await screen.findByTestId('artifact-claims');
    expect(within(claims).getAllByRole('listitem')).toHaveLength(2);
    expect(claims).toHaveTextContent('Cabe em 30 cm');
    expect(claims).toHaveTextContent('1 fato(s)');
    expect(claims).toHaveTextContent('Aguenta qualquer peso');
    expect(claims).toHaveTextContent('sem fato');
    expect(screen.getByTestId('artifact-json')).toHaveTextContent('"headline": "Organize a pia"');
  });

  it('a página abre na pré-visualização sem scripts', async () => {
    serve();
    const { user } = setup({ initialTab: 'artefatos' });
    await user.click((await screen.findAllByTestId('artifact-row'))[1]!);
    expect(await screen.findByTestId('page-preview')).toHaveAttribute('sandbox', '');
  });

  it('sem artefatos: diz que nada some', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/artifacts`]: () => json(200, { items: [] }),
    });
    setup({ initialTab: 'artefatos' });
    expect(await screen.findByText('Nenhum artefato ainda')).toBeInTheDocument();
  });

  it('erro ao abrir uma versão: mensagem da Alfred', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/artifacts`]: () => json(200, { items: [copy] }),
      [`GET /api/artifacts/${COPY}`]: () => problem(404, 'not_found', 'Artefato não encontrado.'),
    });
    const { user } = setup({ initialTab: 'artefatos' });
    await user.click(await screen.findByTestId('artifact-row'));
    expect(await screen.findByText('Artefato não encontrado.')).toBeInTheDocument();
  });
});

describe('aba Execuções', () => {
  it('os passos com a situação, o resultado, quem rodou e com qual modelo, o custo e a duração', async () => {
    const run = runView({
      state: 'done',
      endedAt: '2026-10-10T11:10:00.000Z',
      costUsdMicros: 169_000,
      canCancel: false,
      steps: [
        runStep({
          key: 'intake',
          label: 'TEST',
          task: agentTask({ agent: 'A1', costUsdMicros: 84_500, durationMs: 4200 }),
        }),
        runStep({
          key: 'copy',
          attempt: 2,
          label: 'REWORK',
          task: agentTask({
            agent: 'A3',
            model: 'opus',
            costUsdMicros: 84_500,
            durationMs: 75_000,
            simulated: true,
          }),
          outputArtifact: { id: uid(), kind: 'copy', version: 2 },
        }),
        runStep({
          key: 'publish',
          status: 'succeeded',
          task: null,
          proposalId: uid(),
          label: null,
        }),
      ],
    });
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () => json(200, { items: [run] }),
    });
    setup({ initialTab: 'execucoes' });

    const card = await screen.findByTestId('run');
    expect(card).toHaveTextContent('PLB-SALES-001 v1.1.0');
    expect(screen.getByTestId('run-state')).toHaveTextContent('Concluída');
    expect(card).toHaveTextContent('custo de IA US$ 0,1690');
    expect(screen.getByTestId('run-simulated')).toHaveTextContent('simulado');

    const steps = screen.getAllByTestId('run-step');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent('intake');
    expect(steps[0]).toHaveTextContent('Concluído · TEST');
    expect(steps[0]).toHaveTextContent('Analista de Produto');
    expect(steps[0]).toHaveTextContent('sonnet');
    expect(steps[0]).toHaveTextContent('US$ 0,0845');
    expect(steps[0]).toHaveTextContent('4 s');
    expect(steps[1]).toHaveTextContent('tentativa 2');
    expect(steps[1]).toHaveTextContent('REWORK');
    expect(steps[1]).toHaveTextContent('gerou Texto (copy) v2');
    expect(steps[1]).toHaveTextContent('1 min 15 s');
    expect(steps[1]).toHaveTextContent('simulado');
    expect(steps[2]).toHaveTextContent('enviou uma proposta à política');
    expect(within(steps[2]!).getAllByText('—').length).toBeGreaterThan(0); // sem tarefa: sem custo nem duração
  });

  it('execução bloqueada: diz em português por que parou e o que o Auditor apontou', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () =>
        json(200, {
          items: [
            runView({
              state: 'blocked',
              blockReason: 'audit_block',
              blockMessage: 'O Auditor vetou o conteúdo: C3 (vendor) "Only 18 left in stock!".',
              canRetry: true,
              steps: [
                runStep({
                  key: 'audit',
                  status: 'failed',
                  failure: 'invalid_output',
                  message: 'saída fora do contrato',
                }),
              ],
            }),
          ],
        }),
    });
    setup({ initialTab: 'execucoes' });

    expect(await screen.findByTestId('run-block-message')).toHaveTextContent(
      'O Auditor vetou o conteúdo',
    );
    const step = screen.getByTestId('run-step');
    expect(step).toHaveTextContent('Falhou');
    expect(step).toHaveTextContent('Saída fora do contrato');
    expect(step).toHaveTextContent('saída fora do contrato');
  });

  it('bloqueada sem frase: mostra o código do motivo, nunca fica muda', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () =>
        json(200, {
          items: [runView({ state: 'blocked', blockReason: 'cost_cap', blockMessage: null })],
        }),
    });
    setup({ initialTab: 'execucoes' });
    expect(await screen.findByTestId('run-block-message')).toHaveTextContent('Parou: cost_cap.');
  });

  it('Repetir: arma, leva a observação como dado e confirma; o pedido vai ao Ledger (202)', async () => {
    const run = runView({
      state: 'blocked',
      blockReason: 'audit_block',
      canRetry: true,
      canCancel: true,
    });
    const api = mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () => json(200, { items: [run] }),
      [`POST /api/runs/${run.id}/retry`]: () =>
        json(202, { runId: run.id, command: 'retry', eventId: uid() }),
    });
    const { user } = setup({ initialTab: 'execucoes' });

    await user.click(await screen.findByTestId('run-retry'));
    expect(screen.getByTestId('run-confirm-panel')).toHaveTextContent('Repetir o passo que parou?');
    await user.type(screen.getByTestId('run-note'), ' confirmei o peso com o fornecedor ');
    await user.click(screen.getByTestId('run-confirm'));

    expect(await screen.findByTestId('run-sent')).toHaveTextContent('Pedido de repetição enviado');
    const posts = api.to(`POST /api/runs/${run.id}/retry`);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({ note: 'confirmei o peso com o fornecedor' });
    expect(posts[0]?.headers['idempotency-key']).toEqual(expect.any(String));
    expect(screen.queryByTestId('run-confirm-panel')).toBeNull();
  });

  it('a resposta do orquestrador ao pedido aparece na execução: cumprido, ou recusado com o porquê (G-62)', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () =>
        json(200, {
          items: [
            runView({
              state: 'cancelled',
              canCancel: false,
              lastControl: {
                command: 'cancel',
                applied: true,
                reason: null,
                at: '2026-10-10T11:30:00.000Z',
              },
            }),
            runView({
              state: 'running',
              lastControl: {
                command: 'retry',
                applied: false,
                reason: 'not_blocked',
                at: '2026-10-10T11:40:00.000Z',
              },
            }),
            runView({ state: 'done', canCancel: false }),
          ],
        }),
    });
    setup({ initialTab: 'execucoes' });

    const answers = await screen.findAllByTestId('run-last-control');
    expect(answers).toHaveLength(2); // a execução que nunca recebeu pedido não mostra nada
    expect(answers[0]).toHaveAttribute('data-applied', 'true');
    expect(answers[0]).toHaveTextContent('Seu último pedido (cancelar) em');
    expect(answers[0]).toHaveTextContent('12:30'); // 11:30 UTC = 12:30 em Lisboa
    expect(answers[0]).toHaveTextContent('cumprido.');
    expect(answers[1]).toHaveAttribute('data-applied', 'false');
    expect(answers[1]).toHaveTextContent('Seu último pedido (repetir)');
    expect(answers[1]).toHaveTextContent('recusado, porque a execução não está bloqueada.');
  });

  it('"pedido enviado" vale só até o orquestrador responder: quando a resposta chega, ela toma o lugar do aviso', async () => {
    const run = runView({ state: 'blocked', canRetry: true });
    let answered = false;
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () =>
        json(200, {
          items: [
            answered
              ? {
                  ...run,
                  state: 'running',
                  canRetry: false,
                  lastControl: {
                    command: 'retry',
                    applied: true,
                    reason: null,
                    at: '2026-10-10T12:00:05.000Z',
                  },
                }
              : run,
          ],
        }),
      [`POST /api/runs/${run.id}/retry`]: () =>
        json(202, { runId: run.id, command: 'retry', eventId: uid() }),
    });
    const { user, client } = setup({ initialTab: 'execucoes' });

    await user.click(await screen.findByTestId('run-retry'));
    await user.click(screen.getByTestId('run-confirm'));
    expect(await screen.findByTestId('run-sent')).toBeInTheDocument();
    expect(screen.queryByTestId('run-last-control')).toBeNull();

    // O orquestrador cumpriu (o SSE relê a consulta): a resposta substitui o "enviado".
    answered = true;
    await client.invalidateQueries({ queryKey: ['product', ID] });
    expect(await screen.findByTestId('run-last-control')).toHaveTextContent('cumprido.');
    expect(screen.queryByTestId('run-sent')).toBeNull();
  });

  it('Cancelar: pede confirmação e nunca envia sozinho; "Voltar" desarma', async () => {
    const run = runView({ state: 'running', canCancel: true });
    const api = mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () => json(200, { items: [run] }),
      [`POST /api/runs/${run.id}/cancel`]: () =>
        json(202, { runId: run.id, command: 'cancel', eventId: uid() }),
    });
    const { user } = setup({ initialTab: 'execucoes' });

    expect(screen.queryByTestId('run-retry')).toBeNull(); // só aparece quando dá para repetir
    await user.click(await screen.findByTestId('run-cancel'));
    expect(screen.getByTestId('run-confirm-panel')).toHaveTextContent(
      'nada que já existe é apagado',
    );
    await user.click(screen.getByRole('button', { name: 'Voltar' }));
    expect(screen.queryByTestId('run-confirm-panel')).toBeNull();
    expect(api.to(`POST /api/runs/${run.id}/cancel`)).toHaveLength(0);

    await user.click(screen.getByTestId('run-cancel'));
    await user.click(screen.getByTestId('run-confirm'));
    expect(await screen.findByTestId('run-sent')).toHaveTextContent(
      'Pedido de cancelamento enviado',
    );
    expect(api.to(`POST /api/runs/${run.id}/cancel`)[0]?.body).toEqual({ note: '' });
  });

  it('o orquestrador recusa o pedido: a mensagem dele aparece', async () => {
    const run = runView({ state: 'blocked', canRetry: true });
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () => json(200, { items: [run] }),
      [`POST /api/runs/${run.id}/retry`]: () =>
        problem(409, 'run.cannot_retry', 'Esta execução não pode ser repetida agora.'),
    });
    const { user } = setup({ initialTab: 'execucoes' });
    await user.click(await screen.findByTestId('run-retry'));
    await user.click(screen.getByTestId('run-confirm'));
    expect(await screen.findByTestId('run-error')).toHaveTextContent('não pode ser repetida agora');
  });

  it('execução concluída não tem botões; com a conexão caída, os botões ficam desativados', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () =>
        json(200, {
          items: [
            runView({ state: 'done', canCancel: false, canRetry: false }),
            runView({ state: 'blocked', canRetry: true, canCancel: true }),
          ],
        }),
    });
    useJarvisStore.setState({ connection: 'stale' });
    setup({ initialTab: 'execucoes' });

    const runs = await screen.findAllByTestId('run');
    expect(within(runs[0]!).queryByRole('button')).toBeNull();
    expect(within(runs[1]!).getByTestId('run-retry')).toBeDisabled();
    expect(within(runs[1]!).getByTestId('run-cancel')).toBeDisabled();
  });

  it('execução sem passos e lista vazia têm texto próprio', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => detail(),
      [`GET /api/products/${ID}/runs`]: () => json(200, { items: [runView({ steps: [] })] }),
    });
    setup({ initialTab: 'execucoes' });
    expect(await screen.findByText('Nenhum passo começou.')).toBeInTheDocument();
  });
});
