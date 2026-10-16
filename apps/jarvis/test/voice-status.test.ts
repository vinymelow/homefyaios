/**
 * O que a conversa por voz mostra (§12.4, §13.1; INV-026): texto do estado e movimento do anel, sempre em palavras. Na Ultravox,
 * `listening` é "o Jarvis aguarda a sua vez" mesmo com o microfone fechado; "Ouvindo você" só vale com o microfone aberto.
 */
import { HUD_STATES } from '@homefy/ui-tokens';
import { describe, expect, it } from 'vitest';
import type { VoicePhase } from '@/lib/voice/controller';
import { voiceRing, voiceStatusText } from '@/lib/voice/status';
import type { VoiceStatus } from '@/lib/voice/transport';

const STATUSES: VoiceStatus[] = [
  'disconnected',
  'connecting',
  'idle',
  'listening',
  'thinking',
  'speaking',
];

describe('voiceStatusText', () => {
  it('diz algo para cada estado (nunca só cor) e nunca fica vazio', () => {
    for (const status of STATUSES) {
      for (const talking of [false, true]) {
        expect(voiceStatusText(status, talking).length).toBeGreaterThan(3);
      }
    }
  });

  it('"Ouvindo você" só com o microfone aberto; fechado, manda segurar o botão', () => {
    expect(voiceStatusText('listening', true)).toBe('Ouvindo você');
    expect(voiceStatusText('idle', true)).toBe('Ouvindo você');
    expect(voiceStatusText('listening', false)).toBe('Pronto: segure o botão para falar');
    expect(voiceStatusText('idle', false)).toBe('Pronto: segure o botão para falar');
  });

  it('pensando e falando valem com o microfone aberto ou não', () => {
    expect(voiceStatusText('thinking', false)).toBe('Pensando…');
    expect(voiceStatusText('thinking', true)).toBe('Pensando…');
    expect(voiceStatusText('speaking', false)).toBe('Jarvis falando');
    expect(voiceStatusText('connecting', false)).toBe('Conectando…');
    expect(voiceStatusText('disconnected', false)).toBe('Desconectado');
  });
});

describe('voiceRing', () => {
  it('fora de uma conversa ativa a voz não mexe no anel', () => {
    for (const phase of ['idle', 'starting', 'ending'] as VoicePhase[]) {
      for (const status of STATUSES) expect(voiceRing(phase, status, true)).toBeNull();
    }
  });

  it('falando: o anel fala; pensando: trabalha, com "PENSANDO" no centro', () => {
    expect(voiceRing('active', 'speaking', false)).toEqual({ state: 'speaking' });
    expect(voiceRing('active', 'thinking', false)).toEqual({
      state: 'working',
      center: { title: 'PENSANDO', subtitle: 'Jarvis' },
    });
  });

  it('ouvindo só com o microfone aberto; aguardando com o microfone fechado não muda o anel', () => {
    expect(voiceRing('active', 'listening', true)).toEqual({ state: 'listening' });
    expect(voiceRing('active', 'idle', true)).toEqual({ state: 'listening' });
    expect(voiceRing('active', 'listening', false)).toBeNull();
    expect(voiceRing('active', 'idle', false)).toBeNull();
    expect(voiceRing('active', 'connecting', true)).toBeNull();
  });

  it('só devolve estados que o HUD conhece', () => {
    for (const status of STATUSES) {
      const ring = voiceRing('active', status, true);
      if (ring) expect(HUD_STATES).toContain(ring.state);
    }
  });
});
