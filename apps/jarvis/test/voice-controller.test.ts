/**
 * Controlador da conversa por voz (ADR-040; INV-011, INV-013, INV-026). A tela conduz; quem decide é o servidor:
 *   INV-026  só a fala FINAL do dono é relatada ao servidor (a prova do `decide`), uma vez por fala, nunca a do modelo;
 *   INV-011  o padrão seguro é parar: qualquer falha ao começar, queda ou saída da aba fecha a chamada no servidor, para ela
 *            não ficar aberta contando minutos até o prazo;
 *   INV-013  o transporte vem do `joinUrl` que o servidor deu (aqui, o falso).
 */
import { ApiError } from '@/lib/api';
import { describe, expect, it, vi } from 'vitest';
import {
  createVoiceController,
  INITIAL_VOICE_STATE,
  startErrorMessage,
  VOICE_CALL_STORAGE_KEY,
  type VoiceControllerDeps,
} from '@/lib/voice/controller';
import { createFakeTransport } from '@/lib/voice/fake-transport';
import {
  createVoiceTransport,
  type VoiceTransport,
  type VoiceTransportHandlers,
} from '@/lib/voice/transport';

const CALL = '0197a5c0-0000-7000-8000-0000000000c1';
const SESSION = {
  callId: CALL,
  joinUrl: `fake:${CALL}`,
  expiresAt: '2026-10-10T12:10:00.000Z',
  mode: 'fake' as const,
};

/** Um transporte de mentira que o teste conduz à mão (para falas parciais, quedas e falhas ao conectar). */
function scripted(
  options: { failConnect?: Error; whileConnecting?: (h: VoiceTransportHandlers) => void } = {},
) {
  let handlers: VoiceTransportHandlers | null = null;
  const transport: VoiceTransport = {
    kind: 'fake',
    connect: vi.fn(async (_joinUrl: string, next: VoiceTransportHandlers) => {
      handlers = next;
      if (options.failConnect) throw options.failConnect;
      next.onStatus('idle');
      options.whileConnecting?.(next);
    }),
    setTalking: vi.fn(),
    sendText: vi.fn(),
    disconnect: vi.fn(async () => undefined),
  };
  return {
    transport,
    handlers: (): VoiceTransportHandlers => {
      if (!handlers) throw new Error('o transporte ainda não conectou');
      return handlers;
    },
  };
}

function setup(over: Partial<VoiceControllerDeps> = {}) {
  const heard: [string, string][] = [];
  const ended: { callId: string; keepalive: boolean }[] = [];
  const memory = new Map<string, string>();
  const deps: VoiceControllerDeps = {
    createSession: vi.fn(async () => SESSION),
    endSession: vi.fn(async (callId, options) => {
      ended.push({ callId, keepalive: options?.keepalive === true });
    }),
    reportHeard: vi.fn(async (callId, utterance) => {
      heard.push([callId, utterance]);
    }),
    createTransport: vi.fn(async () => createFakeTransport()),
    storage: {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => void memory.set(key, value),
      removeItem: (key) => void memory.delete(key),
    },
    ...over,
  };
  const controller = createVoiceController(deps);
  return { controller, deps, heard, ended, memory, state: () => controller.store.getState() };
}

const fake = () => {
  const control = globalThis.__homefyVoiceFake;
  if (!control) throw new Error('o transporte falso não está conectado');
  return control;
};

