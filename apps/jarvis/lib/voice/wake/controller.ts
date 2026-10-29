/**
 * A escuta em dois estágios (M12; ADR-054 ponto 3; INV-011, INV-013): o detector LOCAL ouve a palavra "Jarvis" sem rede; só então a
 * conversa paga da Ultravox abre (`voice.start({ wake })`), e ela fecha depois de `idleCloseSeconds` de silêncio (a Ultravox desliga
 * sozinha; este relógio é a reserva, porque a segurança não depende dela). Quando a chamada cai pelo prazo (1 h) com o dono falando, abre
 * outra sem exigir a palavra. A escolha é por aparelho e começa pelo padrão do servidor (desligada).
 *
 * A máquina de estados é pura (`machine.ts`); aqui ficam os efeitos: o detector, o controlador da voz e o relógio.
 */
import type { VoiceWake } from '@homefy/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { VoiceController, VoiceEndReason } from '../controller';
import {
  createWakeDetector,
  type WakeDetector,
  type WakeDetectorFactory,
  type WakeHit,
} from './detector';
import {
  idleDeadline,
  INITIAL_WAKE_STATE,
  reduceWake,
  type WakeEffect,
  type WakeEvent,
  type WakePhase,
} from './machine';
import {
  currentDeviceHints,
  isWakeCapableDevice,
  readWakeSetting,
  writeWakeSetting,
  type DeviceHints,
} from './settings';

export interface WakeConfig {
  /** O modo do servidor (`channels.voice.mode`): escolhe o detector de verdade ou o falso (INV-013). */
  mode: 'real' | 'fake';
  /** `channels.voice.idleCloseSeconds`. */
  idleCloseSeconds: number;
  /** `channels.voice.wakeWordDefault`: o padrão de um aparelho que ainda não escolheu. */
  serverDefault: boolean;
  /** A voz pode começar (`ready`); fora disso a escuta não abre chamada nenhuma e fica parada. */
  voiceReady: boolean;
}

export interface WakeUiState {
  /** Este aparelho é um computador capaz da escuta local. */
  capable: boolean;
  /** A escolha deste aparelho ("escuta sempre ligada"). */
  enabled: boolean;
  /** A escuta está ligada mas o servidor não deixa começar (sem teto, sem chave, teto do dia gasto). */
  blocked: boolean;
  phase: WakePhase;
  /** O detector está com o microfone aberto, ouvindo a palavra (nenhuma rede). */
  listening: boolean;
  lastHit: WakeHit | null;
  error: string | null;
}

export interface WakeControllerDeps {
  voice: VoiceController;
  detectorFactory?: WakeDetectorFactory;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  hints?: DeviceHints | null;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Rediscar depois do prazo (1 h) quando o dono estava falando. Padrão: sim. */
  redialAfterExpiry?: boolean;
}

export interface WakeController {
  readonly store: StoreApi<WakeUiState>;
  /** O provedor chama com o que a visão geral do servidor diz; antes disso nada ouve. */
  configure(config: WakeConfig): void;
  setEnabled(enabled: boolean): void;
  pause(): void;
  resume(): void;
  /** Para tudo (a casca está saindo). */
  dispose(): void;
}

const INITIAL_UI: WakeUiState = {
  capable: false,
  enabled: false,
  blocked: false,
  phase: 'off',
  listening: false,
  lastHit: null,
  error: null,
};

export const WAKE_ERROR_TEXT = {
  mic: 'Não consegui usar o microfone. Permita o microfone para este site e ligue a escuta de novo.',
  model: 'Não consegui carregar o detector local da palavra. A escuta ficou desligada.',
} as const;

