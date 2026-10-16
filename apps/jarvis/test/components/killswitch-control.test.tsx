// @vitest-environment jsdom
/**
 * KillSwitchControl (§12.4): subir é um toque com confirmação; descer pede a passkey, um motivo e parte do nível que o
 * dono viu. A Alfred decide; aqui se prova que a tela conduz a interação sem atalhos.
 *   INV-011  descer nunca parte de um nível que o dono não viu (expectedLevel) nem de dados atrasados;
 *   INV-015  subir é livre, descer exige a passkey.
 */
import { startAuthentication } from '@simplewebauthn/browser';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KillSwitchControl } from '@/components/hud/KillSwitchControl';
import type { Level } from '@/lib/killswitch';
import { useJarvisStore } from '@/lib/store';
import { json, mockApi, problem, renderWithQuery, resetStore } from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

// O jsdom ainda não implementa <dialog>.showModal()/close(): o mínimo que a tela usa.
beforeEach(() => {
  resetStore();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(startAuthentication).mockReset();
});

const dialog = () => screen.getByTestId('killswitch-dialog');
const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByTestId('killswitch-trigger'));
  expect(dialog()).toHaveAttribute('open');
};
const setup = (level: Level | undefined) => {
  const user = userEvent.setup();
  return { user, ...renderWithQuery(<KillSwitchControl level={level} />) };
};
const killswitchPost = (api: ReturnType<typeof mockApi>) => api.to('POST /api/killswitch');

describe('o botão', () => {
  it.each([
    [0, 'Parar'],
    [1, 'Kill switch · Sem escala'],
    [2, 'Kill switch · Anúncios pausados'],
    [3, 'Kill switch · Parado'],
  ] as const)('no nível %i diz "%s"', (level, label) => {
    mockApi({});
    setup(level);
    expect(screen.getByTestId('killswitch-trigger')).toHaveTextContent(label);
  });

  it('sem dados do Núcleo ainda, mostra "Parar" (parar é sempre possível)', () => {
    mockApi({});
    setup(undefined);
    expect(screen.getByTestId('killswitch-trigger')).toHaveTextContent('Parar');
  });

  it('só o nível acima de 0 pinta o botão de perigo', () => {
    mockApi({});
    const { rerender } = setup(0);
    expect(screen.getByTestId('killswitch-trigger').className).not.toMatch(/bg-attention/);
    rerender(<KillSwitchControl level={2} />);
    expect(screen.getByTestId('killswitch-trigger').className).toMatch(/bg-attention/);
  });
});

