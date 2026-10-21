// @vitest-environment jsdom
/**
 * A tela Biblioteca (M5b, T-530): páginas (preview isolado e código), imagens (só metadados) e vídeos (player do proxy). Promessas:
 * (1) só lê e baixa por link GET da mesma origem; (2) INV-004: o HTML da página é dado não confiável, então vai ao iframe
 * `sandbox=""` sem script ou aparece como TEXTO no código, e nada de fora vira marcação; (3) as abas dizem quantos há de cada tipo
 * e o vazio de cada uma em uma linha.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LibraryHome } from '@/components/library/LibraryHome';
import {
  json,
  libraryImage,
  libraryList,
  libraryPage,
  libraryPageDetail,
  libraryVideo,
  mockApi,
  problem,
  renderWithQuery,
  resetStore,
  stubDialog,
  uid,
} from './support';

beforeEach(() => {
  resetStore();
  stubDialog();
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  HTMLMediaElement.prototype.pause = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

type Routes = Parameters<typeof mockApi>[0];
type Item = Parameters<typeof libraryList>[0][number];

const LIST = 'GET /api/library';
const typeOf = (url: string) => new URL(url, 'http://x').searchParams.get('type');

/** A Alfred responde a lista pelo `type` pedido; `counts` vem sempre sem o filtro de tipo. */
function serve(all: Item[], extra: Routes = {}, counts?: Parameters<typeof libraryList>[1]) {
  return mockApi({
    [LIST]: (call) => {
      const type = typeOf(call.url);
      const items = type ? all.filter((item) => item.kind === type) : all;
      return json(200, { ...libraryList(items), counts: libraryList(all, counts).counts });
    },
    ...extra,
  });
}

const detailRoute = (page: ReturnType<typeof libraryPage>, html?: string): Routes => ({
  [`GET /api/library/pages/${page.id}`]: () => json(200, libraryPageDetail(page, html)),
});

async function openPage(user: ReturnType<typeof userEvent.setup>, version = 1) {
  const row = (await screen.findAllByTestId('library-page-row')).find(
    (r) => r.getAttribute('data-version') === String(version),
  );
  if (!row) throw new Error('versão não encontrada');
  await user.click(row);
  return row;
}

describe('abas e contagens', () => {
  it('mostra a contagem de cada aba (a das outras vem da mesma resposta) e abre em Páginas', async () => {
    serve([libraryPage()], {}, { image: 4, video: 3, page: 9 });
    renderWithQuery(<LibraryHome />);
    expect(screen.getByTestId('library-loading')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('tab-page')).toHaveTextContent('Páginas (9)'));
    expect(screen.getByTestId('tab-image')).toHaveTextContent('Imagens (4)');
    expect(screen.getByTestId('tab-video')).toHaveTextContent('Vídeos (3)');
    expect(screen.getByTestId('tab-page')).toHaveAttribute('aria-selected', 'true');
  });

  it('cada aba pede só o tipo dela, e a contagem não some ao trocar de aba', async () => {
    const user = userEvent.setup();
    const { calls } = serve([libraryPage(), libraryVideo()]);
    renderWithQuery(<LibraryHome />);
    await screen.findAllByTestId('library-page-row');
    await user.click(screen.getByTestId('tab-video'));
    expect(screen.getByTestId('tab-page')).toHaveTextContent('Páginas (1)');
    await screen.findAllByTestId('library-video-card');
    expect(calls.map((c) => typeOf(c.url))).toEqual(['page', 'video']);
    expect(screen.getByTestId('tab-video')).toHaveAttribute('aria-selected', 'true');
  });
});