export function createWakeController(deps: WakeControllerDeps): WakeController {
  const store = createStore<WakeUiState>(() => ({ ...INITIAL_UI }));
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const factory = deps.detectorFactory ?? createWakeDetector;
  const hints = deps.hints === undefined ? currentDeviceHints() : deps.hints;
  const storage = deps.storage === undefined ? safeLocalStorage() : deps.storage;

  let config: WakeConfig | null = null;
  let machine = INITIAL_WAKE_STATE;
  let detector: WakeDetector | null = null;
  let idleTimer: unknown = null;
  let lastHit: WakeHit | null = null;
  let seenOrdinals = new Set<number>();
  let disposed = false;

  const capable = hints !== null && isWakeCapableDevice(hints);
  store.setState({ capable });

  const dispatch = (event: WakeEvent): void => {
    if (disposed) return;
    const { state, effects } = reduceWake(machine, event, {
      redialAfterExpiry: deps.redialAfterExpiry ?? true,
    });
    machine = state;
    store.setState({ phase: state.phase });
    for (const effect of effects) void runEffect(effect);
    armIdleTimer();
  };

  async function runEffect(effect: WakeEffect): Promise<void> {
    switch (effect.kind) {
      case 'start_listening':
        await startListening();
        return;
      case 'stop_listening':
        await stopListening();
        return;
      case 'open_call': {
        const hit = lastHit ?? { model: 'unknown', score: 1 };
        const wake: VoiceWake = { model: hit.model, score: hit.score };
        seenOrdinals = new Set();
        await deps.voice.start({ wake });
        return;
      }
      case 'close_call':
        await deps.voice.end('owner');
        return;
    }
  }

  async function startListening(): Promise<void> {
    if (config === null || detector !== null) return;
    try {
      const next = await factory(config.mode);
      detector = next;
      await next.start({
        onWake(hit) {
          lastHit = hit;
          store.setState({ lastHit: hit, error: null });
          dispatch({ type: 'wake', at: now() });
        },
        onError(error) {
          store.setState({ error: error.message || WAKE_ERROR_TEXT.model, listening: false });
          void stopListening();
          machine = { ...machine, phase: 'paused' };
          store.setState({ phase: 'paused' });
        },
      });
      // O estado pode ter mudado enquanto o detector carregava (o dono desligou): não fica ouvindo à toa.
      if (machine.phase !== 'listening') {
        await stopListening();
        return;
      }
      store.setState({ listening: true, error: null });
    } catch (error) {
      detector = null;
      const message =
        error instanceof Error &&
        /permission|notallowed|denied|microfone/i.test(error.name + error.message)
          ? WAKE_ERROR_TEXT.mic
          : WAKE_ERROR_TEXT.model;
      store.setState({ error: message, listening: false, phase: 'paused' });
      machine = { ...machine, phase: 'paused' };
    }
  }

  async function stopListening(): Promise<void> {
    const current = detector;
    detector = null;
    store.setState({ listening: false });
    if (current !== null) await current.stop().catch(() => undefined);
  }

  function armIdleTimer(): void {
    if (idleTimer !== null) clearTimer(idleTimer);
    idleTimer = null;
    if (config === null) return;
    const deadline = idleDeadline(machine, config.idleCloseSeconds);
    if (deadline === null) return;
    const wait = Math.max(0, deadline - now());
    idleTimer = setTimer(() => {
      idleTimer = null;
      if (machine.phase !== 'calling') return;
      const { phase, status } = deps.voice.store.getState();
      // O Jarvis ainda falando não é silêncio: espera a frase acabar.
      if (phase === 'active' && status === 'speaking') {
        dispatch({ type: 'agent_spoke', at: now() });
        return;
      }
      if (phase === 'active' || phase === 'starting') void deps.voice.end('idle');
    }, wait);
  }

  /**
   * A conversa, vista pela escuta: o dono falou, o Jarvis falou, a chamada acabou (e por quê). Compara com o estado ANTERIOR que o
   * store entrega (um `voice.start` disparado daqui reentra nesta assinatura; um contador próprio ficaria errado).
   */
  const unsubscribe = deps.voice.store.subscribe((state, previous) => {
    if (machine.phase !== 'calling') return;
    for (const line of state.transcripts) {
      if (!line.final || seenOrdinals.has(line.ordinal)) continue;
      seenOrdinals.add(line.ordinal);
      dispatch({ type: line.speaker === 'user' ? 'user_spoke' : 'agent_spoke', at: now() });
    }
    if (state.status === 'speaking' && previous.status !== 'speaking') {
      dispatch({ type: 'agent_spoke', at: now() });
    }
    if (state.phase === 'idle' && previous.phase !== 'idle') {
      const reason: VoiceEndReason = state.lastEnd?.reason ?? 'dropped';
      dispatch({ type: 'call_ended', reason, at: now() });
    }
  });

  function apply(): void {
    if (config === null) return;
    const { enabled } = store.getState();
    const blocked = enabled && capable && !config.voiceReady;
    store.setState({ blocked });
    const shouldRun = enabled && capable && config.voiceReady;
    if (shouldRun && machine.phase === 'off') dispatch({ type: 'enable', at: now() });
    if (!shouldRun && machine.phase !== 'off') dispatch({ type: 'disable' });
  }

  return {
    store,
    configure(next) {
      const first = config === null;
      config = next;
      if (first) store.setState({ enabled: readWakeSetting(storage, next.serverDefault) });
      apply();
    },
    setEnabled(enabled) {
      writeWakeSetting(storage, enabled);
      store.setState({ enabled, error: null });
      apply();
    },
    pause() {
      dispatch({ type: 'pause' });
    },
    resume() {
      store.setState({ error: null });
      dispatch({ type: 'resume' });
    },
    dispose() {
      disposed = true;
      unsubscribe();
      if (idleTimer !== null) clearTimer(idleTimer);
      void stopListening();
    },
  };
}

function safeLocalStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
