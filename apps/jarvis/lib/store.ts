/**
 * Estado de INTERFACE (Zustand, ADR-013). Os dados do servidor ficam no TanStack Query; aqui só o que é da tela:
 * a conexão em tempo real e o que a paleta de comandos pede a outras telas (§12.2, §12.4). A voz tem o seu próprio
 * controlador (`lib/voice`).
 *
 * Os "pedidos" da paleta são PEDIDOS, nunca decisões: armar a resposta de um cartão, abrir a confirmação do kill switch
 * e preencher o formulário de produto. Quem os recebe os consome (zera o pedido) e continua exigindo a confirmação do dono.
 */
import type { CardDecision } from '@homefy/contracts';
import { create } from 'zustand';
import type { ConnectionStatus } from './event-stream';

/** "Aprovar 214" na paleta: o cartão abre com a resposta ARMADA (como a tecla A), esperando a confirmação (G-61). */
export interface ArmRequest {
  code: number;
  decision: CardDecision;
}

/** "Parar" na paleta: abre a confirmação do kill switch com o nível já escolhido (`null`: só abre, como o "retomar"). */
export interface KillswitchRequest {
  level: 1 | 2 | 3 | null;
  /** Cada pedido tem o seu: dois "parar" seguidos abrem a confirmação duas vezes. */
  nonce: number;
}

/** "Produto <link>" na paleta: o formulário de "Novo produto" abre com estes campos. */
export interface SubmitPrefill {
  sourceUrl: string;
  supplier: string;
  notes: string;
}

interface JarvisState {
  connection: ConnectionStatus;
  setConnection: (connection: ConnectionStatus) => void;

  armRequest: ArmRequest | null;
  requestArm: (request: ArmRequest) => void;
  clearArmRequest: () => void;

  killswitchRequest: KillswitchRequest | null;
  requestKillswitch: (level: 1 | 2 | 3 | null) => void;
  clearKillswitchRequest: () => void;

  submitPrefill: SubmitPrefill | null;
  setSubmitPrefill: (prefill: SubmitPrefill) => void;
  clearSubmitPrefill: () => void;
}

let nonce = 0;

export const useJarvisStore = create<JarvisState>((set) => ({
  connection: 'connecting',
  setConnection: (connection) => set({ connection }),

  armRequest: null,
  requestArm: (request) => set({ armRequest: request }),
  clearArmRequest: () => set({ armRequest: null }),

  killswitchRequest: null,
  requestKillswitch: (level) => set({ killswitchRequest: { level, nonce: (nonce += 1) } }),
  clearKillswitchRequest: () => set({ killswitchRequest: null }),

  submitPrefill: null,
  setSubmitPrefill: (prefill) => set({ submitPrefill: prefill }),
  clearSubmitPrefill: () => set({ submitPrefill: null }),
}));

/** Decisões ficam desativadas enquanto os dados podem estar atrasados (§12.2). */
export const selectIsStale = (state: JarvisState): boolean => state.connection === 'stale';