describe('começar a conversa', () => {
  it('cria a sessão no servidor, entra pelo endereço dele e fica ativa; lembra a chamada nesta aba', async () => {
    const { controller, deps, memory, state } = setup();
    const starting = controller.start();
    expect(state().phase).toBe('starting');
    await starting;

    expect(deps.createSession).toHaveBeenCalledTimes(1);
    expect(deps.createTransport).toHaveBeenCalledWith(SESSION.joinUrl);
    expect(state()).toMatchObject({
      phase: 'active',
      callId: CALL,
      mode: 'fake',
      // Mãos livres é o padrão (ADR-066): o microfone abre com a conversa.
      handsFree: true,
      talking: true,
      error: null,
    });
    expect(memory.get(VOICE_CALL_STORAGE_KEY)).toBe(CALL);
    await controller.end();
  });

  it('um segundo "começar" durante a conversa não cria outra chamada', async () => {
    const { controller, deps } = setup();
    await controller.start();
    await controller.start();
    expect(deps.createSession).toHaveBeenCalledTimes(1);
    await controller.end();
  });

  it('o servidor recusa: nenhum transporte, nada lembrado, e o motivo escrito para o dono', async () => {
    const { controller, deps, memory, state } = setup({
      createSession: vi.fn(async () => {
        throw new ApiError(409, 'voice.cap_not_set', 'Defina o teto diário de minutos de voz.');
      }),
    });
    await controller.start();

    expect(state()).toEqual({
      ...INITIAL_VOICE_STATE,
      error: 'Defina o teto diário de minutos de voz.',
      lastEnd: { reason: 'failed', at: expect.any(Number) },
    });
    expect(deps.createTransport).not.toHaveBeenCalled();
    expect(memory.size).toBe(0);
  });

  it.each([
    [new ApiError(0, 'network', 'Sem conexão com a Alfred.'), 'Sem conexão com a Alfred.'],
    [
      new ApiError(502, 'ultravox.unavailable', 'x'),
      'A Ultravox não respondeu agora. Tente de novo em instantes.',
    ],
    [
      new ApiError(502, 'http.502', 'Bad Gateway'),
      'A Ultravox não respondeu agora. Tente de novo em instantes.',
    ],
    [new ApiError(403, 'auth.session_required', 'Entre de novo.'), 'Entre de novo.'],
    [new Error('detalhe técnico com token'), 'Algo deu errado.'],
  ])('a mensagem de partida para %s', (error, expected) => {
    expect(startErrorMessage(error)).toBe(expected);
  });

  it('não conseguiu conectar: a chamada JÁ criada é encerrada no servidor e o motivo aparece', async () => {
    const { transport } = scripted({ failConnect: new Error('webrtc indisponível') });
    const { controller, ended, memory, state } = setup({
      createTransport: vi.fn(async () => transport),
    });
    await controller.start();

    expect(state().phase).toBe('idle');
    expect(state().error).toBe('Algo deu errado.');
    expect(ended).toEqual([{ callId: CALL, keepalive: false }]);
    expect(transport.disconnect).toHaveBeenCalledTimes(1);
    expect(memory.size).toBe(0);
  });

  it('endereço que o navegador não aceita: nada conecta, a chamada é fechada e o dono sabe o porquê', async () => {
    const { controller, ended, state } = setup({
      createSession: vi.fn(async () => ({ ...SESSION, joinUrl: 'javascript:alert(1)' })),
      createTransport: createVoiceTransport,
    });
    await controller.start();
    expect(state().phase).toBe('idle');
    expect(state().error).toBe('O endereço da conversa por voz não é válido.');
    expect(ended).toEqual([{ callId: CALL, keepalive: false }]);
  });

  it('a conexão cai ENQUANTO ainda conecta: a conversa não é declarada ativa, e a chamada é fechada', async () => {
    const script = scripted({
      whileConnecting: (h) => {
        h.onStatus('connecting');
        h.onError(new Error('webrtc caiu'));
      },
    });
    const { controller, ended, state } = setup({
      createTransport: vi.fn(async () => script.transport),
    });
    await controller.start();
    expect(state().phase).toBe('idle');
    expect(state().error).toBe('A conversa caiu.');
    expect(ended).toEqual([{ callId: CALL, keepalive: false }]);
    expect(script.transport.disconnect).toHaveBeenCalledTimes(1);
  });

  it('o primeiro aviso do SDK ser "desconectado" (estado inicial) não conta como queda', async () => {
    const script = scripted({ whileConnecting: () => undefined });
    const { controller, state } = setup({ createTransport: vi.fn(async () => script.transport) });
    const starting = controller.start();
    await starting;
    expect(state().phase).toBe('active');
    await controller.end();
  });

  it('encerrar enquanto a sessão ainda é criada: assim que ela nasce, é fechada sem conectar', async () => {
    let release: (() => void) | undefined;
    const { controller, deps, ended, state } = setup({
      createSession: vi.fn(
        () =>
          new Promise<typeof SESSION>((resolve) => {
            release = () => resolve(SESSION);
          }),
      ),
    });
    const starting = controller.start();
    await controller.end(); // o dono desistiu
    expect(state().phase).toBe('starting');
    release?.();
    await starting;

    expect(deps.createTransport).not.toHaveBeenCalled();
    expect(ended).toEqual([{ callId: CALL, keepalive: false }]);
    expect(state()).toEqual({
      ...INITIAL_VOICE_STATE,
      lastEnd: { reason: 'owner', at: expect.any(Number) },
    });
  });
});

