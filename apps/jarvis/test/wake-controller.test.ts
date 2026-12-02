/**
 * O controlador da escuta em dois estágios (M12; ADR-054 ponto 3; INV-011, INV-013, INV-026): o detector falso faz o papel do microfone, um
 * controlador de voz de mentira registra o que a escuta lhe pede.
 *   - desligada por padrão (o padrão vem do servidor); ligar abre só o detector local: NENHUMA sessão é criada antes da palavra;
 *   - a palavra abre a conversa com `wake` (modelo e pontuação); o silêncio de `idleCloseSeconds` a fecha; a escuta volta;
 *   - pausar não derruba a conversa; o servidor sem teto bloqueia (INV-026: sem teto, sem sessão); o detector que falha para e avisa; o
 *     prazo (1 h) redisca.
 */
import { createStore } from 'zustand/vanilla';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_VOICE_STATE,
  type VoiceController,
  type VoiceEndReason,
  type VoiceStartOptions,
  type VoiceState,
} from '@/lib/voice/controller';
import {
  createWakeController,
  WAKE_ERROR_TEXT,
  type WakeConfig,
} from '@/lib/voice/wake/controller';
import type { WakeDetector } from '@/lib/voice/wake/detector';
import { createFakeWakeDetector } from '@/lib/voice/wake/fake-detector';
import type { DeviceHints } from '@/lib/voice/wake/settings';

const DESKTOP: DeviceHints = {
  userAgent: 'Mozilla/5.0 (Macintosh) Chrome/130',
  maxTouchPoints: 0,
  finePointer: true,
  hasAudioWorklet: true,
  hasWasm: true,
};
const CONFIG: WakeConfig = {
  mode: 'fake',
  idleCloseSeconds: 30,
  serverDefault: false,
  voiceReady: true,
};

/** Um controlador de voz de mentira: `start` abre a conversa na hora, `end` a fecha com o motivo. */
function fakeVoice() {
  const store = createStore<VoiceState>(() => ({ ...INITIAL_VOICE_STATE }));
  const starts: VoiceStartOptions[] = [];
  const ends: VoiceEndReason[] = [];
  let ordinal = 0;
  const voice: VoiceController = {
    store,
    async start(options = {}) {
      starts.push(options);
      store.setState({
        phase: 'active',
        status: 'idle',
        startedBy: options.wake ? 'wake' : 'button',
      });
    },
    async end(reason = 'owner') {
      ends.push(reason);
      store.setState({ ...INITIAL_VOICE_STATE, lastEnd: { reason, at: 0 } });
    },
    setTalking: () => undefined,
    setHandsFree: () => undefined,
    sendText: () => Promise.resolve({ untrusted: false }),
    dismissShownCard: () => undefined,
    endOnPageHide: () => undefined,
    adoptStale: async () => undefined,
  };
  const say = (speaker: 'user' | 'agent', text: string) => {
    ordinal += 1;
    store.setState({
      transcripts: [...store.getState().transcripts, { ordinal, speaker, text, final: true }],
    });
  };
  /** A conversa acabou por fora (a Ultravox desligou pelo prazo, a rede caiu). */
  const drop = (reason: VoiceEndReason) =>
    store.setState({ ...INITIAL_VOICE_STATE, lastEnd: { reason, at: 0 } });
  return { voice, starts, ends, say, drop, store };
}

function setup(over: { factory?: () => Promise<WakeDetector>; redial?: boolean } = {}) {
  const v = fakeVoice();
  let now = 1_000_000;
  const timers: { fn: () => void; at: number }[] = [];
  const memory = new Map<string, string>();
  const controller = createWakeController({
    voice: v.voice,
    detectorFactory: over.factory ?? (async () => createFakeWakeDetector()),
    storage: {
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, val) => void memory.set(k, val),
      removeItem: (k) => void memory.delete(k),
    },
    hints: DESKTOP,
    now: () => now,
    setTimer: (fn, ms) => {
      const handle = { fn, at: now + ms };
      timers.push(handle);
      return handle;
    },
    clearTimer: (handle) => {
      const i = timers.indexOf(handle as (typeof timers)[number]);
      if (i >= 0) timers.splice(i, 1);
    },
    ...(over.redial === undefined ? {} : { redialAfterExpiry: over.redial }),
  });
  const tick = (ms: number) => {
    now += ms;
    for (const timer of [...timers].filter((t) => t.at <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.fn();
    }
  };
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  const state = () => controller.store.getState();
  const wake = async (score = 0.9) => {
    globalThis.__homefyWakeFake?.trigger(score);
    await flush();
  };
  return { ...v, controller, tick, flush, state, wake, memory, timers };
}