describe('subir (imediato, com confirmação)', () => {
  it('no nível 0 só oferece subir; o nível escolhido precisa ser armado e confirmado', async () => {
    mockApi({});
    const { user } = setup(0);
    await open(user);

    expect(screen.getByTestId('killswitch-current')).toHaveTextContent('Normal');
    expect(screen.getByTestId('killswitch-raise-1')).toBeInTheDocument();
    expect(screen.getByTestId('killswitch-raise-3')).toBeInTheDocument();
    expect(screen.queryByTestId('killswitch-lower-0')).toBeNull();
    expect(screen.queryByTestId('killswitch-confirm')).toBeNull(); // nada armado ainda

    await user.click(screen.getByTestId('killswitch-raise-2'));
    expect(screen.getByTestId('killswitch-raise-2')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('killswitch-confirm')).toBeEnabled();

    await user.click(screen.getByTestId('killswitch-raise-2')); // desarma
    expect(screen.queryByTestId('killswitch-confirm')).toBeNull();
  });

  it('confirmar envia nível, motivo e o nível visto (expectedLevel), com X-Jarvis e Idempotency-Key', async () => {
    const api = mockApi({
      'POST /api/killswitch': () => json(200, { from: 1, to: 3, changed: true }),
    });
    const { user, client } = setup(1);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await open(user);

    await user.clear(screen.getByTestId('killswitch-reason'));
    await user.type(screen.getByTestId('killswitch-reason'), '  gasto fora do normal  ');
    await user.click(screen.getByTestId('killswitch-raise-3'));
    await user.click(screen.getByTestId('killswitch-confirm'));

    await waitFor(() => expect(dialog()).not.toHaveAttribute('open'));
    const [call] = killswitchPost(api);
    expect(call?.body).toEqual({ level: 3, reason: 'gasto fora do normal', expectedLevel: 1 });
    expect(call?.headers['x-jarvis']).toBe('1');
    expect(call?.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ledger'] });
    expect(screen.getByRole('status')).toHaveTextContent('Kill switch agora em Parado.');
  });

  it('sem motivo (menos de 3 letras) o botão de confirmar fica desativado', async () => {
    mockApi({});
    const { user } = setup(0);
    await open(user);
    await user.click(screen.getByTestId('killswitch-raise-1'));
    await user.clear(screen.getByTestId('killswitch-reason'));
    await user.type(screen.getByTestId('killswitch-reason'), 'ab');
    expect(screen.getByTestId('killswitch-confirm')).toBeDisabled();
  });

  it('subir funciona mesmo com os dados atrasados: parar é sempre mais seguro', async () => {
    const api = mockApi({
      'POST /api/killswitch': () => json(200, { from: 0, to: 3, changed: true }),
    });
    useJarvisStore.setState({ connection: 'stale' });
    const { user } = setup(0);
    await open(user);
    await user.click(screen.getByTestId('killswitch-raise-3'));
    await user.click(screen.getByTestId('killswitch-confirm'));
    await waitFor(() => expect(killswitchPost(api)).toHaveLength(1));
  });

  it('erro da Alfred aparece no diálogo, que continua aberto', async () => {
    mockApi({
      'POST /api/killswitch': () => problem(500, 'internal', 'Ocorreu um erro. Informe o id.'),
    });
    const { user } = setup(0);
    await open(user);
    await user.click(screen.getByTestId('killswitch-raise-1'));
    await user.click(screen.getByTestId('killswitch-confirm'));

    expect(await screen.findByTestId('killswitch-error')).toHaveTextContent('Ocorreu um erro');
    expect(dialog()).toHaveAttribute('open');
  });
});

describe('baixar (passkey, motivo e o nível visto)', () => {
  it('no nível 3 oferece descer (2, 1, 0) e subir nada; "voltar ao normal" diz o que faz', async () => {
    mockApi({});
    const { user } = setup(3);
    await open(user);

    expect(screen.queryByTestId('killswitch-raise-1')).toBeNull();
    expect(screen.getByTestId('killswitch-lower-0')).toHaveTextContent('Voltar ao normal');
    expect(screen.getByTestId('killswitch-lower-1')).toHaveTextContent(
      'Baixar para 1 · Sem escala',
    );
    expect(screen.getByTestId('killswitch-lower-2')).toHaveTextContent(
      'Baixar para 2 · Anúncios pausados',
    );
  });

  it('o motivo padrão de "subir" não serve para descer: é preciso dizer por que é seguro voltar', async () => {
    mockApi({});
    const { user } = setup(2);
    await open(user);

    expect(screen.getByTestId('killswitch-lower-0')).toBeDisabled(); // motivo ainda é o padrão
    await user.clear(screen.getByTestId('killswitch-reason'));
    await user.type(screen.getByTestId('killswitch-reason'), 'causa corrigida');
    expect(screen.getByTestId('killswitch-lower-0')).toBeEnabled();
  });

  it('sem passkey recente: a Alfred pede, o aparelho confirma e a MESMA ação (mesma chave) é repetida', async () => {
    let attempts = 0;
    const api = mockApi({
      'POST /api/killswitch': () => {
        attempts += 1;
        return attempts === 1
          ? problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.')
          : json(200, { from: 3, to: 0, changed: true });
      },
      'POST /auth/reauth/options': () =>
        json(200, {
          challengeId: '0197a5c0-0000-7000-8000-0000000000aa',
          options: { challenge: 'abc' },
        }),
      'POST /auth/reauth/verify': () => json(200, { strongUntil: '2026-10-10T12:05:00.000Z' }),
    });
    vi.mocked(startAuthentication).mockResolvedValue({ id: 'cred' } as never);
    const { user } = setup(3);
    await open(user);
    await user.clear(screen.getByTestId('killswitch-reason'));
    await user.type(screen.getByTestId('killswitch-reason'), 'causa corrigida: token rotacionado');
    await user.click(screen.getByTestId('killswitch-lower-0'));

    await waitFor(() => expect(dialog()).not.toHaveAttribute('open'));
    const posts = killswitchPost(api);
    expect(posts).toHaveLength(2);
    expect(posts[0]?.body).toEqual({
      level: 0,
      reason: 'causa corrigida: token rotacionado',
      expectedLevel: 3,
    });
    expect(posts[1]?.body).toEqual(posts[0]?.body);
    expect(posts[1]?.headers['idempotency-key']).toBe(posts[0]?.headers['idempotency-key']);
    expect(api.to('POST /auth/reauth/verify')).toHaveLength(1);
    expect(startAuthentication).toHaveBeenCalledTimes(1);
  });

  it('o aparelho recusa a biometria: nada é enviado de novo, o diálogo explica e o nível não muda', async () => {
    const api = mockApi({
      'POST /api/killswitch': () =>
        problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.'),
      'POST /auth/reauth/options': () =>
        json(200, {
          challengeId: '0197a5c0-0000-7000-8000-0000000000aa',
          options: { challenge: 'abc' },
        }),
    });
    vi.mocked(startAuthentication).mockRejectedValue(
      Object.assign(new Error('cancelado'), { name: 'NotAllowedError' }),
    );
    const { user } = setup(3);
    await open(user);
    await user.clear(screen.getByTestId('killswitch-reason'));
    await user.type(screen.getByTestId('killswitch-reason'), 'causa corrigida');
    await user.click(screen.getByTestId('killswitch-lower-0'));

    expect(await screen.findByTestId('killswitch-error')).toHaveTextContent(
      'A confirmação foi cancelada ou demorou demais',
    );
    expect(killswitchPost(api)).toHaveLength(1); // não repetiu
    expect(api.to('POST /auth/reauth/verify')).toHaveLength(0);
    expect(dialog()).toHaveAttribute('open');
  });

  it('com a conexão em tempo real caída os botões de descer ficam desativados, com o porquê', async () => {
    const api = mockApi({});
    useJarvisStore.setState({ connection: 'stale' });
    const { user } = setup(3);
    await open(user);
    await user.clear(screen.getByTestId('killswitch-reason'));
    await user.type(screen.getByTestId('killswitch-reason'), 'causa corrigida');

    expect(screen.getByTestId('killswitch-lower-0')).toBeDisabled();
    expect(screen.getByTestId('killswitch-lower-1')).toBeDisabled();
    expect(screen.getByTestId('killswitch-stale-note')).toHaveTextContent('desatualizado');
    expect(api.calls).toHaveLength(0);
  });

  it('só "reconectando" (menos de 30 s) ainda deixa descer: o aviso é para dados realmente velhos', async () => {
    mockApi({});
    useJarvisStore.setState({ connection: 'reconnecting' });
    const { user } = setup(3);
    await open(user);
    await user.clear(screen.getByTestId('killswitch-reason'));
    await user.type(screen.getByTestId('killswitch-reason'), 'causa corrigida');
    expect(screen.getByTestId('killswitch-lower-0')).toBeEnabled();
    expect(screen.queryByTestId('killswitch-stale-note')).toBeNull();
  });

  it('o nível mudou por baixo da tela (409): relê o Núcleo, avisa e não esconde o aviso ao trocar de painel', async () => {
    mockApi({
      'POST /api/killswitch': () =>
        problem(
          409,
          'killswitch.level_changed',
          'O nível do kill switch mudou enquanto você decidia. Confira o nível atual e decida de novo.',
        ),
    });
    const { user, client, rerender } = setup(1);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await open(user);
    await user.clear(screen.getByTestId('killswitch-reason'));
    await user.type(screen.getByTestId('killswitch-reason'), 'vi e liberei');
    await user.click(screen.getByTestId('killswitch-lower-0'));

    expect(await screen.findByTestId('killswitch-notice')).toHaveTextContent('mudou');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] });

    // A leitura nova chega: o nível agora é 3. O painel recomeça, mas o aviso continua visível.
    rerender(<KillSwitchControl level={3} />);
    expect(screen.getByTestId('killswitch-current')).toHaveTextContent('Parado');
    expect(screen.getByTestId('killswitch-notice')).toBeInTheDocument();

    // Fechar e abrir de novo limpa o aviso.
    await user.click(screen.getByTestId('killswitch-close'));
    await user.click(screen.getByTestId('killswitch-trigger'));
    expect(screen.queryByTestId('killswitch-notice')).toBeNull();
  });
});

