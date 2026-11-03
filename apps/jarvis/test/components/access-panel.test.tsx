// @vitest-environment jsdom
/**
 * Ajustes → Acesso pelo domínio (M13, T-1305, T-1308; ADR-056): o estado do portão Google, a URI do Google Cloud, a LISTA de e-mails (vazia de origem,
 * só muda com a passkey recente), "Convidar outro aparelho" com "Onde usar" e a entrada sem passkey neste endereço.
 */
import type { AccessState } from '@homefy/contracts/access';
import { startAuthentication } from '@simplewebauthn/browser';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginForm } from '../../app/(auth)/login/LoginForm';
import { AccessPanel } from '@/components/settings/AccessPanel';
import { InviteDevice } from '@/components/settings/InviteDevice';
import { json, mockApi, problem, renderWithQuery, resetStore } from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

beforeEach(() => {
  resetStore();
  vi.mocked(startAuthentication).mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const TAIL = 'https://homefy.tailc1f529.ts.net';
const DOMAIN = 'https://jarvis.homefyshop.online';

const access = (
  over: Partial<AccessState> = {},
  gate: Partial<AccessState['gate']> = {},
): AccessState => ({
  gate: {
    state: 'ready',
    publicOrigin: DOMAIN,
    redirectUri: `${DOMAIN}/auth/google/callback`,
    sessionMinutes: 480,
    sessionMinutesSource: 'default',
    ...gate,
  },
  allowedEmails: ['vinycius.m.melo@gmail.com'],
  maxEmails: 5,
  origins: [
    { origin: TAIL, rpId: 'homefy.tailc1f529.ts.net', kind: 'primary', passkeys: 1 },
    { origin: DOMAIN, rpId: 'jarvis.homefyshop.online', kind: 'public', passkeys: 0 },
  ],
  updatedAt: null,
  ...over,
});

const REAUTH = {
  'POST /auth/reauth/options': () =>
    json(200, {
      challengeId: '0197a5c0-0000-7000-8000-0000000000aa',
      options: { challenge: 'abc' },
    }),
  'POST /auth/reauth/verify': () => json(200, { strongUntil: '2026-11-03T12:05:00.000Z' }),
};

describe('o estado do portão', () => {
  it.each([
    ['no_credentials', 'falta o login Google', 'Conexões → Login Google'],
    ['no_allowlist', 'falta o e-mail permitido', 'Cadastre abaixo'],
    ['ready', 'pronto', 'pede o Google e depois a passkey'],
  ] as const)('%s: "%s" e a dica certa', async (state, label, hint) => {
    mockApi({ 'GET /api/access': () => json(200, access({}, { state })) });
    renderWithQuery(<AccessPanel />);
    expect(await screen.findByTestId('access-state')).toHaveTextContent(label);
    expect(screen.getByTestId('access-panel')).toHaveTextContent(hint);
  });

  it('mostra o endereço, a URI de redirecionamento do Google Cloud e a validade (padrão, até o dono definir)', async () => {
    mockApi({ 'GET /api/access': () => json(200, access()) });
    renderWithQuery(<AccessPanel />);
    expect(await screen.findByTestId('access-redirect-uri')).toHaveTextContent(
      'https://jarvis.homefyshop.online/auth/google/callback',
    );
    expect(screen.getByTestId('access-minutes')).toHaveTextContent('8 h');
    expect(screen.getByTestId('access-minutes')).toHaveTextContent('padrão');
  });

  it('o domínio desligado não mostra endereço nem URI', async () => {
    mockApi({
      'GET /api/access': () =>
        json(200, access({}, { state: 'off', publicOrigin: null, redirectUri: null })),
    });
    renderWithQuery(<AccessPanel />);
    expect(await screen.findByTestId('access-state')).toHaveTextContent('domínio desligado');
    expect(screen.queryByTestId('access-facts')).toBeNull();
  });

  it('mostra onde cada passkey vale e quantas há (a do domínio ainda não existe)', async () => {
    mockApi({ 'GET /api/access': () => json(200, access()) });
    renderWithQuery(<AccessPanel />);
    const origins = await screen.findByTestId('access-origins');
    expect(within(origins).getByText('Tailscale (reserva)')).toBeInTheDocument();
    expect(within(origins).getByText('Domínio')).toBeInTheDocument();
    expect(origins).toHaveTextContent('1 passkey');
    expect(origins).toHaveTextContent('sem passkey');
  });
});

describe('a lista de e-mails', () => {
  it('vazia: diz que ninguém entra; o botão de salvar só vale com mudança', async () => {
    mockApi({
      'GET /api/access': () => json(200, access({ allowedEmails: [] }, { state: 'no_allowlist' })),
    });
    renderWithQuery(<AccessPanel />);
    expect(await screen.findByTestId('access-empty')).toHaveTextContent('ninguém entra');
    expect(screen.getByTestId('access-save')).toBeDisabled();
  });

  it('põe um e-mail (em minúsculas), pede a passkey recente e repete o PUT com a lista inteira', async () => {
    let attempts = 0;
    let stored: string[] = [];
    const api = mockApi({
      'GET /api/access': () =>
        json(
          200,
          access(
            { allowedEmails: stored },
            { state: stored.length === 0 ? 'no_allowlist' : 'ready' },
          ),
        ),
      'PUT /api/access/emails': () => {
        attempts += 1;
        if (attempts > 1) stored = ['vinycius.m.melo@gmail.com'];
        return attempts === 1
          ? problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.')
          : json(200, {
              allowedEmails: ['vinycius.m.melo@gmail.com'],
              added: 1,
              removed: 0,
              changed: true,
            });
      },
      ...REAUTH,
    });
    vi.mocked(startAuthentication).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderWithQuery(<AccessPanel />);
    await user.type(await screen.findByTestId('access-input'), 'Vinycius.M.Melo@Gmail.com');
    await user.click(screen.getByTestId('access-add'));
    expect(screen.getByTestId('access-emails')).toHaveTextContent('vinycius.m.melo@gmail.com');
    await user.click(screen.getByTestId('access-save'));
    expect(await screen.findByTestId('access-saved')).toHaveTextContent('Lista salva');
    const puts = api.to('PUT /api/access/emails');
    expect(puts).toHaveLength(2);
    for (const put of puts) expect(put.body).toEqual({ emails: ['vinycius.m.melo@gmail.com'] });
    // A passkey veio entre as duas tentativas.
    expect(api.to('POST /auth/reauth/verify')).toHaveLength(1);
  });

  it('tira um e-mail da lista e salva a lista sem ele', async () => {
    const api = mockApi({
      'GET /api/access': () => json(200, access()),
      'PUT /api/access/emails': () =>
        json(200, { allowedEmails: [], added: 0, removed: 1, changed: true }),
    });
    const user = userEvent.setup();
    renderWithQuery(<AccessPanel />);
    await user.click(await screen.findByTestId('access-remove-vinycius.m.melo@gmail.com'));
    expect(screen.getByTestId('access-empty')).toBeInTheDocument();
    await user.click(screen.getByTestId('access-save'));
    await waitFor(() => expect(api.to('PUT /api/access/emails')).toHaveLength(1));
    expect(api.to('PUT /api/access/emails')[0]?.body).toEqual({ emails: [] });
  });

  it('recusa e-mail inválido, repetido e o sexto, antes de pedir a passkey', async () => {
    const five = ['a@gmail.com', 'b@gmail.com', 'c@gmail.com', 'd@gmail.com', 'e@gmail.com'];
    mockApi({ 'GET /api/access': () => json(200, access({ allowedEmails: five.slice(0, 1) })) });
    const user = userEvent.setup();
    renderWithQuery(<AccessPanel />);
    const input = await screen.findByTestId('access-input');
    await user.type(input, 'sem-arroba');
    await user.click(screen.getByTestId('access-add'));
    expect(screen.getByTestId('access-problem')).toHaveTextContent('e-mail completo');
    await user.clear(input);
    await user.type(input, 'A@gmail.com');
    await user.click(screen.getByTestId('access-add'));
    expect(screen.getByTestId('access-problem')).toHaveTextContent('já está na lista');
    for (const email of five.slice(1)) {
      await user.clear(input);
      await user.type(input, email);
      await user.click(screen.getByTestId('access-add'));
    }
    expect(screen.getByTestId('access-input')).toBeDisabled(); // cinco: cheia
  });

  it('a Alfred recusa (sem a passkey recente, por exemplo): a frase dela aparece', async () => {
    mockApi({
      'GET /api/access': () => json(200, access({ allowedEmails: [] }, { state: 'no_allowlist' })),
      'PUT /api/access/emails': () =>
        problem(409, 'access.allowlist_full', 'No máximo 5 e-mails (o portão é para uma pessoa).'),
      ...REAUTH,
    });
    vi.mocked(startAuthentication).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderWithQuery(<AccessPanel />);
    await user.type(await screen.findByTestId('access-input'), 'x@gmail.com');
    await user.click(screen.getByTestId('access-add'));
    await user.click(screen.getByTestId('access-save'));
    expect(await screen.findByTestId('access-error')).toHaveTextContent('No máximo 5 e-mails');
  });
});

describe('"Convidar outro aparelho" → "Onde usar"', () => {
  const invite = { url: `${DOMAIN}/convite#AAAAA-BBBBB`, expiresAt: '2026-11-04T12:00:00.000Z' };

  it('com dois endereços, o dono escolhe onde a passkey nasce e o POST leva a origem', async () => {
    const api = mockApi({
      'GET /api/access': () => json(200, access()),
      'POST /auth/invites': () => json(200, invite),
      ...REAUTH,
    });
    vi.mocked(startAuthentication).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderWithQuery(<InviteDevice />);
    const select = await screen.findByTestId('invite-origin');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Este endereço', 'Tailscale (reserva)', 'Domínio']);
    await user.selectOptions(select, DOMAIN);
    await user.click(screen.getByTestId('invite-device'));
    expect(await screen.findByTestId('invite-link')).toHaveTextContent(`${DOMAIN}/convite#`);
    expect(api.to('POST /auth/invites')[0]?.body).toEqual({ origin: DOMAIN });
  });

  it('sem escolher, o POST não leva origem (vale a de quem pediu)', async () => {
    const api = mockApi({
      'GET /api/access': () => json(200, access()),
      'POST /auth/invites': () => json(200, invite),
      ...REAUTH,
    });
    vi.mocked(startAuthentication).mockResolvedValue({} as never);
    const user = userEvent.setup();
    renderWithQuery(<InviteDevice />);
    await screen.findByTestId('invite-origin');
    await user.click(screen.getByTestId('invite-device'));
    await screen.findByTestId('invite-link');
    expect(api.to('POST /auth/invites')[0]?.body).toEqual({});
  });

  it('com um endereço só (sem o domínio), não há seletor', async () => {
    mockApi({
      'GET /api/access': () =>
        json(200, access({ origins: [access().origins[0] as AccessState['origins'][number]] })),
      'POST /auth/invites': () => json(200, invite),
    });
    renderWithQuery(<InviteDevice />);
    await screen.findByTestId('invite-device');
    await waitFor(() => expect(screen.queryByTestId('invite-origin')).toBeNull());
  });
});

describe('a entrada sem passkey neste endereço', () => {
  it('no domínio, com a Tailscale já configurada: manda pedir o convite em vez do código de bootstrap', () => {
    renderWithQuery(<LoginForm bootstrapRequired passkeysElsewhere />);
    expect(screen.getByTestId('passkeys-elsewhere')).toHaveTextContent(
      'Neste endereço ainda não há passkey',
    );
    expect(screen.getByTestId('passkeys-elsewhere')).toHaveTextContent('Onde usar: Domínio');
  });

  it('o primeiro acesso de sempre não ganha o aviso', () => {
    renderWithQuery(<LoginForm bootstrapRequired />);
    expect(screen.queryByTestId('passkeys-elsewhere')).toBeNull();
  });
});
