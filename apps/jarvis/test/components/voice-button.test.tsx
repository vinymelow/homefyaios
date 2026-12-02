// @vitest-environment jsdom
/**
 * Botão e painel de voz (§12.4; ADR-040; INV-011, INV-013, INV-026). A tela conduz; o servidor decide:
 *   INV-011  sem a chave da Ultravox ou sem o teto diário NÃO há conversa: o painel explica o que falta em vez de esconder o botão,
 *            e nenhum valor de teto vem pronto (o dono escolhe); o teto pede a passkey;
 *   INV-013  a voz simulada diz que é simulada, e o transporte falso é o único que o `joinUrl` `fake:` aciona;
 *   INV-026  o microfone abre com a conversa (mãos livres, ADR-066) ou só enquanto o dono segura o botão, se ele escolheu; só a fala FINAL do dono é relatada ao
 *            servidor; o cartão que o modelo mostra é só leitura (decidir é a frase do dono, nunca um clique aqui).
 */
import type { OverviewResponse } from '@homefy/contracts';
import { startAuthentication } from '@simplewebauthn/browser';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceButton } from '@/components/voice/VoiceButton';
import { VOICE_CALL_STORAGE_KEY } from '@/lib/voice/controller';
import { MIC_MODE_STORAGE_KEY } from '@/lib/voice/mic-mode';
import { VoiceProvider } from '@/lib/voice/provider';
import {
  approvalCard,
  json,
  mockApi,
  overview,
  problem,
  renderWithQuery,
  resetStore,
} from './support';

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

const CALL = '0197a5c0-0000-7000-8000-0000000000c1';
const SESSION = {
  callId: CALL,
  joinUrl: `fake:${CALL}`,
  expiresAt: '2026-10-10T12:10:00.000Z',
  mode: 'fake',
};
const END = {
  callId: CALL,
  seconds: 42,
  costUsdMicros: 70_000,
  endedBy: 'client',
  alreadyEnded: false,
};

type VoiceChannel = OverviewResponse['channels']['voice'];
const voiceOverview = (voice: Partial<VoiceChannel>): OverviewResponse => {
  const base = overview();
  return { ...base, channels: { ...base.channels, voice: { ...base.channels.voice, ...voice } } };
};
const READY: Partial<VoiceChannel> = {
  state: 'ready',
  mode: 'fake',
  capMinutes: 30,
  usedSeconds: 600,
  remainingSeconds: 1200,
};

// O jsdom ainda não implementa <dialog>.showModal()/close(): o mínimo que a tela usa.
beforeEach(() => {
  resetStore();
  sessionStorage.clear();
  localStorage.clear();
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
  vi.restoreAllMocks();
  globalThis.__homefyVoiceFake = undefined;
});

const SHA = 'a'.repeat(64);
const ATTACHED = {
  id: '0197a5c0-0000-7000-8000-0000000000a1',
  kind: 'image',
  mime: 'image/png',
  bytes: 1234,
  sha256: SHA,
  createdAt: '2026-10-10T12:00:00.000Z',
  callId: CALL,
};
const ATTACH_LIMITS = {
  imageBytes: 10 * 1024 * 1024,
  videoBytes: 64 * 1024 * 1024,
  totalBytes: 2 * 1024 * 1024 * 1024,
  usedBytes: 0,
};

const voiceRoutes = (channel: OverviewResponse, extra: Parameters<typeof mockApi>[0] = {}) =>
  mockApi({
    'GET /api/overview': () => json(200, channel),
    'GET /api/attachments': () => json(200, { items: [], limits: ATTACH_LIMITS }),
    [`POST /api/voice/session/${CALL}/typed`]: () => json(200, { untrusted: false }),
    [`POST /api/voice/session`]: () => json(200, SESSION),
    [`POST /api/voice/session/${CALL}/end`]: () => json(200, END),
    [`POST /api/voice/session/${CALL}/heard`]: () => json(200, { matched: true }),
    ...extra,
  });

async function open(channel: OverviewResponse, extra: Parameters<typeof mockApi>[0] = {}) {
  const api = voiceRoutes(channel, extra);
  const user = userEvent.setup();
  const view = renderWithQuery(
    <VoiceProvider>
      <VoiceButton />
    </VoiceProvider>,
  );
  await user.click(await screen.findByTestId('voice-trigger'));
  expect(screen.getByTestId('voice-dialog')).toHaveAttribute('open');
  // O painel desce na primeira abertura (INV-023): espera o "Carregando…" sumir.
  await waitFor(() =>
    expect(within(screen.getByTestId('voice-dialog')).queryByText('Carregando…')).toBeNull(),
  );
  return { api, user, ...view };
}

const fake = () => {
  const control = globalThis.__homefyVoiceFake;
  if (!control) throw new Error('o transporte falso não está conectado');
  return control;
};

