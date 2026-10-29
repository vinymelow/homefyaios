/**
 * A máquina da escuta em dois estágios (M12; ADR-054 ponto 3; INV-011): pura, cada caminho percorrido sem relógio nem DOM.
 *   - `listening` não abre rede: só `wake` leva a `open_call`;
 *   - o silêncio fecha a chamada e a escuta volta; pausar não derruba a conversa; desligar derruba tudo;
 *   - a queda pelo prazo (1 h) com o dono falando redisca; sem fala, não (o padrão seguro é parar).
 */
import { describe, expect, it } from 'vitest';
import {
  idleDeadline,
  INITIAL_WAKE_STATE,
  reduceWake,
  type WakeEvent,
  type WakeState,
} from '@/lib/voice/wake/machine';

const run = (events: WakeEvent[], state: WakeState = INITIAL_WAKE_STATE, redial = true) => {
  const effects: string[] = [];
  let current = state;
  for (const event of events) {
    const next = reduceWake(current, event, { redialAfterExpiry: redial });
    current = next.state;
    effects.push(...next.effects.map((e) => ('redial' in e ? `${e.kind}:${e.redial}` : e.kind)));
  }
  return { state: current, effects };
};

describe('ligar, pausar, desligar', () => {
  it('ligar começa a ouvir; pausar para o microfone sem desligar a escolha; retomar volta a ouvir', () => {
    const on = run([{ type: 'enable', at: 0 }]);
    expect(on.state.phase).toBe('listening');
    expect(on.effects).toEqual(['start_listening']);
    const paused = run([{ type: 'pause' }], on.state);
    expect(paused.state.phase).toBe('paused');
    expect(paused.effects).toEqual(['stop_listening']);
    const back = run([{ type: 'resume' }], paused.state);
    expect(back.state.phase).toBe('listening');
    expect(back.effects).toEqual(['start_listening']);
  });

  it('desligar em qualquer estado volta a `off`, parando o microfone ou fechando a conversa', () => {
    expect(run([{ type: 'enable', at: 0 }, { type: 'disable' }]).effects).toEqual([
      'start_listening',
      'stop_listening',
    ]);
    const calling = run([
      { type: 'enable', at: 0 },
      { type: 'wake', at: 1 },
    ]);
    expect(run([{ type: 'disable' }], calling.state).effects).toEqual(['close_call']);
    expect(run([{ type: 'disable' }]).effects).toEqual([]); // já desligada: nada
  });

  it('eventos fora de lugar não fazem nada: wake sem ouvir, pausa na conversa, fala sem conversa', () => {
    expect(run([{ type: 'wake', at: 0 }])).toEqual({ state: INITIAL_WAKE_STATE, effects: [] });
    const calling = run([
      { type: 'enable', at: 0 },
      { type: 'wake', at: 1 },
    ]).state;
    expect(run([{ type: 'pause' }], calling)).toEqual({ state: calling, effects: [] });
    expect(run([{ type: 'user_spoke', at: 5 }]).effects).toEqual([]);
  });
});

describe('a palavra abre a conversa, o silêncio a fecha', () => {
  it('wake para de ouvir (um microfone só) e abre a chamada; nenhuma rede antes disso', () => {
    const { state, effects } = run([
      { type: 'enable', at: 0 },
      { type: 'wake', at: 1_000 },
    ]);
    expect(effects).toEqual(['start_listening', 'stop_listening', 'open_call:false']);
    expect(state).toEqual({ phase: 'calling', lastActivityAt: 1_000, spokeInCall: false });
  });

  it('o prazo do silêncio conta da última fala, do dono ou do Jarvis, e não existe fora da conversa', () => {
    const calling = run([
      { type: 'enable', at: 0 },
      { type: 'wake', at: 1_000 },
    ]).state;
    expect(idleDeadline(calling, 30)).toBe(31_000);
    const spoke = run([{ type: 'user_spoke', at: 20_000 }], calling).state;
    expect(idleDeadline(spoke, 30)).toBe(50_000);
    expect(spoke.spokeInCall).toBe(true);
    const agent = run([{ type: 'agent_spoke', at: 40_000 }], spoke).state;
    expect(idleDeadline(agent, 30)).toBe(70_000);
    expect(idleDeadline(INITIAL_WAKE_STATE, 30)).toBeNull();
  });

  it('a conversa acabou (silêncio, dono, queda): a escuta volta sozinha', () => {
    const calling = run([
      { type: 'enable', at: 0 },
      { type: 'wake', at: 1 },
    ]).state;
    for (const reason of ['idle', 'owner', 'dropped', 'failed'] as const) {
      const out = run([{ type: 'call_ended', reason, at: 99 }], calling);
      expect(out.state.phase, reason).toBe('listening');
      expect(out.effects, reason).toEqual(['start_listening']);
    }
  });

  it('a queda pelo prazo com o dono falando redisca sem a palavra; sem fala, ou com o redial desligado, volta a ouvir', () => {
    const talking = run([
      { type: 'enable', at: 0 },
      { type: 'wake', at: 1 },
      { type: 'user_spoke', at: 3_500_000 },
    ]).state;
    const redialed = run([{ type: 'call_ended', reason: 'expired', at: 3_600_000 }], talking);
    expect(redialed.effects).toEqual(['open_call:true']);
    expect(redialed.state).toEqual({
      phase: 'calling',
      lastActivityAt: 3_600_000,
      spokeInCall: false,
    });
    const silent = run([
      { type: 'enable', at: 0 },
      { type: 'wake', at: 1 },
    ]).state;
    expect(run([{ type: 'call_ended', reason: 'expired', at: 2 }], silent).effects).toEqual([
      'start_listening',
    ]);
    expect(run([{ type: 'call_ended', reason: 'expired', at: 2 }], talking, false).effects).toEqual(
      ['start_listening'],
    );
  });
});
