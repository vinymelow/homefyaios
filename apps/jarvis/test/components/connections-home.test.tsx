// @vitest-environment jsdom
/**
 * A tela Conexões (M7, T-705; ADR-045): formulário SÓ DE ESCRITA. O valor vai à Alfred e nunca volta; a tela mostra o estado. Gravar e
 * revogar pedem a passkey recente. Conectar uma conta não liga nada.
 *   INV-008  o valor digitado não fica na tela, no cache de consultas nem no armazenamento do navegador depois de gravado;
 *   INV-015  a passkey recente vale como no kill switch e nos tetos.
 */
import type { CredentialState } from '@homefy/contracts';
import { startAuthentication } from '@simplewebauthn/browser';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionsHome } from '@/components/connections/ConnectionsHome';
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

// Valor fictício sorteado a cada execução: nenhum segredo de verdade e nada fixo no arquivo.
const SECRET = `tok_${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}abcdefgh`;

const item = (
  over: Partial<CredentialState> & Pick<CredentialState, 'service' | 'field'>,
): CredentialState => ({
  label: `${over.service} ${over.field}`,
  help: 'Onde achar esta chave na conta.',
  write: false,
  kind: 'secret',
  pattern: null,
  minLength: 8,
  example: null,
  readers: ['executor'],
  connected: false,
  testable: false,
  writable: true,
  version: null,
  last4: null,
  connectedAt: null,
  revokedAt: null,
  lastTest: null,
  ...over,
});

const state = (items: CredentialState[], vaultReady = true) => ({ items, vaultReady });

const REAUTH = {
  'POST /auth/reauth/options': () =>
    json(200, {
      challengeId: '0197a5c0-0000-7000-8000-0000000000aa',
      options: { challenge: 'abc' },
    }),
  'POST /auth/reauth/verify': () => json(200, { strongUntil: '2026-10-10T12:05:00.000Z' }),
};

function setup(
  items: CredentialState[],
  extra: Parameters<typeof mockApi>[0] = {},
  vaultReady = true,
) {
  const api = mockApi({
    'GET /api/credentials': () => json(200, state(items, vaultReady)),
    // A ficha da Dreamina (M11) fica na mesma tela; aqui, desconectada (os testes dela estão em dreamina-card.test.tsx).
    'GET /api/credentials/dreamina': () =>
      json(200, {
        connected: false,
        account: null,
        connectedAt: null,
        lastTest: null,
        pending: null,
        cliVersion: '1.2.0',
      }),
    ...extra,
  });
  const user = userEvent.setup();
  const view = renderWithQuery(<ConnectionsHome />);
  return { api, user, ...view };
}

const SHOPIFY_WRITE = item({
  service: 'shopify',
  field: 'token_write',
  write: true,
  label: 'Shopify — token de escrita',
});
const SHOPIFY_READ = item({
  service: 'shopify',
  field: 'token_read',
  readers: ['scheduler', 'executor'],
  label: 'Shopify — token de leitura',
});

