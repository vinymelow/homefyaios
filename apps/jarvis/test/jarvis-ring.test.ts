/** O anel da home Jarvis (M12; ADR-054 ponto 1): sete estados, cada um com texto, e a prioridade do mais grave. */
import { describe, expect, it } from 'vitest';
import { JARVIS_RING_STATES, jarvisRing, type JarvisRingInput } from '@/lib/jarvis-ring';

const idle: JarvisRingInput = {
  level: 0,
  voice: { phase: 'idle', status: 'disconnected', talking: false },
  openCards: 0,
  working: 0,
};
const active = (status: JarvisRingInput['voice']['status'], talking = false) => ({
  ...idle,
  voice: { phase: 'active' as const, status, talking },
});

describe('jarvisRing', () => {
  it('tem sete estados', () => {
    expect(JARVIS_RING_STATES).toHaveLength(7);
  });

  it('em espera: nada pendente, voz em repouso', () => {
    expect(jarvisRing(idle)).toMatchObject({
      state: 'standby',
      hud: 'idle',
      center: { title: 'EM ESPERA' },
    });
  });

  it('cartão pendente: o número de cartões no centro', () => {
    expect(jarvisRing({ ...idle, openCards: 1 })).toMatchObject({
      state: 'card_pending',
      center: { title: '1', subtitle: 'cartão espera você' },
    });
    expect(jarvisRing({ ...idle, openCards: 3 }).center.subtitle).toBe('cartões esperam você');
  });

  it('executando: um agente trabalhando vale mais que o cartão pendente', () => {
    expect(jarvisRing({ ...idle, openCards: 2, working: 1 })).toMatchObject({
      state: 'executing',
      hud: 'working',
      center: { title: 'EXECUTANDO', subtitle: '1 agente trabalhando' },
    });
  });

  it('a conversa: ouvindo só com o microfone aberto; pensando; falando', () => {
    expect(jarvisRing(active('listening')).state).toBe('standby');
    expect(jarvisRing(active('listening', true))).toMatchObject({
      state: 'listening',
      hud: 'listening',
    });
    expect(jarvisRing(active('thinking'))).toMatchObject({
      state: 'thinking',
      center: { title: 'PENSANDO' },
    });
    expect(
      jarvisRing({ ...idle, voice: { phase: 'starting', status: 'connecting', talking: false } })
        .state,
    ).toBe('thinking');
    expect(jarvisRing(active('speaking'))).toMatchObject({ state: 'speaking', hud: 'speaking' });
  });

  it('parado: o kill switch vale mais que tudo, com o nível escrito', () => {
    expect(jarvisRing({ ...active('speaking'), level: 2, working: 3 })).toMatchObject({
      state: 'stopped',
      hud: 'alert',
      center: { title: 'PARADO', subtitle: 'kill switch nível 2' },
    });
  });
});
