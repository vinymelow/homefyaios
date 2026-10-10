// @vitest-environment jsdom
/** EventFeed (§13.1): os últimos 20 eventos do Ledger em linguagem natural, com os quatro estados padronizados. */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventFeed } from '@/components/hud/EventFeed';
import { json, ledgerEvent, ledgerPage, mockApi, problem, renderWithQuery } from './support';

afterEach(() => vi.unstubAllGlobals());

describe('EventFeed', () => {
  it('carregando: esqueleto com aria-busy, e a consulta pede 20 itens', () => {
    const api = mockApi({ 'GET /api/ledger': () => new Promise<Response>(() => undefined) });
    const { container } = renderWithQuery(<EventFeed />);
    expect(container.querySelector('[aria-busy]')).not.toBeNull();
    expect(api.calls[0]?.url).toBe('/api/ledger?limit=20');
  });

  it('vazio: explica o que falta, sem lista', async () => {
    mockApi({ 'GET /api/ledger': () => json(200, ledgerPage()) });
    renderWithQuery(<EventFeed />);
    expect(await screen.findByText('Nenhum evento ainda')).toBeInTheDocument();
    expect(screen.queryByTestId('event-feed')).toBeNull();
  });

  it('lista os eventos na ordem recebida, em português, com tipo e hora', async () => {
    mockApi({
      'GET /api/ledger': () =>
        json(
          200,
          ledgerPage(
            ledgerEvent(3, 'shopify.order.paid', {
              actor: 'shopify',
              subject: { type: 'order', id: 'o-1' },
            }),
            ledgerEvent(2, 'catalog.synced'),
          ),
        ),
    });
    renderWithQuery(<EventFeed />);

    const items = await screen.findAllByTestId('event-item');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAttribute('data-type', 'shopify.order.paid');
    expect(items[0]).toHaveTextContent('Shopify');
    expect(items[0]).toHaveTextContent('Pedido pago');
    expect(items[1]).toHaveTextContent('Catálogo sincronizado');
    expect(within(items[0] as HTMLElement).getByText(/\d{2}:\d{2}/)).toHaveAttribute(
      'datetime',
      '2026-10-10T12:00:00.000Z',
    );
  });

  it('a lista anuncia só as adições (leitor de tela) sem repetir tudo a cada evento novo', async () => {
    mockApi({ 'GET /api/ledger': () => json(200, ledgerPage(ledgerEvent(1, 'catalog.synced'))) });
    renderWithQuery(<EventFeed />);
    const list = await screen.findByTestId('event-feed');
    expect(list).toHaveAttribute('aria-live', 'polite');
    expect(list).toHaveAttribute('aria-relevant', 'additions');
  });

  it('o tom aparece em texto para leitor de tela: "Atenção:" e "Alerta:" (não só cor e ícone)', async () => {
    mockApi({
      'GET /api/ledger': () =>
        json(
          200,
          ledgerPage(
            ledgerEvent(5, 'killswitch.changed', {
              actor: 'operator',
              subject: { type: 'killswitch', id: 'global' },
              payload: { from: 0, to: 3, reason: 'teste' },
            }),
            ledgerEvent(4, 'shopify.refund.created', { actor: 'shopify' }),
            ledgerEvent(3, 'catalog.synced'),
          ),
        ),
    });
    renderWithQuery(<EventFeed />);

    const [alertItem, warnItem, plain] = await screen.findAllByTestId('event-item');
    expect(alertItem).toHaveTextContent('Alerta:');
    expect(alertItem).toHaveTextContent('Kill switch: Normal → Parado · teste');
    expect(warnItem).toHaveTextContent('Atenção:');
    expect(plain).not.toHaveTextContent(/Atenção:|Alerta:/);
  });

  it('payload fora do contrato cai numa linha genérica, nunca dado cru', async () => {
    mockApi({
      'GET /api/ledger': () =>
        json(
          200,
          ledgerPage(ledgerEvent(1, 'shopify.order.paid', { payload: { totalCents: 'x' } })),
        ),
    });
    renderWithQuery(<EventFeed />);
    const item = await screen.findByTestId('event-item');
    expect(item).toHaveTextContent('Evento shopify.order.paid');
    expect(item).not.toHaveTextContent('totalCents');
  });

  it('erro: mostra a mensagem da Alfred e "Tentar de novo" relê', async () => {
    let attempts = 0;
    mockApi({
      'GET /api/ledger': () => {
        attempts += 1;
        return attempts === 1
          ? problem(503, 'unavailable', 'Banco indisponível.')
          : json(200, ledgerPage(ledgerEvent(1, 'catalog.synced')));
      },
    });
    const user = userEvent.setup();
    renderWithQuery(<EventFeed />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Banco indisponível.');
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByTestId('event-item')).toHaveTextContent('Catálogo sincronizado');
    expect(attempts).toBe(2);
  });

  it('uma resposta fora do contrato vira erro em vez de lixo na tela', async () => {
    mockApi({ 'GET /api/ledger': () => json(200, { items: [{ seq: 'um' }], nextCursor: null }) });
    renderWithQuery(<EventFeed />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Algo deu errado.');
  });
});
