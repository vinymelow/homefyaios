/**
 * Hub de eventos do SSE (IMPLEMENTATION.md §11.3, ADR-014): UMA conexão `LISTEN events_new` por processo da API,
 * repartida entre todas as conexões SSE abertas. O NOTIFY só acorda o hub; o que ele envia vem sempre do Ledger.
 *
 * Por que a janela de sobreposição: o `seq` é atribuído quando a linha entra, mas só fica visível quando a
 * transação confirma. Uma transação lenta pode confirmar o evento 10 DEPOIS do 11. Se o hub guardasse só "o maior
 * seq visto", o 10 se perderia. Por isso cada passada relê os últimos `overlap` seqs e entrega só o que ainda não
 * entregou (um evento nunca sai duas vezes). Quem perder algo além da janela se recupera na reconexão, pelo
 * `Last-Event-ID`, que lê o Ledger direto.
 */
import { EventTypeSchema, type StreamEvent } from '@homefy/contracts';
import type { Pool } from '@homefy/db';
import pg from 'pg';
import { noopLogger, type Logger } from '../lib/logger';

export type StreamListener = (events: StreamEvent[]) => void;

export interface EventHubOptions {
  pool: Pool;
  /** Conexão do mesmo papel, para o LISTEN dedicado. */
  listenUrl: string;
  logger?: Logger;
  /** Varredura de segurança contra NOTIFY perdido. Padrão: 2 s (§6.1). */
  sweepMs?: number;
  /** Quantos seqs para trás reler a cada passada. Padrão: 200. */
  overlapSeqs?: number;
  /** Eventos por consulta. Padrão: 500. */
  batchSize?: number;
}

/** Acima disto o payload sai como `{ truncated: true }`: o SSE avisa, quem quer o conteúdo lê `/api/ledger`. */
export const MAX_FRAME_PAYLOAD_BYTES = 8_192;

interface EventRow {
  seq: number;
  id: string;
  type: string;
  ts: Date;
  subject_type: string;
  subject_id: string;
  actor: string;
  correlation_id: string;
  payload: Record<string, unknown>;
}

export const EVENT_COLUMNS =
  'seq, id, type, ts, subject_type, subject_id, actor, correlation_id, payload';

/** Converte uma linha do Ledger no quadro do SSE. Devolve `null` para um tipo que esta versão não conhece. */
export function toStreamEvent(row: EventRow): StreamEvent | null {
  if (!EventTypeSchema.safeParse(row.type).success) return null;
  const payload =
    Buffer.byteLength(JSON.stringify(row.payload)) > MAX_FRAME_PAYLOAD_BYTES
      ? { truncated: true }
      : row.payload;
  return {
    seq: row.seq,
    id: row.id,
    type: row.type as StreamEvent['type'],
    ts: row.ts.toISOString(),
    subject: { type: row.subject_type, id: row.subject_id },
    actor: row.actor,
    correlationId: row.correlation_id,
    payload,
  };
}

export class EventHub {
  readonly #pool: Pool;
  readonly #listenUrl: string;
  readonly #log: Logger;
  readonly #sweepMs: number;
  readonly #overlap: number;
  readonly #batch: number;

  readonly #listeners = new Set<StreamListener>();
  /** Seqs já entregues dentro da janela (para não repetir ao reler a sobreposição). */
  readonly #delivered = new Set<number>();
  #cursor = 0;
  #client: pg.Client | null = null;
  #timer: NodeJS.Timeout | null = null;
  #reconnect: NodeJS.Timeout | null = null;
  #starting: Promise<void> | null = null;
  #running = false;
  #inFlight: Promise<void> | null = null;
  #again = false;

  constructor(options: EventHubOptions) {
    this.#pool = options.pool;
    this.#listenUrl = options.listenUrl;
    this.#log = options.logger ?? noopLogger;
    this.#sweepMs = options.sweepMs ?? 2_000;
    this.#overlap = options.overlapSeqs ?? 200;
    // O lote precisa ser maior que a sobreposição, ou uma passada poderia reler só o que já entregou e nunca avançar.
    this.#batch = Math.max(options.batchSize ?? 500, this.#overlap + 1);
  }

  /** Quantas conexões SSE estão ouvindo agora. */
  get listenerCount(): number {
    return this.#listeners.size;
  }

  /** O maior `seq` que o hub já entregou (ou viu ao iniciar). */
  get head(): number {
    return this.#cursor;
  }

