/**
 * O vigia dos sinais da loja (M12; ADR-055 §6; T-1211): o despachante do Ledger enfileira cada `store.signal.received` aqui, no `alfred-scheduler`
 * (`scheduler_rw`). Só a DÚVIDA PRÉ-VENDA (`presale_question`) vira trabalho: o agendador monta a resposta FALSA (determinística, sem modelo),
 * valida-a (`reply.ts`), grava o rascunho e abre a proposta `retention.send_reply` para o dono APROVAR. Nada é enviado aqui (INV-001): o envio,
 * sempre falso no M12, é do executor, depois da aprovação. Os demais sinais só ficam no Ledger e no painel (reembolso e cancelamento NUNCA viram ação, INV-006).
 */
import { createHash } from 'node:crypto';
import { uuidv7 } from '@homefy/core';
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import { RetentionReply } from '@homefy/contracts/agents';
import type { Pool } from '@homefy/db';
import { withTransaction } from '@homefy/db';
import { emit } from '../ledger/emit';
import { loadEvent, type EventJob, type StoredEvent } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';
import { insertSystemProposal } from '../orchestrator/proposal-store';
import { RETENTION_QUEUES } from './queues';
import { buildReply, replyProblems, type ReplyMarket } from './reply';

const ACTION_SEND_REPLY = 'retention.send_reply' as const;
/** O mercado principal, até o sinal trazer a região do cliente (a resposta é em inglês para US/CA/GB/NZ/AU). */
const DEFAULT_MARKET: ReplyMarket = 'US';

export interface SignalWatcherDeps {
  pool: Pool;
  /** Horas que o cartão `retention.send_reply` espera pelo dono. */
  cardTtlHours: number;
  logger?: Logger;
}

/** Trata UM sinal. Devolve `true` se escreveu um rascunho (só para dúvida pré-venda). */
export async function handleStoreSignal(
  deps: SignalWatcherDeps,
  event: StoredEvent,
): Promise<boolean> {
  const payload = event.payload as { signalId?: string; kind?: string };
  if (payload.kind !== 'presale_question' || typeof payload.signalId !== 'string') return false;
  const signalId = payload.signalId;

  return withTransaction(deps.pool, async (tx) => {
    const existing = await tx.query(`SELECT 1 FROM retention_reply_drafts WHERE signal_id = $1`, [
      signalId,
    ]);
    if (existing.rows.length > 0) return false; // um rascunho por sinal (idempotente)

    const { rows } = await tx.query<{ payload: { question?: string } }>(
      `SELECT payload FROM store_signals WHERE id = $1`,
      [signalId],
    );
    const question = rows[0]?.payload.question;
    if (typeof question !== 'string' || question.trim() === '') return false;

    const parsed = RetentionReply.safeParse(buildReply(question, DEFAULT_MARKET));
    if (!parsed.success) return false; // o esquema não bateu (nunca deveria): o padrão seguro é parar (INV-011)
    const reply = parsed.data;
    const problems = replyProblems(reply);
    if (problems.length > 0) {
      // A resposta falsa não passou na régua de domínio (claim, prazo, HTML): não vira rascunho. (Não deveria acontecer com o texto genérico.)
      deps.logger?.warn(
        { signalId, problems },
        'resposta pré-venda reprovada no validador de domínio',
      );
      return false;
    }

    const replyId = uuidv7();
    const content = JSON.stringify(reply);
    await tx.query(
      `INSERT INTO retention_reply_drafts (id, signal_id, market, content, content_hash)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [
        replyId,
        signalId,
        reply.market,
        content,
        createHash('sha256').update(content).digest('hex'),
      ],
    );
    await emit(tx, {
      type: 'retention.reply.drafted',
      subject: { type: 'retention_reply', id: replyId },
      actor: 'system',
      payload: { replyId, signalId, market: reply.market },
      correlationId: event.correlation_id,
      causationId: event.id,
    });
    // O cartão do dono: aprovar manda o executor enviar (falso); rejeitar deixa parado. Nada sai sem isto (POL-RETENTION-REPLY-001).
    const parts = parseProposalParts(ACTION_SEND_REPLY, {
      target: { type: 'retention_reply', replyId, signalId },
      payload: { market: reply.market },
    });
    await insertSystemProposal(tx, {
      id: uuidv7(),
      runId: null,
      actionType: ACTION_SEND_REPLY,
      target: parts.target,
      payload: parts.payload,
      rationale: `Responder à dúvida pré-venda: "${question.slice(0, 120)}". A resposta aponta a página do produto, sem afirmar nada que ela não diga. Aprovar envia (em modo falso no M12); nada vai a cliente real.`,
      risk: PROPOSAL_CONTRACTS[ACTION_SEND_REPLY].risk,
      moneyAtRiskCents: 0,
      ttlSeconds: deps.cardTtlHours * 3_600,
      correlationId: event.correlation_id,
      causationId: event.id,
    });
    deps.logger?.info(
      { signalId, replyId },
      'rascunho de resposta pré-venda escrito; espera o dono',
    );
    return true;
  });
}

export async function registerSignalWatcher(
  deps: SignalWatcherDeps & { jobs: JobQueue; pollingIntervalSeconds?: number },
): Promise<void> {
  const log = deps.logger ?? noopLogger;
  await defineWorker<EventJob>({
    name: 'retention-signal',
    queue: RETENTION_QUEUES.signal,
    jobs: deps.jobs,
    db: deps.pool,
    logger: log,
    ...(deps.pollingIntervalSeconds === undefined
      ? {}
      : { pollingIntervalSeconds: deps.pollingIntervalSeconds }),
    handler: async (job) => {
      await handleStoreSignal(
        { ...deps, logger: log },
        await loadEvent(deps.pool, job.data.eventId),
      );
    },
  });
}
