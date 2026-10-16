/**
 * A conversa por voz do Jarvis (ADR-040; INV-026). Um controlador por casca: cria a sessão no servidor, entra na chamada pelo
 * transporte, mantém o estado que o botão, o painel e o anel do HUD mostram, relata ao servidor a fala final do dono (a prova de fala
 * do `decide`) e encerra a chamada ao sair. A tela não decide nada: quem confirma uma decisão é o servidor, e só depois de o Jarvis
 * relatar ter ouvido a frase.
 *
 * O servidor é o dono do teto de minutos e do prazo; aqui só se conduz a interação e se mostra o motivo quando ele recusa.
 */
import {
  VoiceEndResponse,
  VoiceHeardResponse,
  VoiceSessionResponse,
  type VoiceMode,
} from '@homefy/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { ApiError, apiPost, errorMessage } from '../api';
import {
  createVoiceTransport,
  type VoiceStatus,
  type VoiceTranscript,
  type VoiceTransport,
} from './transport';

export type VoicePhase = 'idle' | 'starting' | 'active' | 'ending';

export interface VoiceState {
  phase: VoicePhase;
  callId: string | null;
  mode: VoiceMode | null;
  /** O estado do transporte (o que o anel mostra: ouvindo, pensando, falando). */
  status: VoiceStatus;
  /** O microfone está aberto (o dono segura o botão ou o travou aberto). */
  talking: boolean;
  /** As falas, da mais antiga para a mais nova (as últimas `MAX_TRANSCRIPTS`). */
  transcripts: VoiceTranscript[];
  /** O cartão que o modelo pediu para mostrar (`show_card`). */
  shownCard: number | null;
  /** Texto para o dono ler quando a conversa não começou ou caiu. */
  error: string | null;
}

export const INITIAL_VOICE_STATE: VoiceState = {
  phase: 'idle',
  callId: null,
  mode: null,
  status: 'disconnected',
  talking: false,
  transcripts: [],
  shownCard: null,
  error: null,
};

export const MAX_TRANSCRIPTS = 40;
/** Onde a aba lembra qual chamada abriu, para encerrar a que sobrou de uma recarga (sessionStorage: só desta aba). */
export const VOICE_CALL_STORAGE_KEY = 'hfy.voice.call';

export interface VoiceControllerDeps {
  createSession(): Promise<VoiceSessionResponse>;
  endSession(callId: string, options?: { keepalive?: boolean }): Promise<void>;
  /** Relata a fala final do dono (a prova do `decide`). A fala não é guardada pelo servidor. */
  reportHeard(callId: string, utterance: string): Promise<void>;
  createTransport(joinUrl: string): Promise<VoiceTransport>;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

export interface VoiceController {
  readonly store: StoreApi<VoiceState>;
  start(): Promise<void>;
  end(): Promise<void>;
  setTalking(talking: boolean): void;
  /** O dono já viu o cartão que o modelo mostrou (ou o fechou). */
  dismissShownCard(): void;
  /** A aba está fechando: encerra a chamada com um pedido que sobrevive ao fechamento. */
  endOnPageHide(): void;
  /** Encerra a chamada que esta aba abriu e deixou aberta (recarga) e que o servidor ainda mostra aberta. */
  adoptStale(openCallId: string | null): Promise<void>;
}

export const defaultVoiceDeps: VoiceControllerDeps = {
  createSession: () => apiPost('/api/voice/session', {}, VoiceSessionResponse),
  endSession: async (callId, options) => {
    await apiPost(`/api/voice/session/${callId}/end`, {}, VoiceEndResponse, {
      ...(options?.keepalive ? { keepalive: true } : {}),
    });
  },
  reportHeard: async (callId, utterance) => {
    await apiPost(`/api/voice/session/${callId}/heard`, { utterance }, VoiceHeardResponse);
  },
  createTransport: createVoiceTransport,
  storage: typeof sessionStorage === 'undefined' ? null : sessionStorage,
};

/** O que o dono lê quando a conversa não começa. As recusas do servidor já vêm escritas para ele. */
export function startErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isNetwork) return 'Sem conexão com a Alfred.';
    if (error.code.startsWith('voice.')) return error.message;
    if (error.code.startsWith('ultravox.') || error.status === 502) {
      return 'A Ultravox não respondeu agora. Tente de novo em instantes.';
    }
  }
  return errorMessage(error);
}

