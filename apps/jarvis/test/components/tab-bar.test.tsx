// @vitest-environment jsdom
/**
 * A barra inferior do celular (ADR-042): os quatro atalhos, os contadores, e a folha "Mais" com o resto, o "Novo produto" e o que
 * ainda vem.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabBar } from '@/components/shell/TabBar';
import { json, mockApi, overview, renderWithQuery, resetStore, stubDialog } from './support';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

beforeEach(() => {
  resetStore();
  stubDialog();
  pathname = '/';
});
afterEach(() => vi.unstubAllGlobals());

const serve = (open: number, inReview: number) =>
  mockApi({
    'GET /api/overview': () =>
      json(
        200,
        overview({
          approvals: {
            open,
            oldestRequestedAt: open > 0 ? '2026-10-10T09:00:00.000Z' : null,
            nextExpiresAt: open > 0 ? '2026-10-12T09:00:00.000Z' : null,
          },
        }),
      ),
    'GET /api/creatives/summary': () => json(200, { products: [], inReview }),
  });

const bar = () => screen.getByRole('navigation', { name: 'Principal (celular)' });

describe('TabBar', () => {
  it('tem Núcleo, Decisões, Pipeline e Criativos, nessa ordem, mais o botão "Mais"', () => {
    serve(0, 0);
    renderWithQuery(<TabBar layout="classic" />);
    expect(
      within(bar())
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toEqual(['/', '/decisions', '/pipeline', '/creatives']);
    expect(within(bar()).getByRole('button', { name: 'Mais' })).toHaveAttribute(
      'aria-haspopup',
      'dialog',
    );
  });

  it('marca a tela atual com aria-current e "Mais" fica de fora quando a tela é um dos atalhos', () => {
    serve(0, 0);
    pathname = '/decisions/214';
    renderWithQuery(<TabBar layout="classic" />);
    expect(within(bar()).getByRole('link', { name: 'Decisões' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(bar()).getByRole('link', { name: 'Núcleo' })).not.toHaveAttribute('aria-current');
  });

  it('os contadores de decisões e de vídeos aparecem nos atalhos (ids próprios: a barra lateral tem os dela)', async () => {
    serve(3, 6);
    renderWithQuery(<TabBar layout="classic" />);
    expect(await screen.findByTestId('tab-decisions-count')).toHaveTextContent('3');
    expect(screen.getByTestId('tab-creatives-count')).toHaveTextContent('6');
  });

  it('sem pendências não há contador', async () => {
    serve(0, 0);
    renderWithQuery(<TabBar layout="classic" />);
    await screen.findByRole('button', { name: 'Mais' });
    expect(screen.queryByTestId('tab-decisions-count')).toBeNull();
    expect(screen.queryByTestId('tab-creatives-count')).toBeNull();
  });

  it('"Mais" abre a folha com o "Novo produto", as Configurações, o que ainda vem (sem ser link) e Fechar', async () => {
    serve(0, 0);
    const user = userEvent.setup();
    renderWithQuery(<TabBar layout="classic" />);
    await user.click(screen.getByRole('button', { name: 'Mais' }));

    const sheet = screen.getByTestId('tab-sheet');
    expect(within(sheet).getByTestId('tab-new-product')).toHaveAttribute('href', '/submit');
    expect(within(sheet).getByRole('link', { name: 'Configurações' })).toHaveAttribute(
      'href',
      '/settings',
    );
    // A Descoberta não é um dos quatro atalhos: mora na folha.
    expect(within(sheet).getByRole('link', { name: 'Descoberta' })).toHaveAttribute(
      'href',
      '/descoberta',
    );
    const soon = within(sheet)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(soon).toEqual(['GovernançaM7', 'OperaçõesM8']);
    expect(within(sheet).getByRole('button', { name: 'Fechar' })).toBeInTheDocument();
  });

  it('em Configurações o "Mais" é o item atual (a tela não é um dos quatro atalhos)', () => {
    serve(0, 0);
    pathname = '/settings';
    renderWithQuery(<TabBar layout="classic" />);
    for (const link of within(bar()).getAllByRole('link')) {
      expect(link).not.toHaveAttribute('aria-current');
    }
  });

  it('Fechar fecha a folha', async () => {
    serve(0, 0);
    const user = userEvent.setup();
    renderWithQuery(<TabBar layout="classic" />);
    await user.click(screen.getByRole('button', { name: 'Mais' }));
    const sheet = screen.getByTestId('tab-sheet') as HTMLDialogElement;
    expect(sheet.open).toBe(true);
    await user.click(within(sheet).getByRole('button', { name: 'Fechar' }));
    expect(sheet.open).toBe(false);
  });
});

describe('TabBar no modo voz (M12; ADR-054 ponto 1)', () => {
  it('tem Jarvis, Painel (ADR-069), System Control e Ajustes, sem "Mais" nem folha; o contador de cartões fica no System Control', async () => {
    serve(3, 6);
    pathname = '/ajustes';
    renderWithQuery(<TabBar layout="voice" />);
    expect(bar()).toHaveAttribute('data-layout', 'voice');
    expect(
      within(bar())
        .getAllByRole('link')
        .map((l) => l.getAttribute('href')),
    ).toEqual(['/', '/painel', '/system-control', '/ajustes']);
    expect(within(bar()).queryByRole('button', { name: 'Mais' })).toBeNull();
    expect(screen.queryByTestId('tab-sheet')).toBeNull();
    expect(within(bar()).getByRole('link', { name: 'Ajustes' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(await screen.findByTestId('tab-decisions-count')).toHaveTextContent('3');
    expect(screen.queryByTestId('tab-creatives-count')).toBeNull();
  });
});
