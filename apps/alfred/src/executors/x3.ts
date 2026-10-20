/**
 * O enviador X3 (T-405; ADR-039 pontos 1, 4 e 5; RECONCILIATION G-76, G-77, G-82; INV-001, INV-003, INV-025): o ÚNICO código que
 * manda mensagem pelo WhatsApp, dentro do `alfred-executor` (o único processo com a chave de escrita da Evolution).
 *
 * O destinatário NÃO é uma coluna de `messages`: vem da configuração deste processo (`OPERATOR_WHATSAPP`). Por mais que o texto
 * de uma linha cite outro número, o X3 só fala com o dono; mensagem a cliente é do Klaviyo (M7). Quem decide SE, QUANDO e O QUÊ
 * enviar é o planejador no `alfred-api`; aqui só se envia o que ele deixou na caixa de saída, sem mudar o texto.
 *
 * O envio é PELO MENOS UMA VEZ (um aviso repetido é aceitável; um aviso perdido, não), com o estado gravado antes e depois do
 * efeito (INV-003): a linha vira `sending` (e a tentativa é contada) antes de falar com a Evolution; `sent` (com o id da
 * plataforma) ou de volta a `queued` com a espera da próxima tentativa, ou `failed`, depois. Uma linha que ficou `sending` por
 * causa de uma queda volta a `queued` na varredura. O kill switch no nível 3 não para o X3 (G-82): ele só fala com o dono.
 */
import { InvariantError } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import { isEvolutionError } from '../connectors/evolution/errors';
import type { EvolutionWriter } from '../connectors/evolution/writer';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { X3_QUEUE } from '../channels/queues';
import { defineWorker } from '../lib/worker';
import type { X3Settings } from './config';

export type X3Outcome =
  | { outcome: 'sent'; externalId: string }
  /** O cartão já não está aberto (decidido, vencido): não faz sentido mandá-lo. */
  | { outcome: 'moot' }
  /** Já tratada por outro job, ou não existe mais. */
  | { outcome: 'skipped' }
  /** Ainda não é a hora (`send_after`). */
  | { outcome: 'not_due' }
  | { outcome: 'retry'; delaySeconds: number; error: string }
  | { outcome: 'failed'; error: string };

export interface X3Options {
  /** Pool do papel `executor_rw`. */
  pool: Pool;
  writer: EvolutionWriter;
  /** O ÚNICO destinatário: os dígitos do `OPERATOR_WHATSAPP`, da configuração do processo (INV-025). */
  operatorDigits: string;
  settings: X3Settings;
  logger?: Logger;
  /** Os testes trocam o relógio e a espera. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Um texto curto do erro, para `last_error`: o código estável, nunca o corpo que a Evolution devolveu (INV-004). */
function describeError(error: unknown): string {
  if (isEvolutionError(error)) return `${error.code}${error.status ? ` (${error.status})` : ''}`;
  return error instanceof Error ? error.name : 'erro';
}

export class X3Sender {
  readonly #pool: Pool;
  readonly #writer: EvolutionWriter;
  readonly #to: string;
  readonly #settings: X3Settings;
  readonly #log: Logger;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #now: () => number;
  #lastSentAt = 0;

  constructor(options: X3Options) {
    if (!/^\d{8,15}$/.test(options.operatorDigits)) {
      throw new InvariantError('o X3 precisa do número do dono (OPERATOR_WHATSAPP) em dígitos');
    }
    this.#pool = options.pool;
    this.#writer = options.writer;
    this.#to = options.operatorDigits;
    this.#settings = options.settings;
    this.#log = options.logger ?? noopLogger;
    this.#sleep = options.sleep ?? wait;
    this.#now = options.now ?? Date.now;
  }

