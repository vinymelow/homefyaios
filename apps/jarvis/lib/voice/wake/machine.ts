/**
 * A máquina de estados da escuta em dois estágios (M12; ADR-054 ponto 3), PURA: sem relógio nem DOM, para o teste percorrer cada caminho.
 *
 *   off ──liga──▶ listening ──wake──▶ calling ──silêncio de `idleCloseSeconds`──▶ listening
 *                    │ pausa                 │ a chamada caiu pelo prazo (1 h) com o dono falando ──▶ redial (abre outra, sem palavra)
 *                 paused ◀──retoma──┘        │ o dono encerrou / pausou ──▶ listening ou paused
 *
 * `listening` NÃO tem rede: só o microfone local e os modelos. A rede só começa em `calling` (a sessão da Ultravox).
 */

export type WakePhase = 'off' | 'listening' | 'paused' | 'calling';

export interface WakeState {
  phase: WakePhase;
  /** O instante (ms) da última atividade do dono na chamada (fala final dele, ou a abertura); `null` fora de `calling`. */
  lastActivityAt: number | null;
  /** O dono falou nesta chamada (uma queda pelo prazo com fala recente justifica rediscar). */
  spokeInCall: boolean;
}

export const INITIAL_WAKE_STATE: WakeState = {
  phase: 'off',
  lastActivityAt: null,
  spokeInCall: false,
};

export type WakeEvent =
  | { type: 'enable'; at: number }
  | { type: 'disable' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'wake'; at: number }
  | { type: 'user_spoke'; at: number }
  | { type: 'agent_spoke'; at: number }
  | { type: 'call_ended'; reason: 'owner' | 'idle' | 'expired' | 'dropped' | 'failed'; at: number };

export type WakeEffect =
  | { kind: 'start_listening' }
  | { kind: 'stop_listening' }
  | { kind: 'open_call'; redial: boolean }
  | { kind: 'close_call' };

export interface Transition {
  state: WakeState;
  effects: WakeEffect[];
}

const same = (state: WakeState): Transition => ({ state, effects: [] });

export function reduceWake(
  state: WakeState,
  event: WakeEvent,
  options: { redialAfterExpiry: boolean },
): Transition {
  switch (event.type) {
    case 'enable':
      if (state.phase !== 'off') return same(state);
      return {
        state: { phase: 'listening', lastActivityAt: null, spokeInCall: false },
        effects: [{ kind: 'start_listening' }],
      };
    case 'disable':
      if (state.phase === 'off') return same(state);
      return {
        state: INITIAL_WAKE_STATE,
        effects: [
          ...(state.phase === 'listening' ? [{ kind: 'stop_listening' } as const] : []),
          ...(state.phase === 'calling' ? [{ kind: 'close_call' } as const] : []),
        ],
      };
    case 'pause':
      // Pausar a escuta não derruba uma conversa em andamento: ela termina pelo dono ou pelo silêncio, e aí a escuta fica pausada.
      if (state.phase === 'listening') {
        return { state: { ...state, phase: 'paused' }, effects: [{ kind: 'stop_listening' }] };
      }
      return same(state);
    case 'resume':
      if (state.phase !== 'paused') return same(state);
      return { state: { ...state, phase: 'listening' }, effects: [{ kind: 'start_listening' }] };
    case 'wake':
      if (state.phase !== 'listening') return same(state);
      return {
        state: { phase: 'calling', lastActivityAt: event.at, spokeInCall: false },
        effects: [{ kind: 'stop_listening' }, { kind: 'open_call', redial: false }],
      };
    case 'user_spoke':
      if (state.phase !== 'calling') return same(state);
      return same({ ...state, lastActivityAt: event.at, spokeInCall: true });
    case 'agent_spoke':
      // O Jarvis falando também adia o fecho: o silêncio é dos dois lados.
      if (state.phase !== 'calling') return same(state);
      return same({ ...state, lastActivityAt: event.at });
    case 'call_ended': {
      if (state.phase !== 'calling') return same(state);
      // O prazo da chamada (1 h) venceu no meio da conversa: abre outra sem exigir a palavra de novo.
      if (event.reason === 'expired' && options.redialAfterExpiry && state.spokeInCall) {
        return {
          state: { phase: 'calling', lastActivityAt: event.at, spokeInCall: false },
          effects: [{ kind: 'open_call', redial: true }],
        };
      }
      return {
        state: { phase: 'listening', lastActivityAt: null, spokeInCall: false },
        effects: [{ kind: 'start_listening' }],
      };
    }
  }
}

/** O instante em que a chamada deve fechar por silêncio, ou `null` fora de `calling`. */
export function idleDeadline(state: WakeState, idleCloseSeconds: number): number | null {
  if (state.phase !== 'calling' || state.lastActivityAt === null) return null;
  return state.lastActivityAt + idleCloseSeconds * 1000;
}