describe('o botão na faixa de status', () => {
  it('só aparece quando o Núcleo já disse o estado da voz (nada inventado antes disso)', async () => {
    voiceRoutes(voiceOverview(READY));
    renderWithQuery(
      <VoiceProvider>
        <VoiceButton />
      </VoiceProvider>,
    );
    expect(screen.queryByTestId('voice-trigger')).toBeNull();
    expect(await screen.findByTestId('voice-trigger')).toHaveTextContent('Voz');
    expect(screen.getByTestId('voice-trigger')).toHaveAttribute('data-phase', 'idle');
  });

  it('com a Alfred fora do ar, o botão não aparece', async () => {
    mockApi({ 'GET /api/overview': () => problem(500, 'internal', 'erro') });
    renderWithQuery(<VoiceButton />);
    await waitFor(() => expect(screen.queryByTestId('voice-trigger')).toBeNull());
  });
});

describe('o que falta para falar (INV-011)', () => {
  it('sem a chave da Ultravox: explica, e não oferece começar', async () => {
    await open(voiceOverview({ state: 'off', mode: null }));
    expect(screen.getByTestId('voice-off')).toHaveTextContent('falta a chave da Ultravox');
    expect(screen.queryByTestId('voice-start')).toBeNull();
    expect(screen.queryByTestId('voice-cap-form')).toBeNull();
  });

  it('sem teto: pede o teto (sem valor pronto) e não oferece começar', async () => {
    await open(voiceOverview({ state: 'needs_cap' }));
    expect(screen.getByTestId('voice-needs-cap')).toHaveTextContent('Sem teto, não há voz');
    expect(screen.getByTestId('voice-cap-input')).toHaveValue('');
    expect(screen.getByTestId('voice-cap-save')).toBeDisabled();
    expect(screen.queryByTestId('voice-start')).toBeNull();
  });

  it('o campo do teto recusa o que o servidor recusaria, antes de ir à rede', async () => {
    const { user, api } = await open(voiceOverview({ state: 'needs_cap' }));
    const input = screen.getByTestId('voice-cap-input');

    for (const bad of ['abc', '2,5', '601', '-1']) {
      await user.clear(input);
      await user.type(input, bad);
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByTestId('voice-cap-save')).toBeDisabled();
    }
    await user.clear(input);
    await user.type(input, '30');
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByTestId('voice-cap-save')).toBeEnabled();
    expect(api.to('PUT /api/limits/voice.daily_minutes_cap')).toHaveLength(0);
  });

  it('definir o teto envia o valor, relê o Núcleo e confirma; a conversa passa a ser oferecida', async () => {
    let defined = false;
    const { user, api, client } = await open(voiceOverview({ state: 'needs_cap' }), {
      'GET /api/overview': () => json(200, voiceOverview(defined ? READY : { state: 'needs_cap' })),
      'PUT /api/limits/voice.daily_minutes_cap': () => {
        defined = true;
        return json(200, {
          key: 'voice.daily_minutes_cap',
          value: 30,
          previous: null,
          changed: true,
          updatedAt: '2026-10-10T12:00:00.000Z',
        });
      },
    });
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    await user.type(screen.getByTestId('voice-cap-input'), '30');
    await user.click(screen.getByTestId('voice-cap-save'));

    expect(await screen.findByTestId('voice-start')).toBeInTheDocument();
    const [put] = api.to('PUT /api/limits/voice.daily_minutes_cap');
    expect(put?.body).toEqual({ value: 30 });
    expect(put?.headers['x-jarvis']).toBe('1');
    expect(put?.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] });
    expect(screen.queryByTestId('voice-needs-cap')).toBeNull();
  });

  it('mexer num teto pede a passkey: confirma com o aparelho e repete o MESMO pedido, uma vez', async () => {
    let attempts = 0;
    const { user, api } = await open(voiceOverview({ state: 'needs_cap' }), {
      'PUT /api/limits/voice.daily_minutes_cap': () => {
        attempts += 1;
        return attempts === 1
          ? problem(403, 'auth.recent_passkey_required', 'Confirme com a sua passkey.')
          : json(200, {
              key: 'voice.daily_minutes_cap',
              value: 45,
              previous: null,
              changed: true,
              updatedAt: '2026-10-10T12:00:00.000Z',
            });
      },
      'POST /auth/reauth/options': () =>
        json(200, {
          challengeId: '0197a5c0-0000-7000-8000-0000000000aa',
          options: { challenge: 'abc' },
        }),
      'POST /auth/reauth/verify': () => json(200, { strongUntil: '2026-10-10T12:05:00.000Z' }),
    });
    vi.mocked(startAuthentication).mockResolvedValue({ id: 'cred' } as never);

    await user.type(screen.getByTestId('voice-cap-input'), '45');
    await user.click(screen.getByTestId('voice-cap-save'));

    expect(await screen.findByTestId('voice-cap-saved')).toHaveTextContent(
      'Teto de 45 min por dia definido.',
    );
    const puts = api.to('PUT /api/limits/voice.daily_minutes_cap');
    expect(puts).toHaveLength(2);
    expect(puts[1]?.body).toEqual(puts[0]?.body);
    expect(puts[1]?.headers['idempotency-key']).toBe(puts[0]?.headers['idempotency-key']);
    expect(startAuthentication).toHaveBeenCalledTimes(1);
  });

  it('a passkey recusada: o teto NÃO é definido e o dono lê o motivo', async () => {
    const { user, api } = await open(voiceOverview({ state: 'needs_cap' }), {
      'PUT /api/limits/voice.daily_minutes_cap': () =>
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
    await user.type(screen.getByTestId('voice-cap-input'), '30');
    await user.click(screen.getByTestId('voice-cap-save'));

    expect(await screen.findByTestId('voice-cap-error')).toHaveTextContent('cancelada');
    expect(api.to('PUT /api/limits/voice.daily_minutes_cap')).toHaveLength(1);
    expect(screen.queryByTestId('voice-start')).toBeNull();
  });

  it('o servidor recusa a faixa: o motivo dele aparece', async () => {
    const { user } = await open(voiceOverview({ state: 'needs_cap' }), {
      'PUT /api/limits/voice.daily_minutes_cap': () =>
        problem(
          400,
          'limit.out_of_range',
          'Teto diário de voz: informe um número inteiro de 0 a 600.',
        ),
    });
    await user.type(screen.getByTestId('voice-cap-input'), '30');
    await user.click(screen.getByTestId('voice-cap-save'));
    expect(await screen.findByTestId('voice-cap-error')).toHaveTextContent('de 0 a 600');
  });

  it('com o teto definido, o dono ainda o muda (e zera) sem sair do painel, atrás de "Mudar o teto diário"', async () => {
    let cap = 30;
    const { user, api } = await open(voiceOverview(READY), {
      'GET /api/overview': () =>
        json(
          200,
          voiceOverview(
            cap === 0
              ? { ...READY, state: 'cap_reached', capMinutes: 0, remainingSeconds: 0 }
              : READY,
          ),
        ),
      'PUT /api/limits/voice.daily_minutes_cap': () => {
        cap = 0;
        return json(200, {
          key: 'voice.daily_minutes_cap',
          value: 0,
          previous: 30,
          changed: true,
          updatedAt: '2026-10-10T12:00:00.000Z',
        });
      },
    });
    const change = screen.getByTestId('voice-cap-change');
    expect(change).not.toHaveAttribute('open');
    expect(screen.getByTestId('voice-start')).toBeInTheDocument();
    await user.click(screen.getByText('Mudar o teto diário'));
    expect(change).toHaveAttribute('open');
    expect(screen.getByTestId('voice-cap-form')).toHaveTextContent('(hoje: 30)');

    await user.type(screen.getByTestId('voice-cap-input'), '0');
    await user.click(screen.getByTestId('voice-cap-save'));
    const [put] = api.to('PUT /api/limits/voice.daily_minutes_cap');
    expect(put?.body).toEqual({ value: 0 });
    // Zerado, o Núcleo é relido: o painel diz que o teto acabou e some com "Começar conversa".
    expect(await screen.findByTestId('voice-cap-reached')).toHaveTextContent(
      'O teto de hoje (0 min)',
    );
    expect(screen.queryByTestId('voice-start')).toBeNull();
    expect(screen.queryByTestId('voice-cap-change')).toBeNull();
  });

  it('dia gasto: diz que a voz volta amanhã, mostra o teto de hoje e deixa subir; não oferece começar', async () => {
    await open(
      voiceOverview({
        state: 'cap_reached',
        capMinutes: 30,
        usedSeconds: 1800,
        remainingSeconds: 0,
      }),
    );
    expect(screen.getByTestId('voice-cap-reached')).toHaveTextContent('O teto de hoje (30 min)');
    expect(screen.getByTestId('voice-cap-form')).toHaveTextContent('(hoje: 30)');
    expect(screen.queryByTestId('voice-start')).toBeNull();
  });
});

