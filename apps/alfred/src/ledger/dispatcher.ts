/**
 * Despachante do Ledger (IMPLEMENTATION.md §6.1; roda no alfred-scheduler).
 *
 * Garantia (INV-022): cada evento é roteado a cada assinante EXATAMENTE UMA VEZ, mesmo com várias instâncias em
 * paralelo, quedas no meio do caminho e notificações perdidas. Como:
 *  1. Os eventos pendentes são os que ainda não têm linha em `event_dispatch` (a outbox).
 *  2. Uma instância "reivindica" um lote inserindo a PK em `event_dispatch` (`ON CONFLICT DO NOTHING RETURNING`):
 *     só quem insere recebe o evento de volta. A PK é a deduplicação definitiva; outra instância que tente o mesmo
 *     evento espera o commit da primeira e então não recebe nada.
 *  3. Os jobs são enfileirados NA MESMA TRANSAÇÃO da reivindicação. Se o enfileiramento falha, a reivindicação
 *     desfaz junto, e o evento volta a ficar pendente para a próxima varredura. Nada se perde, nada duplica.
 * O NOTIFY só acorda o despachante; a varredura periódica cobre qualquer notificação perdida.
 */
import type { EventType } from '@homefy/contracts';
import type { Pool } from '@homefy/db';
import pg from 'pg';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { queuesOf, type Subscriptions } from './subscriptions';

export interface DispatcherOptions {
  /** Pool do papel `scheduler_rw`. */
  pool: Pool;
  /** String de conexão do mesmo papel, para a conexão dedicada do LISTEN. */
  listenUrl: string;
  queue: JobQueue;
  subscriptions: Subscriptions;
  logger?: Logger;
  /** Eventos por transação. Padrão: 200. */
  batchSize?: number;
  /** Intervalo da varredura rápida, em ms. Padrão: 2000 (§6.1). */
  sweepMs?: number;
  /**
   * A varredura rápida só olha as últimas `windowSeqs` posições atrás do maior seq já despachado, para não ler
   * o Ledger inteiro a cada 2 s. Padrão: 5000.
   */
  windowSeqs?: number;
  /** Intervalo da varredura profunda (sem janela), que acha eventos confirmados tarde. Padrão: 10 min. */
  deepSweepMs?: number;
}

interface Candidate {
  seq: number;
  id: string;
  type: EventType;
}

const RECONNECT_MS = 1_000;

export class Dispatcher {
  readonly #pool: Pool;
  readonly #listenUrl: string;
  readonly #queue: JobQueue;
  readonly #subscriptions: Subscriptions;
  /** Tipos que esta versão do código sabe rotear. Evento de outro tipo (banco mais novo que o código) não é tocado. */
  readonly #knownTypes: readonly string[];
  readonly #log: Logger;
  readonly #batchSize: number;
  readonly #sweepMs: number;
  readonly #windowSeqs: number;
  readonly #deepSweepMs: number;

  #listener: pg.Client | null = null;
  #sweepTimer: NodeJS.Timeout | null = null;
  #deepTimer: NodeJS.Timeout | null = null;
  #reconnectTimer: NodeJS.Timeout | null = null;
  #running = false;
  /** Quando a última passada terminou (com ou sem eventos): prova de que as varreduras estão rodando. */
  #lastPassAt: number | null = null;
  #inFlight: Promise<number> | null = null;
  /** Pedido que chegou enquanto uma passada rodava: a passada seguinte o atende. */
  #again: { deep: boolean } | null = null;

  constructor(options: DispatcherOptions) {
    this.#pool = options.pool;
    this.#listenUrl = options.listenUrl;
    this.#queue = options.queue;
    this.#subscriptions = options.subscriptions;
    this.#knownTypes = Object.keys(options.subscriptions);
    this.#log = options.logger ?? noopLogger;
    this.#batchSize = options.batchSize ?? 200;
    this.#sweepMs = options.sweepMs ?? 2_000;
    this.#windowSeqs = options.windowSeqs ?? 5_000;
    this.#deepSweepMs = options.deepSweepMs ?? 600_000;
  }