export function createVoiceController(
  deps: VoiceControllerDeps = defaultVoiceDeps,
): VoiceController {
  const store = createStore<VoiceState>(() => ({ ...INITIAL_VOICE_STATE }));
  const set = (patch: Partial<VoiceState>): void => store.setState(patch);
  const storage = deps.storage ?? null;

  let transport: VoiceTransport | null = null;
  let reported = new Set<number>();
  let abortRequested = false;
  // A conexão caiu ENQUANTO ainda se conectava: o `start` fecha em vez de declarar a conversa ativa.
  let lostWhileStarting = false;
  let seenLive = false;

  const remember = (callId: string | null): void => {
    try {
      if (callId === null) storage?.removeItem(VOICE_CALL_STORAGE_KEY);
      else storage?.setItem(VOICE_CALL_STORAGE_KEY, callId);
    } catch {
      /* sem armazenamento (janela privada): a limpeza da recarga só deixa de existir */
    }
  };
  const recall = (): string | null => {
    try {
      return storage?.getItem(VOICE_CALL_STORAGE_KEY) ?? null;
    } catch {
      return null;
    }
  };

  /** Volta ao repouso: fecha o transporte, encerra a chamada no servidor e esquece. */
  async function finish(error: string | null, options: { disconnect: boolean }): Promise<void> {
    const { callId } = store.getState();
    set({ phase: 'ending', talking: false });
    const current = transport;
    transport = null;
    if (options.disconnect && current !== null) await current.disconnect().catch(() => undefined);
    if (callId !== null) await deps.endSession(callId).catch(() => undefined);
    remember(null);
    reported = new Set();
    store.setState({ ...INITIAL_VOICE_STATE, error });
  }

  async function start(): Promise<void> {
    if (store.getState().phase !== 'idle') return;
    abortRequested = false;
    lostWhileStarting = false;
    seenLive = false;
    reported = new Set();
    store.setState({ ...INITIAL_VOICE_STATE, phase: 'starting' });

    let session: VoiceSessionResponse;
    try {
      session = await deps.createSession();
    } catch (error) {
      store.setState({ ...INITIAL_VOICE_STATE, error: startErrorMessage(error) });
      return;
    }
    set({ callId: session.callId, mode: session.mode });
    remember(session.callId);
    if (abortRequested) {
      await finish(null, { disconnect: false });
      return;
    }

    try {
      const next = await deps.createTransport(session.joinUrl);
      transport = next;
      await next.connect(session.joinUrl, {
        onStatus: (status) => {
          set({ status });
          if (status !== 'disconnected') {
            seenLive = true;
            return;
          }
          // A chamada acabou por fora (a Ultravox encerrou, a rede caiu): fecha também o registro no servidor.
          const { phase } = store.getState();
          if (phase === 'active') void finish('A conversa terminou.', { disconnect: false });
          else if (phase === 'starting' && seenLive) lostWhileStarting = true;
        },
        onTranscripts: (list) => {
          set({ transcripts: list.slice(-MAX_TRANSCRIPTS) });
          const { callId } = store.getState();
          if (callId === null) return;
          for (const item of list) {
            // Só a fala final do DONO prova algo ao servidor, e cada uma vale uma vez só.
            if (item.speaker !== 'user' || !item.final || reported.has(item.ordinal)) continue;
            reported.add(item.ordinal);
            void deps.reportHeard(callId, item.text).catch(() => undefined);
          }
        },
        onClientTool: (name, args) => {
          if (name !== 'show_card') throw new Error('ferramenta desconhecida');
          const code = Number(args.code);
          if (!Number.isInteger(code) || code <= 0) return 'Código de cartão inválido.';
          set({ shownCard: code });
          return `Cartão ${code} na tela do dono.`;
        },
        onError: () => {
          const { phase } = store.getState();
          if (phase === 'active') void finish('A conversa caiu.', { disconnect: true });
          else if (phase === 'starting') lostWhileStarting = true;
        },
      });
    } catch (error) {
      // Não conectou: a chamada já foi criada (e contada no teto), então se fecha agora para não ficar aberta até o prazo.
      await finish(startErrorMessage(error), { disconnect: true });
      return;
    }
    if (abortRequested) {
      await finish(null, { disconnect: true });
      return;
    }
    if (lostWhileStarting) {
      await finish('A conversa caiu.', { disconnect: true });
      return;
    }
    set({ phase: 'active' });
  }

  async function end(): Promise<void> {
    const { phase } = store.getState();
    if (phase === 'idle' || phase === 'ending') return;
    if (phase === 'starting') {
      abortRequested = true; // o `start` fecha assim que a criação terminar
      return;
    }
    await finish(null, { disconnect: true });
  }

  return {
    store,
    start,
    end,
    setTalking(talking) {
      const state = store.getState();
      if (state.phase !== 'active' || state.talking === talking) return;
      set({ talking });
      transport?.setTalking(talking);
    },
    dismissShownCard() {
      set({ shownCard: null });
    },
    endOnPageHide() {
      const { callId, phase } = store.getState();
      if (callId === null || phase === 'idle' || phase === 'ending') return;
      // Volta ao repouso ANTES de soltar o transporte: o aviso de "desconectado" dele não deve abrir um segundo encerramento,
      // sem `keepalive`, que o navegador cancelaria junto com a aba. Se a aba voltar do cache (bfcache), a tela está limpa.
      if (phase === 'starting') abortRequested = true;
      const current = transport;
      transport = null;
      reported = new Set();
      remember(null);
      store.setState({ ...INITIAL_VOICE_STATE });
      void current?.disconnect().catch(() => undefined);
      void deps.endSession(callId, { keepalive: true }).catch(() => undefined);
    },
    async adoptStale(openCallId) {
      if (openCallId === null || store.getState().phase !== 'idle') return;
      if (recall() !== openCallId) return; // a chamada de outra aba ou aparelho não é desta tela
      await deps.endSession(openCallId).catch(() => undefined);
      remember(null);
    },
  };
}