describe('ADR-058: a ficha da Shopify se explica sozinha', () => {
  const field = (name: string, over: Partial<CredentialState> = {}) =>
    item({ service: 'shopify', field: name, ...over });
  const ALL = [
    field('shop_domain', { kind: 'setting', example: 'homefy.myshopify.com' }),
    field('client_id', { kind: 'setting', example: '0123456789abcdef0123456789abcdef' }),
    field('client_secret', { connected: true, version: 2, last4: 'z9y8' }),
    field('token_read'),
    field('write_client_id', { kind: 'setting', example: 'fedcba9876543210fedcba9876543210' }),
    field('write_client_secret', { write: true }),
    field('token_write', { write: true }),
  ];

  it('diz que são DOIS apps, os escopos de cada um, onde achar cada valor e os dois modos de colar', async () => {
    setup(ALL);
    const guide = await screen.findByTestId('guide-shopify');
    expect(guide).toHaveTextContent(
      'São DOIS apps na Shopify: leitura agora, escrita só mais tarde.',
    );
    expect(guide).toHaveTextContent('read_products, read_inventory, read_orders, read_themes');
    expect(guide).toHaveTextContent('só write_products');
    expect(guide).toHaveTextContent(
      'Dev Dashboard → o app → Configurações: Client ID e Client secret',
    );
    expect(guide).toHaveTextContent('Shopify → Configurações → Domínios');
    expect(guide).toHaveTextContent(
      'cole UM dos dois: Client ID + Client secret (app novo) OU o token fixo (app antigo)',
    );
    expect(guide).toHaveTextContent('write_themes não serve');
  });

  it('separa a loja, o app de leitura e o app de escrita, na ordem do catálogo', async () => {
    setup(ALL);
    const shopify = await screen.findByTestId('service-shopify');
    expect(
      within(shopify)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['A loja', 'App de leitura (agora)', 'App de escrita (só mais tarde)']);
    const read = within(screen.getByTestId('group-shopify-1'));
    expect(read.getByTestId('field-shopify.client_id')).toBeInTheDocument();
    expect(read.getByTestId('field-shopify.client_secret')).toBeInTheDocument();
    expect(read.getByTestId('field-shopify.token_read')).toBeInTheDocument();
    const write = within(screen.getByTestId('group-shopify-2'));
    expect(write.getByTestId('field-shopify.write_client_id')).toBeInTheDocument();
    expect(write.getByTestId('field-shopify.write_client_secret')).toBeInTheDocument();
    expect(write.getByTestId('field-shopify.token_write')).toBeInTheDocument();
  });

  it('continua só de escrita: o campo conectado mostra o estado e nunca um valor guardado (INV-008)', async () => {
    setup(ALL);
    await screen.findByTestId('service-shopify');
    expect(screen.getByTestId('status-shopify.client_secret')).toHaveTextContent('••••z9y8');
    for (const f of ALL) {
      expect(screen.getByTestId(`input-shopify.${f.field}`)).toHaveValue('');
    }
    // O Client ID não é segredo (campo de texto); os secrets e os tokens são campos de senha.
    expect(screen.getByTestId('input-shopify.client_id')).toHaveAttribute('type', 'text');
    expect(screen.getByTestId('input-shopify.client_secret')).toHaveAttribute('type', 'password');
    expect(screen.getByTestId('input-shopify.write_client_secret')).toHaveAttribute(
      'type',
      'password',
    );
  });

  it('um serviço sem guia nem subtítulo segue como era', async () => {
    setup([item({ service: 'meta', field: 'token_read' })]);
    const meta = await screen.findByTestId('service-meta');
    expect(screen.queryByTestId('guide-meta')).toBeNull();
    expect(within(meta).queryAllByRole('heading', { level: 3 })).toEqual([]);
  });
});

describe('o que a tela mostra', () => {
  it('agrupa por serviço, avisa que a chave de escrita mexe numa conta e começa sem nada conectado', async () => {
    setup([SHOPIFY_READ, SHOPIFY_WRITE, item({ service: 'meta', field: 'token_read' })]);
    const shopify = await screen.findByTestId('service-shopify');
    expect(within(shopify).getByText('Shopify — token de leitura')).toBeInTheDocument();
    expect(within(shopify).getByText('Shopify — token de escrita')).toBeInTheDocument();
    expect(screen.getByTestId('service-meta')).toBeInTheDocument();
    expect(screen.getByTestId('status-shopify.token_read')).toHaveTextContent('não conectado');
    expect(
      within(screen.getByTestId('field-shopify.token_write')).getByText('escrita'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('field-shopify.token_read')).queryByText('escrita'),
    ).toBeNull();
  });

  it('o campo conectado mostra versão e só os 4 últimos caracteres; o último teste aparece sem segredo', async () => {
    setup([
      item({
        service: 'shopify',
        field: 'token_read',
        connected: true,
        version: 2,
        last4: 'a1b2',
        connectedAt: '2026-10-21T12:00:00.000Z',
        lastTest: { at: '2026-10-21T12:01:00.000Z', ok: true, message: 'A loja respondeu.' },
      }),
    ]);
    expect(await screen.findByTestId('status-shopify.token_read')).toHaveTextContent('versão 2');
    expect(screen.getByTestId('status-shopify.token_read')).toHaveTextContent('••••a1b2');
    expect(screen.getByTestId('test-shopify.token_read')).toHaveTextContent('deu certo');
    expect(screen.getByTestId('save-shopify.token_read')).toHaveTextContent('Girar');
  });

  it('revogado aparece como revogado', async () => {
    setup([item({ service: 'meta', field: 'token_read', revokedAt: '2026-10-21T12:00:00.000Z' })]);
    expect(await screen.findByTestId('status-meta.token_read')).toHaveTextContent('revogado');
  });

  it('sem a chave pública de um leitor, o campo não aceita valor e diz o que falta; sem nenhuma, o cofre inteiro avisa', async () => {
    setup([item({ service: 'kling', field: 'api_key', write: true, writable: false })], {}, false);
    expect(await screen.findByTestId('vault-off')).toHaveTextContent('VAULT_PUBLIC_KEY_EXECUTOR');
    expect(screen.getByTestId('input-kling.api_key')).toBeDisabled();
    expect(screen.getByTestId('save-kling.api_key')).toBeDisabled();
    expect(screen.getByTestId('unwritable-kling.api_key')).toBeInTheDocument();
  });
});

