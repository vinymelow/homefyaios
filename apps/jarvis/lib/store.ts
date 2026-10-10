/**
 * Estado de INTERFACE (Zustand, ADR-013). Os dados do servidor ficam no TanStack Query; aqui só o que é da tela:
 * a conexão em tempo real e (nos marcos seguintes) o HUD por voz, o produto em foco e a paleta de comandos.
 */
import { create } from 'zustand';
import type { ConnectionStatus } from './event-stream';

interface JarvisState {
  connection: ConnectionStatus;
  setConnection: (connection: ConnectionStatus) => void;
}

export const useJarvisStore = create<JarvisState>((set) => ({
  connection: 'connecting',
  setConnection: (connection) => set({ connection }),
}));

/** Decisões ficam desativadas enquanto os dados podem estar atrasados (§12.2). */
export const selectIsStale = (state: JarvisState): boolean => state.connection === 'stale';
