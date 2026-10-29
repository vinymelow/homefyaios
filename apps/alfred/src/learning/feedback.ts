/**
 * "Reportar falha" (M11; ADR-049 §1; IMPLEMENTATION §8.8; ROADMAP T-1105): o dono diz o que está errado numa entrega de agente, pelo Jarvis
 * (texto ou voz) ou pelo WhatsApp (`FALHA <cartão> <texto>`). Numa transação só: a queixa em `owner_feedback` (só-acréscimo), o
 * `feedback.reported` no Ledger (INV-009) e o pedido da versão seguinte ao agente dono (`redo.ts`). Nada aqui chama modelo nem aplica lição:
 * a lição só nasce quando o dono aprovar uma versão posterior (T-1106), e só vale quando ele a aplicar.
 */
import type { FeedbackAccepted, OwnerFeedback } from '@homefy/contracts/learning';
import { NotFoundError, uuidv7 } from '@homefy/core';
import type { PoolClient } from '@homefy/db';
import { emit } from '../ledger/emit';
import { readDelivery } from './deliveries';
import { redoDelivery, type RedoDeps } from './redo';

export async function reportFailure(
  tx: PoolClient,
  input: OwnerFeedback,
  /** `null`: este processo não sabe pedir a versão seguinte; a queixa fica gravada e a próxima versão a leva. */
  deps: RedoDeps | null,
): Promise<FeedbackAccepted> {
  const delivery = await readDelivery(tx, input.target);
  if (!delivery) {
    throw new NotFoundError('feedback.target_not_found', 'Não achei essa entrega para reportar.');
  }
  const feedbackId = uuidv7();
  await tx.query(
    `INSERT INTO owner_feedback (id, target_kind, target_id, agent, product_id, text, channel)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      feedbackId,
      input.target.kind,
      input.target.id,
      delivery.agent,
      delivery.productId,
      input.text,
      input.channel,
    ],
  );
  await emit(tx, {
    type: 'feedback.reported',
    subject: { type: 'owner_feedback', id: feedbackId },
    actor: 'operator',
    payload: {
      feedbackId,
      targetKind: input.target.kind,
      targetId: input.target.id,
      agent: delivery.agent,
      channel: input.channel,
    },
    idempotencyKey: `feedback-reported:${feedbackId}`,
  });
  const redo = deps
    ? await redoDelivery(tx, delivery, deps)
    : { status: 'not_available' as const, detail: 'A próxima versão já leva a sua queixa.' };
  return { feedbackId, agent: delivery.agent, redo };
}
