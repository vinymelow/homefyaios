// @vitest-environment jsdom
/**
 * A aba Publicações (§13.2, M3): o que o executor fez nas páginas deste produto, o estado de ANTES guardado e o botão Reverter.
 *   INV-006  a página editada na loja depois da publicação NÃO é apagada sem uma segunda confirmação ("Reverter mesmo assim");
 *   INV-004  a página que veio da loja é dado externo: roda em `iframe sandbox=""`;
 *   INV-011  sem a conexão em tempo real (dados possivelmente atrasados) não se reverte;
 *   INV-001  o Jarvis nunca escreve na loja: reverter só CRIA o pedido (a proposta) que o executor cumpre.
 */
import { startAuthentication } from '@simplewebauthn/browser';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductDetailView } from '@/components/pipeline/ProductDetailView';
import { useJarvisStore } from '@/lib/store';
import {
  json,
  mockApi,
  problem,
  productAction,
  productDetail,
  renderWithQuery,
  resetStore,
  storePage,
  stubDialog,
  uid,
} from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

beforeEach(() => {
  resetStore();
  stubDialog();
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(startAuthentication).mockReset();
});

const ID = '0197a5c0-0000-7000-8000-000000000abc';
const ACTIONS = `GET /api/products/${ID}/actions`;
const STORE = `GET /api/products/${ID}/store-page`;

const setup = () => {
  const user = userEvent.setup();
  return { user, ...renderWithQuery(<ProductDetailView id={ID} initialTab="publicacoes" />) };
};
const serve = (items: unknown[], extra: Parameters<typeof mockApi>[0] = {}) =>
  mockApi({
    [`GET /api/products/${ID}`]: () => json(200, productDetail({ id: ID, stage: 'PUBLISHED' })),
    [ACTIONS]: () => json(200, { items }),
    ...extra,
  });

