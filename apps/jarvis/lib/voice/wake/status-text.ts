/** O texto do estado da escuta na seção do painel (§13.1: estado nunca é só cor). Baixa junto com a seção, não na primeira carga. */
import type { WakeUiState } from './types';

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
