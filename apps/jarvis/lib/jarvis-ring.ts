/**
 * O anel da home Jarvis (M12; ADR-054 ponto 1; §13.1): SETE estados, cada um com texto no centro (estado nunca é só cor, §12.5), desenhados
 * pelo mesmo `HudCore` do Núcleo (os estados visuais do HUD são os de `@homefy/ui-tokens`; aqui só se escolhe qual e o que está escrito).
 * Função pura sobre o que a tela já sabe: o kill switch, a conversa por voz, os cartões abertos e o que os agentes estão fazendo.
 *
 * Prioridade (o mais grave vence): parado (kill switch) > falando > ouvindo > pensando > executando (um agente trabalhando) > cartão pendente >
 * em espera.
 */
import type { HudState } from '@homefy/ui-tokens';
import type { VoicePhase } from './voice/controller';
import type { VoiceStatus } from './voice/transport';

export const JARVIS_RING_STATES = [
  'standby',
  'listening',
  'thinking',
  'speaking',
  'card_pending',
  'executing',
  'stopped',
] as const;
export type JarvisRingState = (typeof JARVIS_RING_STATES)[number];

export interface JarvisRingInput {
  /** O nível do kill switch (0 a 3). */
  level: number;
  voice: { phase: VoicePhase; status: VoiceStatus; talking: boolean };
  /** Cartões esperando o dono. */
  openCards: number;
  /** Tarefas de agente em andamento (do feed: `agent.task.started` sem o `finished`). */
  working: number;
}

export interface JarvisRing {
  state: JarvisRingState;
  /** O estado visual do HUD que o desenha. */
  hud: HudState;
  center: { title: string; subtitle: string };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function jarvisRing(input: JarvisRingInput): JarvisRing {
  if (input.level > 0) {
    return {
      state: 'stopped',
      hud: 'alert',
      center: { title: 'PARADO', subtitle: `kill switch nível ${input.level}` },
    };
  }
  const { phase, status, talking } = input.voice;
  if (phase === 'active' && status === 'speaking') {
    return { state: 'speaking', hud: 'speaking', center: { title: 'FALANDO', subtitle: 'Jarvis' } };
  }
  if (phase === 'active' && talking && (status === 'listening' || status === 'idle')) {
    return {
      state: 'listening',
      hud: 'listening',
      center: { title: 'OUVINDO', subtitle: 'fale agora' },
    };
  }
  if (
    (phase === 'active' && (status === 'thinking' || status === 'connecting')) ||
    phase === 'starting'
  ) {
    return { state: 'thinking', hud: 'working', center: { title: 'PENSANDO', subtitle: 'Jarvis' } };
  }
  if (input.working > 0) {
    return {
      state: 'executing',
      hud: 'working',
      center: {
        title: 'EXECUTANDO',
        subtitle: plural(input.working, 'agente trabalhando', 'agentes trabalhando'),
      },
    };
  }
  if (input.openCards > 0) {
    return {
      state: 'card_pending',
      hud: 'listening',
      center: {
        title: String(input.openCards),
        subtitle: input.openCards === 1 ? 'cartão espera você' : 'cartões esperam você',
      },
    };
  }
  return {
    state: 'standby',
    hud: 'idle',
    center: { title: 'EM ESPERA', subtitle: 'diga "Jarvis"' },
  };
}