  /** Reivindica a linha: só uma `queued` e já na hora vira `sending`, e a tentativa é contada ANTES do efeito (INV-003). */
  async #claim(
    messageId: string,
  ): Promise<
    | { claimed: true; body: string; attempts: number }
    | { claimed: false; result: Extract<X3Outcome, { outcome: 'moot' | 'skipped' | 'not_due' }> }
  > {
    return withTransaction(this.#pool, async (tx) => {
      const { rows } = await tx.query<{
        status: string;
        kind: string;
        body: string;
        attempts: number;
        due: boolean;
        proposal_status: string | null;
      }>(
        `SELECT m.status, m.kind, m.body, m.attempts,
                (m.send_after IS NULL OR m.send_after <= now()) AS due,
                p.status AS proposal_status
           FROM messages m
           LEFT JOIN approvals a ON a.id = m.approval_id
           LEFT JOIN proposals p ON p.id = a.proposal_id
          WHERE m.id = $1 AND m.direction = 'out'
            FOR UPDATE OF m`,
        [messageId],
      );
      const row = rows[0];
      if (!row || row.status !== 'queued')
        return { claimed: false, result: { outcome: 'skipped' } };
      // O cartão que o dono já decidiu (no Jarvis, por voz) ou que venceu enquanto esperava a janela dos cartões não vai mais.
      if (
        row.kind === 'card' &&
        row.proposal_status !== null &&
        row.proposal_status !== 'awaiting_approval'
      ) {
        await tx.query(`UPDATE messages SET status = 'skipped' WHERE id = $1`, [messageId]);
        return { claimed: false, result: { outcome: 'moot' } };
      }
      if (!row.due) return { claimed: false, result: { outcome: 'not_due' } };
      // `send_after` de uma linha `sending` é o instante em que o X3 a reivindicou: é por ele que a varredura sabe que parou.
      await tx.query(
        `UPDATE messages SET status = 'sending', attempts = attempts + 1, send_after = now() WHERE id = $1`,
        [messageId],
      );
      return { claimed: true, body: row.body, attempts: row.attempts + 1 };
    });
  }

  /** Ritmo humano entre dois envios (o Baileys pune o inumano). */
  async #pace(): Promise<void> {
    const remaining = this.#settings.minGapMs - (this.#now() - this.#lastSentAt);
    if (remaining > 0) await this.#sleep(remaining);
  }

  async send(messageId: string): Promise<X3Outcome> {
    const claim = await this.#claim(messageId);
    if (!claim.claimed) return claim.result;

    await this.#pace();
    try {
      const sent = await this.#writer.sendText({ number: this.#to, text: claim.body });
      this.#lastSentAt = this.#now();
      // Sem o id da plataforma (a Evolution aceitou mas respondeu fora do contrato): o envio vale e não se repete; o id fica
      // sintético e a causa fica visível em `last_error`. Citar essa mensagem não acha o cartão; o dono escreve o código.
      const externalId = sent.externalId ?? `x3-unknown:${messageId}`;
      const note =
        sent.externalId === null
          ? 'a Evolution aceitou o envio mas não devolveu o id da mensagem'
          : null;
      await withTransaction(this.#pool, async (tx) => {
        await tx.query(
          `UPDATE messages SET status = 'sent', external_id = $2, sent_at = now(), last_error = $3
            WHERE id = $1 AND status = 'sending'`,
          [messageId, externalId, note],
        );
        await emit(tx, {
          type: 'message.sent',
          subject: { type: 'message', id: messageId },
          actor: 'executor:X3',
          payload: { channel: 'whatsapp', externalId },
          idempotencyKey: `x3:sent:${messageId}`,
        });
      });
      this.#log.info({ messageId }, 'mensagem enviada ao dono');
      return { outcome: 'sent', externalId };
    } catch (error) {
      const text = describeError(error);
      const retryable = isEvolutionError(error) ? error.retryable : true;
      if (retryable && claim.attempts < this.#settings.maxAttempts) {
        const delaySeconds = Math.min(
          this.#settings.retryMaxSeconds,
          this.#settings.retryBaseSeconds * 2 ** (claim.attempts - 1),
        );
        await this.#pool.query(
          `UPDATE messages
              SET status = 'queued', last_error = $2, send_after = now() + make_interval(secs => $3)
            WHERE id = $1 AND status = 'sending'`,
          [messageId, text, delaySeconds],
        );
        this.#log.warn(
          { messageId, tentativa: claim.attempts, erro: text, proximaEm: `${delaySeconds} s` },
          'envio ao dono falhou: nova tentativa agendada',
        );
        return { outcome: 'retry', delaySeconds, error: text };
      }
      await this.#pool.query(
        `UPDATE messages SET status = 'failed', last_error = $2 WHERE id = $1 AND status = 'sending'`,
        [messageId, text],
      );
      this.#log.error(
        { messageId, tentativas: claim.attempts, erro: text },
        'envio ao dono falhou de vez',
      );
      return { outcome: 'failed', error: text };
    }
  }

  /**
   * A varredura: devolve a `queued` o que ficou `sending` parado (o processo caiu entre reivindicar e gravar o resultado) e lista
   * o que está pronto há mais que a carência do job normal (o job sumiu). Devolve os ids a reenfileirar. Um aviso repetido é
   * aceitável; um perdido não.
   */
  async sweep(limit = 50): Promise<string[]> {
    const { staleSeconds } = this.#settings;
    const reset = await this.#pool.query<{ id: string }>(
      `UPDATE messages SET status = 'queued', send_after = now()
        WHERE direction = 'out' AND status = 'sending'
          AND send_after < now() - make_interval(secs => $1)
        RETURNING id`,
      [staleSeconds],
    );
    // Prontas há mais que a carência do job normal: o job sumiu (fila perdida, processo reiniciado).
    const { rows } = await this.#pool.query<{ id: string }>(
      `SELECT id FROM messages
        WHERE direction = 'out' AND status = 'queued'
          AND coalesce(send_after, created_at) < now() - interval '15 seconds'
        ORDER BY coalesce(send_after, created_at)
        LIMIT $1`,
      [limit],
    );
    return [...new Set([...reset.rows.map((r) => r.id), ...rows.map((r) => r.id)])];
  }
}

