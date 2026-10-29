// @vitest-environment jsdom
/**
 * A ficha da Dreamina na tela Conexões (M11, T-1111; ADR-050 ponto 3): conectar mostra o link oficial e o código para o dono autorizar no site;
 * conectada, mostra conta, créditos e vencimento; testar, trocar de conta e desconectar. A tela nunca vê a sessão (INV-001, INV-008).
 */
import type { DreaminaRequestView, DreaminaState } from '@homefy/contracts/dreamina';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DreaminaCard } from '@/components/connections/DreaminaCard';
import { json, mockApi, renderWithQuery, resetStore } from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

beforeEach(() => resetStore());
afterEach(() => vi.unstubAllGlobals());

const ID = '0197a5c0-0000-7000-8000-0000000000d1';
const AT = '2026-10-29T10:00:00.000Z';

const disconnected: DreaminaState = {
  connected: false,
  account: null,
  connectedAt: null,
  lastTest: null,
  pending: null,
  cliVersion: '1.2.0',
};
const connected: DreaminaState = {
  ...disconnected,
  connected: true,
  connectedAt: AT,
  account: {
    name: 'Conta de teste 1',
    credits: 20_000,
    creditsExpireAt: '2026-12-27T23:59:59.000Z',
    checkedAt: AT,
  },
};
const request = (over: Partial<DreaminaRequestView>): DreaminaRequestView => ({
  id: ID,
  action: 'login',
  status: 'queued',
  verificationUri: null,
  userCode: null,
  codeExpiresAt: null,
  message: null,
  account: null,
  requestedAt: AT,
  updatedAt: AT,
  ...over,
});

describe('desconectada', () => {
  it('Conectar pede o código ao executor, mostra o link oficial e o código, e depois a conta com créditos e vencimento', async () => {
    let current: DreaminaState = disconnected;
    const steps = [
      request({ status: 'queued' }),
      request({
        status: 'awaiting_owner',
        verificationUri: 'https://dreamina.capcut.com/canvas-cli/device?user_code=J9NC-9888',
        userCode: 'J9NC-9888',
        codeExpiresAt: '2026-10-29T10:10:00.000Z',
      }),
      request({ status: 'connected', message: 'Conectada: Conta de teste 1 · 20.000 créditos.' }),
    ];
    const api = mockApi({
      'GET /api/credentials/dreamina': () => json(200, current),
      'POST /api/credentials/dreamina/login': () => json(202, { request: steps[0] }),
      [`GET /api/credentials/dreamina/login/${ID}`]: () => {
        const next =
          steps.length > 1
            ? (steps.shift() as DreaminaRequestView)
            : (steps[0] as DreaminaRequestView);
        if (next.status === 'connected') current = connected;
        return json(200, next);
      },
    });
    const user = userEvent.setup();
    renderWithQuery(<DreaminaCard />);

    const card = await screen.findByTestId('dreamina-card');
    expect(await within(card).findByTestId('dreamina-status')).toHaveTextContent('não conectada');
    expect(card).toHaveTextContent('Conectar não gera vídeo nem gasta crédito.');
    await user.click(within(card).getByTestId('dreamina-connect'));
    expect(api.to('POST /api/credentials/dreamina/login')[0]?.body).toEqual({ switch: false });

    const code = await screen.findByTestId('dreamina-code', {}, { timeout: 5_000 });
    expect(code).toHaveTextContent('J9NC-9888');
    const link = screen.getByTestId('dreamina-link');
    expect(link).toHaveAttribute(
      'href',
      'https://dreamina.capcut.com/canvas-cli/device?user_code=J9NC-9888',
    );
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByTestId('dreamina-status')).toHaveTextContent('esperando você autorizar');

    await waitFor(
      () => expect(screen.getByTestId('dreamina-status')).toHaveTextContent(/^conectada$/),
      { timeout: 5_000 },
    );
    expect(screen.getByTestId('dreamina-account-name')).toHaveTextContent('Conta de teste 1');
    expect(screen.getByTestId('dreamina-credits')).toHaveTextContent('20.000');
    expect(screen.getByTestId('dreamina-expiry')).toHaveTextContent('27/12/2026');
    expect(screen.queryByTestId('dreamina-code')).toBeNull();
  });

  it('o código vencido aparece como vencido, sem código na tela', async () => {
    mockApi({
      'GET /api/credentials/dreamina': () =>
        json(200, { ...disconnected, pending: request({ status: 'awaiting_owner' }) }),
      [`GET /api/credentials/dreamina/login/${ID}`]: () =>
        json(200, request({ status: 'expired', message: 'O código venceu. Peça um novo.' })),
    });
    renderWithQuery(<DreaminaCard />);
    expect(await screen.findByTestId('dreamina-message')).toHaveTextContent(
      'O código venceu. Peça um novo.',
    );
    expect(screen.queryByTestId('dreamina-code')).toBeNull();
  });
});

describe('conectada', () => {
  it('testar (sem passkey), trocar de conta e desconectar (com confirmação)', async () => {
    const api = mockApi({
      'GET /api/credentials/dreamina': () => json(200, connected),
      'POST /api/credentials/dreamina/test': () =>
        json(202, { request: request({ action: 'test' }) }),
      'POST /api/credentials/dreamina/login': () =>
        json(202, { request: request({ action: 'switch' }) }),
      'POST /api/credentials/dreamina/logout': () =>
        json(202, { request: request({ action: 'logout' }) }),
      [`GET /api/credentials/dreamina/login/${ID}`]: () =>
        json(
          200,
          request({
            action: 'test',
            status: 'tested',
            message: 'Conectada: Conta de teste 1 · 20.000 créditos.',
          }),
        ),
    });
    const user = userEvent.setup();
    renderWithQuery(<DreaminaCard />);
    const card = await screen.findByTestId('dreamina-card');
    await waitFor(() =>
      expect(within(card).getByTestId('dreamina-status')).toHaveTextContent(/^conectada$/),
    );
    expect(within(card).queryByTestId('dreamina-connect')).toBeNull();

    await user.click(within(card).getByTestId('dreamina-test'));
    expect(api.to('POST /api/credentials/dreamina/test')).toHaveLength(1);
    expect(await screen.findByTestId('dreamina-message')).toHaveTextContent(
      'Conectada: Conta de teste 1',
    );

    await user.click(within(card).getByTestId('dreamina-switch'));
    expect(api.to('POST /api/credentials/dreamina/login')[0]?.body).toEqual({ switch: true });

    await user.click(within(card).getByTestId('dreamina-logout'));
    expect(api.to('POST /api/credentials/dreamina/logout')).toHaveLength(0);
    await user.click(within(card).getByTestId('dreamina-logout-yes'));
    expect(api.to('POST /api/credentials/dreamina/logout')).toHaveLength(1);
  });
});