/** Os testes de "segurar para falar" (ADR-040) rodam com a escolha do dono por esse modo; o padrão (mãos livres) tem o seu bloco abaixo. */
const holdToTalk = (): void => localStorage.setItem(MIC_MODE_STORAGE_KEY, 'ptt');

describe('a conversa (segurar para falar, a escolha do dono)', () => {
  beforeEach(holdToTalk);

  it('pronta: mostra o que sobra do dia, avisa que é simulada e começa pelo servidor', async () => {
    const { user, api } = await open(voiceOverview(READY));
    expect(screen.getByTestId('voice-fake-badge')).toHaveTextContent('Voz simulada');
    expect(screen.getByTestId('voice-remaining')).toHaveTextContent('sobram 20 min de 30 min');

    await user.click(screen.getByTestId('voice-start'));
    expect(await screen.findByTestId('voice-active')).toBeInTheDocument();

    const [call] = api.to('POST /api/voice/session');
    expect(call?.body).toEqual({});
    expect(call?.headers['x-jarvis']).toBe('1');
    expect(call?.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() =>
      expect(screen.getByTestId('voice-status')).toHaveTextContent(
        'Pronto: segure o botão para falar',
      ),
    );
    expect(sessionStorage.getItem(VOICE_CALL_STORAGE_KEY)).toBe(CALL);
    expect(screen.getByTestId('voice-trigger')).toHaveAttribute('data-phase', 'active');
  });

  it('segurar o botão abre o microfone; soltar o fecha (com o teclado também)', async () => {
    const { user } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    const talk = await screen.findByTestId('voice-talk');
    await waitFor(() => expect(talk).toBeEnabled());
    expect(talk).toHaveAttribute('aria-pressed', 'false');
    expect(talk).toHaveTextContent('Segure para falar');

    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    fireEvent.pointerDown(talk);
    expect(talk).toHaveAttribute('aria-pressed', 'true');
    expect(talk).toHaveTextContent('Falando: solte para enviar');
    expect(fake().talking()).toBe(true);
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Ouvindo você');

    now.mockReturnValue(3000); // segurou 2 s: soltar fecha
    fireEvent.pointerUp(talk);
    expect(talk).toHaveAttribute('aria-pressed', 'false');
    expect(fake().talking()).toBe(false);

    // Teclado: Espaço seguro e solto.
    now.mockReturnValue(5000);
    fireEvent.keyDown(talk, { code: 'Space' });
    expect(fake().talking()).toBe(true);
    fireEvent.keyDown(talk, { code: 'Space', repeat: true }); // repetição da tecla não reinicia
    now.mockReturnValue(7000);
    fireEvent.keyUp(talk, { code: 'Space' });
    expect(fake().talking()).toBe(false);
  });

  it('um toque curto trava o microfone aberto; o toque seguinte o fecha', async () => {
    const { user } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    const talk = await screen.findByTestId('voice-talk');
    await waitFor(() => expect(talk).toBeEnabled());

    const now = vi.spyOn(performance, 'now');
    now.mockReturnValue(1000);
    fireEvent.pointerDown(talk);
    now.mockReturnValue(1100); // toque de 100 ms
    fireEvent.pointerUp(talk);
    expect(fake().talking()).toBe(true);
    expect(talk).toHaveTextContent('Microfone aberto: toque para fechar');

    fireEvent.blur(talk); // perder o foco NÃO fecha o que o dono travou de propósito
    expect(fake().talking()).toBe(true);

    now.mockReturnValue(2000);
    fireEvent.pointerDown(talk);
    now.mockReturnValue(2100);
    fireEvent.pointerUp(talk);
    expect(fake().talking()).toBe(false);
    expect(talk).toHaveTextContent('Segure para falar');
  });

  it('perder o foco ou cancelar o toque no meio da fala fecha o microfone (nunca fica aberto por acidente)', async () => {
    const { user } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    const talk = await screen.findByTestId('voice-talk');
    await waitFor(() => expect(talk).toBeEnabled());

    vi.spyOn(performance, 'now').mockReturnValue(1000);
    fireEvent.pointerDown(talk);
    expect(fake().talking()).toBe(true);
    fireEvent.blur(talk);
    expect(fake().talking()).toBe(false);

    fireEvent.pointerDown(talk);
    expect(fake().talking()).toBe(true);
    fireEvent.pointerCancel(talk);
    expect(fake().talking()).toBe(false);
  });

  it('as falas aparecem na conversa, e SÓ a fala final do dono é relatada ao servidor', async () => {
    const { user, api } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    await screen.findByTestId('voice-talk');
    await waitFor(() => expect(globalThis.__homefyVoiceFake).toBeDefined());

    expect(screen.getByTestId('voice-transcripts')).toHaveTextContent('Nada dito ainda.');
    act(() => fake().say('confirmo 214'));
    act(() => fake().agentSays('Cartão 214 aprovado.'));

    const lines = within(screen.getByTestId('voice-transcripts')).getAllByRole('listitem');
    expect(lines.map((li) => li.textContent)).toEqual([
      'Você: confirmo 214',
      'Jarvis: Cartão 214 aprovado.',
    ]);
    expect(screen.getByTestId('voice-transcripts')).toHaveAttribute('aria-live', 'polite');

    await waitFor(() => expect(api.to(`POST /api/voice/session/${CALL}/heard`)).toHaveLength(1));
    expect(api.to(`POST /api/voice/session/${CALL}/heard`)[0]?.body).toEqual({
      utterance: 'confirmo 214',
    });
  });

  it('o estado aparece em texto e no botão da faixa, mesmo com o painel fechado', async () => {
    const { user } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    await screen.findByTestId('voice-talk');
    await waitFor(() => expect(globalThis.__homefyVoiceFake).toBeDefined());

    act(() => fake().say('oi'));
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Pensando…');
    expect(screen.getByTestId('voice-trigger')).toHaveTextContent('Pensando…');
    act(() => fake().agentSays('Olá.'));

    await user.click(screen.getByRole('button', { name: 'Fechar' })); // fecha o painel: a conversa segue
    expect(screen.getByTestId('voice-dialog')).not.toHaveAttribute('open');
    expect(screen.getByTestId('voice-trigger')).toHaveAttribute('data-phase', 'active');
    expect(screen.getByTestId('voice-trigger')).toHaveTextContent(
      'Pronto: segure o botão para falar',
    );
  });

  it('o modelo mostra um cartão: resumo só para ler, com o caminho para o cartão inteiro; fechar o some', async () => {
    const card = approvalCard({ shortCode: 214 });
    const { user, api } = await open(voiceOverview(READY), {
      'GET /api/approvals/214': () => json(200, card),
    });
    await user.click(screen.getByTestId('voice-start'));
    await screen.findByTestId('voice-talk');
    await waitFor(() => expect(globalThis.__homefyVoiceFake).toBeDefined());

    await act(async () => {
      await expect(fake().callClientTool('show_card', { code: 214 })).resolves.toBe(
        'Cartão 214 na tela do dono.',
      );
    });
    const shown = await screen.findByTestId('voice-shown-card');
    expect(await within(shown).findByText(/Organizador de pia/)).toBeInTheDocument();
    expect(within(shown).getByRole('link', { name: 'Abrir o cartão inteiro' })).toHaveAttribute(
      'href',
      '/decisions/214',
    );
    // Só leitura: nenhum botão de decidir no resumo do modelo (decidir é a frase do dono).
    expect(within(shown).queryByRole('button', { name: /aprovar|rejeitar|adiar/i })).toBeNull();
    expect(api.to('GET /api/approvals/214')).toHaveLength(1);

    await user.click(within(shown).getByRole('button', { name: 'Fechar o cartão' }));
    expect(screen.queryByTestId('voice-shown-card')).toBeNull();
  });

  it('o cartão não abre: diz que não conseguiu, em vez de inventar um resumo', async () => {
    const { user } = await open(voiceOverview(READY), {
      'GET /api/approvals/999': () => problem(404, 'approvals.not_found', 'Cartão não encontrado.'),
    });
    await user.click(screen.getByTestId('voice-start'));
    await screen.findByTestId('voice-talk');
    await waitFor(() => expect(globalThis.__homefyVoiceFake).toBeDefined());
    await act(async () => {
      await fake().callClientTool('show_card', { code: 999 });
    });
    expect(await screen.findByText('Não consegui abrir este cartão agora.')).toBeInTheDocument();
  });

  it('encerrar fecha a chamada no servidor e volta a oferecer "Começar conversa"', async () => {
    const { user, api } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    await screen.findByTestId('voice-talk');
    await waitFor(() => expect(globalThis.__homefyVoiceFake).toBeDefined());

    await user.click(screen.getByTestId('voice-end'));
    await waitFor(() => expect(screen.getByTestId('voice-start')).toBeInTheDocument());
    expect(api.to(`POST /api/voice/session/${CALL}/end`)).toHaveLength(1);
    expect(sessionStorage.getItem(VOICE_CALL_STORAGE_KEY)).toBeNull();
    expect(globalThis.__homefyVoiceFake).toBeUndefined();
    expect(screen.queryByTestId('voice-error')).toBeNull();
    // Ao finalizar, o resumo da chamada: a duração e o custo ESTIMADO (END: 42 s, 70.000 micro-dólares).
    const summary = screen.getByTestId('voice-last-call');
    expect(summary).toHaveTextContent('Conversa finalizada.');
    expect(summary).toHaveTextContent('42 s');
    expect(screen.getByTestId('voice-last-cost')).toHaveTextContent('US$ 0,0700');
    expect(summary).toHaveTextContent('A fatura da Ultravox é a que vale.');
  });

  it('o servidor recusa começar (teto): o motivo escrito por ele aparece e nada fica aberto', async () => {
    const { user } = await open(voiceOverview(READY), {
      'POST /api/voice/session': () =>
        problem(409, 'voice.cap_reached', 'O teto de voz de hoje acabou. Volta amanhã.'),
    });
    await user.click(screen.getByTestId('voice-start'));
    expect(await screen.findByTestId('voice-error')).toHaveTextContent(
      'O teto de voz de hoje acabou',
    );
    expect(screen.getByTestId('voice-start')).toBeInTheDocument();
    expect(sessionStorage.getItem(VOICE_CALL_STORAGE_KEY)).toBeNull();
  });

  it('a conversa cai no meio: aparece o aviso e a chamada é fechada no servidor', async () => {
    const { user, api } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    await screen.findByTestId('voice-talk');
    await waitFor(() => expect(globalThis.__homefyVoiceFake).toBeDefined());

    act(() => fake().drop('a rede caiu'));
    expect(await screen.findByTestId('voice-error')).toHaveTextContent('A conversa caiu.');
    await waitFor(() => expect(api.to(`POST /api/voice/session/${CALL}/end`)).toHaveLength(1));
    expect(screen.getByTestId('voice-start')).toBeInTheDocument();
  });

  it('a Ultravox simulada nunca é confundida com a real: o aviso some só quando o modo é real', async () => {
    await open(voiceOverview({ ...READY, mode: 'real' }));
    expect(screen.queryByTestId('voice-fake-badge')).toBeNull();
    expect(screen.getByTestId('voice-start')).toBeInTheDocument();
  });
});