describe('estados', () => {
  it('Imagens vazia: uma linha que diz quando elas chegam', async () => {
    const user = userEvent.setup();
    serve([libraryPage()]);
    renderWithQuery(<LibraryHome />);
    await screen.findAllByTestId('library-page-row');
    await user.click(screen.getByTestId('tab-image'));
    const empty = await screen.findByTestId('library-empty-image');
    expect(empty).toHaveTextContent('Ainda não há imagens.');
    expect(empty).toHaveTextContent(
      'Elas aparecem aqui quando o gerador cria uma imagem da página.',
    );
  });

  it.each([
    ['page', 'Ainda não há páginas.'],
    ['video', 'Ainda não há vídeos.'],
  ] as const)('%s vazia: estado vazio próprio', async (tab, text) => {
    const user = userEvent.setup();
    serve([libraryImage()]);
    renderWithQuery(<LibraryHome />);
    if (tab === 'video') await user.click(await screen.findByTestId('tab-video'));
    expect(await screen.findByTestId(`library-empty-${tab}`)).toHaveTextContent(text);
  });

  it('sem rede: a mensagem da Alfred e "Tentar de novo", que busca de novo', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    mockApi({
      [LIST]: () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError('Failed to fetch');
        return json(200, libraryList([libraryPage()]));
      },
    });
    renderWithQuery(<LibraryHome />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Sem conexão com a Alfred.');
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findAllByTestId('library-page-row')).toHaveLength(1);
  });

  it('erro da Alfred: mostra a mensagem escrita para o dono', async () => {
    mockApi({ [LIST]: () => problem(500, 'internal', 'A biblioteca não respondeu.') });
    renderWithQuery(<LibraryHome />);
    expect(await screen.findByRole('alert')).toHaveTextContent('A biblioteca não respondeu.');
  });
});

