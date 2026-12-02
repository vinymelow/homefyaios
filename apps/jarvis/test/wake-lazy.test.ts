/**
 * A escuta carregada sob demanda (M12; INV-023, INV-011): desligada (o padrão) o controlador de verdade NEM é carregado (nenhum byte na primeira
 * carga); com a escolha do aparelho ligada, ou quando a tela da escuta o pede, ele desce uma vez e o estado do invólucro espelha o dele.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand/vanilla';
import { INITIAL_VOICE_STATE, type VoiceController, type VoiceState } from '@/lib/voice/controller';
import { createFakeWakeDetector } from '@/lib/voice/wake/fake-detector';
import { createLazyWakeController } from '@/lib/voice/wake/lazy';
import type { DeviceHints } from '@/lib/voice/wake/settings';

const DESKTOP: DeviceHints = {
  userAgent: 'Mozilla/5.0 (Macintosh) Chrome/130',
  maxTouchPoints: 0,
  finePointer: true,
  hasAudioWorklet: true,
  hasWasm: true,
};
const CONFIG = {
  mode: 'fake',
  idleCloseSeconds: 30,
  serverDefault: false,
  voiceReady: true,
} as const;

const made: { dispose(): void }[] = [];
afterEach(() => {
  for (const controller of made.splice(0)) controller.dispose();
  globalThis.__homefyWakeFake = undefined; // um teste não herda o microfone falso do outro
});

function setup(saved?: 'on' | 'off', hints: DeviceHints = DESKTOP) {
  const store = createStore<VoiceState>(() => ({ ...INITIAL_VOICE_STATE }));
  const voice = {
    store,
    start: vi.fn(async () => undefined),
    end: vi.fn(async () => undefined),
    setTalking: () => undefined,
    setHandsFree: () => undefined,
    sendText: () => Promise.resolve({ untrusted: false }),
    dismissShownCard: () => undefined,
    endOnPageHide: () => undefined,
    adoptStale: async () => undefined,
  } as VoiceController;
  const memory = new Map<string, string>(saved ? [['hfy.voice.wake_word', saved]] : []);
  const load = vi.fn(async () => {
    const module = await import('@/lib/voice/wake/controller');
    return {
      createWakeController: (d: Parameters<typeof module.createWakeController>[0]) =>
        module.createWakeController({
          ...d,
          hints,
          detectorFactory: async () => createFakeWakeDetector(),
        }),
    };
  });
  const controller = createLazyWakeController({
    voice,
    load,
    storage: {
      getItem: (k) => memory.get(k) ?? null,
      setItem: (k, v) => void memory.set(k, v),
      removeItem: (k) => void memory.delete(k),
    },
  });
  made.push(controller);
  const flush = () => new Promise((resolve) => setTimeout(resolve, 5));
  const until = (check: () => void) => vi.waitFor(check, { timeout: 5_000 });
  const state = () => controller.store.getState();
  return { controller, load, flush, until, memory, state };
}

describe('nenhum byte antes de ligar', () => {
  it('desligada (o padrão), a escuta nem carrega o controlador; o estado é o inicial', async () => {
    const t = setup();
    t.controller.configure(CONFIG);
    await t.flush();
    expect(t.load).not.toHaveBeenCalled();
    expect(t.state()).toMatchObject({ enabled: false, phase: 'off', listening: false });
  });

  it('a escolha "desligada" gravada vence o padrão ligado do servidor; sem escolha, vale o padrão', async () => {
    const off = setup('off');
    off.controller.configure({ ...CONFIG, serverDefault: true });
    await off.flush();
    expect(off.load).not.toHaveBeenCalled();
    const byDefault = setup();
    byDefault.controller.configure({ ...CONFIG, serverDefault: true });
    await byDefault.until(() => expect(byDefault.state()).toMatchObject({ phase: 'listening' }));
    expect(byDefault.load).toHaveBeenCalledTimes(1);
  });

  it('a tela da escuta pede o controlador (`load`) e passa a ver o estado deste aparelho; num celular, `capable` é falso', async () => {
    const t = setup(undefined, { ...DESKTOP, userAgent: 'Mozilla/5.0 (iPhone)' });
    t.controller.configure(CONFIG);
    await t.controller.load();
    expect(t.load).toHaveBeenCalledTimes(1);
    await t.controller.load();
    expect(t.load).toHaveBeenCalledTimes(1); // uma vez só
    expect(t.state()).toMatchObject({ capable: false, enabled: false, phase: 'off' });
    t.controller.setEnabled(true); // num celular, ligar não ouve nada
    await t.flush();
    expect(t.state()).toMatchObject({ capable: false, phase: 'off', listening: false });
    expect(globalThis.__homefyWakeFake).toBeUndefined();
  });
});

describe('ligada, o controlador desce uma vez e o estado é espelhado', () => {
  it('ligar guarda a escolha, carrega e escuta; pausar e retomar passam ao controlador de verdade; desligar para tudo', async () => {
    const t = setup();
    t.controller.configure(CONFIG);
    t.controller.setEnabled(true);
    await t.until(() => expect(t.state()).toMatchObject({ phase: 'listening', listening: true }));
    expect(t.memory.get('hfy.voice.wake_word')).toBe('on');
    expect(t.load).toHaveBeenCalledTimes(1);
    t.controller.pause();
    await t.until(() => expect(t.state()).toMatchObject({ phase: 'paused', listening: false }));
    t.controller.resume();
    await t.until(() => expect(t.state().phase).toBe('listening'));
    t.controller.setEnabled(false);
    await t.until(() => expect(t.state()).toMatchObject({ enabled: false, phase: 'off' }));
    expect(t.memory.get('hfy.voice.wake_word')).toBe('off');
    expect(t.load).toHaveBeenCalledTimes(1);
  });

  it('com a voz sem teto, a escolha ligada fica à espera (sem microfone); quando o servidor libera, a escuta começa', async () => {
    const t = setup('on');
    t.controller.configure({ ...CONFIG, voiceReady: false });
    await t.until(() =>
      expect(t.state()).toMatchObject({ enabled: true, blocked: true, phase: 'off' }),
    );
    expect(globalThis.__homefyWakeFake).toBeUndefined();
    t.controller.configure(CONFIG);
    await t.until(() => expect(t.state()).toMatchObject({ blocked: false, phase: 'listening' }));
  });

  it('desligar enquanto ainda carrega não deixa o microfone aberto', async () => {
    const t = setup('on');
    t.controller.configure(CONFIG);
    t.controller.setEnabled(false); // antes de o carregamento terminar
    await t.until(() => expect(t.load).toHaveBeenCalled());
    await t.flush();
    expect(t.state()).toMatchObject({ enabled: false, listening: false });
    expect(globalThis.__homefyWakeFake).toBeUndefined();
  });
});