describe('a conversa de mãos livres (ADR-066, o padrão)', () => {
  it('começar abre o microfone sozinho: nada para segurar, e o botão só silencia', async () => {
    const { user } = await open(voiceOverview(READY));
    expect(screen.getByTestId('voice-mode-start')).toHaveTextContent('Prefiro segurar para falar');
    await user.click(screen.getByTestId('voice-start'));
    const mute = await screen.findByTestId('voice-mute');
    await waitFor(() => expect(mute).toBeEnabled());
    expect(screen.queryByTestId('voice-talk')).toBeNull();
    expect(fake().talking()).toBe(true);
    expect(mute).toHaveAttribute('aria-pressed', 'false');
    expect(mute).toHaveTextContent('Microfone aberto: toque para silenciar');
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Ouvindo você');
    expect(screen.getByTestId('voice-end')).toHaveTextContent('Finalizar conversa');
  });

  it('silenciar fecha o microfone sem encerrar a conversa; tocar de novo reabre', async () => {
    const { user, api } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    const mute = await screen.findByTestId('voice-mute');
    await waitFor(() => expect(mute).toBeEnabled());

    await user.click(mute);
    expect(fake().talking()).toBe(false);
    expect(mute).toHaveAttribute('aria-pressed', 'true');
    expect(mute).toHaveTextContent('Silenciado: toque para falar');
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Microfone silenciado');
    expect(api.to(`POST /api/voice/session/${CALL}/end`)).toHaveLength(0);

    await user.click(mute);
    expect(fake().talking()).toBe(true);
    expect(screen.getByTestId('voice-status')).toHaveTextContent('Ouvindo você');
  });

  it('dá para trocar para segurar para falar no meio da conversa, e a escolha fica neste aparelho', async () => {
    const { user } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    const mute = await screen.findByTestId('voice-mute');
    await waitFor(() => expect(mute).toBeEnabled());

    await user.click(screen.getByTestId('voice-mode-switch'));
    expect(await screen.findByTestId('voice-talk')).toBeInTheDocument();
    expect(screen.queryByTestId('voice-mute')).toBeNull();
    expect(fake().talking()).toBe(false);
    expect(localStorage.getItem(MIC_MODE_STORAGE_KEY)).toBe('ptt');

    await user.click(screen.getByTestId('voice-mode-switch'));
    expect(await screen.findByTestId('voice-mute')).toBeInTheDocument();
    expect(fake().talking()).toBe(true);
    expect(localStorage.getItem(MIC_MODE_STORAGE_KEY)).toBe('free');
  });

  it('finalizar mostra a duração e o custo; começar outra conversa apaga o resumo', async () => {
    const { user, api } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    await screen.findByTestId('voice-mute');
    await user.click(screen.getByTestId('voice-end'));
    await waitFor(() => expect(screen.getByTestId('voice-start')).toBeInTheDocument());
    expect(api.to(`POST /api/voice/session/${CALL}/end`)).toHaveLength(1);
    expect(screen.getByTestId('voice-last-call')).toHaveTextContent('Custo estimado: US$ 0,0700');

    await user.click(screen.getByTestId('voice-start'));
    await screen.findByTestId('voice-mute');
    expect(screen.queryByTestId('voice-last-call')).toBeNull();
    await user.click(screen.getByTestId('voice-end'));
  });

  it('quem prefere segurar para falar escolhe antes de começar, e o corpo da chamada continua vazio', async () => {
    const { user, api } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-mode-start'));
    expect(screen.getByTestId('voice-mode-start')).toHaveTextContent('Voltar para mãos livres');
    expect(localStorage.getItem(MIC_MODE_STORAGE_KEY)).toBe('ptt');
    await user.click(screen.getByTestId('voice-start'));
    const talk = await screen.findByTestId('voice-talk');
    await waitFor(() => expect(talk).toBeEnabled());
    expect(fake().talking()).toBe(false);
    expect(api.to('POST /api/voice/session')[0]?.body).toEqual({});
  });
});

