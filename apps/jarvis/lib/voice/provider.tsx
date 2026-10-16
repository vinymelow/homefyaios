'use client';

/**
 * A casca da voz (§12.2, §12.4): UM controlador por tela, compartilhado pelo botão, pelo painel e pelo anel do HUD, mais dois
 * cuidados que não pertencem a nenhum deles: encerrar a chamada quando a aba fecha e fechar a que sobrou de uma recarga.
 * Sem o provedor (testes de outros componentes), `useVoice` devolve um controlador inerte em repouso.
 */
import { OverviewResponse } from '@homefy/contracts';
import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { apiGet } from '../api';
import {
  createVoiceController,
  INITIAL_VOICE_STATE,
  type VoiceController,
  type VoiceState,
} from './controller';

const VoiceContext = createContext<VoiceController | null>(null);

const INERT: VoiceController = {
  store: createVoiceController({
    createSession: () => Promise.reject(new Error('a voz não está montada')),
    endSession: () => Promise.resolve(),
    reportHeard: () => Promise.resolve(),
    createTransport: () => Promise.reject(new Error('a voz não está montada')),
    storage: null,
  }).store,
  start: () => Promise.resolve(),
  end: () => Promise.resolve(),
  setTalking: () => undefined,
  dismissShownCard: () => undefined,
  endOnPageHide: () => undefined,
  adoptStale: () => Promise.resolve(),
};

function VoiceLifecycle({ controller }: { controller: VoiceController }): null {
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => apiGet('/api/overview', OverviewResponse),
  });
  const openCallId = overview.data?.channels.voice.openCall?.callId ?? null;

  useEffect(() => {
    void controller.adoptStale(openCallId);
  }, [controller, openCallId]);

  useEffect(() => {
    const leave = (): void => controller.endOnPageHide();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      controller.endOnPageHide();
    };
  }, [controller]);
  return null;
}

export function VoiceProvider({
  controller,
  children,
}: {
  /** Os testes passam o seu; em produção o provedor cria um com o cliente de verdade. */
  controller?: VoiceController;
  children: ReactNode;
}): ReactNode {
  const [own] = useState(() => controller ?? createVoiceController());
  return (
    <VoiceContext.Provider value={own}>
      <VoiceLifecycle controller={own} />
      {children}
    </VoiceContext.Provider>
  );
}

export function useVoiceController(): VoiceController {
  return useContext(VoiceContext) ?? INERT;
}

/** O estado da conversa por voz (em repouso, sem provedor). */
export function useVoice(): VoiceState & { controller: VoiceController } {
  const controller = useVoiceController();
  const state = useStore(controller.store);
  return { ...state, controller };
}

export { INITIAL_VOICE_STATE };