describe('a lista', () => {
  it('sem publicação ainda: explica o que aparece aqui', async () => {
    serve([]);
    setup();
    expect(await screen.findByText('Nenhuma publicação ainda')).toBeInTheDocument();
    expect(screen.getByTestId('tab-publicacoes')).toHaveAttribute('aria-selected', 'true');
  });

  it('erro ao carregar: mensagem e tentar de novo', async () => {
    mockApi({
      [`GET /api/products/${ID}`]: () => json(200, productDetail({ id: ID })),
      [ACTIONS]: () => problem(500, 'internal', 'As publicações estão fora do ar.'),
    });
    setup();
    expect(await screen.findByText('As publicações estão fora do ar.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
  });

  it('mostra cada ação com o tipo, o estado, a data e o cartão que a aprovou', async () => {
    const published = productAction({ kind: 'publish_page', approvalCode: 214 });
    const draft = productAction({
      kind: 'update_description',
      approvalCode: null,
      startedAt: '2026-10-09T12:00:00.000Z',
    });
    serve([published, draft]);
    setup();

    const items = within(await screen.findByTestId('publications')).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Publicação da página');
    expect(within(items[0]!).getByTestId('publication-status')).toHaveAttribute(
      'data-status',
      'succeeded',
    );
    expect(items[0]).toHaveTextContent('Concluída');
    expect(items[0]).toHaveTextContent('A loja ficou como a página aprovada');
    const card = within(items[0]!).getByRole('link', { name: /Aprovada no cartão/ });
    expect(card).toHaveAttribute('href', '/decisions/214');
    expect(items[1]).toHaveTextContent('Descrição atualizada (produto em rascunho)');
    expect(within(items[1]!).queryByRole('link', { name: /Aprovada no cartão/ })).toBeNull();
  });

  it('o estado de antes: a data da foto e a impressão (os 12 primeiros caracteres)', async () => {
    serve([
      productAction({
        snapshot: { id: uid(), takenAt: '2026-10-10T11:59:59.000Z', hash: 'ab12'.repeat(16) },
      }),
    ]);
    setup();
    const item = (await screen.findByTestId('publications')).querySelector('li')!;
    expect(item).toHaveTextContent('Estado de antes guardado em');
    expect(item).toHaveTextContent('ab12ab12ab12');
    expect(item).not.toHaveTextContent('ab12ab12ab12ab12');
  });

  it('em andamento: diz que o executor está escrevendo e que o resultado aparece aqui', async () => {
    serve([productAction({ status: 'started', finishedAt: null, snapshot: null })]);
    setup();
    const item = (await screen.findByTestId('publications')).querySelector('li')!;
    expect(within(item).getByTestId('publication-status')).toHaveAttribute(
      'data-status',
      'started',
    );
    expect(within(item).getByRole('status')).toHaveTextContent(
      'O executor está escrevendo na loja',
    );
  });

  it('falhou: o código vira texto para o dono e a mensagem do executor aparece como está', async () => {
    serve([
      productAction({
        status: 'failed',
        failureCode: 'verification_failed',
        error: 'A loja devolveu outra descrição; a página de antes foi reposta.',
      }),
    ]);
    setup();
    const alert = await screen.findByTestId('publication-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('A loja não ficou como pedido, e voltou ao que era');
    expect(alert).toHaveTextContent('A loja devolveu outra descrição');
  });

  it('um código de falha que o Jarvis não conhece aparece como está, nunca escondido', async () => {
    serve([productAction({ status: 'failed', failureCode: 'novo_codigo_x', error: null })]);
    setup();
    expect(await screen.findByTestId('publication-error')).toHaveTextContent('novo_codigo_x');
  });

  it('uma reversão diz qual publicação desfaz; a original aparece como revertida e não oferece reverter de novo', async () => {
    const original = productAction({
      status: 'rolled_back',
      startedAt: '2026-10-10T12:00:00.000Z',
      cannotRevertReason: 'already_reverted',
    });
    const revert = productAction({
      kind: 'revert_page',
      approvalCode: null,
      revertsActionId: original.id,
      startedAt: '2026-10-10T13:00:00.000Z',
      cannotRevertReason: 'is_revert',
    });
    serve([revert, original]);
    setup();

    const items = within(await screen.findByTestId('publications')).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Reversão');
    expect(items[0]).toHaveTextContent('Desfaz a publicação de');
    expect(items[1]).toHaveTextContent('Revertida');
    expect(items[1]).toHaveTextContent('A página de antes foi reposta na loja.');
    expect(screen.queryByRole('button', { name: /Reverter/ })).toBeNull();
  });
});

describe('só a última publicação bem-sucedida se reverte', () => {
  it('o botão Reverter só aparece onde a Alfred diz que cabe; nos outros, o motivo em texto', async () => {
    const newest = productAction({ canRevert: true });
    const older = productAction({
      startedAt: '2026-10-09T12:00:00.000Z',
      cannotRevertReason: 'not_latest',
    });
    serve([newest, older]);
    setup();

    await screen.findByTestId('publications');
    expect(screen.getByTestId(`revert-${newest.id}`)).toHaveTextContent('Reverter');
    expect(screen.queryByTestId(`revert-${older.id}`)).toBeNull();
    expect(screen.getByTestId(`cannot-revert-${older.id}`)).toHaveTextContent(
      'reverta primeiro a mais nova',
    );
  });

  it('já existe um pedido de reversão aberto: o texto diz isso e não há botão', async () => {
    const action = productAction({ cannotRevertReason: 'revert_in_progress' });
    serve([action]);
    setup();
    expect(await screen.findByTestId(`cannot-revert-${action.id}`)).toHaveTextContent(
      'pedido de reversão em andamento',
    );
    expect(screen.queryByRole('button', { name: /Reverter/ })).toBeNull();
  });

  it('uma ação que falhou não mostra "não pode reverter" (não há o que desfazer, a loja não mudou)', async () => {
    const failed = productAction({
      status: 'failed',
      failureCode: 'policy_changed',
      error: 'A política mudou.',
      cannotRevertReason: 'not_succeeded',
    });
    serve([failed]);
    setup();
    await screen.findByTestId('publication-error');
    expect(screen.queryByTestId(`cannot-revert-${failed.id}`)).toBeNull();
  });
});

describe('a página de antes', () => {
  it('só busca a foto quando o dono pede, e a mostra num iframe sem scripts (INV-004)', async () => {
    const action = productAction();
    const api = serve([action], {
      [STORE]: () => json(200, storePage({ snapshotId: action.snapshot!.id, reason: 'pre_write' })),
    });
    const { user } = setup();
    await screen.findByTestId('publications');
    expect(api.to(STORE)).toHaveLength(0);

    await user.click(screen.getByTestId(`before-toggle-${action.id}`));
    expect(screen.getByTestId(`before-toggle-${action.id}`)).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const frame = (await screen.findByTestId('page-preview')) as HTMLIFrameElement;
    expect(frame).toHaveAttribute('sandbox', '');
    expect(frame.getAttribute('srcdoc')).toContain('Página antiga da loja');
    expect(api.to(STORE)).toHaveLength(1);
    // Pede a foto EXATA desta ação, não a mais recente.
    expect(new URL(api.to(STORE)[0]!.url, 'http://jarvis.test').searchParams.get('snapshot')).toBe(
      action.snapshot!.id,
    );

    await user.click(screen.getByTestId(`before-toggle-${action.id}`));
    expect(screen.queryByTestId('page-preview')).toBeNull();
  });

  it('a loja não tinha descrição antes da escrita: diz isso', async () => {
    const action = productAction();
    serve([action], { [STORE]: () => json(200, storePage({ html: '' })) });
    const { user } = setup();
    await user.click(await screen.findByTestId(`before-toggle-${action.id}`));
    expect(await screen.findByTestId('before-empty')).toHaveTextContent(
      'não tinha descrição neste produto antes da escrita',
    );
  });

  it('a foto não existe mais: diz isso em vez de quebrar', async () => {
    const action = productAction();
    serve([action], { [STORE]: () => json(200, { page: null }) });
    const { user } = setup();
    await user.click(await screen.findByTestId(`before-toggle-${action.id}`));
    expect(await screen.findByText('Esta foto não está mais disponível.')).toBeInTheDocument();
  });
});

describe('reverter', () => {
  const rollback = (id: string) => `POST /api/actions/${id}/rollback`;
  const requested = (actionId: string, force = false) => ({
    proposalId: uid(),
    actionId,
    force,
  });

  it('pede a confirmação (o que será reposto e a biometria), cria o pedido e diz que o executor cumpre', async () => {
    const action = productAction({ canRevert: true });
    const api = serve([action], { [rollback(action.id)]: () => json(202, requested(action.id)) });
    const { user } = setup();

    await user.click(await screen.findByTestId(`revert-${action.id}`));
    const dialog = screen.getByTestId('revert-dialog');
    expect(dialog).toHaveAttribute('open');
    expect(dialog).toHaveAccessibleName('Reverter esta publicação?');
    expect(dialog).toHaveTextContent('preço, estoque, fotos, tags e tema ficam como estão');
    expect(dialog).toHaveTextContent('Vai pedir a sua biometria');
    expect(within(dialog).queryByTestId('revert-force-warning')).toBeNull();
    expect(api.to(rollback(action.id))).toHaveLength(0); // abrir o diálogo não pede nada

    await user.click(within(dialog).getByTestId('revert-confirm'));
    expect(await within(dialog).findByTestId('revert-done')).toHaveTextContent(
      'Pedido de reversão enviado',
    );
    const posts = api.to(rollback(action.id));
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({ force: false });
    expect(posts[0]?.headers['x-jarvis']).toBe('1');
    expect(posts[0]?.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('depois do pedido, a lista e as decisões são relidas (o andamento aparece lá)', async () => {
    const action = productAction({ canRevert: true });
    serve([action], { [rollback(action.id)]: () => json(202, requested(action.id)) });
    const { user, client } = setup();
    const spy = vi.spyOn(client, 'invalidateQueries');

    await user.click(await screen.findByTestId(`revert-${action.id}`));
    await user.click(within(screen.getByTestId('revert-dialog')).getByTestId('revert-confirm'));
    await screen.findByTestId('revert-done');

    const keys = spy.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey));
    expect(keys).toEqual(
      expect.arrayContaining(['["product","' + ID + '"]', '["approvals"]', '["ledger"]']),
    );
  });

  it('sem passkey recente: a Alfred pede, o aparelho confirma e o MESMO pedido (mesma chave) é repetido', async () => {
    const action = productAction({ canRevert: true });
    let attempts = 0;
    const api = serve([action], {
      [rollback(action.id)]: () => {
        attempts += 1;
        return attempts === 1
          ? problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.')
          : json(202, requested(action.id));
      },
      'POST /auth/reauth/options': () =>
        json(200, { challengeId: uid(), options: { challenge: 'abc' } }),
      'POST /auth/reauth/verify': () => json(200, { strongUntil: '2026-10-10T12:05:00.000Z' }),
    });
    vi.mocked(startAuthentication).mockResolvedValue({ id: 'cred' } as never);
    const { user } = setup();

    await user.click(await screen.findByTestId(`revert-${action.id}`));
    await user.click(within(screen.getByTestId('revert-dialog')).getByTestId('revert-confirm'));
    await screen.findByTestId('revert-done');

    const posts = api.to(rollback(action.id));
    expect(posts).toHaveLength(2);
    expect(posts[1]?.body).toEqual(posts[0]?.body);
    expect(posts[1]?.headers['idempotency-key']).toBe(posts[0]?.headers['idempotency-key']);
    expect(startAuthentication).toHaveBeenCalledTimes(1);
  });

  it('o dono cancela a biometria: nada é revertido e a mensagem diz isso', async () => {
    const action = productAction({ canRevert: true });
    const api = serve([action], {
      [rollback(action.id)]: () =>
        problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.'),
      'POST /auth/reauth/options': () =>
        json(200, { challengeId: uid(), options: { challenge: 'abc' } }),
    });
    vi.mocked(startAuthentication).mockRejectedValue(
      Object.assign(new Error('cancelado'), { name: 'NotAllowedError' }),
    );
    const { user } = setup();

    await user.click(await screen.findByTestId(`revert-${action.id}`));
    await user.click(within(screen.getByTestId('revert-dialog')).getByTestId('revert-confirm'));

    expect(await screen.findByTestId('revert-error')).toHaveTextContent(
      'cancelada ou demorou demais',
    );
    expect(api.to(rollback(action.id))).toHaveLength(1);
    expect(screen.queryByTestId('revert-done')).toBeNull();
  });

  it('a Alfred recusa (há uma ação mais nova): a mensagem dela aparece no diálogo, que continua aberto', async () => {
    const action = productAction({ canRevert: true });
    serve([action], {
      [rollback(action.id)]: () =>
        problem(409, 'action.not_latest', 'Há uma ação mais nova neste produto.'),
    });
    const { user } = setup();

    await user.click(await screen.findByTestId(`revert-${action.id}`));
    const dialog = screen.getByTestId('revert-dialog');
    await user.click(within(dialog).getByTestId('revert-confirm'));

    expect(await within(dialog).findByTestId('revert-error')).toHaveTextContent(
      'Há uma ação mais nova neste produto.',
    );
    expect(dialog).toHaveAttribute('open');
    expect(within(dialog).getByTestId('revert-confirm')).not.toBeDisabled(); // dá para tentar de novo
  });

  it('Cancelar fecha o diálogo sem pedir nada', async () => {
    const action = productAction({ canRevert: true });
    const api = serve([action]);
    const { user } = setup();

    await user.click(await screen.findByTestId(`revert-${action.id}`));
    await user.click(
      within(screen.getByTestId('revert-dialog')).getByRole('button', { name: 'Cancelar' }),
    );
    await waitFor(() => expect(screen.queryByTestId('revert-dialog')).toBeNull());
    expect(api.to(rollback(action.id))).toHaveLength(0);
  });

  it('com os dados possivelmente atrasados (sem tempo real), reverter fica desativado', async () => {
    const action = productAction({ canRevert: true });
    serve([action]);
    setup();
    const button = await screen.findByTestId(`revert-${action.id}`);
    expect(button).toBeEnabled();

    useJarvisStore.setState({ connection: 'stale' });
    await waitFor(() => expect(button).toBeDisabled());
    expect(
      screen.getByText(/Sem a conexão em tempo real, reverter fica desativado/),
    ).toBeInTheDocument();
  });
});

describe('a página foi editada na loja depois da publicação (INV-006)', () => {
  const rollback = (id: string) => `POST /api/actions/${id}/rollback`;

  /** A publicação ainda se reverte, e a última tentativa de reverter parou por deriva. */
  function drifted() {
    const original = productAction({
      canRevert: true,
      startedAt: '2026-10-10T12:00:00.000Z',
    });
    const attempt = productAction({
      kind: 'revert_page',
      status: 'failed',
      failureCode: 'drift',
      error: 'A página foi editada na loja depois da publicação. A reversão parou.',
      approvalCode: null,
      revertsActionId: original.id,
      startedAt: '2026-10-10T13:00:00.000Z',
      cannotRevertReason: 'is_revert',
    });
    return { original, attempt };
  }

  it('o aviso diz que a reversão parou para não apagar o trabalho do dono, e o botão vira "Reverter mesmo assim"', async () => {
    const { original, attempt } = drifted();
    serve([attempt, original]);
    setup();

    const warning = await screen.findByTestId(`drift-${original.id}`);
    expect(warning).toHaveAttribute('role', 'alert');
    expect(warning).toHaveTextContent('editada na loja depois desta publicação');
    expect(warning).toHaveTextContent('fica guardado no snapshot da reversão');
    expect(screen.getByTestId(`revert-${original.id}`)).toHaveTextContent('Reverter mesmo assim');
    // A tentativa que parou aparece com o motivo em texto.
    expect(screen.getByTestId(`publication-${attempt.id}`)).toHaveTextContent(
      'A página foi editada na loja depois da publicação',
    );
  });

  it('a segunda confirmação avisa que sobrescreve a edição e manda force=true', async () => {
    const { original, attempt } = drifted();
    const api = serve([attempt, original], {
      [rollback(original.id)]: () =>
        json(202, { proposalId: uid(), actionId: original.id, force: true }),
    });
    const { user } = setup();

    await user.click(await screen.findByTestId(`revert-${original.id}`));
    const dialog = screen.getByTestId('revert-dialog');
    expect(dialog).toHaveAccessibleName('Reverter mesmo assim?');
    expect(within(dialog).getByTestId('revert-force-warning')).toHaveTextContent(
      'Reverter agora sobrescreve essa edição',
    );
    await user.click(within(dialog).getByTestId('revert-confirm'));
    await screen.findByTestId('revert-done');
    expect(api.to(rollback(original.id))[0]?.body).toEqual({ force: true });
  });

  it('sem deriva, nunca manda force: a primeira tentativa é sempre a que protege', async () => {
    const original = productAction({ canRevert: true });
    const api = serve([original], {
      [rollback(original.id)]: () =>
        json(202, { proposalId: uid(), actionId: original.id, force: false }),
    });
    const { user } = setup();
    await user.click(await screen.findByTestId(`revert-${original.id}`));
    await user.click(within(screen.getByTestId('revert-dialog')).getByTestId('revert-confirm'));
    await screen.findByTestId('revert-done');
    expect(api.to(rollback(original.id))[0]?.body).toEqual({ force: false });
    expect(screen.queryByTestId(`drift-${original.id}`)).toBeNull();
  });

  it('uma tentativa que falhou por OUTRO motivo não vira o aviso de deriva', async () => {
    const { original, attempt } = drifted();
    serve([{ ...attempt, failureCode: 'snapshot_missing' }, original]);
    setup();
    await screen.findByTestId(`revert-${original.id}`);
    expect(screen.queryByTestId(`drift-${original.id}`)).toBeNull();
    expect(screen.getByTestId(`revert-${original.id}`)).toHaveTextContent(/^Reverter$/);
  });
});