  /**
   * Registra um ouvinte. O primeiro ouvinte inicia o hub (LISTEN + varredura). Devolve a função de cancelamento.
   * O ouvinte só recebe eventos NOVOS: o que veio antes da inscrição vem do Ledger, na rota.
   */
  async subscribe(listener: StreamListener): Promise<() => void> {
    this.#listeners.add(listener);
    try {
      await this.#ensureStarted();
    } catch (error) {
      this.#listeners.delete(listener);
      throw error;
    }
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async stop(): Promise<void> {
    this.#running = false;
    this.#starting = null;
    if (this.#timer) clearInterval(this.#timer);
    if (this.#reconnect) clearTimeout(this.#reconnect);
    this.#timer = this.#reconnect = null;
    const client = this.#client;
    this.#client = null;
    await client?.end().catch(() => undefined);
    await this.#inFlight?.catch(() => undefined);
    this.#listeners.clear();
  }

  #ensureStarted(): Promise<void> {
    if (this.#running) return this.#starting ?? Promise.resolve();
    this.#running = true;
    this.#starting = (async () => {
      // O que já existe ao iniciar NÃO é novidade: a janela de sobreposição começa marcada como entregue, ou a
      // primeira passada reenviaria os últimos eventos como se fossem novos.
      const { rows } = await this.#pool.query<{ seq: number }>(
        'SELECT seq FROM events WHERE seq > (SELECT coalesce(max(seq), 0) FROM events) - $1 ORDER BY seq',
        [this.#overlap],
      );
      this.#delivered.clear();
      for (const row of rows) this.#delivered.add(row.seq);
      this.#cursor = rows.at(-1)?.seq ?? 0;
      await this.#connect();
      this.#timer = setInterval(() => this.#wake(), this.#sweepMs);
    })().catch((error: unknown) => {
      this.#running = false;
      this.#starting = null;
      throw error;
    });
    return this.#starting;
  }

  async #connect(): Promise<void> {
    const client = new pg.Client({
      connectionString: this.#listenUrl,
      application_name: 'alfred-sse-hub',
    });
    const lost = (): void => {
      if (this.#client !== client) return;
      this.#client = null;
      if (this.#running) {
        this.#log.warn({}, 'conexão LISTEN do SSE caiu; reconectando');
        this.#scheduleReconnect();
      }
    };
    client.on('notification', (n) => {
      if (n.channel === 'events_new') this.#wake();
    });
    client.on('error', lost);
    client.on('end', lost);
    try {
      await client.connect();
      await client.query('LISTEN events_new');
    } catch (error) {
      await client.end().catch(() => undefined);
      throw error;
    }
    this.#client = client;
  }

  #scheduleReconnect(): void {
    if (!this.#running || this.#reconnect) return;
    this.#reconnect = setTimeout(() => {
      this.#reconnect = null;
      this.#connect().then(
        () => this.#wake(), // o que foi notificado enquanto estávamos fora
        (err: unknown) => {
          this.#log.warn({ err }, 'falha ao reconectar o LISTEN do SSE; nova tentativa');
          this.#scheduleReconnect();
        },
      );
    }, 1_000);
  }

  #wake(): void {
    if (!this.#running) return;
    if (this.#inFlight) {
      this.#again = true;
      return;
    }
    this.#inFlight = this.#pump()
      .catch((err: unknown) => this.#log.error({ err }, 'falha ao ler eventos para o SSE'))
      .finally(() => {
        this.#inFlight = null;
        if (this.#again) {
          this.#again = false;
          this.#wake();
        }
      });
  }

  async #pump(): Promise<void> {
    for (;;) {
      const from = Math.max(0, this.#cursor - this.#overlap);
      const { rows } = await this.#pool.query<EventRow>(
        `SELECT ${EVENT_COLUMNS} FROM events WHERE seq > $1 ORDER BY seq LIMIT $2`,
        [from, this.#batch],
      );
      const fresh: StreamEvent[] = [];
      for (const row of rows) {
        if (this.#delivered.has(row.seq)) continue;
        this.#delivered.add(row.seq);
        this.#cursor = Math.max(this.#cursor, row.seq);
        const event = toStreamEvent(row);
        if (event) fresh.push(event);
        else
          this.#log.warn(
            { type: row.type, seq: row.seq },
            'evento de tipo desconhecido não vai ao SSE',
          );
      }
      // Esquece o que saiu da janela de sobreposição.
      for (const seq of this.#delivered)
        if (seq <= this.#cursor - this.#overlap * 2) this.#delivered.delete(seq);

      if (fresh.length > 0) {
        for (const listener of [...this.#listeners]) {
          try {
            listener(fresh);
          } catch (err) {
            this.#log.error({ err }, 'ouvinte do SSE falhou');
          }
        }
      }
      if (rows.length < this.#batch) return;
    }
  }
}