describe('ligar e desligar', () => {
  it('começa pelo padrão do servidor (desligada): nada ouve, nenhuma sessão nasce', async () => {
    const t = setup();
    t.controller.configure(CONFIG);
    await t.flush();
    expect(t.state()).toMatchObject({
      capable: true,
      enabled: false,
      phase: 'off',
      listening: false,
    });
    expect(globalThis.__homefyWakeFake).toBeUndefined();
    expect(t.starts).toEqual([]);
  });

  it('ligar guarda a escolha neste aparelho e abre só o detector local (sem rede); desligar fecha o microfone', async () => {
    const t = setup();
    t.controller.configure(CONFIG);
    t.controller.setEnabled(true);
    await t.flush();
    expect(t.memory.get('hfy.voice.wake_word')).toBe('on');
    expect(t.state()).toMatchObject({ enabled: true, phase: 'listening', listening: true });
    expect(globalThis.__homefyWakeFake?.listening()).toBe(true);
    expect(t.starts).toEqual([]); // nenhuma sessão: a Ultravox só depois da palavra
    t.controller.setEnabled(false);
    await t.flush();
    expect(t.state()).toMatchObject({ enabled: false, phase: 'off', listening: false });
    expect(globalThis.__homefyWakeFake).toBeUndefined();
  });

  it('o padrão do servidor ligado vale para o aparelho que ainda não escolheu; a escolha gravada vence', async () => {
    const t = setup();
    t.controller.configure({ ...CONFIG, serverDefault: true });
    await t.flush();
    expect(t.state()).toMatchObject({ enabled: true, phase: 'listening' });
    t.controller.dispose();
    const u = setup();
    u.memory.set('hfy.voice.wake_word', 'off');
    u.controller.configure({ ...CONFIG, serverDefault: true });
    await u.flush();
    expect(u.state()).toMatchObject({ enabled: false, phase: 'off' });
  });

  it('num celular (sem ponteiro fino) a escuta não existe: `capable` falso e ligar não ouve nada', async () => {
    const v = fakeVoice();
    const controller = createWakeController({
      voice: v.voice,
      hints: { ...DESKTOP, userAgent: 'Mozilla/5.0 (iPhone)' },
      storage: null,
      detectorFactory: async () => createFakeWakeDetector(),
    });
    controller.configure(CONFIG);
    controller.setEnabled(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(controller.store.getState()).toMatchObject({ capable: false, phase: 'off' });
    expect(globalThis.__homefyWakeFake).toBeUndefined();
  });

  it('com a voz sem teto (ou sem chave) a escuta ligada fica à espera, sem microfone; quando o servidor libera, ela começa', async () => {
    const t = setup();
    t.controller.configure({ ...CONFIG, voiceReady: false });
    t.controller.setEnabled(true);
    await t.flush();
    expect(t.state()).toMatchObject({
      enabled: true,
      blocked: true,
      phase: 'off',
      listening: false,
    });
    t.controller.configure(CONFIG);
    await t.flush();
    expect(t.state()).toMatchObject({ blocked: false, phase: 'listening', listening: true });
  });
});

describe('a palavra, a conversa e o silêncio', () => {
  it('a palavra abre a conversa com o modelo e a pontuação (vão ao Ledger como `voice.wake`) e fecha o microfone local', async () => {
    const t = setup();
    t.controller.configure(CONFIG);
    t.controller.setEnabled(true);
    await t.flush();
    await t.wake(0.87);
    expect(t.starts).toEqual([{ wake: { model: 'fake', score: 0.87 } }]);
    expect(t.state()).toMatchObject({
      phase: 'calling',
      listening: false,
      lastHit: { model: 'fake', score: 0.87 },
    });
    expect(globalThis.__homefyWakeFake).toBeUndefined();
  });

  it('o silêncio de `idleCloseSeconds` fecha a conversa (motivo `idle`); cada fala do dono ou do Jarvis adia; depois a escuta volta', async () => {
    const t = setup();
    t.controller.configure(CONFIG);
    t.controller.setEnabled(true);
    await t.flush();
    await t.wake();
    t.tick(20_000);
    t.say('user', 'como estamos?');
    t.tick(20_000); // 40 s depois da palavra, mas só 20 s depois da fala: ainda não
    expect(t.ends).toEqual([]);
    t.say('agent', 'Tudo normal.');
    t.tick(29_000);
    expect(t.ends).toEqual([]);
    t.tick(2_000);
    await t.flush();
    expect(t.ends).toEqual(['idle']);
    expect(t.state()).toMatchObject({ phase: 'listening', listening: true });
    expect(globalThis.__homefyWakeFake?.listening()).toBe(true);
  });

  it('o Jarvis ainda falando no fim do prazo não é silêncio: espera a frase acabar', async () => {
    const t = setup();
    t.controller.configure(CONFIG);
    t.controller.setEnabled(true);
    await t.flush();
    await t.wake();
    t.store.setState({ status: 'speaking' });
    t.tick(30_000);
    expect(t.ends).toEqual([]);
    t.store.setState({ status: 'idle' });
    t.tick(30_000);
    await t.flush();
    expect(t.ends).toEqual(['idle']);
  });

  it('o dono encerrando pelo botão também devolve a escuta; pausar durante a conversa não a derruba e a escuta fica pausada depois', async () => {
    const t = setup();
    t.controller.configure(CONFIG);
    t.controller.setEnabled(true);
    await t.flush();
    await t.wake();
    t.controller.pause(); // na conversa: não faz nada com a chamada
    expect(t.ends).toEqual([]);
    await t.voice.end('owner');
    await t.flush();
    expect(t.state()).toMatchObject({ phase: 'listening', listening: true });
    t.controller.pause();
    await t.flush();
    expect(t.state()).toMatchObject({ phase: 'paused', listening: false });
    expect(globalThis.__homefyWakeFake).toBeUndefined();
    t.controller.resume();
    await t.flush();
    expect(t.state()).toMatchObject({ phase: 'listening', listening: true });
  });

  it('a chamada que cai pelo prazo (1 h) com o dono falando é rediscada sem a palavra; sem fala, só volta a ouvir (INV-011)', async () => {
    const t = setup();
    t.controller.configure(CONFIG);
    t.controller.setEnabled(true);
    await t.flush();
    await t.wake(0.8);
    t.say('user', 'continua');
    t.drop('expired');
    await t.flush();
    expect(t.starts).toEqual([
      { wake: { model: 'fake', score: 0.8 } },
      { wake: { model: 'fake', score: 0.8 } },
    ]);
    expect(t.state().phase).toBe('calling');
    t.drop('expired'); // ninguém falou nesta: volta a ouvir
    await t.flush();
    expect(t.starts).toHaveLength(2);
    expect(t.state()).toMatchObject({ phase: 'listening', listening: true });
  });

  it('o detector que não liga (microfone negado) ou que cai: a escuta para, avisa, e retomar tenta de novo', async () => {
    let fail = true;
    const t = setup({
      factory: async () => {
        if (fail) {
          const error = new Error('Permission denied');
          error.name = 'NotAllowedError';
          throw error;
        }
        return createFakeWakeDetector();
      },
    });
    t.controller.configure(CONFIG);
    t.controller.setEnabled(true);
    await t.flush();
    expect(t.state()).toMatchObject({
      phase: 'paused',
      listening: false,
      error: WAKE_ERROR_TEXT.mic,
    });
    fail = false;
    t.controller.resume();
    await t.flush();
    expect(t.state()).toMatchObject({ phase: 'listening', listening: true, error: null });
    globalThis.__homefyWakeFake?.fail('o microfone sumiu');
    await t.flush();
    expect(t.state()).toMatchObject({
      phase: 'paused',
      listening: false,
      error: 'o microfone sumiu',
    });
    expect(t.starts).toEqual([]);
  });
});