describe('a caixa de texto e os anexos (ADR-067)', () => {
  const png = () => new File([new Uint8Array(1234)], 'foto.png', { type: 'image/png' });
  const startCall = async (extra: Parameters<typeof mockApi>[0] = {}) => {
    const opened = await open(voiceOverview(READY), extra);
    await opened.user.click(screen.getByTestId('voice-start'));
    const mute = await screen.findByTestId('voice-mute');
    await waitFor(() => expect(mute).toBeEnabled());
    return opened;
  };

  it('sem conversa a caixa de texto espera (disabled), mas o anexo já pode ser enviado', async () => {
    const { user, api } = await open(voiceOverview(READY), {
      'POST /api/attachments': () =>
        json(201, { attachment: { ...ATTACHED, callId: null }, duplicate: false }),
    });
    const box = screen.getByTestId('voice-text');
    expect(box).toBeDisabled();
    expect(box).toHaveAttribute('placeholder', 'Comece a conversa para enviar texto');
    expect(screen.getByTestId('voice-send')).toBeDisabled();
    expect(screen.getByTestId('voice-attach')).toBeEnabled();

    await user.upload(screen.getByTestId('voice-attach-input'), png());
    await waitFor(() => expect(screen.getByTestId('voice-uploads')).toHaveTextContent('Enviado.'));
    const [call] = api.to('POST /api/attachments');
    expect(call?.url).toBe('/api/attachments');
    expect(call?.headers['content-type']).toBe('image/png');
    expect(call?.headers['x-jarvis']).toBe('1');
  });

  it('digitar e enviar: o servidor declara o texto antes, a chamada o recebe, e a conversa o mostra como texto', async () => {
    const { user, api } = await startCall();
    const box = screen.getByTestId('voice-text');
    expect(box).toBeEnabled();
    await user.type(box, 'manda esse produto https://fornecedor.example/p/1');
    await user.click(screen.getByTestId('voice-send'));

    await waitFor(() =>
      expect(fake().sentTexts()).toEqual(['manda esse produto https://fornecedor.example/p/1']),
    );
    expect(api.to(`POST /api/voice/session/${CALL}/typed`)[0]?.body).toEqual({
      text: 'manda esse produto https://fornecedor.example/p/1',
    });
    expect(box).toHaveValue('');
    const line = within(screen.getByTestId('voice-transcripts')).getByText(/manda esse produto/);
    expect(line.closest('li')).toHaveTextContent('Você (texto):');
  });

  it('Enter envia; Shift+Enter quebra a linha; texto vazio não envia', async () => {
    const { user } = await startCall();
    const box = screen.getByTestId('voice-text');
    await user.type(box, 'primeira{Shift>}{Enter}{/Shift}segunda');
    expect(fake().sentTexts()).toEqual([]);
    expect(box).toHaveValue('primeira\nsegunda');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(fake().sentTexts()).toEqual(['primeira\nsegunda']));
    await user.keyboard('{Enter}');
    expect(fake().sentTexts()).toHaveLength(1);
  });

  it('texto colado de fora: o aviso diz que o Jarvis só lê; a próxima mensagem curta o tira', async () => {
    let untrusted = true;
    const { user } = await startCall({
      [`POST /api/voice/session/${CALL}/typed`]: () => json(200, { untrusted }),
    });
    await user.type(screen.getByTestId('voice-text'), 'review colado');
    await user.click(screen.getByTestId('voice-send'));
    expect(await screen.findByTestId('voice-typed-untrusted')).toHaveTextContent('o Jarvis só lê');
    untrusted = false;
    await user.type(screen.getByTestId('voice-text'), 'ok');
    await user.click(screen.getByTestId('voice-send'));
    await waitFor(() => expect(screen.queryByTestId('voice-typed-untrusted')).toBeNull());
  });

  it('o servidor recusa o texto: a frase dele aparece e o texto continua na caixa', async () => {
    const { user } = await startCall({
      [`POST /api/voice/session/${CALL}/typed`]: () =>
        problem(404, 'voice.call_not_found', 'Essa conversa por voz não está aberta.'),
    });
    await user.type(screen.getByTestId('voice-text'), 'oi');
    await user.click(screen.getByTestId('voice-send'));
    expect(await screen.findByTestId('voice-text-error')).toHaveTextContent('não está aberta');
    expect(screen.getByTestId('voice-text')).toHaveValue('oi');
    expect(fake().sentTexts()).toEqual([]);
  });

  it('o texto digitado NÃO é relatado como fala ao servidor (INV-026)', async () => {
    const { user, api } = await startCall();
    await user.type(screen.getByTestId('voice-text'), 'confirmo 214');
    await user.click(screen.getByTestId('voice-send'));
    await waitFor(() => expect(fake().sentTexts()).toEqual(['confirmo 214']));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(api.to(`POST /api/voice/session/${CALL}/heard`)).toHaveLength(0);
    // A fala de verdade, sim.
    act(() => fake().say('confirmo 214'));
    await waitFor(() => expect(api.to(`POST /api/voice/session/${CALL}/heard`)).toHaveLength(1));
  });

  it('anexar durante a conversa: vai cru, ligado à conversa, e o modelo fica sabendo por uma frase curta', async () => {
    const { user, api } = await startCall({
      'POST /api/attachments': () => json(201, { attachment: ATTACHED, duplicate: false }),
    });
    await user.upload(screen.getByTestId('voice-attach-input'), png());
    await waitFor(() => expect(screen.getByTestId('voice-uploads')).toHaveTextContent('Enviado.'));
    const [call] = api.to('POST /api/attachments');
    expect(call?.url).toBe(`/api/attachments?callId=${CALL}`);
    expect(call?.headers['content-type']).toBe('image/png');
    await waitFor(() => expect(fake().sentTexts()).toEqual(['Anexei uma imagem (PNG, 1 KB).']));
    // A lista de anexos recentes é lida de novo.
    await waitFor(() => expect(api.to('GET /api/attachments').length).toBeGreaterThanOrEqual(2));
  });

  it('o mesmo arquivo de novo: diz que já estava guardado e não avisa o modelo outra vez', async () => {
    const { user } = await startCall({
      'POST /api/attachments': () => json(200, { attachment: ATTACHED, duplicate: true }),
    });
    await user.upload(screen.getByTestId('voice-attach-input'), png());
    await waitFor(() =>
      expect(screen.getByTestId('voice-uploads')).toHaveTextContent('já estava guardado'),
    );
    expect(fake().sentTexts()).toEqual([]);
  });

  it('formato fora da lista (SVG, PDF...) é recusado na tela, sem enviar nada', async () => {
    const { api } = await startCall();
    const svg = new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' });
    fireEvent.change(screen.getByTestId('voice-attach-input'), { target: { files: [svg] } });
    await waitFor(() =>
      expect(screen.getByTestId('voice-uploads')).toHaveTextContent('Formato não aceito'),
    );
    expect(api.to('POST /api/attachments')).toHaveLength(0);
  });

  it('arquivo acima do limite que o servidor informou é recusado na tela, com os números', async () => {
    const { api } = await startCall({
      'GET /api/attachments': () =>
        json(200, { items: [], limits: { ...ATTACH_LIMITS, imageBytes: 1000 } }),
    });
    await waitFor(() => expect(screen.getByText(/Até 1000 B por imagem/)).toBeInTheDocument());
    await act(async () => {
      fireEvent.change(screen.getByTestId('voice-attach-input'), { target: { files: [png()] } });
    });
    await waitFor(() =>
      expect(screen.getByTestId('voice-uploads')).toHaveTextContent('limite é 1000 B'),
    );
    expect(api.to('POST /api/attachments')).toHaveLength(0);
  });

  it('o servidor recusa o arquivo: a frase dele aparece no item e nada é anunciado ao modelo', async () => {
    const { user } = await startCall({
      'POST /api/attachments': () =>
        problem(413, 'attachment.too_large', 'O arquivo tem 12 MB e o limite para imagem é 10 MB.'),
    });
    await user.upload(screen.getByTestId('voice-attach-input'), png());
    await waitFor(() =>
      expect(screen.getByTestId('voice-uploads')).toHaveTextContent('limite para imagem é 10 MB'),
    );
    expect(screen.getByTestId('voice-uploads').querySelector('li')).toHaveAttribute(
      'data-status',
      'failed',
    );
    expect(fake().sentTexts()).toEqual([]);
  });

  it('os anexos recentes aparecem com a miniatura vinda da própria API (nunca de outro endereço)', async () => {
    await startCall({
      'GET /api/attachments': () =>
        json(200, {
          items: [
            ATTACHED,
            {
              ...ATTACHED,
              id: '0197a5c0-0000-7000-8000-0000000000a2',
              kind: 'video',
              mime: 'video/mp4',
              bytes: 5 * 1024 * 1024,
            },
          ],
          limits: ATTACH_LIMITS,
        }),
    });
    const tray = await screen.findByTestId('voice-attachments');
    const image = within(tray).getByRole('img');
    expect(image).toHaveAttribute('src', `/api/attachments/${ATTACHED.id}/content`);
    expect(image).toHaveAccessibleName('Imagem anexada, PNG, 1 KB');
    expect(tray).toHaveTextContent('MP4 · 5 MB');
  });

  it('o seletor só oferece os formatos da lista (o iPhone converte HEIC para JPEG sozinho)', async () => {
    await open(voiceOverview(READY));
    const accept = screen.getByTestId('voice-attach-input').getAttribute('accept') ?? '';
    expect(accept.split(',').sort()).toEqual([
      'image/gif',
      'image/jpeg',
      'image/png',
      'image/webp',
      'video/mp4',
      'video/quicktime',
      'video/webm',
    ]);
    expect(accept).not.toMatch(/heic|svg|\*/);
  });
});

