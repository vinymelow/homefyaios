/**
 * O que a conversa por voz mostra ao dono (§12.4, §13.1): o texto do estado e o que o anel do HUD faz. Funções puras sobre o
 * estado do transporte, para testar sem tela. Estado nunca é só cor: toda saída aqui é texto.
 *
 * Na Ultravox, `listening` quer dizer "o Jarvis aguarda a sua vez", mesmo com o microfone fechado. Como o microfone só abre
 * enquanto o dono segura o botão, "Ouvindo você" só vale com o microfone aberto; fora disso o texto manda segurar o botão.
 */
import type { HudState } from '@homefy/ui-tokens';
import type { VoicePhase } from './controller';
import type { VoiceStatus } from './transport';

export function voiceStatusText(status: VoiceStatus, talking: boolean): string {
  switch (status) {
    case 'disconnected':
      return 'Desconectado';
    case 'connecting':
      return 'Conectando…';
    case 'thinking':
      return 'Pensando…';
    case 'speaking':
      return 'Jarvis falando';
    case 'idle':
    case 'listening':
      return talking ? 'Ouvindo você' : 'Pronto: segure o botão para falar';
  }
}

export interface VoiceRing {
  state: HudState;
  /** Texto do centro quando o padrão do estado não diz o que a voz está fazendo. */
  center?: { title: string; subtitle: string };
}

/** O que o anel mostra durante a conversa; `null`: a voz não muda o anel (repouso, conectando, aguardando). */
export function voiceRing(
  phase: VoicePhase,
  status: VoiceStatus,
  talking: boolean,
): VoiceRing | null {
  if (phase !== 'active') return null;
  if (status === 'speaking') return { state: 'speaking' };
  if (status === 'thinking') {
    return { state: 'working', center: { title: 'PENSANDO', subtitle: 'Jarvis' } };
  }
  if (talking && (status === 'listening' || status === 'idle')) return { state: 'listening' };
  return null;
}