  /**
   * Está despachando? As varreduras rápidas rodam a cada `sweepMs`; se a última passada terminou há mais de
   * `maxSilenceMs` (ou nunca terminou), algo está travado (banco inalcançável, fila fora). Alimenta o sinal de vida
   * externo (§17.4): ele não pode dizer "vivo" enquanto o Ledger deixa de ser roteado.
   */
  health(maxSilenceMs = 60_000): { healthy: boolean; reason: string | null } {
    if (!this.#running) return { healthy: false, reason: 'o despachante está parado' };
    if (this.#lastPassAt === null)
      return { healthy: false, reason: 'o despachante ainda não terminou uma varredura' };
    const silence = Date.now() - this.#lastPassAt;
    return silence > maxSilenceMs
      ? { healthy: false, reason: `sem varredura do Ledger há ${Math.round(silence / 1000)} s` }
      : { healthy: true, reason: null };
  }

  /** Confere as filas, escuta o NOTIFY e agenda as varreduras. Faz uma varredura profunda de recuperação. */
  async start(): Promise<void> {
    if (this.#running) return;
    await this.#queue.assertQueues(queuesOf(this.#subscriptions));
    this.#running = true;
    try {
      await this.#connectListener();
    } catch (cause) {
      this.#running = false;
      throw cause;
    }
    this.#sweepTimer = setInterval(() => this.#kick({ deep: false }), this.#sweepMs);
    this.#deepTimer = setInterval(() => this.#kick({ deep: true }), this.#deepSweepMs);
    await this.drain({ deep: true }); // recupera o que ficou pendente enquanto o processo estava fora
  }

  async stop(): Promise<void> {
    this.#running = false;
    if (this.#sweepTimer) clearInterval(this.#sweepTimer);
    if (this.#deepTimer) clearInterval(this.#deepTimer);
    if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
    this.#sweepTimer = this.#deepTimer = this.#reconnectTimer = null;
    const listener = this.#listener;
    this.#listener = null;
    await listener?.end().catch(() => undefined);
    await this.#inFlight?.catch(() => undefined);
  }

  /**
   * Despacha tudo o que estiver pendente. Seguro em paralelo: várias instâncias, ou vários gatilhos na mesma
   * instância (chamadas simultâneas se fundem numa só, com uma passada extra se algo chegou no meio).
   * Devolve quantos eventos esta instância reivindicou.
   */
  drain(options: { deep?: boolean } = {}): Promise<number> {
    const deep = options.deep ?? false;
    if (this.#inFlight) {
      this.#again = { deep: deep || (this.#again?.deep ?? false) };
      return this.#inFlight;
    }
    const run = this.#run(deep); // sempre espera algo antes de terminar, então a atribuição abaixo vem primeiro
    this.#inFlight = run;
    return run;
  }

  #takeAgain(): { deep: boolean } | null {
    const again = this.#again;
    this.#again = null;
    return again;
  }

  async #run(deep: boolean): Promise<number> {
    let total = 0;
    let pass: { deep: boolean } | null = { deep };
    try {
      while (pass) {
        // Continua enquanto ainda houver candidatos, mesmo que outra instância tenha levado este lote.
        for (
          let b = await this.#dispatchBatch(pass.deep);
          b.seen > 0;
          b = await this.#dispatchBatch(pass.deep)
        ) {
          total += b.claimed;
        }
        if (pass.deep) await this.#reportUnroutable();
        pass = this.#takeAgain();
      }
      return total;
    } finally {
      // Síncrono com a decisão de parar: nenhum pedido novo cai entre "acabei" e "estou livre".
      this.#inFlight = null;
      this.#again = null;
      this.#lastPassAt = Date.now();
    }
  }

  async #dispatchBatch(deep: boolean): Promise<{ seen: number; claimed: number }> {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');

      const { rows: candidates } = await client.query<Candidate>(
        deep
          ? `SELECT e.seq, e.id, e.type FROM events e
              WHERE e.type = ANY($2::text[])
                AND NOT EXISTS (SELECT 1 FROM event_dispatch d WHERE d.event_seq = e.seq)
              ORDER BY e.seq LIMIT $1`
          : `SELECT e.seq, e.id, e.type FROM events e
              WHERE e.type = ANY($2::text[])
                AND e.seq > (SELECT coalesce(max(event_seq), 0) FROM event_dispatch) - $3
                AND NOT EXISTS (SELECT 1 FROM event_dispatch d WHERE d.event_seq = e.seq)
              ORDER BY e.seq LIMIT $1`,
        deep
          ? [this.#batchSize, this.#knownTypes]
          : [this.#batchSize, this.#knownTypes, this.#windowSeqs],
      );
      if (candidates.length === 0) {
        await client.query('COMMIT');
        return { seen: 0, claimed: 0 };
      }

      // Reivindicação: só quem insere a PK recebe o evento de volta. Os seqs entram em ordem crescente em todas
      // as instâncias, então duas reivindicações simultâneas nunca se travam uma à outra em ciclo.
      const { rows: claimedRows } = await client.query<{ event_seq: number }>(
        `INSERT INTO event_dispatch (event_seq) SELECT unnest($1::bigint[])
          ON CONFLICT (event_seq) DO NOTHING RETURNING event_seq`,
        [candidates.map((c) => c.seq)],
      );
      const claimed = new Set(claimedRows.map((r) => r.event_seq));

      let jobs = 0;
      for (const event of candidates) {
        if (!claimed.has(event.seq)) continue;
        for (const sub of this.#subscriptions[event.type]) {
          await this.#queue.send(
            sub.queue,
            { eventId: event.id, seq: event.seq, type: event.type, subscriber: sub.name },
            { singletonKey: `${event.id}:${sub.name}`, tx: client },
          );
          jobs += 1;
        }
      }

      await client.query('COMMIT');
      if (claimed.size > 0)
        this.#log.debug({ events: claimed.size, jobs, deep }, 'eventos despachados');
      return { seen: candidates.length, claimed: claimed.size };
    } catch (cause) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw cause;
    } finally {
      client.release();
    }
  }

  /** Eventos de um tipo que esta versão não conhece ficam pendentes (não travam o resto); aqui se avisa. */
  async #reportUnroutable(): Promise<void> {
    try {
      const { rows } = await this.#pool.query<{ type: string; n: number }>(
        `SELECT e.type, count(*)::int AS n FROM events e
          WHERE e.type <> ALL($1::text[])
            AND NOT EXISTS (SELECT 1 FROM event_dispatch d WHERE d.event_seq = e.seq)
          GROUP BY e.type ORDER BY e.type`,
        [this.#knownTypes],
      );
      for (const r of rows) {
        this.#log.warn(
          { type: r.type, events: r.n },
          'eventos de tipo desconhecido para esta versão do código; seguem pendentes até a atualização',
        );
      }
    } catch (err) {
      this.#log.warn({ err }, 'não foi possível conferir eventos de tipo desconhecido');
    }
  }

  #kick(options: { deep: boolean }): void {
    if (!this.#running) return;
    this.drain(options).catch((err: unknown) =>
      this.#log.error({ err }, 'falha ao despachar eventos; nova tentativa na próxima varredura'),
    );
  }

  async #connectListener(): Promise<void> {
    const listener = new pg.Client({
      connectionString: this.#listenUrl,
      application_name: 'alfred-dispatcher',
    });
    const lost = (): void => {
      if (this.#listener !== listener) return; // já tratada (error e end chegam juntos) ou parada de propósito
      this.#listener = null;
      if (this.#running) {
        this.#log.warn({}, 'conexão LISTEN do despachante caiu; reconectando');
        this.#scheduleReconnect();
      }
    };
    listener.on('notification', (n) => {
      if (n.channel === 'events_new') this.#kick({ deep: false });
    });
    listener.on('error', lost);
    listener.on('end', lost);
    try {
      await listener.connect();
      await listener.query('LISTEN events_new');
    } catch (cause) {
      await listener.end().catch(() => undefined);
      throw cause;
    }
    this.#listener = listener;
  }

  #scheduleReconnect(): void {
    if (!this.#running || this.#reconnectTimer) return;
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      this.#connectListener().then(
        // O que foi notificado enquanto estávamos fora não chega mais: varre agora.
        () => this.#kick({ deep: false }),
        (err: unknown) => {
          this.#log.warn({ err }, 'falha ao reconectar o LISTEN; nova tentativa');
          this.#scheduleReconnect();
        },
      );
    }, RECONNECT_MS);
  }
}