describe('Páginas', () => {
  it('lista por produto, com versão, estado, tamanho e o selo "simulado" só onde vale', async () => {
    const other = { productId: uid(), productTitle: 'Luminária de Mesa' };
    serve([
      libraryPage({ version: 2, status: 'audited', simulated: true, bytes: 2048 }),
      libraryPage({ version: 1, status: 'rejected' }),
      libraryPage({ ...other, version: 1, status: 'published' }),
    ]);
    renderWithQuery(<LibraryHome />);
    const groups = await screen.findAllByTestId('library-product-group');
    expect(groups.map((g) => within(g).getByRole('heading').textContent)).toEqual([
      'Escova Elétrica Pro',
      'Luminária de Mesa',
    ]);
    const rows = within(groups[0]!).getAllByTestId('library-page-row');
    expect(rows.map((r) => r.getAttribute('data-version'))).toEqual(['2', '1']);
    expect(rows[0]).toHaveTextContent('Versão 2');
    expect(rows[0]).toHaveTextContent('Auditado');
    expect(rows[0]).toHaveTextContent('2 KB');
    expect(within(rows[0]!).getByTestId('library-simulated')).toBeInTheDocument();
    expect(within(rows[1]!).queryByTestId('library-simulated')).toBeNull();
    expect(rows[1]).toHaveTextContent('Rejeitado');
  });

  it('o filtro por produto estreita a lista; com um produto só, nem aparece', async () => {
    const user = userEvent.setup();
    const other = { productId: uid(), productTitle: 'Luminária de Mesa' };
    serve([libraryPage(), libraryPage({ ...other })]);
    const { unmount } = renderWithQuery(<LibraryHome />);
    const select = await screen.findByTestId('library-product-filter');
    await user.selectOptions(select, 'Luminária de Mesa');
    expect(screen.getAllByTestId('library-page-row')).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Luminária de Mesa' })).toBeInTheDocument();
    await user.selectOptions(select, '');
    expect(screen.getAllByTestId('library-page-row')).toHaveLength(2);
    unmount();

    serve([libraryPage(), libraryPage({ version: 2 })]);
    renderWithQuery(<LibraryHome />);
    await screen.findAllByTestId('library-page-row');
    expect(screen.queryByTestId('library-product-filter')).toBeNull();
  });

  it('abrir uma versão mostra o preview isolado: iframe sandbox="" e srcdoc sem script', async () => {
    const user = userEvent.setup();
    const page = libraryPage();
    serve([page], detailRoute(page, '<h1>Escova</h1><p>Leve e silenciosa.</p>'));
    renderWithQuery(<LibraryHome />);
    expect(await screen.findByTestId('library-page-viewer')).toHaveTextContent(
      'Escolha uma versão',
    );
    await openPage(user);
    const frame = (await screen.findByTestId('page-preview')) as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('');
    const srcdoc = frame.getAttribute('srcdoc') ?? '';
    expect(srcdoc).toContain('Leve e silenciosa.');
    expect(srcdoc).not.toMatch(/<script/i);
    expect(screen.getByTestId('library-view-preview')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('library-code')).toBeNull();
  });

  it('alterna para o código (o HTML como texto) e volta ao preview', async () => {
    const user = userEvent.setup();
    const page = libraryPage();
    const html = '<h1>Escova</h1>\n<p>Leve e silenciosa.</p>';
    serve([page], detailRoute(page, html));
    renderWithQuery(<LibraryHome />);
    await openPage(user);
    await screen.findByTestId('page-preview');

    await user.click(screen.getByTestId('library-view-code'));
    const code = screen.getByTestId('library-code');
    expect(code.tagName).toBe('PRE');
    expect(code.querySelector('code')?.textContent).toBe(html);
    // Texto, não marcação: o <h1> do código não é um título da tela.
    expect(code.querySelector('h1')).toBeNull();
    expect(screen.queryByTestId('page-preview')).toBeNull();
    expect(screen.getByTestId('library-view-code')).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByTestId('library-view-preview'));
    expect(await screen.findByTestId('page-preview')).toBeInTheDocument();
  });

  it('HTML com <script> aparece como texto no código e não executa', async () => {
    const user = userEvent.setup();
    const page = libraryPage();
    const html =
      '<p>oi</p><script>window.__pwned = 1</script><img src=x onerror="window.__pwned = 2">';
    serve([page], detailRoute(page, html));
    renderWithQuery(<LibraryHome />);
    await openPage(user);
    await user.click(await screen.findByTestId('library-view-code'));
    const code = screen.getByTestId('library-code');
    expect(code.textContent).toBe(html);
    expect(code.querySelector('script')).toBeNull();
    expect(code.querySelector('img')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('o código tem rolagem própria e entra na ordem do teclado', async () => {
    const user = userEvent.setup();
    const page = libraryPage();
    serve([page], detailRoute(page));
    renderWithQuery(<LibraryHome />);
    await openPage(user);
    await user.click(await screen.findByTestId('library-view-code'));
    const code = screen.getByTestId('library-code');
    expect(code).toHaveAttribute('tabindex', '0');
    expect(code.className).toContain('overflow-auto');
    expect(code.className).toContain('max-h-');
  });

  it('Copiar usa a área de transferência e avisa', async () => {
    const user = userEvent.setup();
    const page = libraryPage();
    const html = '<h1>Escova</h1><p>Leve.</p>';
    serve([page], detailRoute(page, html));
    renderWithQuery(<LibraryHome />);
    await openPage(user);
    await user.click(await screen.findByTestId('library-view-code'));
    await user.click(screen.getByTestId('library-copy'));
    await expect(navigator.clipboard.readText()).resolves.toBe(html);
    expect(await screen.findByText('Código copiado.')).toBeInTheDocument();
  });

  it.each([
    [
      'a permissão é negada',
      () => vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('negado')),
    ],
    [
      'não há área de transferência',
      () => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }),
    ],
  ])('Copiar quando %s: seleciona o código e diz para usar Ctrl+C', async (_name, break_) => {
    const user = userEvent.setup();
    const page = libraryPage();
    const html = '<h1>Escova</h1><p>Leve.</p>';
    serve([page], detailRoute(page, html));
    renderWithQuery(<LibraryHome />);
    await openPage(user);
    await user.click(await screen.findByTestId('library-view-code'));
    break_();
    await user.click(screen.getByTestId('library-copy'));
    expect(await screen.findByTestId('library-copy-note')).toHaveTextContent('Ctrl+C');
    expect(window.getSelection()?.toString()).toBe(html);
  });

  it('o download é um link GET da mesma origem (anexo), sem fetch nem blob', async () => {
    const user = userEvent.setup();
    const page = libraryPage();
    const { calls } = serve([page], detailRoute(page));
    renderWithQuery(<LibraryHome />);
    await openPage(user);
    const link = await screen.findByTestId('library-page-download');
    expect(link.tagName).toBe('A');
    expect(link).toHaveAttribute('href', `/api/library/pages/${page.id}/download`);
    expect(link).toHaveAttribute('download');
    expect(link).toHaveTextContent('Baixar .html');
    expect(calls.some((c) => c.url.includes('/download'))).toBe(false);
  });

  it('se o HTML não carrega, o erro aparece no painel e o download continua ao alcance', async () => {
    const user = userEvent.setup();
    const page = libraryPage();
    serve([page], {
      [`GET /api/library/pages/${page.id}`]: () =>
        problem(404, 'not_found', 'Página não encontrada.'),
    });
    renderWithQuery(<LibraryHome />);
    await openPage(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Página não encontrada.');
    expect(screen.getByTestId('library-page-download')).toBeInTheDocument();
  });

  it('trocar de versão volta ao preview e busca o HTML da outra versão', async () => {
    const user = userEvent.setup();
    const v1 = libraryPage({ version: 1 });
    const v2 = libraryPage({ version: 2 });
    serve([v2, v1], {
      ...detailRoute(v1, '<p>texto da v1</p>'),
      ...detailRoute(v2, '<p>texto da v2</p>'),
    });
    renderWithQuery(<LibraryHome />);
    await openPage(user, 2);
    await user.click(await screen.findByTestId('library-view-code'));
    expect(screen.getByTestId('library-code')).toHaveTextContent('texto da v2');
    await openPage(user, 1);
    await waitFor(() =>
      expect(screen.getByTestId('page-preview').getAttribute('srcdoc')).toContain('texto da v1'),
    );
  });
});