describe('fechar a aba e recarregar', () => {
  beforeEach(holdToTalk);

  it('a chamada que esta aba deixou aberta é encerrada quando o Núcleo a mostra aberta', async () => {
    sessionStorage.setItem(VOICE_CALL_STORAGE_KEY, CALL);
    const api = voiceRoutes(
      voiceOverview({
        ...READY,
        openCall: { callId: CALL, expiresAt: '2026-10-10T12:10:00.000Z' },
      }),
    );
    renderWithQuery(
      <VoiceProvider>
        <VoiceButton />
      </VoiceProvider>,
    );
    await screen.findByTestId('voice-trigger');
    await waitFor(() => expect(api.to(`POST /api/voice/session/${CALL}/end`)).toHaveLength(1));
    expect(sessionStorage.getItem(VOICE_CALL_STORAGE_KEY)).toBeNull();
  });

  it('a chamada de OUTRA aba ou aparelho não é encerrada por esta', async () => {
    const api = voiceRoutes(
      voiceOverview({
        ...READY,
        openCall: { callId: CALL, expiresAt: '2026-10-10T12:10:00.000Z' },
      }),
    );
    renderWithQuery(
      <VoiceProvider>
        <VoiceButton />
      </VoiceProvider>,
    );
    await screen.findByTestId('voice-trigger');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.to(`POST /api/voice/session/${CALL}/end`)).toHaveLength(0);
  });

  it('o evento pagehide encerra a conversa em andamento com um pedido que sobrevive à aba', async () => {
    const { user, api } = await open(voiceOverview(READY));
    await user.click(screen.getByTestId('voice-start'));
    await screen.findByTestId('voice-talk');
    await waitFor(() => expect(globalThis.__homefyVoiceFake).toBeDefined());

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await waitFor(() => expect(api.to(`POST /api/voice/session/${CALL}/end`)).toHaveLength(1));
    expect(
      vi.mocked(fetch).mock.calls.find(([url]) => String(url).endsWith('/end'))?.[1],
    ).toMatchObject({
      keepalive: true,
    });
    expect(sessionStorage.getItem(VOICE_CALL_STORAGE_KEY)).toBeNull();
  });
});
