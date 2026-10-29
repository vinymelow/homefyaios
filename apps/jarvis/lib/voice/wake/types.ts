/**
 * Os tipos e o estado inicial da escuta em dois estágios (M12; ADR-054 ponto 3), num módulo MÍNIMO: a casca da tela (o provedor, o botão da
 * barra) importa só isto e o `lazy.ts`; o controlador de verdade, a máquina de estados e o detector só descem quando a escuta é ligada
 * (orçamento de JavaScript da primeira carga, INV-023).
 */
import type { StoreApi } from 'zustand/vanilla';
import type { WakeHit } from './detector';
import type { WakePhase } from './machine';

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

/** Onde este aparelho guarda a escolha ("on" ou "off"; ADR-054 ponto 3). */
export const WAKE_SETTING_KEY = 'hfy.voice.wake_word';

export interface WakeController {
  readonly store: StoreApi<WakeUiState>;
  /** Baixa o controlador de verdade (a tela da escuta o pede ao abrir); o estado passa a refletir este aparelho. Idempotente. */
  load(): Promise<void>;
  /** O provedor chama com o que a visão geral do servidor diz; antes disso nada ouve. */
  configure(config: WakeConfig): void;
  setEnabled(enabled: boolean): void;
  pause(): void;
  resume(): void;
  /** Para tudo (a casca está saindo). */
  dispose(): void;
}

export const INITIAL_WAKE_UI: WakeUiState = {
  capable: false,
  enabled: false,
  blocked: false,
  phase: 'off',
  listening: false,
  lastHit: null,
  error: null,
};
