/**
 * O transporte da voz do navegador (ADR-040 ponto 7; INV-013, INV-026): uma porta com duas implementações.
 *   INV-013  o transporte FALSO só nasce de um `joinUrl` `fake:` (que só o servidor em modo falso devolve) e nunca toca a rede;
 *   INV-026  o navegador só entra em `wss:`/`https:` sem credencial no endereço; o microfone começa FECHADO e só abre enquanto o
 *            dono segura o botão (push-to-talk); a chave da Ultravox nunca passa por aqui.
 * O SDK real precisa de WebRTC: o teste o troca por uma sessão de mentira que registra o que o transporte pede a ele.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorMessage } from '@/lib/api';
import { createFakeTransport } from '@/lib/voice/fake-transport';
import {
  createVoiceTransport,
  isFakeJoinUrl,
  isRealJoinUrl,
  type VoiceStatus,
  type VoiceTranscript,
  type VoiceTransportHandlers,
} from '@/lib/voice/transport';
import {
  createUltravoxTransport,
  mapStatus,
  mapTranscripts,
  type SdkLoader,
} from '@/lib/voice/ultravox-transport';

afterEach(() => {
  globalThis.__homefyVoiceFake = undefined;
});

function recorder() {
  const statuses: VoiceStatus[] = [];
  const transcripts: VoiceTranscript[][] = [];
  const errors: Error[] = [];
  const tools: { name: string; args: Record<string, unknown> }[] = [];
  const handlers: VoiceTransportHandlers = {
    onStatus: (status) => statuses.push(status),
    onTranscripts: (list) => transcripts.push([...list]),
    onClientTool: (name, args) => {
      tools.push({ name, args });
      return `feito: ${name}`;
    },
    onError: (error) => errors.push(error),
  };
  return { handlers, statuses, transcripts, errors, tools };
}

describe('endereços de entrada', () => {
  it('só `fake:` é o endereço do transporte falso', () => {
    expect(isFakeJoinUrl('fake:0197a5c0')).toBe(true);
    expect(isFakeJoinUrl('wss://voice.example.com/x')).toBe(false);
    expect(isFakeJoinUrl(' fake:1')).toBe(false);
  });

  it.each([
    ['wss://voice.example.com/call/abc', true],
    ['https://voice.example.com/call/abc', true],
    ['http://voice.example.com/call', false],
    ['ws://voice.example.com/call', false],
    ['javascript:alert(1)', false],
    ['data:text/html,<script>1</script>', false],
    ['fake:0197a5c0', false],
    ['wss://dono:senha@voice.example.com/call', false],
    ['', false],
    ['não é um endereço', false],
  ])('"%s" é aceito para a Ultravox de verdade? %s', (url, accepted) => {
    expect(isRealJoinUrl(url)).toBe(accepted);
  });

  it('createVoiceTransport escolhe pelo endereço e recusa o que não é nenhum dos dois', async () => {
    expect((await createVoiceTransport('fake:0197a5c0')).kind).toBe('fake');
    expect((await createVoiceTransport('wss://voice.example.com/call/abc')).kind).toBe('real');
    for (const bad of ['javascript:alert(1)', 'http://voice.example.com', 'wss://a:b@h/x', '']) {
      await expect(createVoiceTransport(bad)).rejects.toThrow('não é válido');
    }
  });
});

describe('transporte falso', () => {
  it('conecta (conectando → pronto) e expõe o controle para o teste fazer o papel do dono', async () => {
    const transport = createFakeTransport();
    const { handlers, statuses } = recorder();
    expect(globalThis.__homefyVoiceFake).toBeUndefined(); // só existe conectado

    await transport.connect('fake:1', handlers);
    expect(statuses).toEqual(['connecting', 'idle']);
    expect(globalThis.__homefyVoiceFake?.status()).toBe('idle');
    expect(globalThis.__homefyVoiceFake?.talking()).toBe(false);
  });

  it('o dono diz algo: fala final do usuário, e o modelo passa a pensar', async () => {
    const transport = createFakeTransport();
    const { handlers, statuses, transcripts } = recorder();
    await transport.connect('fake:1', handlers);

    globalThis.__homefyVoiceFake?.say('confirmo 214');
    expect(transcripts.at(-1)).toEqual([
      { ordinal: 1, speaker: 'user', text: 'confirmo 214', final: true, medium: 'voice' },
    ]);
    expect(statuses.at(-1)).toBe('thinking');

    // O que o dono digita entra como mensagem de TEXTO do usuário (nunca como fala).
    transport.sendText('https://x.example/p');
    expect(globalThis.__homefyVoiceFake?.sentTexts()).toEqual(['https://x.example/p']);
    expect(transcripts.at(-1)?.at(-1)).toEqual({
      ordinal: 2,
      speaker: 'user',
      text: 'https://x.example/p',
      final: true,
      medium: 'text',
    });

    globalThis.__homefyVoiceFake?.agentSays('Feito, cartão 214 aprovado.');
    expect(transcripts.at(-1)?.map((t) => [t.ordinal, t.speaker])).toEqual([
      [1, 'user'],
      [2, 'user'],
      [3, 'agent'],
    ]);
    expect(statuses.slice(-2)).toEqual(['speaking', 'idle']);
  });

  it('push-to-talk: com o microfone aberto o modelo volta a "ouvindo" depois de falar', async () => {
    const transport = createFakeTransport();
    const { handlers, statuses } = recorder();
    await transport.connect('fake:1', handlers);

    transport.setTalking(true);
    expect(statuses.at(-1)).toBe('listening');
    expect(globalThis.__homefyVoiceFake?.talking()).toBe(true);
    globalThis.__homefyVoiceFake?.agentSays('Entendi.');
    expect(statuses.at(-1)).toBe('listening');

    transport.setTalking(false);
    expect(statuses.at(-1)).toBe('idle');
    expect(globalThis.__homefyVoiceFake?.talking()).toBe(false);
  });

  it('o modelo chama a ferramenta de cliente e recebe o texto que a tela devolveu', async () => {
    const transport = createFakeTransport();
    const { handlers, tools } = recorder();
    await transport.connect('fake:1', handlers);

    await expect(
      globalThis.__homefyVoiceFake?.callClientTool('show_card', { code: 214 }),
    ).resolves.toBe('feito: show_card');
    expect(tools).toEqual([{ name: 'show_card', args: { code: 214 } }]);
  });

  it('a conversa cai: erro para a tela e estado desconectado', async () => {
    const transport = createFakeTransport();
    const { handlers, statuses, errors } = recorder();
    await transport.connect('fake:1', handlers);

    globalThis.__homefyVoiceFake?.drop('sem rede');
    expect(errors.map((e) => e.message)).toEqual(['sem rede']);
    expect(statuses.at(-1)).toBe('disconnected');
  });

  it('desconectar remove o controle e fecha o microfone', async () => {
    const transport = createFakeTransport();
    const { handlers, statuses } = recorder();
    await transport.connect('fake:1', handlers);
    transport.setTalking(true);
    const control = globalThis.__homefyVoiceFake;

    await transport.disconnect();
    expect(statuses.at(-1)).toBe('disconnected');
    expect(globalThis.__homefyVoiceFake).toBeUndefined();
    expect(control?.talking()).toBe(false);
    await expect(control?.callClientTool('show_card', { code: 1 })).rejects.toThrow(
      'não está conectada',
    );
  });

  it('um transporte velho que desconecta depois não derruba o controle do novo', async () => {
    const first = createFakeTransport();
    const second = createFakeTransport();
    await first.connect('fake:1', recorder().handlers);
    await second.connect('fake:2', recorder().handlers);
    const current = globalThis.__homefyVoiceFake;

    await first.disconnect();
    expect(globalThis.__homefyVoiceFake).toBe(current);
  });
});

// --- Ultravox de verdade, com o SDK trocado por uma sessão de mentira -----------------------------------------------

class StubSession extends EventTarget {
  static last: StubSession | null = null;
  status = 'disconnected';
  transcripts: {
    text: string;
    isFinal: boolean;
    speaker: string;
    ordinal: number;
    medium?: string;
  }[] = [];
  tools = new Map<string, (parameters: Record<string, unknown>) => unknown>();
  calls: string[] = [];
  left = 0;

  constructor() {
    super();
    StubSession.last = this;
  }
  registerToolImplementation(name: string, fn: (parameters: Record<string, unknown>) => unknown) {
    this.tools.set(name, fn);
  }
  joinCall(url: string) {
    this.calls.push(`join ${url}`);
  }
  leaveCall() {
    this.left += 1;
    return Promise.resolve();
  }
  muteMic() {
    this.calls.push('mute');
  }
  sendText(text: string) {
    this.calls.push(`text ${text}`);
  }
  unmuteMic() {
    this.calls.push('unmute');
  }
  moveTo(status: string) {
    this.status = status;
    this.dispatchEvent(new Event('status'));
  }
}

const JOIN = 'wss://voice.example.com/call/abc';
const load = vi.fn<SdkLoader>(async () => ({ UltravoxSession: StubSession as never }));

async function connected() {
  const rec = recorder();
  const transport = createUltravoxTransport(load);
  await transport.connect(JOIN, rec.handlers);
  const session = StubSession.last as StubSession;
  return { ...rec, transport, session };
}

describe('transporte da Ultravox', () => {
  afterEach(() => {
    load.mockClear();
    StubSession.last = null;
  });

  it('recusa endereço que não é wss/https ANTES de carregar o SDK', async () => {
    const transport = createUltravoxTransport(load);
    for (const bad of ['javascript:alert(1)', 'http://voice.example.com', 'fake:1']) {
      await expect(transport.connect(bad, recorder().handlers)).rejects.toThrow('não é válido');
    }
    expect(load).not.toHaveBeenCalled();
  });

  it('G-210 · o navegador recusa a conexão (política da página): a frase diz com quem era, não "Algo deu errado"', async () => {
    class Blocked extends StubSession {
      override joinCall(): void {
        throw new DOMException('Refused to connect', 'SecurityError');
      }
    }
    const transport = createUltravoxTransport(async () => ({ UltravoxSession: Blocked as never }));
    const failure = transport.connect(JOIN, recorder().handlers);
    await expect(failure).rejects.toThrow('bloqueou a conexão de voz com voice.example.com');
    expect(errorMessage(await failure.catch((e: unknown) => e))).toContain('voice.example.com');
  });

  it('entra na chamada com o endereço que o servidor deu e registra a ferramenta de cliente', async () => {
    const { session, tools } = await connected();
    expect(session.calls).toEqual([`join ${JOIN}`]);
    expect([...session.tools.keys()]).toEqual(['show_card', 'show_department']);
    expect(await session.tools.get('show_card')?.({ code: 214 })).toBe('feito: show_card');
    expect(tools).toEqual([{ name: 'show_card', args: { code: 214 } }]);
  });

  it('o microfone começa fechado: ao conectar pede mudo, e só abre com o botão segurado', async () => {
    const { session, transport } = await connected();

    transport.setTalking(true); // ainda conectando: não há trilha de áudio para abrir
    expect(session.calls).toEqual([`join ${JOIN}`]);

    session.moveTo('connecting');
    expect(session.calls).toEqual([`join ${JOIN}`]);

    session.moveTo('listening'); // conectou: o desejado (aberto) é aplicado
    expect(session.calls.slice(1)).toEqual(['unmute']);

    transport.setTalking(false);
    expect(session.calls.slice(1)).toEqual(['unmute', 'mute']);
  });

  it('conectou sem ninguém segurando o botão: o microfone fica MUDO', async () => {
    const { session } = await connected();
    session.moveTo('idle');
    expect(session.calls.slice(1)).toEqual(['mute']);
  });

  it('depois de desconectar, soltar ou segurar o botão não mexe mais no microfone', async () => {
    const { session, transport } = await connected();
    session.moveTo('listening');
    const before = [...session.calls];
    session.moveTo('disconnected');
    transport.setTalking(true);
    expect(session.calls).toEqual(before);
  });

  it('traduz o estado e as falas do SDK para a linguagem do HUD', async () => {
    const { session, statuses, transcripts } = await connected();
    for (const raw of [
      'connecting',
      'idle',
      'listening',
      'thinking',
      'speaking',
      'disconnecting',
    ]) {
      session.moveTo(raw);
    }
    expect(statuses).toEqual([
      'connecting',
      'idle',
      'listening',
      'thinking',
      'speaking',
      'disconnected',
    ]);

    session.transcripts = [
      { text: 'confirmo', isFinal: false, speaker: 'user', ordinal: 1, medium: 'voice' },
      { text: 'Certo.', isFinal: true, speaker: 'agent', ordinal: 2, medium: 'voice' },
      { text: 'https://x.example/p', isFinal: true, speaker: 'user', ordinal: 3, medium: 'text' },
    ];
    session.dispatchEvent(new Event('transcripts'));
    expect(transcripts.at(-1)).toEqual([
      { ordinal: 1, speaker: 'user', text: 'confirmo', final: false, medium: 'voice' },
      { ordinal: 2, speaker: 'agent', text: 'Certo.', final: true, medium: 'voice' },
      // O que o dono digitou volta marcado como texto: nunca vale como fala (ADR-067).
      { ordinal: 3, speaker: 'user', text: 'https://x.example/p', final: true, medium: 'text' },
    ]);
  });

  it('sendText entrega o texto digitado à sessão da Ultravox (e só depois de conectar)', async () => {
    const { session, transport } = await connected();
    transport.sendText('manda esse produto https://x.example/p');
    expect(session.calls).toContain('text manda esse produto https://x.example/p');
  });

  it('um erro do SDK vira erro da conversa (com mensagem genérica se não for um Error)', async () => {
    const { session, errors } = await connected();
    session.dispatchEvent(Object.assign(new Event('error'), { error: new Error('rtc caiu') }));
    session.dispatchEvent(Object.assign(new Event('error'), { error: 'texto solto' }));
    expect(errors.map((e) => e.message)).toEqual(['rtc caiu', 'A conversa por voz caiu.']);
  });

  it('desconectar sai da chamada uma vez e esquece o microfone desejado', async () => {
    const { session, transport } = await connected();
    transport.setTalking(true);
    await transport.disconnect();
    expect(session.left).toBe(1);
    await transport.disconnect(); // idempotente
    expect(session.left).toBe(1);
  });

  it('mapStatus e mapTranscripts: estado desconhecido vira "idle"; quem não é o dono é o agente', () => {
    expect(mapStatus('disconnecting')).toBe('disconnected');
    expect(mapStatus('algo-novo-do-sdk')).toBe('idle');
    expect(
      mapTranscripts([
        { text: 'a', isFinal: true, speaker: 'user', ordinal: 3 },
        { text: 'b', isFinal: true, speaker: 'agent', ordinal: 4 },
        { text: 'c', isFinal: false, speaker: 'qualquer', ordinal: 5 },
      ]).map((t) => t.speaker),
    ).toEqual(['user', 'agent', 'agent']);
  });
});
