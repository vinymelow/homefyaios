/**
 * A saúde dos canais com o dono (ADR-039; RECONCILIATION G-85): o `alfred-api` olha a caixa de saída e levanta o que o X3 não pode
 * levantar sozinho (os eventos de saúde são do ator `system`, e o executor não emite como `system`).
 *
 *  - `evolution`: o envio ao WhatsApp está falhando (linha `failed`, ou `queued` repetindo um erro) e nenhuma mensagem saiu depois.
 *    O Jarvis mostra, e o planejador avisa o dono no WhatsApp (componente essencial, G-78) se ele ainda receber;
 *  - `evolution-contract`: a Evolution aceitou um envio mas respondeu fora do contrato (a versão mudou?). Só aparece no Jarvis.
 *
 * Cada componente tem um ciclo `degraded` → `recovered` por incidente, com chave de idempotência: a varredura repetida, ou duas
 * instâncias, nunca duplicam o aviso. Não escreve em nada além do Ledger.
 */
import { withTransaction, type Pool, type PoolClient } from '@homefy/db';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';

interface Finding {
  /** O que identifica este incidente (o id da mensagem mais recente que falhou): a chave de idempotência do `degraded`. */
  ref: string;
  detail: string;
}

interface Probe {
  component: string;
  /** O problema de agora, ou `null` se está tudo bem. */
  look(tx: PoolClient): Promise<Finding | null>;
  recoveredDetail: string;
}

const PROBES: readonly Probe[] = [
  {
    component: 'evolution',
    recoveredDetail: 'o envio ao WhatsApp voltou ao normal',
    async look(tx) {
      // Falha MAIS NOVA que o último envio bem-sucedido (um sucesso depois apaga o problema), nas últimas 24 h.
      const { rows } = await tx.query<{ id: string; last_error: string | null }>(
        `SELECT id, last_error FROM messages m
          WHERE direction = 'out'
            AND (status = 'failed' OR (status = 'queued' AND last_error IS NOT NULL))
            AND coalesce(send_after, created_at) > now() - interval '24 hours'
            AND coalesce(send_after, created_at) >
                coalesce((SELECT max(sent_at) FROM messages WHERE direction = 'out' AND status = 'sent'), '-infinity')
          ORDER BY coalesce(send_after, created_at) DESC, id DESC
          LIMIT 1`,
      );
      const row = rows[0];
      return row
        ? {
            ref: row.id,
            detail: `o envio ao WhatsApp está falhando (${row.last_error ?? 'sem detalhe'})`,
          }
        : null;
    },
  },
  {
    component: 'evolution-contract',
    recoveredDetail: 'a Evolution voltou a responder dentro do contrato',
    async look(tx) {
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id FROM messages
          WHERE direction = 'out' AND status = 'sent' AND external_id LIKE 'x3-unknown:%'
            AND sent_at > now() - interval '24 hours'
          ORDER BY sent_at DESC, id DESC LIMIT 1`,
      );
      const row = rows[0];
      return row
        ? {
            ref: row.id,
            detail: 'a Evolution aceitou o envio mas respondeu fora do contrato da v2.3',
          }
        : null;
    },
  },
];

export interface HealthSweeperOptions {
  pool: Pool;
  intervalMs: number;
  logger?: Logger;
}

export class ChannelHealthSweeper {
  readonly #pool: Pool;
  readonly #intervalMs: number;
  readonly #log: Logger;
  #timer: NodeJS.Timeout | null = null;
  #inFlight: Promise<string[]> | null = null;

  constructor(options: HealthSweeperOptions) {
    this.#pool = options.pool;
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

  /** Uma varredura; devolve o que mudou (`evolution:degraded`...). Chamadas simultâneas se fundem; uma falha vai para o log. */
  runOnce(): Promise<string[]> {
    this.#inFlight ??= this.#sweep()
      .catch((error: unknown) => {
        this.#log.error(
          { err: error },
          'a varredura de saúde dos canais falhou; tenta no próximo intervalo',
        );
        return [];
      })
      .finally(() => {
        this.#inFlight = null;
      });
    return this.#inFlight;
  }

  async #sweep(): Promise<string[]> {
    const changes: string[] = [];
    for (const probe of PROBES) {
      const change = await withTransaction(this.#pool, async (tx) => {
        // Duas instâncias da API não levantam o mesmo incidente: a trava serializa este componente.
        await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
          `channels:health:${probe.component}`,
        ]);
        const state = await tx.query<{ id: string; type: string }>(
          `SELECT id, type FROM events
            WHERE type IN ('health.degraded', 'health.recovered') AND payload ->> 'component' = $1
            ORDER BY seq DESC LIMIT 1`,
          [probe.component],
        );
        const last = state.rows[0];
        const degraded = last?.type === 'health.degraded';
        const finding = await probe.look(tx);

        if (finding !== null && !degraded) {
          await emit(tx, {
            type: 'health.degraded',
            subject: { type: 'component', id: probe.component },
            actor: 'system',
            payload: { component: probe.component, detail: finding.detail.slice(0, 500) },
            idempotencyKey: `health:${probe.component}:degraded:${finding.ref}`,
          });
          return `${probe.component}:degraded`;
        }
        if (finding === null && degraded && last) {
          await emit(tx, {
            type: 'health.recovered',
            subject: { type: 'component', id: probe.component },
            actor: 'system',
            payload: { component: probe.component, detail: probe.recoveredDetail },
            idempotencyKey: `health:${probe.component}:recovered:${last.id}`,
          });
          return `${probe.component}:recovered`;
        }
        return null;
      });
      if (change !== null) changes.push(change);
    }
    if (changes.length > 0) this.#log.warn({ mudancas: changes }, 'a saúde dos canais mudou');
    return changes;
  }
}
