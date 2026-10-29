/**
 * "Reportar falha" (M11; ADR-049 §1; IMPLEMENTATION §8.8; ROADMAP T-1105): o dono diz o que está errado numa entrega de agente, pelo Jarvis
 * (texto ou voz) ou pelo WhatsApp (`FALHA <cartão> <texto>`). Numa transação só: a queixa em `owner_feedback` (só-acréscimo), o
 * `feedback.reported` no Ledger (INV-009) e o pedido da versão seguinte ao agente dono (`redo.ts`). Nada aqui chama modelo nem aplica lição:
 * a lição só nasce quando o dono aprovar uma versão posterior (T-1106), e só vale quando ele a aplicar.
 */
import { departmentOfAgent } from '@homefy/contracts';
import type { FeedbackAccepted, OwnerFeedback } from '@homefy/contracts/learning';
import { NotFoundError, uuidv7 } from '@homefy/core';
import type { PoolClient } from '@homefy/db';
import { emit } from '../ledger/emit';
import { readDelivery, type Delivery } from './deliveries';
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
  // "Aprovar ou Ajustar" (M12; ADR-055 §3): toda queixa é um "Ajustar". Grava o round e o `delivery.adjusted` para a média de "certo de primeira".
  await recordAdjustment(tx, delivery, feedbackId);
  const redo = deps
    ? await redoDelivery(tx, delivery, deps)
    : { status: 'not_available' as const, detail: 'A próxima versão já leva a sua queixa.' };
  return { feedbackId, agent: delivery.agent, redo };
}

/**
 * Grava o "Ajustar" desta entrega (M12; ADR-055 §2 e §3): a linha, o departamento do agente dono, o produto e o round (o N-ésimo "Ajustar" da
 * mesma linha), e emite `delivery.adjusted`. Sem agente não há departamento (então não há a quem ensinar nem onde mostrar a média): não grava.
 */
async function recordAdjustment(
  tx: PoolClient,
  delivery: Delivery,
  feedbackId: string,
): Promise<void> {
  const department = departmentOfAgent(delivery.agent);
  if (department === null) return;
  const { rows } = await tx.query<{ count: string }>(
    'SELECT count(*)::text AS count FROM delivery_adjustments WHERE line = $1',
    [delivery.line],
  );
  const round = Number(rows[0]?.count ?? 0) + 1;
  const id = uuidv7();
  await tx.query(
    `INSERT INTO delivery_adjustments (id, line, agent, department, product_id, round, feedback_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, delivery.line, delivery.agent, department, delivery.productId, round, feedbackId],
  );
  await emit(tx, {
    type: 'delivery.adjusted',
    subject: { type: 'owner_feedback', id: feedbackId },
    actor: 'operator',
    payload: { feedbackId, line: delivery.line, agent: delivery.agent, department, round },
    idempotencyKey: `delivery-adjusted:${feedbackId}`,
  });
}