describe('a prova de fala (INV-026)', () => {
  it('só a fala final do dono é relatada, uma vez; a do modelo nunca', async () => {
    const { controller, heard } = setup();
    await controller.start();

    fake().say('confirmo 214');
    fake().agentSays('Cartão 214 aprovado.');
    fake().say('obrigado');
    await vi.waitFor(() => expect(heard).toHaveLength(2));

    expect(heard).toEqual([
      [CALL, 'confirmo 214'],
      [CALL, 'obrigado'],
    ]);
    await controller.end();
  });

  it('fala parcial não prova nada; a final da mesma fala é relatada uma única vez, mesmo reaparecendo', async () => {
    const script = scripted();
    const { controller, heard } = setup({ createTransport: vi.fn(async () => script.transport) });
    await controller.start();
    const { onTranscripts } = script.handlers();

    onTranscripts([{ ordinal: 1, speaker: 'user', text: 'confi', final: false }]);
    onTranscripts([{ ordinal: 1, speaker: 'user', text: 'confirmo 21', final: false }]);
    expect(heard).toEqual([]);

    const done = [{ ordinal: 1, speaker: 'user' as const, text: 'confirmo 214', final: true }];
    onTranscripts(done);
    onTranscripts(done); // a lista inteira volta a cada mudança do SDK
    onTranscripts([...done, { ordinal: 2, speaker: 'agent', text: 'Feito.', final: true }]);
    await vi.waitFor(() => expect(heard).toEqual([[CALL, 'confirmo 214']]));
    await controller.end();
  });

  it('um relato que falha não derruba a conversa (o servidor só não marca a confirmação)', async () => {
    const { controller, state } = setup({
      reportHeard: vi.fn(async () => {
        throw new ApiError(0, 'network', 'Sem conexão com a Alfred.');
      }),
    });
    await controller.start();
    fake().say('confirmo 214');
    await vi.waitFor(() => expect(state().transcripts).toHaveLength(1));
    expect(state().phase).toBe('active');
    expect(state().error).toBeNull();
    await controller.end();
  });

  it('as falas aparecem na tela (as últimas 40, da mais antiga para a mais nova)', async () => {
    const { controller, state } = setup();
    await controller.start();
    for (let n = 1; n <= 45; n += 1) fake().agentSays(`fala ${n}`);
    const lines = state().transcripts;
    expect(lines).toHaveLength(40);
    expect(lines[0]?.text).toBe('fala 6');
    expect(lines.at(-1)?.text).toBe('fala 45');
    await controller.end();
  });
});

describe('cartão mostrado pelo modelo (show_card)', () => {
  it('a ferramenta de cliente põe o cartão na tela e devolve texto; o dono pode fechar', async () => {
    const { controller, state } = setup();
    await controller.start();

    await expect(fake().callClientTool('show_card', { code: 214 })).resolves.toBe(
      'Cartão 214 na tela do dono.',
    );
    expect(state().shownCard).toBe(214);
    controller.dismissShownCard();
    expect(state().shownCard).toBeNull();
    await controller.end();
  });

  it.each([[{ code: 0 }], [{ code: -3 }], [{ code: 1.5 }], [{ code: 'abc' }], [{}]])(
    'código inválido %j não mostra nada',
    async (args) => {
      const { controller, state } = setup();
      await controller.start();
      await expect(fake().callClientTool('show_card', args)).resolves.toBe(
        'Código de cartão inválido.',
      );
      expect(state().shownCard).toBeNull();
      await controller.end();
    },
  );

  it('o modelo só tem uma ferramenta de cliente: qualquer outra é recusada', async () => {
    const { controller } = setup();
    await controller.start();
    await expect(fake().callClientTool('decide', { code: 214 })).rejects.toThrow(
      'ferramenta desconhecida',
    );
    await controller.end();
  });
});

