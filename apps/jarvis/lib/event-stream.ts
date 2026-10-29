/**
 * Conexão SSE do Jarvis (IMPLEMENTATION.md §12.2): UM `EventSource`, com reconexão exponencial (1, 2, 4… até 30 s).
 * Sem framework, para ser testável com um `EventSource` falso. O navegador só envia `Last-Event-ID` na reconexão
 * automática dele; como reconectamos por conta própria (para controlar o recuo), levamos o último id na URL, que a
 * Alfred também aceita.
 */
import { EVENT_TYPE_NAMES, RESYNC_EVENT, StreamEvent } from '@homefy/contracts';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'stale';

/** Desconectado por mais disto, a faixa "dados podem estar atrasados" aparece e as decisões ficam desativadas. */
export const STALE_AFTER_MS = 30_000;
export const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000] as const;

export const backoffFor = (attempt: number): number =>
  BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] as number;

export interface EventSourceLike {
  readyState: number;
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  close(): void;
}

export interface EventStreamOptions {
  url: string;
  onEvent: (event: StreamEvent) => void;
  /** A lacuna foi grande demais para reenviar: invalide tudo. */
  onResync: () => void;
  onStatus: (status: ConnectionStatus) => void;
  /** Chamado a cada queda, com o número da tentativa (0, 1, 2…): serve para conferir se a sessão ainda vale. */
  onDisconnected?: (attempt: number) => void;
  /**
   * A conexão voltou depois de uma queda. Sem nenhum `Last-Event-ID` guardado (nada chegou antes da queda) a Alfred
   * não tem de onde reenviar, e mesmo com ele o reenvio só cobre eventos: reler os dados elimina a dúvida.
   */
  onReconnected?: () => void;
  createSource: (url: string) => EventSourceLike;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
}

export interface EventStream {
  close(): void;
  readonly lastEventId: string | null;
}

export function connectEventStream(options: EventStreamOptions): EventStream {
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = options.now ?? Date.now;

  let source: EventSourceLike | null = null;
  let lastEventId: string | null = null;
  let attempt = 0;
  let closed = false;
  let retryTimer: unknown = null;
  let staleTimer: unknown = null;
  let disconnectedAt: number | null = null;

  const urlFor = (): string => {
    if (lastEventId === null) return options.url;
    return `${options.url}${options.url.includes('?') ? '&' : '?'}lastEventId=${encodeURIComponent(lastEventId)}`;
  };

  const handleFrame = (event: MessageEvent<string>): void => {
    if (event.lastEventId) lastEventId = event.lastEventId;
    const parsed = StreamEvent.safeParse(safeJson(event.data));
    if (parsed.success) options.onEvent(parsed.data);
  };

  const open = (): void => {
    if (closed) return;
    options.onStatus(attempt === 0 ? 'connecting' : 'reconnecting');
    const next = options.createSource(urlFor());
    source = next;
    for (const type of EVENT_TYPE_NAMES) next.addEventListener(type, handleFrame);
    next.addEventListener(RESYNC_EVENT, (event) => {
      if (event.lastEventId) lastEventId = event.lastEventId;
      options.onResync();
    });
    next.onopen = () => {
      const reconnected = disconnectedAt !== null;
      attempt = 0;
      disconnectedAt = null;
      if (staleTimer !== null) clearTimer(staleTimer);
      staleTimer = null;
      options.onStatus('live');
      if (reconnected) options.onReconnected?.();
    };
    next.onerror = () => {
      next.close();
      if (source === next) source = null;
      if (closed) return;
      disconnectedAt ??= now();
      options.onStatus(now() - disconnectedAt >= STALE_AFTER_MS ? 'stale' : 'reconnecting');
      staleTimer ??= setTimer(() => {
        staleTimer = null;
        if (!closed && disconnectedAt !== null) options.onStatus('stale');
      }, STALE_AFTER_MS);
      options.onDisconnected?.(attempt);
      retryTimer = setTimer(open, backoffFor(attempt));
      attempt += 1;
    };
  };

  open();

  return {
    close() {
      closed = true;
      source?.close();
      source = null;
      if (retryTimer !== null) clearTimer(retryTimer);
      if (staleTimer !== null) clearTimer(staleTimer);
    },
    get lastEventId() {
      return lastEventId;
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
