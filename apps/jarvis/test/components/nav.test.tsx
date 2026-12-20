// @vitest-environment jsdom
/**
 * A barra lateral (§12.1, ADR-042): as telas que existem em dois grupos, o que ainda vem (sem ser link), os contadores de decisões e
 * de vídeos esperando, o "Novo produto" (modal sobre qualquer tela) e quem está logado.
 */
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Nav } from '@/app/(hq)/Nav';
import { json, mockApi, overview, renderWithQuery, resetStore } from './support';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

beforeEach(() => {
  resetStore();
  pathname = '/';
});
afterEach(() => vi.unstubAllGlobals());

/** A tela Criativos mostra quantos vídeos esperam a revisão do dono: a mesma consulta do resumo. */
const summary = (inReview: number) => ({ products: [], inReview });
const withCreatives = (n: number, inReview = 0) => ({
  'GET /api/overview': () => json(200, open(n)),
  'GET /api/creatives/summary': () => json(200, summary(inReview)),
});

const open = (n: number) =>
  overview({
    approvals: {
      open: n,
      oldestRequestedAt: n > 0 ? '2026-10-10T09:00:00.000Z' : null,
      nextExpiresAt: n > 0 ? '2026-10-12T09:00:00.000Z' : null,
    },
  });

describe('Nav', () => {
  it('lista Núcleo, Painel, Decisões, Pipeline, Descoberta, Criativos, Anúncios, E-mail, Social, Biblioteca, Agentes, Conexões e Configurações, na ordem, com a tela atual marcada', () => {
    mockApi(withCreatives(0));
    pathname = '/pipeline/abc';
    renderWithQuery(<Nav layout="classic" />);

    const links = within(screen.getByRole('navigation', { name: 'Principal' })).getAllByRole(
      'link',
    );
    expect(links.map((l) => l.textContent?.replace(/\d+$/, ''))).toEqual([
      'Núcleo',
      'Painel',
      'Decisões',
      'Pipeline',
      'Descoberta',
      'Criativos',
      'Anúncios',
      'E-mail',
      'Social',
      'Biblioteca',
      'Agentes',
      'Conexões',
      'Configurações',
    ]);
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/',
      '/painel',
      '/decisions',
      '/pipeline',
      '/descoberta',
      '/creatives',
      '/anuncios',
      '/email',
      '/social',
      '/biblioteca',
      '/agentes',
      '/conexoes',
      '/settings',
    ]);
    expect(screen.getByRole('link', { name: 'Pipeline' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Núcleo' })).not.toHaveAttribute('aria-current');
  });

  it('os itens se agrupam em Operação e Sistema, com o nome do grupo no leitor de tela', () => {
    mockApi(withCreatives(0));
    renderWithQuery(<Nav layout="classic" />);
    const operacao = screen.getByRole('list', { name: 'Operação' });
    const sistema = screen.getByRole('list', { name: 'Sistema' });
    expect(
      within(operacao)
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toEqual([
      '/',
      '/painel',
      '/decisions',
      '/pipeline',
      '/descoberta',
      '/creatives',
      '/anuncios',
      '/email',
      '/social',
      '/biblioteca',
    ]);
    expect(
      within(sistema)
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toEqual(['/agentes', '/conexoes', '/settings']);
  });

  it('o "Novo produto" é um link para /submit (abre como modal sobre qualquer tela), fora da lista de telas', () => {
    mockApi(withCreatives(0));
    renderWithQuery(<Nav layout="classic" />);
    const link = screen.getByTestId('nav-new-product');
    expect(link).toHaveAttribute('href', '/submit');
    expect(link).toHaveAccessibleName('Novo produto');
    expect(
      within(screen.getByRole('navigation', { name: 'Principal' })).queryByTestId(
        'nav-new-product',
      ),
    ).toBeNull();
  });

  it('o que ainda vem (Governança, Operações) aparece com o marco e NÃO é link', () => {
    mockApi(withCreatives(0));
    renderWithQuery(<Nav layout="classic" />);
    const soon = screen.getByRole('list', { name: 'Em breve' });
    const items = within(soon).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual(['GovernançaM7', 'OperaçõesM8']);
    expect(within(soon).queryByRole('link')).toBeNull();
  });

  it('o Núcleo só está ativo na raiz', () => {
    mockApi(withCreatives(0));
    pathname = '/';
    renderWithQuery(<Nav layout="classic" />);
    expect(screen.getByRole('link', { name: 'Núcleo' })).toHaveAttribute('aria-current', 'page');
  });

  it('a Descoberta está em Operação, ao lado do Pipeline, e fica ativa no caminho dela', () => {
    mockApi(withCreatives(0));
    pathname = '/descoberta';
    renderWithQuery(<Nav layout="classic" />);
    const operacao = screen.getByRole('list', { name: 'Operação' });
    expect(within(operacao).getByRole('link', { name: 'Descoberta' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Pipeline' })).not.toHaveAttribute('aria-current');
  });

  it('um caminho que só começa igual ("/pipelines") não marca o Pipeline', () => {
    mockApi(withCreatives(0));
    pathname = '/pipelines';
    renderWithQuery(<Nav layout="classic" />);
    expect(screen.getByRole('link', { name: 'Pipeline' })).not.toHaveAttribute('aria-current');
  });

  it('mostra quem está logado (a inicial e o nome); sem nome, não mostra o bloco', () => {
    mockApi(withCreatives(0));
    const { unmount } = renderWithQuery(<Nav operatorName="Vinícius" layout="classic" />);
    expect(screen.getByText('Vinícius')).toBeInTheDocument();
    expect(screen.getByText('V')).toBeInTheDocument();
    expect(screen.getByText('Aprovação humana')).toBeInTheDocument();
    unmount();
    renderWithQuery(<Nav layout="classic" />);
    expect(screen.queryByText('Aprovação humana')).toBeNull();
  });

  it('com cartões abertos, o contador aparece em Decisões e a região viva anuncia', async () => {
    mockApi(withCreatives(3));
    renderWithQuery(<Nav layout="classic" />);

    expect(await screen.findByTestId('nav-decisions-count')).toHaveTextContent('3');
    const live = screen.getByTestId('nav-decisions-live');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toHaveTextContent('3 decisões esperando você');
  });

  it('um cartão só: singular', async () => {
    mockApi(withCreatives(1));
    renderWithQuery(<Nav layout="classic" />);
    expect(await screen.findByText('1 decisão esperando você')).toBeInTheDocument();
  });

  it('sem cartões: nenhum contador (nada de "0" chamando a atenção)', async () => {
    mockApi(withCreatives(0));
    renderWithQuery(<Nav layout="classic" />);
    expect(await screen.findByText('Nenhuma decisão esperando você')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-decisions-count')).toBeNull();
  });

  it('antes da resposta da Alfred a região viva fica calada (não anuncia um falso "nenhuma")', () => {
    mockApi({
      'GET /api/overview': () => new Promise<Response>(() => undefined),
      'GET /api/creatives/summary': () => new Promise<Response>(() => undefined),
    });
    renderWithQuery(<Nav layout="classic" />);
    expect(screen.getByTestId('nav-decisions-live')).toBeEmptyDOMElement();
  });

  it('com vídeos esperando a revisão, o contador aparece em Criativos e a região viva anuncia (M5)', async () => {
    mockApi(withCreatives(0, 6));
    renderWithQuery(<Nav layout="classic" />);
    expect(await screen.findByTestId('nav-creatives-count')).toHaveTextContent('6');
    expect(screen.getByTestId('nav-creatives-live')).toHaveTextContent(
      '6 vídeos esperando a sua revisão',
    );
  });

  it('um vídeo só: singular; nenhum: sem contador', async () => {
    mockApi(withCreatives(0, 1));
    const { unmount } = renderWithQuery(<Nav layout="classic" />);
    expect(await screen.findByText('1 vídeo esperando a sua revisão')).toBeInTheDocument();
    unmount();
    mockApi(withCreatives(0, 0));
    renderWithQuery(<Nav layout="classic" />);
    expect(await screen.findByText('Nenhum vídeo esperando a sua revisão')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-creatives-count')).toBeNull();
  });
});

describe('Nav no modo voz (M12; ADR-054 ponto 1)', () => {
  it('tem só Jarvis, Painel (ADR-069), System Control e Ajustes, sem o "Em breve"; o contador de cartões vai ao System Control', async () => {
    mockApi(withCreatives(2, 1));
    pathname = '/system-control';
    renderWithQuery(<Nav layout="voice" />);
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    expect(nav).toHaveAttribute('data-layout', 'voice');
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/',
      '/painel',
      '/system-control',
      '/ajustes',
    ]);
    expect(within(nav).getByRole('link', { name: /System Control/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await screen.findByTestId('nav-decisions-count')).toHaveTextContent('2');
    expect(screen.queryByTestId('nav-creatives-count')).toBeNull();
    expect(screen.getByTestId('nav-soon')).toHaveClass('hidden');
  });

  it('sem o modo informado vale o padrão (voz)', () => {
    mockApi(withCreatives(0));
    renderWithQuery(<Nav />);
    expect(screen.getByRole('navigation', { name: 'Principal' })).toHaveAttribute(
      'data-layout',
      'voice',
    );
  });
});