describe('diálogo', () => {
  it('abre limpo a cada vez: o motivo volta ao padrão e nada fica armado', async () => {
    mockApi({});
    const { user } = setup(0);
    await open(user);
    await user.click(screen.getByTestId('killswitch-raise-2'));
    await user.clear(screen.getByTestId('killswitch-reason'));
    await user.type(screen.getByTestId('killswitch-reason'), 'rascunho');
    await user.click(screen.getByTestId('killswitch-close'));
    expect(dialog()).not.toHaveAttribute('open');

    await open(user);
    expect(screen.getByTestId('killswitch-reason')).toHaveValue('Acionado no Jarvis');
    expect(screen.queryByTestId('killswitch-confirm')).toBeNull();
  });
});

describe('pedido da paleta de comandos ("parar", "sem escala", "retomar")', () => {
  const ask = (level: 1 | 2 | 3 | null) =>
    act(() => useJarvisStore.getState().requestKillswitch(level));

  it('"parar": abre a confirmação já com o nível 3 ARMADO; nada é enviado até o dono confirmar', async () => {
    const api = mockApi({
      'POST /api/killswitch': () => json(200, { from: 0, to: 3, changed: true }),
    });
    const { user } = setup(0);
    expect(dialog()).not.toHaveAttribute('open');

    ask(3);
    expect(dialog()).toHaveAttribute('open');
    expect(screen.getByTestId('killswitch-raise-3')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('killswitch-raise-1')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('killswitch-confirm')).toBeEnabled();
    expect(killswitchPost(api)).toHaveLength(0); // um pedido da paleta nunca sobe o nível sozinho
    expect(useJarvisStore.getState().killswitchRequest).toBeNull(); // o pedido foi consumido

    await user.click(screen.getByTestId('killswitch-confirm'));
    await waitFor(() => expect(dialog()).not.toHaveAttribute('open'));
    expect(killswitchPost(api)[0]?.body).toEqual({
      level: 3,
      reason: 'Acionado no Jarvis',
      expectedLevel: 0,
    });
  });

  it('"sem escala" e "pausar anuncios" armam o nível 1 e o 2', () => {
    mockApi({});
    setup(0);
    ask(1);
    expect(screen.getByTestId('killswitch-raise-1')).toHaveAttribute('aria-pressed', 'true');
    act(() => (dialog() as HTMLDialogElement).close());
    ask(2);
    expect(screen.getByTestId('killswitch-raise-2')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('killswitch-raise-1')).toHaveAttribute('aria-pressed', 'false');
  });

  it('"retomar": só abre, sem armar nada (baixar continua pedindo a passkey e um motivo)', () => {
    mockApi({});
    setup(2);
    ask(null);
    expect(dialog()).toHaveAttribute('open');
    expect(screen.queryByTestId('killswitch-confirm')).toBeNull();
    expect(screen.getByTestId('killswitch-lower-0')).toBeDisabled(); // ainda sem um motivo seu
  });

  it('pedir um nível que não está acima do atual não arma nada e explica', () => {
    mockApi({});
    setup(2);
    ask(1);
    expect(dialog()).toHaveAttribute('open');
    expect(screen.queryByTestId('killswitch-confirm')).toBeNull();
    expect(screen.getByTestId('killswitch-requested-note')).toHaveTextContent(
      'já está em "Anúncios pausados"',
    );
  });

  it('pedir duas vezes seguidas abre as duas vezes (cada pedido é um evento)', () => {
    mockApi({});
    setup(0);
    ask(3);
    act(() => (dialog() as HTMLDialogElement).close());
    expect(dialog()).not.toHaveAttribute('open');
    ask(3);
    expect(dialog()).toHaveAttribute('open');
    expect(screen.getByTestId('killswitch-raise-3')).toHaveAttribute('aria-pressed', 'true');
  });

  it('abrir pelo botão depois de um pedido da paleta volta ao painel sem nível armado', async () => {
    mockApi({});
    const { user } = setup(0);
    ask(3);
    act(() => (dialog() as HTMLDialogElement).close());
    await user.click(screen.getByTestId('killswitch-trigger'));
    expect(screen.getByTestId('killswitch-raise-3')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('killswitch-confirm')).toBeNull();
  });
});