describe('Vídeos', () => {
  async function openVideosTab(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByTestId('tab-video'));
    return screen.findAllByTestId('library-video-card');
  }

  it('grade de cartões com nome, produto, estado, tamanho e os selos "gerado por IA" e "simulado"', async () => {
    const user = userEvent.setup();
    serve([
      libraryPage(),
      libraryVideo({ name: 'escova_ugc_a', aiGenerated: true, simulated: true }),
      libraryVideo({
        name: 'escova_real_b',
        aiGenerated: false,
        simulated: false,
        bytes: 3_145_728,
      }),
    ]);
    renderWithQuery(<LibraryHome />);
    const cards = await openVideosTab(user);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('escova_ugc_a');
    expect(cards[0]).toHaveTextContent('Escova Elétrica Pro');
    expect(cards[0]).toHaveTextContent('Aprovado');
    expect(cards[0]).toHaveTextContent('1,5 MB');
    expect(within(cards[0]!).getByTestId('library-ai')).toHaveTextContent('Gerado por IA');
    expect(within(cards[0]!).getByTestId('library-simulated')).toBeInTheDocument();
    expect(cards[1]).toHaveTextContent('3 MB');
    expect(within(cards[1]!).queryByTestId('library-ai')).toBeNull();
    expect(within(cards[1]!).queryByTestId('library-simulated')).toBeNull();
  });

  it('com arquivo: abrir mostra o player do proxy e o link de download com ?download=1', async () => {
    const user = userEvent.setup();
    const video = libraryVideo();
    const { calls } = serve([video]);
    renderWithQuery(<LibraryHome />);
    const [card] = await openVideosTab(user);
    await user.click(card!);
    const viewer = await screen.findByTestId('library-video-viewer');
    const player = within(viewer).getByTestId('creative-video');
    expect(player).toHaveAttribute('src', `/api/creatives/${video.id}/media`);
    const link = within(viewer).getByTestId('library-video-download');
    expect(link).toHaveAttribute('href', `/api/creatives/${video.id}/media?download=1`);
    expect(link).toHaveAttribute('download');
    expect(link).toHaveTextContent('Baixar .mp4');
    expect(within(viewer).queryByTestId('library-video-without-file')).toBeNull();
    // Nenhuma chamada de API para o arquivo: o navegador pede o proxy sozinho.
    expect(calls.some((c) => c.url.includes('/media'))).toBe(false);
  });

  it('sem arquivo: sem player nem botão, e uma linha diz por quê', async () => {
    const user = userEvent.setup();
    serve([libraryVideo({ hasMedia: false, bytes: null, status: 'failed', aiGenerated: false })]);
    renderWithQuery(<LibraryHome />);
    const [card] = await openVideosTab(user);
    expect(card).toHaveTextContent('Sem arquivo');
    await user.click(card!);
    const viewer = await screen.findByTestId('library-video-viewer');
    expect(within(viewer).queryByTestId('creative-video')).toBeNull();
    expect(within(viewer).queryByTestId('library-video-download')).toBeNull();
    expect(within(viewer).getByTestId('library-video-without-file')).toHaveTextContent(
      'Sem arquivo: este vídeo não foi gerado.',
    );
  });

  it('fechar o vídeo volta à grade', async () => {
    const user = userEvent.setup();
    serve([libraryVideo()]);
    renderWithQuery(<LibraryHome />);
    const [card] = await openVideosTab(user);
    await user.click(card!);
    await user.click(await screen.findByTestId('library-video-close'));
    expect(screen.queryByTestId('library-video-viewer')).toBeNull();
  });
});