export interface X3JobData {
  messageId: string;
}

/** O worker do X3: consome `executor.x3`, sem congelar no nível 3 (G-82). */
export async function registerX3Worker(options: {
  jobs: JobQueue;
  db: Pool;
  sender: X3Sender;
  logger?: Logger;
  pollingIntervalSeconds?: number;
}): Promise<void> {
  await defineWorker<X3JobData>({
    name: 'executor-x3',
    queue: X3_QUEUE,
    jobs: options.jobs,
    db: options.db,
    logger: options.logger ?? noopLogger,
    ...(options.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: options.pollingIntervalSeconds }),
    freezeAtLevel: null,
    handler: async (job) => {
      const result = await options.sender.send(job.data.messageId);
      // A espera da próxima tentativa vive na linha; o job acompanha para não depender só da varredura.
      if (result.outcome === 'retry') {
        await options.jobs.send(X3_QUEUE, job.data, {
          singletonKey: job.data.messageId,
          startAfterSeconds: result.delaySeconds,
        });
      }
    },
  });
}

/** O temporizador da varredura: só enfileira; quem envia é o worker. */
export class X3Sweeper {
  readonly #sender: X3Sender;
  readonly #jobs: JobQueue;
  readonly #intervalMs: number;
  readonly #log: Logger;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<number> | null = null;

  constructor(options: { sender: X3Sender; jobs: JobQueue; intervalMs: number; logger?: Logger }) {
    this.#sender = options.sender;
    this.#jobs = options.jobs;
    this.#intervalMs = options.intervalMs;
    this.#log = options.logger ?? noopLogger;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.runOnce().catch(() => undefined), this.#intervalMs);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#inFlight?.catch(() => undefined);
  }

  /** Uma varredura; devolve quantos jobs ENTRARAM na fila. Chamadas simultâneas se fundem; uma falha vai para o log. */
  runOnce(): Promise<number> {
    this.#inFlight ??= this.#sweep()
      .catch((error: unknown) => {
        this.#log.error(
          { err: error },
          'a varredura do X3 falhou; nova tentativa no próximo intervalo',
        );
        return 0;
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }

  async #sweep(): Promise<number> {
    const ids = await this.#sender.sweep();
    let enqueued = 0;
    for (const messageId of ids) {
      // A fila é `short` (executors/queues.ts): se a mensagem já tem um job esperando, o pg-boss recusa o segundo (`null`) e a
      // varredura não empilha duplicata atrás do backlog; só o job que sumiu de verdade é recriado.
      const job = await this.#jobs.send(X3_QUEUE, { messageId } satisfies X3JobData, {
        singletonKey: messageId,
      });
      if (job !== null) enqueued += 1;
    }
    if (enqueued > 0)
      this.#log.info({ mensagens: enqueued }, 'a varredura do X3 reenfileirou mensagens');
    return enqueued;
  }
}