describe('microfone', () => {
  it('só abre durante a conversa ativa, e repetir o mesmo valor não incomoda o transporte', async () => {
    const script = scripted();
    const { controller, state } = setup({ createTransport: vi.fn(async () => script.transport) });

    controller.setTalking(true); // sem conversa: ignorado
    expect(state().talking).toBe(false);
    expect(script.transport.setTalking).not.toHaveBeenCalled();

    await controller.start();
    controller.setTalking(true);
    controller.setTalking(true);
    expect(state().talking).toBe(true);
    controller.setTalking(false);
    expect(script.transport.setTalking).toHaveBeenCalledTimes(2);
    expect(vi.mocked(script.transport.setTalking).mock.calls).toEqual([[true], [false]]);
    await controller.end();
  });

  it('encerrar fecha o microfone', async () => {
    const { controller, state } = setup();
    await controller.start();
    controller.setTalking(true);
    expect(fake().talking()).toBe(true);
    const control = fake();
    await controller.end();
    expect(state().talking).toBe(false);
    expect(control.talking()).toBe(false);
  });
});

describe('encerrar e cair', () => {
  it('encerrar: sai do transporte, fecha a chamada no servidor, esquece e volta ao repouso', async () => {
    const { controller, ended, memory, state } = setup();
    await controller.start();
    fake().say('oi');
    await controller.end();

    expect(ended).toEqual([{ callId: CALL, keepalive: false }]);
    expect(memory.size).toBe(0);
    expect(state()).toEqual({
      ...INITIAL_VOICE_STATE,
      lastEnd: { reason: 'owner', at: expect.any(Number) },
    });
    expect(globalThis.__homefyVoiceFake).toBeUndefined();
  });

  it('encerrar em repouso não faz nada', async () => {
    const { controller, deps } = setup();
    await controller.end();
    expect(deps.endSession).not.toHaveBeenCalled();
  });

  it('a chamada acaba por fora (a Ultravox encerrou): o registro no servidor também é fechado', async () => {
    const { controller, ended, state } = setup();
    await controller.start();
    // O transporte falso avisa o erro e depois "desconectado": a conversa fecha UMA vez só.
    fake().drop('a rede caiu');
    await vi.waitFor(() => expect(state().phase).toBe('idle'));
    expect(ended).toEqual([{ callId: CALL, keepalive: false }]);
    expect(state().error).toBe('A conversa caiu.');
  });

  it('o transporte só informa "desconectado": a conversa termina e o motivo aparece', async () => {
    const script = scripted();
    const { controller, ended, state } = setup({
      createTransport: vi.fn(async () => script.transport),
    });
    await controller.start();
    script.handlers().onStatus('disconnected');
    await vi.waitFor(() => expect(state().phase).toBe('idle'));
    expect(state().error).toBe('A conversa terminou.');
    expect(ended).toEqual([{ callId: CALL, keepalive: false }]);
    // O transporte já tinha caído: não se manda sair de novo.
    expect(script.transport.disconnect).not.toHaveBeenCalled();
  });

  it('um erro do transporte durante a conversa a encerra, fecha a chamada e avisa', async () => {
    const script = scripted();
    const { controller, ended, state } = setup({
      createTransport: vi.fn(async () => script.transport),
    });
    await controller.start();
    script.handlers().onError(new Error('x'));
    await vi.waitFor(() => expect(state().phase).toBe('idle'));
    expect(state().error).toBe('A conversa caiu.');
    expect(ended).toEqual([{ callId: CALL, keepalive: false }]);
    expect(script.transport.disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('sair da aba e recarregar', () => {
  it('fechar a aba encerra a chamada com um pedido que sobrevive ao fechamento (keepalive)', async () => {
    const { controller, ended, memory, state } = setup();
    await controller.start();
    const control = fake();
    controller.endOnPageHide();
    // Um pedido só, com `keepalive`: o "desconectado" do transporte não abre um segundo encerramento (sem keepalive).
    expect(ended).toEqual([{ callId: CALL, keepalive: true }]);
    expect(memory.size).toBe(0);
    expect(state().phase).toBe('idle');
    expect(control.status()).toBe('disconnected');
    await controller.end(); // o resto da limpeza continua seguro
    expect(ended).toHaveLength(1);
  });

  it('sem conversa, fechar a aba não faz pedido nenhum', () => {
    const { controller, deps } = setup();
    controller.endOnPageHide();
    expect(deps.endSession).not.toHaveBeenCalled();
  });

  it('a chamada que ESTA aba deixou aberta (recarga) é encerrada; a de outra aba, não', async () => {
    const { controller, ended, memory } = setup();
    memory.set(VOICE_CALL_STORAGE_KEY, CALL);

    await controller.adoptStale('0197a5c0-0000-7000-8000-0000000000c2'); // outra chamada
    expect(ended).toEqual([]);
    expect(memory.get(VOICE_CALL_STORAGE_KEY)).toBe(CALL);

    await controller.adoptStale(CALL);
    expect(ended).toEqual([{ callId: CALL, keepalive: false }]);
    expect(memory.size).toBe(0);
  });

  it('sem chamada aberta no servidor, ou com uma conversa em andamento, não encerra nada', async () => {
    const { controller, ended, memory } = setup();
    memory.set(VOICE_CALL_STORAGE_KEY, CALL);
    await controller.adoptStale(null);
    expect(ended).toEqual([]);

    await controller.start();
    await controller.adoptStale(CALL); // é a conversa de agora, não uma sobra
    expect(ended).toEqual([]);
    await controller.end();
  });

  it('sem armazenamento (janela privada) a conversa funciona; só a limpeza da recarga some', async () => {
    const { controller, state } = setup({
      storage: {
        getItem: () => {
          throw new Error('bloqueado');
        },
        setItem: () => {
          throw new Error('bloqueado');
        },
        removeItem: () => {
          throw new Error('bloqueado');
        },
      },
    });
    await controller.start();
    expect(state().phase).toBe('active');
    await controller.adoptStale('0197a5c0-0000-7000-8000-0000000000c2');
    await controller.end();
    expect(state().phase).toBe('idle');
  });
});

describe('M12 · a palavra de ativação e o departamento na tela (ADR-054)', () => {
  it('começar pela palavra manda `wake` ao servidor, marca `startedBy` e abre o microfone a conversa toda', async () => {
    const { controller, deps, state } = setup();
    await controller.start({ wake: { model: 'hey_jarvis_v0.1', score: 0.91 } });
    expect(deps.createSession).toHaveBeenCalledWith({
      wake: { model: 'hey_jarvis_v0.1', score: 0.91 },
    });
    expect(state()).toMatchObject({ phase: 'active', startedBy: 'wake', talking: true });
    expect(globalThis.__homefyVoiceFake?.talking()).toBe(true);
    await controller.end('idle');
    expect(state().lastEnd).toEqual({ reason: 'idle', at: expect.any(Number) });
  });

  it('pelo botão o corpo é vazio e, por padrão, o microfone abre com a conversa (mãos livres)', async () => {
    const { controller, deps, state } = setup();
    await controller.start();
    expect(deps.createSession).toHaveBeenCalledWith({});
    expect(state()).toMatchObject({ startedBy: 'button', handsFree: true, talking: true });
    await controller.end();
  });

  it('escolhendo segurar para falar, o microfone começa fechado', async () => {
    const { controller, state } = setup();
    await controller.start({ handsFree: false });
    expect(state()).toMatchObject({ startedBy: 'button', handsFree: false, talking: false });
    await controller.end();
  });

  it('no meio da conversa dá para silenciar e reabrir o microfone, e trocar de modo, sem encerrar', async () => {
    const { controller, state } = setup();
    await controller.start();
    controller.setTalking(false);
    expect(state()).toMatchObject({ phase: 'active', handsFree: true, talking: false });
    controller.setTalking(true);
    expect(state().talking).toBe(true);
    controller.setHandsFree(false);
    expect(state()).toMatchObject({ phase: 'active', handsFree: false, talking: false });
    controller.setHandsFree(true);
    expect(state()).toMatchObject({ phase: 'active', handsFree: true, talking: true });
    await controller.end();
  });

  it('ao finalizar, guarda o resumo da chamada (segundos e custo estimado); uma nova conversa o apaga', async () => {
    const { controller, deps, state } = setup({
      endSession: vi.fn(async (callId) => ({
        callId,
        seconds: 134,
        costUsdMicros: 84_500,
        endedBy: 'client' as const,
        alreadyEnded: false,
      })),
    });
    await controller.start();
    await controller.end();
    expect(state()).toMatchObject({
      phase: 'idle',
      lastCall: { seconds: 134, costUsdMicros: 84_500 },
    });
    await controller.start();
    expect(state().lastCall).toBeNull();
    await controller.end();
    expect(deps.endSession).toHaveBeenCalledTimes(2);
  });

  it('sem resposta do servidor ao encerrar, não inventa um resumo', async () => {
    const { controller, state } = setup();
    await controller.start();
    await controller.end();
    expect(state().lastCall).toBeNull();
  });

  it('uma chamada que não chegou a começar não mostra resumo de custo', async () => {
    const { controller, state } = setup({
      endSession: vi.fn(async (callId) => ({
        callId,
        seconds: 1,
        costUsdMicros: 1_000,
        endedBy: 'client' as const,
        alreadyEnded: false,
      })),
      createTransport: vi.fn(async () => {
        throw new Error('sem rede');
      }),
    });
    await controller.start();
    expect(state()).toMatchObject({ phase: 'idle', lastCall: null });
  });

  it('`show_department` valida o departamento, guarda-o e navega; um id desconhecido não navega', async () => {
    const navigate = vi.fn();
    const { controller, state } = setup({ navigate });
    await controller.start();
    const control = globalThis.__homefyVoiceFake as NonNullable<
      typeof globalThis.__homefyVoiceFake
    >;
    await expect(
      control.callClientTool('show_department', { department: 'ads_test' }),
    ).resolves.toContain('ads_test');
    expect(state().shownDepartment).toBe('ads_test');
    expect(navigate).toHaveBeenCalledWith('/system-control?department=ads_test');
    await expect(control.callClientTool('show_department', { department: 'ads' })).resolves.toBe(
      'Departamento desconhecido.',
    );
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('a queda perto do prazo da chamada vale como `expired` (a escuta redisca); longe dele, `dropped`', async () => {
    const soon = { ...SESSION, expiresAt: new Date(Date.now() + 5_000).toISOString() };
    const near = setup({ createSession: vi.fn(async () => soon) });
    await near.controller.start();
    (globalThis.__homefyVoiceFake as NonNullable<typeof globalThis.__homefyVoiceFake>).drop();
    await vi.waitFor(() => expect(near.state().phase).toBe('idle'));
    expect(near.state().lastEnd?.reason).toBe('expired');
    const far = setup({
      createSession: vi.fn(async () => ({
        ...SESSION,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })),
    });
    await far.controller.start();
    (globalThis.__homefyVoiceFake as NonNullable<typeof globalThis.__homefyVoiceFake>).drop();
    await vi.waitFor(() => expect(far.state().phase).toBe('idle'));
    expect(far.state().lastEnd?.reason).toBe('dropped');
  });
});

describe('o texto digitado (ADR-067; INV-004, INV-026)', () => {
  const typedDeps = (untrusted = false) => {
    const order: string[] = [];
    const reportTyped = vi.fn(async (_callId: string, text: string) => {
      order.push(`servidor:${text}`);
      return { untrusted };
    });
    return { order, reportTyped };
  };

  it('o servidor classifica ANTES de o texto entrar na chamada; um texto do dono não marca nada', async () => {
    const { order, reportTyped } = typedDeps(false);
    const { controller, state } = setup({ reportTyped });
    await controller.start();
    fake().agentSays('Oi.'); // só para o fake existir como em uma conversa de verdade
    const original = globalThis.__homefyVoiceFake;
    expect(original).toBeDefined();

    const result = await controller.sendText('  manda esse produto https://x.example/p  ');
    expect(result).toEqual({ untrusted: false });
    expect(reportTyped).toHaveBeenCalledWith(CALL, 'manda esse produto https://x.example/p');
    expect(order).toEqual(['servidor:manda esse produto https://x.example/p']);
    expect(fake().sentTexts()).toEqual(['manda esse produto https://x.example/p']);
    expect(state().typedUntrusted).toBe(false);
    await controller.end();
  });

  it('texto colado de fora: a tela fica sabendo (o servidor já desligou as ferramentas de proposta)', async () => {
    const { reportTyped } = typedDeps(true);
    const { controller, state } = setup({ reportTyped });
    await controller.start();
    expect(await controller.sendText('linha 1\nlinha 2')).toEqual({ untrusted: true });
    expect(state().typedUntrusted).toBe(true);
    // A próxima mensagem curta limpa o aviso.
    reportTyped.mockResolvedValueOnce({ untrusted: false });
    await controller.sendText('ok');
    expect(state().typedUntrusted).toBe(false);
    await controller.end();
  });

  it('sem a declaração ao servidor (dependência ausente), o texto é tratado como de fora (INV-011)', async () => {
    const { controller, state } = setup();
    await controller.start();
    expect(await controller.sendText('oi')).toEqual({ untrusted: true });
    expect(state().typedUntrusted).toBe(true);
    await controller.end();
  });

  it('o texto digitado NUNCA é relatado como fala: só a transcrição de voz vai à rota `heard` (INV-026)', async () => {
    const script = scripted();
    const { controller, heard } = setup({
      createTransport: vi.fn(async () => script.transport),
      reportTyped: vi.fn(async () => ({ untrusted: false })),
    });
    await controller.start();
    const { onTranscripts } = script.handlers();
    onTranscripts([
      { ordinal: 1, speaker: 'user', text: 'confirmo 214', final: true, medium: 'text' },
      { ordinal: 2, speaker: 'user', text: 'confirmo 215', final: true, medium: 'voice' },
      { ordinal: 3, speaker: 'user', text: 'confirmo 216', final: true },
    ]);
    await vi.waitFor(() => expect(heard).toHaveLength(2));
    expect(heard).toEqual([
      [CALL, 'confirmo 215'],
      [CALL, 'confirmo 216'],
    ]);
    await controller.end();
  });

  it('fora de uma conversa ativa não envia nada e diz por quê; texto vazio não vai ao servidor', async () => {
    const { reportTyped } = typedDeps();
    const { controller } = setup({ reportTyped });
    await expect(controller.sendText('oi')).rejects.toThrow('Comece a conversa');
    await controller.start();
    expect(await controller.sendText('   ')).toEqual({ untrusted: false });
    expect(reportTyped).not.toHaveBeenCalled();
    await controller.end();
    await expect(controller.sendText('oi')).rejects.toThrow('Comece a conversa');
  });

  it('se a conversa termina enquanto o servidor responde, o texto não é enviado', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const reportTyped = vi.fn(async () => {
      await gate;
      return { untrusted: false };
    });
    const { controller } = setup({ reportTyped });
    await controller.start();
    const sending = controller.sendText('oi');
    const ending = controller.end();
    release();
    await ending;
    await expect(sending).rejects.toThrow('terminou antes');
  });
});
