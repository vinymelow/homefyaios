/**
 * O que a escuta em dois estágios mostra ao dono (M12; §13.1: estado nunca é só cor, toda saída aqui é texto). Funções puras sobre o estado
 * do controlador da escuta e a fase da conversa.
 */
import type { VoicePhase } from '../controller';
import type { WakeUiState } from './controller';

export function wakeStatusText(
  wake: Pick<WakeUiState, 'phase' | 'listening' | 'blocked' | 'error'>,
): string {
  if (wake.error) return 'Escuta parada';
  if (wake.blocked) return 'Escuta à espera: a voz não pode começar agora (veja acima)';
  switch (wake.phase) {
    case 'off':
      return 'Escuta desligada';
    case 'paused':
      return 'Escuta pausada';
    case 'listening':
      return wake.listening ? 'Ouvindo a palavra «Jarvis» (sem rede)' : 'Ligando a escuta…';
    case 'calling':
      return 'Na conversa';
  }
}

export interface WakeIndicator {
  state: 'listening' | 'paused' | 'calling' | 'blocked';
  label: string;
}

/** O indicador do microfone na barra (sempre à vista); `null` quando a escuta está desligada ou este aparelho não a tem. */
export function wakeIndicator(
  wake: Pick<WakeUiState, 'capable' | 'enabled' | 'phase' | 'listening' | 'blocked' | 'error'>,
  voicePhase: VoicePhase,
): WakeIndicator | null {
  if (!wake.capable || !wake.enabled) return null;
  if (voicePhase !== 'idle' || wake.phase === 'calling')
    return { state: 'calling', label: 'Na conversa' };
  if (wake.blocked || wake.error) return { state: 'blocked', label: 'Escuta parada' };
  if (wake.phase === 'listening' && wake.listening)
    return { state: 'listening', label: 'Ouvindo «Jarvis»' };
  return { state: 'paused', label: 'Escuta pausada' };
}
