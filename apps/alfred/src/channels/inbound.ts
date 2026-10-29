/**
 * O worker `channels.inbound` (T-404; ADR-039 pontos 3 e 8; RECONCILIATION G-80, G-82, G-83; INV-004, INV-014, INV-025).
 *
 * O receptor do webhook (`http/routes/evolution-webhooks.ts`) só GRAVA a mensagem do dono e o `message.received`; o despachante
 * entrega o evento a esta fila, e este worker cumpre o comando. A mensagem é relida do banco (o job leva só o id, INV-009), travada
 * (`FOR UPDATE`) e tratada UMA vez: o efeito do comando, a resposta na caixa de saída e a marca `handled` valem juntos numa
 * transação, e um job repetido encontra a linha já tratada e não faz nada (idempotente pelo id da mensagem).
 *
 * O kill switch no nível 3 não congela este worker (G-82): o dono precisa poder dar `STATUS`, pedir o cartão e receber a
 * confirmação do `PARAR`. O que o comando pode fazer continua limitado: decidir passa pela política (que no nível 3 anula tudo) e
 * pelo WhatsApp só se sobe o kill switch.
 */
import { fromEventCommand, parsePayload, type ParsedCommand } from '@homefy/contracts';
import { InvariantError } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import { loadEvent, type EventJob } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import type { PolicyEngine } from '../policy/engine';
import type { RedoDeps } from '../learning/redo';
import { runCommand } from './commands';
import type { ChannelLimits } from './limits';
import { enqueueOwnerMessage } from './outbox';
import { CHANNEL_QUEUES } from './queues';

export interface InboundDeps {
  /** Pool do papel `api_rw`: lê e trata a entrada, grava a resposta, decide cartões. */
  pool: Pool;
  jobs: JobQueue;
  engine: PolicyEngine;
  limits: ChannelLimits;
  /** Quanto "adiar" empurra o prazo (`APPROVAL_DEFER_HOURS`), para o texto da resposta. */
  deferHours: number;
  logger?: Logger;
  /** O "agora" dos textos de prazo e das contas do dia. Os testes o fixam. */
  clock?: () => Date;
  /** De quanto em quanto tempo olhar a fila quando está vazia, em segundos. Os testes encurtam. */
  pollingIntervalSeconds?: number;
  /** O que o "Reportar falha" (`FALHA <cartão> …`, M11) precisa para pedir a versão seguinte. Ausente: a queixa é gravada e não se refaz agora. */
  redo?: Omit<RedoDeps, 'jobs' | 'clock'>;
}

export type InboundResult = 'handled' | 'skipped';

/** Trata UMA mensagem do dono. Devolve `skipped` quando ela já foi tratada (o job repetiu). */
export async function handleInboundMessage(
  deps: InboundDeps,
  messageId: string,
): Promise<InboundResult> {
  const log = deps.logger ?? noopLogger;
  return withTransaction(deps.pool, async (tx): Promise<InboundResult> => {
    const { rows } = await tx.query<{
      id: string;
      status: string;
      parsed_command: { kind: string; args: Record<string, unknown> } | null;
      quoted_external_id: string | null;
    }>(
      `SELECT id, status, parsed_command, quoted_external_id
         FROM messages WHERE id = $1 AND direction = 'in'
          FOR UPDATE`,
      [messageId],
    );
    const row = rows[0];
    if (!row) throw new InvariantError(`a mensagem ${messageId} do evento não existe`);
    if (row.status !== 'received') return 'skipped'; // já tratada: o job repetiu

    let command: ParsedCommand | null = null;
    if (row.parsed_command !== null) {
      try {
        command = fromEventCommand(row.parsed_command);
      } catch {
        // Uma linha gravada com um comando que o código não conhece (versão antiga?): não vira comando, vira a lista do que existe.
        log.error({ messageId }, 'comando gravado não é reconhecido: tratado como texto');
      }
    }

    const now = (deps.clock ?? (() => new Date()))();
    const result = await runCommand(
      {
        tx,
        engine: deps.engine,
        limits: deps.limits,
        now,
        deferHours: deps.deferHours,
        quotedExternalId: row.quoted_external_id,
        redo: deps.redo ? { ...deps.redo, jobs: deps.jobs, clock: () => now } : null,
        jobs: deps.jobs,
      },
      command,
    );
    await enqueueOwnerMessage(
      tx,
      deps.jobs,
      {
        kind: 'reply',
        severity: result.severity ?? 'normal',
        body: result.reply,
        dedupeKey: `reply:${row.id}`,
        approvalId: result.approvalId ?? null,
      },
      now,
    );
    await tx.query(
      `UPDATE messages SET status = 'handled', handled_at = now(), handled_note = $2 WHERE id = $1`,
      [row.id, result.note],
    );
    log.info({ messageId, note: result.note }, 'mensagem do dono tratada');
    return 'handled';
  });
}

export async function registerInboundWorker(deps: InboundDeps): Promise<void> {
  await defineWorker<EventJob>({
    name: 'channels-inbound',
    queue: CHANNEL_QUEUES.inbound,
    jobs: deps.jobs,
    db: deps.pool,
    logger: deps.logger ?? noopLogger,
    ...(deps.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: deps.pollingIntervalSeconds }),
    freezeAtLevel: null, // lista fechada (G-82): o `PARAR` precisa ser confirmado e o `STATUS` respondido com tudo parado
    handler: async (job) => {
      const event = await loadEvent(deps.pool, job.data.eventId);
      parsePayload('message.received', event.payload); // o evento é do tipo certo; o conteúdo é o da linha
      await handleInboundMessage(deps, event.subject_id);
    },
  });
}
