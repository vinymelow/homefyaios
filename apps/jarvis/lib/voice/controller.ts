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
  VoiceTypedResponse,
  VoiceSessionResponse,
  isDepartmentId,
  type DepartmentId,
  type VoiceMode,
  type VoiceSessionRequest,
  type VoiceWake,
} from '@homefy/contracts';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { ApiError, apiPost, errorMessage, UserFacingError } from '../api';
import {
  createVoiceTransport,
  type VoiceStatus,
  type VoiceTranscript,
  type VoiceTransport,
} from './transport';

export type VoicePhase = 'idle' | 'starting' | 'active' | 'ending';

/** O que o servidor diz ao encerrar a chamada (ADR-066): os segundos e o custo estimado em micro-dólares (INV-010). */
export interface VoiceCallSummary {
  seconds: number;
  costUsdMicros: number;
}

/** Como a conversa começou: pelo botão, ou pela palavra de ativação detectada no computador (M12; ADR-054 ponto 3). */
export type VoiceStartedBy = 'button' | 'wake';

/** Por que a última conversa terminou (a escuta em dois estágios decide se volta a ouvir ou redisca). */
export type VoiceEndReason = 'owner' | 'idle' | 'expired' | 'dropped' | 'failed';

/**
 * Para onde a tela abre um departamento (`show_department`): o System Control (T-1206) é uma página só, com um bloco por departamento
 * (`data-department`); a query diz qual bloco a voz pediu, para a página rolar até ele e destacá-lo.
 */
export const departmentHref = (id: DepartmentId): string => `/system-control?department=${id}`;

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
  /** O microfone está aberto (mãos livres e não silenciado, ou o dono segura o botão ou o travou aberto). */
  talking: boolean;
  /** Mãos livres (ADR-066): o microfone abre com a conversa e fica aberto até o dono silenciar ou finalizar. `false`: segurar para falar. */
  handsFree: boolean;
  /** O último texto que o dono digitou era conteúdo de fora (colado): nesta vez o Jarvis só lê e não executa pedidos dele (ADR-067; INV-004). */
  typedUntrusted: boolean;
  /** O resumo da última chamada finalizada (duração e custo ESTIMADO, vindos do servidor); `null` antes da primeira e quando uma nova começa. */
  lastCall: VoiceCallSummary | null;
  /** As falas, da mais antiga para a mais nova (as últimas `MAX_TRANSCRIPTS`). */
  transcripts: VoiceTranscript[];
  /** O cartão que o modelo pediu para mostrar (`show_card`). */
  shownCard: number | null;
  /** O departamento que o modelo pediu para abrir (`show_department`, M12). */
  shownDepartment: DepartmentId | null;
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
  handsFree: true,
  typedUntrusted: false,
  lastCall: null,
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
  /** Encerra a chamada no servidor e devolve o resumo (segundos e custo estimado); sem resposta, a tela só não mostra o resumo. */
  endSession(callId: string, options?: { keepalive?: boolean }): Promise<VoiceEndResponse | void>;
  /** Relata a fala final do dono (a prova do `decide`). A fala não é guardada pelo servidor. */
  reportHeard(callId: string, utterance: string): Promise<void>;
  /**
   * Declara ao servidor o texto que o dono DIGITOU, ANTES de ele entrar na chamada (ADR-067): o servidor diz se é conteúdo de fora. Nunca vale
   * como prova de fala. Sem esta dependência (testes antigos), todo texto é tratado como de fora (INV-011).
   */
  reportTyped?(callId: string, text: string): Promise<{ untrusted: boolean }>;
  createTransport(joinUrl: string): Promise<VoiceTransport>;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** Abre uma tela (`show_department`): o provedor liga ao roteador do Next; sem ele, só o estado muda. */
  navigate?: (href: string) => void;
  /** O relógio (ms) de `lastEnd.at`; os testes o fixam. */
  now?: () => number;
}

export interface VoiceStartOptions {
  /** Mãos livres (padrão): o microfone abre com a conversa. `false`: segurar para falar (ADR-066). A palavra de ativação sempre abre o microfone. */
  handsFree?: boolean;
  /** A palavra de ativação chamou: o servidor grava `voice.wake` e fecha a chamada por silêncio; o microfone fica aberto a conversa toda. */
  wake?: VoiceWake;
}