describe('conectar', () => {
  const saved = {
    service: 'shopify',
    field: 'token_write',
    version: 1,
    last4: SECRET.slice(-4),
    connectedAt: '2026-10-21T12:00:00.000Z',
    rotated: false,
  };

  it('o campo é de senha (o valor não aparece na tela), o botão só vale com 8 caracteres ou mais, e o PUT leva só o valor', async () => {
    const { api, user } = setup([SHOPIFY_WRITE], {
      'PUT /api/credentials/shopify/token_write': () => json(200, saved),
    });
    const input = await screen.findByTestId('input-shopify.token_write');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByTestId('save-shopify.token_write')).toBeDisabled();
    await user.type(input, 'curto');
    expect(screen.getByTestId('save-shopify.token_write')).toBeDisabled();
    await user.clear(input);
    await user.type(input, SECRET);
    await user.click(screen.getByTestId('save-shopify.token_write'));
    expect(await screen.findByTestId('saved-shopify.token_write')).toHaveTextContent(
      'Conectado: versão 1',
    );
    const puts = api.to('PUT /api/credentials/shopify/token_write');
    expect(puts).toHaveLength(1);
    expect(puts[0]?.body).toEqual({ value: SECRET });
  });

  it('ADR-053: configuração (não segredo) é campo de texto com exemplo, o formato é conferido antes da passkey e diz quem recarrega', async () => {
    const domain = item({
      service: 'shopify',
      field: 'shop_domain',
      label: 'Shopify — endereço da loja',
      kind: 'setting',
      pattern: '^[a-z0-9][a-z0-9-]*\\.myshopify\\.com$',
      minLength: 14,
      example: 'homefy.myshopify.com',
      readers: ['api', 'scheduler', 'executor'],
    });
    const { api, user } = setup([domain], {
      'PUT /api/credentials/shopify/shop_domain': () =>
        json(200, { ...saved, field: 'shop_domain' }),
    });
    const input = await screen.findByTestId('input-shopify.shop_domain');
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveAttribute('placeholder', 'Ex.: homefy.myshopify.com');
    expect(screen.getByTestId('readers-shopify.shop_domain')).toHaveTextContent(
      'Usado por a API, o agendador e o executor. Ao salvar, recarrega sozinho, sem reiniciar.',
    );
    await user.type(input, 'minha-loja.com.br');
    expect(screen.getByTestId('invalid-shopify.shop_domain')).toHaveTextContent(
      'O formato não confere (exemplo: homefy.myshopify.com)',
    );
    expect(screen.getByTestId('save-shopify.shop_domain')).toBeDisabled();
    await user.clear(input);
    await user.type(input, 'minha-loja.myshopify.com');
    expect(screen.getByTestId('save-shopify.shop_domain')).toHaveTextContent('Salvar');
    await user.click(screen.getByTestId('save-shopify.shop_domain'));
    await screen.findByTestId('saved-shopify.shop_domain');
    expect(api.to('PUT /api/credentials/shopify/shop_domain')[0]?.body).toEqual({
      value: 'minha-loja.myshopify.com',
    });
  });

  it('INV-008: depois de gravar o campo está vazio e o valor não está na tela, no cache de consultas nem no armazenamento', async () => {
    const { user, client } = setup([SHOPIFY_WRITE], {
      'PUT /api/credentials/shopify/token_write': () => json(200, saved),
    });
    await user.type(await screen.findByTestId('input-shopify.token_write'), SECRET);
    await user.click(screen.getByTestId('save-shopify.token_write'));
    await screen.findByTestId('saved-shopify.token_write');
    expect(screen.getByTestId('input-shopify.token_write')).toHaveValue('');
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain(SECRET);
    expect(
      JSON.stringify(
        client
          .getMutationCache()
          .getAll()
          .map((m) => [m.state.data, m.state.error, m.state.variables]),
      ),
    ).not.toContain(SECRET);
    expect(JSON.stringify({ ...localStorage })).not.toContain(SECRET);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(SECRET);
  });

  it('pede a passkey recente e repete o pedido; o valor só vai ao servidor', async () => {
    let attempts = 0;
    const { api, user } = setup([SHOPIFY_WRITE], {
      'PUT /api/credentials/shopify/token_write': () => {
        attempts += 1;
        return attempts === 1
          ? problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.')
          : json(200, saved);
      },
      ...REAUTH,
    });
    vi.mocked(startAuthentication).mockResolvedValue({ id: 'cred' } as never);
    await user.type(await screen.findByTestId('input-shopify.token_write'), SECRET);
    await user.click(screen.getByTestId('save-shopify.token_write'));
    expect(await screen.findByTestId('saved-shopify.token_write')).toBeInTheDocument();
    expect(api.to('PUT /api/credentials/shopify/token_write')).toHaveLength(2);
    expect(startAuthentication).toHaveBeenCalledTimes(1);
  });

  it('a passkey recusada: nada é gravado, o motivo aparece e o campo já está limpo (o valor não fica esperando)', async () => {
    const { user } = setup([SHOPIFY_WRITE], {
      'PUT /api/credentials/shopify/token_write': () =>
        problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.'),
      ...REAUTH,
    });
    vi.mocked(startAuthentication).mockRejectedValue(
      Object.assign(new Error('cancelado'), { name: 'NotAllowedError' }),
    );
    await user.type(await screen.findByTestId('input-shopify.token_write'), SECRET);
    await user.click(screen.getByTestId('save-shopify.token_write'));
    expect(await screen.findByTestId('error-shopify.token_write')).toHaveTextContent('cancelada');
    expect(screen.getByTestId('input-shopify.token_write')).toHaveValue('');
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('o servidor recusa (cofre sem chave pública): a frase do servidor aparece, sem o valor', async () => {
    const { user } = setup([SHOPIFY_WRITE], {
      'PUT /api/credentials/shopify/token_write': () =>
        problem(
          409,
          'credential.vault_not_ready',
          'O cofre ainda não tem a chave pública do processo que usa esta credencial.',
        ),
    });
    await user.type(await screen.findByTestId('input-shopify.token_write'), SECRET);
    await user.click(screen.getByTestId('save-shopify.token_write'));
    expect(await screen.findByTestId('error-shopify.token_write')).toHaveTextContent(
      'chave pública',
    );
    expect(document.body.innerHTML).not.toContain(SECRET);
  });

  it('girar: com a credencial já conectada o botão diz "Girar" e a resposta diz "Chave girada"', async () => {
    const { user } = setup(
      [
        item({
          service: 'shopify',
          field: 'token_write',
          write: true,
          connected: true,
          version: 1,
          last4: 'a1b2',
          connectedAt: '2026-10-21T12:00:00.000Z',
        }),
      ],
      {
        'PUT /api/credentials/shopify/token_write': () =>
          json(200, { ...saved, version: 2, rotated: true }),
      },
    );
    await user.type(await screen.findByTestId('input-shopify.token_write'), SECRET);
    await user.click(screen.getByTestId('save-shopify.token_write'));
    expect(await screen.findByTestId('saved-shopify.token_write')).toHaveTextContent(
      'Chave girada: versão 2',
    );
  });
});

describe('revogar', () => {
  const connected = item({
    service: 'evolution',
    field: 'api_key',
    write: true,
    connected: true,
    version: 1,
    last4: 'c3d4',
    connectedAt: '2026-10-21T12:00:00.000Z',
  });

  it('pede uma confirmação dentro da tela (sem diálogo do navegador), e só então faz o POST /revoke', async () => {
    const { api, user } = setup([connected], {
      'POST /api/credentials/evolution/api_key/revoke': () =>
        json(200, {
          service: 'evolution',
          field: 'api_key',
          revokedVersion: 1,
          revokedAt: '2026-10-21T13:00:00.000Z',
        }),
    });
    await user.click(await screen.findByTestId('revoke-evolution.api_key'));
    expect(api.to('POST /api/credentials/evolution/api_key/revoke')).toHaveLength(0);
    expect(screen.getByTestId('revoke-confirm-evolution.api_key')).toHaveTextContent(
      'derruba a integração',
    );
    await user.click(screen.getByTestId('revoke-yes-evolution.api_key'));
    await waitFor(() =>
      expect(api.to('POST /api/credentials/evolution/api_key/revoke')).toHaveLength(1),
    );
  });

  it('cancelar a confirmação não revoga nada', async () => {
    const { api, user } = setup([connected]);
    await user.click(await screen.findByTestId('revoke-evolution.api_key'));
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByTestId('revoke-confirm-evolution.api_key')).toBeNull();
    expect(api.to('POST /api/credentials/evolution/api_key/revoke')).toHaveLength(0);
  });

  it('campo que não está conectado não tem o botão de revogar', async () => {
    setup([item({ service: 'meta', field: 'token_read' })]);
    await screen.findByTestId('field-meta.token_read');
    expect(screen.queryByTestId('revoke-meta.token_read')).toBeNull();
  });
});