describe('Imagens', () => {
  it('grade: miniatura pelo proxy da Alfred, proveniência em texto, alt, tamanho e download', async () => {
    const user = userEvent.setup();
    serve([
      libraryImage({ name: 'hero_1', provenance: 'authentic', alt: 'Escova na bancada' }),
      libraryImage({ name: 'hero_2', provenance: 'edited', alt: '', bytes: 2_097_152 }),
      libraryImage({ name: 'hero_3', provenance: 'ai_generated', simulated: true }),
    ]);
    renderWithQuery(<LibraryHome />);
    await user.click(await screen.findByTestId('tab-image'));
    const cards = await screen.findAllByTestId('library-image-card');
    expect(cards.map((c) => within(c).getByTestId('library-provenance').textContent)).toEqual([
      'Do fornecedor',
      'Editada',
      'Gerada por IA',
    ]);
    expect(cards[0]).toHaveTextContent('hero_1');
    expect(cards[0]).toHaveTextContent('Escova na bancada');
    expect(cards[0]).toHaveTextContent('40 KB');
    expect(cards[0]).toHaveTextContent('image/png');
    expect(cards[1]).toHaveTextContent('Texto alternativo: não tem');
    expect(cards[1]).toHaveTextContent('2 MB');
    expect(within(cards[2]!).getByTestId('library-simulated')).toBeInTheDocument();
    // A miniatura vem do proxy da Alfred (a mesma origem): o navegador nunca vê o endereço do armazenamento.
    const thumbs = screen.getAllByTestId('library-image-thumb');
    expect(thumbs).toHaveLength(3);
    expect(thumbs[0]).toHaveAttribute(
      'src',
      expect.stringMatching(/^\/api\/library\/assets\/[0-9a-f-]{36}\/media$/),
    );
    expect(thumbs[0]).toHaveAttribute('alt', 'Escova na bancada');
    const downloads = screen.getAllByTestId('library-image-download');
    expect(downloads[0]).toHaveAttribute('href', expect.stringMatching(/\/media\?download=1$/));
  });

  it('nome e texto alternativo são só texto (INV-004)', async () => {
    const user = userEvent.setup();
    serve([libraryImage({ name: '<b>x</b>', alt: '<img src=x onerror=alert(1)>' })]);
    renderWithQuery(<LibraryHome />);
    await user.click(await screen.findByTestId('tab-image'));
    const card = await screen.findByTestId('library-image-card');
    expect(card).toHaveTextContent('<b>x</b>');
    expect(card).toHaveTextContent('<img src=x onerror=alert(1)>');
    // O `alt` é atributo (texto), nunca marcação: nenhum `<b>` e uma só `<img>` (a miniatura), com o texto no atributo.
    expect(card.querySelector('b')).toBeNull();
    expect(card.querySelectorAll('img')).toHaveLength(1);
    expect(card.querySelector('img')).toHaveAttribute('alt', '<img src=x onerror=alert(1)>');
  });
});