export interface VoiceController {
  readonly store: StoreApi<VoiceState>;
  start(options?: VoiceStartOptions): Promise<void>;
  /** Encerra a conversa. `reason` diz por quê (padrão: o dono pediu). */
  end(reason?: VoiceEndReason): Promise<void>;
  setTalking(talking: boolean): void;
  /** Troca entre mãos livres (microfone aberto) e segurar para falar (microfone fechado até o dono segurar o botão), no meio da conversa. */
  setHandsFree(handsFree: boolean): void;
  /**
   * O dono DIGITOU `text` (ADR-067): o servidor o classifica (do dono ou colado de fora) e só então ele entra na chamada. Devolve se era de fora.
   * Nunca vale como prova de fala. Recusa (lança) fora de uma conversa ativa.
   */
  sendText(text: string): Promise<{ untrusted: boolean }>;
  /** O dono já viu o cartão que o modelo mostrou (ou o fechou). */
  dismissShownCard(): void;
  /** A aba está fechando: encerra a chamada com um pedido que sobrevive ao fechamento. */
  endOnPageHide(): void;
  /** Encerra a chamada que esta aba abriu e deixou aberta (recarga) e que o servidor ainda mostra aberta. */
  adoptStale(openCallId: string | null): Promise<void>;
}

export const defaultVoiceDeps: VoiceControllerDeps = {
  createSession: (body) => apiPost('/api/voice/session', body, VoiceSessionResponse),
  endSession: (callId, options) =>
    apiPost(`/api/voice/session/${callId}/end`, {}, VoiceEndResponse, {
      ...(options?.keepalive ? { keepalive: true } : {}),
    }),
  reportHeard: async (callId, utterance) => {
    await apiPost(`/api/voice/session/${callId}/heard`, { utterance }, VoiceHeardResponse);
  },
  reportTyped: (callId, text) =>
    apiPost(`/api/voice/session/${callId}/typed`, { text }, VoiceTypedResponse),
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
    const ended =
      callId === null ? undefined : await deps.endSession(callId).catch(() => undefined);
    remember(null);
    reported = new Set();
    store.setState({
      ...INITIAL_VOICE_STATE,
      error,
      lastEnd: { reason: options.reason, at: now() },
      // O resumo só aparece quando houve uma chamada de verdade (o servidor respondeu com os segundos e o custo).
      lastCall:
        ended && typeof ended === 'object' && options.reason !== 'failed'
          ? { seconds: ended.seconds, costUsdMicros: ended.costUsdMicros }
          : null,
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
    const handsFree = options.wake ? true : (options.handsFree ?? true);
    store.setState({ ...INITIAL_VOICE_STATE, lastEnd, phase: 'starting', startedBy, handsFree });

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
            // O que o dono DIGITOU nunca é prova de fala (ADR-067; INV-026): só a fala de voz vai à rota `heard`.
            if (item.speaker !== 'user' || !item.final || item.medium === 'text') continue;
            if (reported.has(item.ordinal)) continue;
            reported.add(item.ordinal);
            void deps.reportHeard(callId, item.text).catch(() => undefined);
          }
        },
        onClientTool: (name, args) => {
          if (name === 'show_card') {
            const code = Number(args.code);
            if (!Number.isInteger(code) || code <= 0) return 'Código de cartão inválido.';
            set({ shownCard: code });
            return `Cartão ${code} na tela do dono.`;
          }
          if (name === 'show_department') {
            const department = args.department;
            if (typeof department !== 'string' || !isDepartmentId(department)) {
              return 'Departamento desconhecido.';
            }
            set({ shownDepartment: department });
            deps.navigate?.(departmentHref(department));
            return `Departamento ${department} na tela do dono.`;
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
    // Mãos livres (o padrão, ADR-066) ou chamada pela palavra (o dono já está falando): o microfone abre com a conversa e fica aberto.
    if (store.getState().handsFree) {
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
    async sendText(text) {
      const { phase, callId } = store.getState();
      if (phase !== 'active' || callId === null || transport === null) {
        throw new UserFacingError('Comece a conversa para enviar texto.');
      }
      const clean = text.trim();
      if (clean === '') return { untrusted: false };
      // O servidor classifica ANTES de o texto chegar ao modelo: colado de fora, ele só é lido (as ferramentas de proposta ficam desligadas).
      const result = (await deps.reportTyped?.(callId, clean)) ?? { untrusted: true };
      // A conversa pode ter acabado enquanto o servidor respondia.
      if (store.getState().phase !== 'active' || transport === null) {
        throw new UserFacingError('A conversa terminou antes de o texto ser enviado.');
      }
      transport.sendText(clean);
      set({ typedUntrusted: result.untrusted });
      return result;
    },
    setHandsFree(handsFree) {
      const state = store.getState();
      if (state.phase !== 'active' || state.handsFree === handsFree) return;
      set({ handsFree, talking: handsFree });
      transport?.setTalking(handsFree);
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
