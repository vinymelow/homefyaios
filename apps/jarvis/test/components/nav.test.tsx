// @vitest-environment jsdom
/** A navegação: as telas que existem, o contador de decisões esperando e o "Novo produto" (modal sobre qualquer tela). */
import { screen } from '@testing-library/react';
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

const open = (n: number) =>
  overview({
    approvals: {
      open: n,
      oldestRequestedAt: n > 0 ? '2026-10-10T09:00:00.000Z' : null,
      nextExpiresAt: n > 0 ? '2026-10-12T09:00:00.000Z' : null,
    },
  });

describe('Nav', () => {
  it('lista Núcleo, Pipeline, Decisões e Configurações, na ordem, com a tela atual marcada', () => {
    mockApi({ 'GET /api/overview': () => json(200, open(0)) });
    pathname = '/pipeline/abc';
    renderWithQuery(<Nav />);

    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.textContent?.replace(/\d+$/, ''))).toEqual([
      'Núcleo',
      'Pipeline',
      'Decisões',
      'Configurações',
      'Novo produto',
    ]);
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/',
      '/pipeline',
      '/decisions',
      '/settings',
      '/submit',
    ]);
    expect(screen.getByRole('link', { name: 'Pipeline' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Núcleo' })).not.toHaveAttribute('aria-current');
  });

  it('o Núcleo só está ativo na raiz', () => {
    mockApi({ 'GET /api/overview': () => json(200, open(0)) });
    pathname = '/';
    renderWithQuery(<Nav />);
    expect(screen.getByRole('link', { name: 'Núcleo' })).toHaveAttribute('aria-current', 'page');
  });

  it('com cartões abertos, o contador aparece em Decisões e a região viva anuncia', async () => {
    mockApi({ 'GET /api/overview': () => json(200, open(3)) });
    renderWithQuery(<Nav />);

    expect(await screen.findByTestId('nav-decisions-count')).toHaveTextContent('3');
    const live = screen.getByTestId('nav-decisions-live');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toHaveTextContent('3 decisões esperando você');
  });

  it('um cartão só: singular', async () => {
    mockApi({ 'GET /api/overview': () => json(200, open(1)) });
    renderWithQuery(<Nav />);
    expect(await screen.findByText('1 decisão esperando você')).toBeInTheDocument();
  });

  it('sem cartões: nenhum contador (nada de "0" chamando a atenção)', async () => {
    mockApi({ 'GET /api/overview': () => json(200, open(0)) });
    renderWithQuery(<Nav />);
    expect(await screen.findByText('Nenhuma decisão esperando você')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-decisions-count')).toBeNull();
  });

  it('antes da resposta da Alfred a região viva fica calada (não anuncia um falso "nenhuma")', () => {
    mockApi({ 'GET /api/overview': () => new Promise<Response>(() => undefined) });
    renderWithQuery(<Nav />);
    expect(screen.getByTestId('nav-decisions-live')).toBeEmptyDOMElement();
  });
});