describe('testar conexão (T-707)', () => {
  const TESTABLE = item({
    service: 'shopify',
    field: 'token_read',
    connected: true,
    testable: true,
    version: 1,
    last4: 'a1b2',
    connectedAt: '2026-10-21T12:00:00.000Z',
  });

  it('só aparece em campo conectado e testável', async () => {
    setup([
      TESTABLE,
      item({ service: 'meta', field: 'token_read', testable: true }),
      item({ service: 'kling', field: 'api_key', connected: true, version: 1, last4: 'zz' }),
    ]);
    expect(await screen.findByTestId('test-run-shopify.token_read')).toBeInTheDocument();
    expect(screen.queryByTestId('test-run-meta.token_read')).toBeNull();
    expect(screen.queryByTestId('test-run-kling.api_key')).toBeNull();
  });

  it('pede o teste sem a passkey e avisa que o resultado vem depois', async () => {
    const { api, user } = setup([TESTABLE], {
      'POST /api/credentials/shopify/token_read/test': () =>
        json(202, {
          service: 'shopify',
          field: 'token_read',
          reader: 'scheduler',
          requestedAt: '2026-10-21T12:02:00.000Z',
        }),
    });
    await user.click(await screen.findByTestId('test-run-shopify.token_read'));
    expect(await screen.findByTestId('test-requested-shopify.token_read')).toBeInTheDocument();
    expect(startAuthentication).not.toHaveBeenCalled();
    expect(api.to('POST /api/credentials/shopify/token_read/test')).toHaveLength(1);
  });

  it('um teste já na fila mostra o motivo em português', async () => {
    const { user } = setup([TESTABLE], {
      'POST /api/credentials/shopify/token_read/test': () =>
        problem(
          409,
          'credential.test_pending',
          'Já há um teste deste campo na fila. Espere o resultado.',
        ),
    });
    await user.click(await screen.findByTestId('test-run-shopify.token_read'));
    expect(await screen.findByTestId('test-error-shopify.token_read')).toHaveTextContent(
      'Já há um teste deste campo na fila',
    );
  });
});
