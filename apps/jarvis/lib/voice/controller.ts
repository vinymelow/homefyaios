/**
 * A conversa por voz do Jarvis (ADR-040; INV-026). Um controlador por casca: cria a sessão no servidor, entra na chamada pelo
 * transporte, mantém o estado que o botão, o painel e o anel do HUD mostram, relata ao servidor a fala final do dono (a prova de fala
 * do `decide`) e encerra a chamada ao sair. A tela não decide nada: quem confirma uma decisão é o servidor, e só depois de o Jarvis
 * relatar ter ouvido a frase.
 *
 * O servidor é o dono do teto de minutos e do prazo; aqui só se conduz a interação e se mostra o motivo quando ele recusa.
 */
import {
  VoiceClientToolInputs,
  VoiceEndResponse,
  VoiceHeardResponse,
  VoiceSessionResponse,
  type VoiceDepartmentId,
  type VoiceMode,
  type VoiceSessionRequest,
  type VoiceWake,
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

/** Como a conversa começou: pelo botão, ou pela palavra de ativação detectada no computador (M12; ADR-054 ponto 3). */
export type VoiceStartedBy = 'button' | 'wake';

/** Por que a última conversa terminou (a escuta em dois estágios decide se volta a ouvir ou redisca). */
export type VoiceEndReason = 'owner' | 'idle' | 'expired' | 'dropped' | 'failed';

/**
 * Para onde a tela abre um departamento (`show_department`): o System Control (T-1206) é uma página só, com um bloco por departamento
 * (`data-department`); a query diz qual bloco a voz pediu, para a página rolar até ele e destacá-lo.
 */
export const departmentHref = (id: VoiceDepartmentId): string => `/system-control?department=${id}`;

export interface VoiceState {
  phase: VoicePhase;
  callId: string | null;
  mode: VoiceMode | null;
  startedBy: VoiceStartedBy | null;
  /** O prazo da chamada (o servidor o decide); serve para saber se uma queda foi o prazo vencendo. */
  expiresAt: string | null;
  /** A última conversa terminou assim (e quando, em ms do relógio do navegador); `null` antes da primeira. */
  lastEnd: { reason: VoiceEndReason; at: number } | null;
  /** O estado do transporte (o que o anel mostra: ouvindo, pensando, falando). */
  status: VoiceStatus;
  /** O microfone está aberto (o dono segura o botão ou o travou aberto). */
  talking: boolean;
  /** As falas, da mais antiga para a mais nova (as últimas `MAX_TRANSCRIPTS`). */
  transcripts: VoiceTranscript[];
  /** O cartão que o modelo pediu para mostrar (`show_card`). */
  shownCard: number | null;
  /** O departamento que o modelo pediu para abrir (`show_department`, M12). */
  shownDepartment: VoiceDepartmentId | null;
  /** Texto para o dono ler quando a conversa não começou ou caiu. */
  error: string | null;
}

export const INITIAL_VOICE_STATE: VoiceState = {
  phase: 'idle',
  callId: null,
  mode: null,
  startedBy: null,
  expiresAt: null,
  lastEnd: null,
  status: 'disconnected',
  talking: false,
  transcripts: [],
  shownCard: null,
  shownDepartment: null,
  error: null,
};

/** Uma queda a menos de tanto do prazo é o prazo vencendo (a Ultravox desliga em `maxDuration`). */
const EXPIRY_SLACK_MS = 15_000;

export const MAX_TRANSCRIPTS = 40;
/** Onde a aba lembra qual chamada abriu, para encerrar a que sobrou de uma recarga (sessionStorage: só desta aba). */
export const VOICE_CALL_STORAGE_KEY = 'hfy.voice.call';

export interface VoiceControllerDeps {
  createSession(body: VoiceSessionRequest): Promise<VoiceSessionResponse>;
  endSession(callId: string, options?: { keepalive?: boolean }): Promise<void>;
  /** Relata a fala final do dono (a prova do `decide`). A fala não é guardada pelo servidor. */
  reportHeard(callId: string, utterance: string): Promise<void>;
  createTransport(joinUrl: string): Promise<VoiceTransport>;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** Abre uma tela (`show_department`): o provedor liga ao roteador do Next; sem ele, só o estado muda. */
  navigate?: (href: string) => void;
  /** O relógio (ms) de `lastEnd.at`; os testes o fixam. */
  now?: () => number;
}

export interface VoiceStartOptions {
  /** A palavra de ativação chamou: o servidor grava `voice.wake` e fecha a chamada por silêncio; o microfone fica aberto a conversa toda. */
  wake?: VoiceWake;
}

export interface VoiceController {
  readonly store: StoreApi<VoiceState>;
  start(options?: VoiceStartOptions): Promise<void>;
  /** Encerra a conversa. `reason` diz por quê (padrão: o dono pediu). */
  end(reason?: VoiceEndReason): Promise<void>;
  setTalking(talking: boolean): void;
  /** O dono já viu o cartão que o modelo mostrou (ou o fechou). */
  dismissShownCard(): void;
  /** A aba está fechando: encerra a chamada com um pedido que sobrevive ao fechamento. */
  endOnPageHide(): void;
  /** Encerra a chamada que esta aba abriu e deixou aberta (recarga) e que o servidor ainda mostra aberta. */
  adoptStale(openCallId: string | null): Promise<void>;
}

export const defaultVoiceDeps: VoiceControllerDeps = {
  createSession: (body) => apiPost('/api/voice/session', body, VoiceSessionResponse),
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
  const now = deps.now ?? (() => Date.now());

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

  /** Uma queda sem pedido: foi o prazo vencendo (perto de `expiresAt`) ou a conversa caiu. */
  const dropReason = (): VoiceEndReason => {
    const { expiresAt } = store.getState();
    if (expiresAt !== null && Date.parse(expiresAt) - now() <= EXPIRY_SLACK_MS) return 'expired';
    return 'dropped';
  };

  /** Volta ao repouso: fecha o transporte, encerra a chamada no servidor e esquece (só `lastEnd` fica, para a escuta decidir). */
  async function finish(
    error: string | null,
    options: { disconnect: boolean; reason: VoiceEndReason },
  ): Promise<void> {
    const { callId } = store.getState();
    set({ phase: 'ending', talking: false });
    const current = transport;
    transport = null;
    if (options.disconnect && current !== null) await current.disconnect().catch(() => undefined);
    if (callId !== null) await deps.endSession(callId).catch(() => undefined);
    remember(null);
    reported = new Set();
    store.setState({
      ...INITIAL_VOICE_STATE,
      error,
      lastEnd: { reason: options.reason, at: now() },
    });
  }

  async function start(options: VoiceStartOptions = {}): Promise<void> {
    if (store.getState().phase !== 'idle') return;
    abortRequested = false;
    lostWhileStarting = false;
    seenLive = false;
    reported = new Set();
    const { lastEnd } = store.getState();
    const startedBy: VoiceStartedBy = options.wake ? 'wake' : 'button';
    store.setState({ ...INITIAL_VOICE_STATE, lastEnd, phase: 'starting', startedBy });

    let session: VoiceSessionResponse;
    try {
      session = await deps.createSession(options.wake ? { wake: options.wake } : {});
    } catch (error) {
      store.setState({
        ...INITIAL_VOICE_STATE,
        error: startErrorMessage(error),
        lastEnd: { reason: 'failed', at: now() },
      });
      return;
    }
    set({ callId: session.callId, mode: session.mode, expiresAt: session.expiresAt });
    remember(session.callId);
    if (abortRequested) {
      await finish(null, { disconnect: false, reason: 'owner' });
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
          if (phase === 'active') {
            void finish('A conversa terminou.', { disconnect: false, reason: dropReason() });
          } else if (phase === 'starting' && seenLive) lostWhileStarting = true;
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
          if (name === 'show_card') {
            const parsed = VoiceClientToolInputs.show_card.safeParse(args);
            if (!parsed.success) return 'Código de cartão inválido.';
            set({ shownCard: parsed.data.code });
            return `Cartão ${parsed.data.code} na tela do dono.`;
          }
          if (name === 'show_department') {
            const parsed = VoiceClientToolInputs.show_department.safeParse(args);
            if (!parsed.success) return 'Departamento desconhecido.';
            set({ shownDepartment: parsed.data.department });
            deps.navigate?.(departmentHref(parsed.data.department));
            return `Departamento ${parsed.data.department} na tela do dono.`;
          }
          throw new Error('ferramenta desconhecida');
        },
        onError: () => {
          const { phase } = store.getState();
          if (phase === 'active') {
            void finish('A conversa caiu.', { disconnect: true, reason: dropReason() });
          } else if (phase === 'starting') lostWhileStarting = true;
        },
      });
    } catch (error) {
      // Não conectou: a chamada já foi criada (e contada no teto), então se fecha agora para não ficar aberta até o prazo.
      await finish(startErrorMessage(error), { disconnect: true, reason: 'failed' });
      return;
    }
    if (abortRequested) {
      await finish(null, { disconnect: true, reason: 'owner' });
      return;
    }
    if (lostWhileStarting) {
      await finish('A conversa caiu.', { disconnect: true, reason: 'dropped' });
      return;
    }
    set({ phase: 'active' });
    // Chamada pela palavra: o dono já está falando, então o microfone fica aberto a conversa toda (o botão continua segurar-para-falar).
    if (startedBy === 'wake') {
      set({ talking: true });
      transport?.setTalking(true);
    }
  }

  async function end(reason: VoiceEndReason = 'owner'): Promise<void> {
    const { phase } = store.getState();
    if (phase === 'idle' || phase === 'ending') return;
    if (phase === 'starting') {
      abortRequested = true; // o `start` fecha assim que a criação terminar
      return;
    }
    await finish(null, { disconnect: true, reason });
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
      store.setState({ ...INITIAL_VOICE_STATE, lastEnd: { reason: 'owner', at: now() } });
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
