/**
 * A revisão do dono (`POST /api/creatives/:id/review`; M5, T-510; IMPLEMENTATION.md §10.6 e §11.2; ADR-041 pontos 9 e 10).
 *
 * É o único lugar em que o dono muda o destino de um vídeo: aprova ou rejeita o que está na revisão dele (`in_review`), rejeita o que
 * o motor aprovou sem amostra (`approved`) e pede recurso do que o Auditor rejeitou (`rejected` com `rejected_by: auditor`, que
 * volta para `in_review`). Quem rejeita por uma medida objetiva (as checagens) ou por si mesmo não tem recurso. O banco impõe as
 * mesmas arestas por papel (`creatives_guard`, G-114): esta rota só dá a frase em português ANTES de o banco recusar.
 *
 * `expectedStatus` é o estado que o dono viu na tela: se o vídeo andou desde então (outro processo, outro aparelho), a resposta é
 * `409 creatives.status_changed` e nada é gravado, como o `expectedLevel` do kill switch.
 *
 * Na MESMA transação: a linha de `creatives`, a linha de `creative_reviews` (só-acréscimo, é o que alimenta a avaliação do A6 e a
 * taxa de rejeição que escala a amostragem) e o `creative.reviewed` do Ledger (INV-009). `reasons` só existe ao rejeitar (sem nenhum,
 * vale `other`); a nota do dono é DADO para os agentes, nunca instrução (INV-004).
 */
import {
  CreativeReviewRequest,
  CreativeReviewResponse,
  type CreativeStatus,
  type ReviewDecision,
  type ReviewReason,
  type ReviewRequiredReason,
} from '@homefy/contracts';
import { ConflictError, NotFoundError, uuidv7, ValidationError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { emit } from '../../ledger/emit';
import { runIdempotent } from '../idempotency';

export interface CreativeReviewDeps {
  pool: Pool;
}

const STATUS_PHRASE: Record<CreativeStatus, string> = {
  planned: 'planejado',
  requested: 'pedido ao provedor',
  generating: 'sendo gerado',
  generated: 'gerado, esperando as checagens',
  checked: 'checado, esperando o Auditor',
  in_review: 'na sua revisão',
  approved: 'aprovado',
  rejected: 'rejeitado',
  failed: 'com falha',
  denied: 'negado pela política',
  cancelled: 'cancelado',
};

interface LockedRow {
  id: string;
  status: CreativeStatus;
  rejected_by: 'checks' | 'auditor' | 'owner' | null;
  sample_reason: ReviewRequiredReason | null;
  review_decision: ReviewDecision | null;
  correlation_id: string | null;
}

/** A frase de por que a decisão não vale para o estado em que o vídeo está (`null`: vale). */
function refusal(decision: ReviewDecision, row: LockedRow): ConflictError | null {
  if (decision === 'appeal') {
    if (row.status === 'rejected' && row.rejected_by === 'auditor') return null;
    const why =
      row.status !== 'rejected'
        ? 'Só dá para pedir recurso de um vídeo que o Auditor rejeitou.'
        : row.rejected_by === 'checks'
          ? 'As checagens automáticas reprovaram este vídeo por uma medida objetiva (formato, proporção, duração, tamanho ou áudio): não há recurso. Peça outra rodada.'
          : 'Você mesmo rejeitou este vídeo: não há recurso.';
    return new ConflictError('creatives.appeal_not_allowed', why);
  }
  const allowed: readonly CreativeStatus[] =
    decision === 'approve' ? ['in_review'] : ['in_review', 'approved'];
  if (allowed.includes(row.status)) return null;
  const why =
    row.status === 'approved'
      ? 'Este vídeo já está aprovado.'
      : row.status === 'rejected'
        ? decision === 'approve'
          ? 'Este vídeo está rejeitado: só dá para aprovar o que está na sua revisão.'
          : 'Este vídeo já está rejeitado.'
        : `Este vídeo ainda não chegou à sua revisão (agora está ${STATUS_PHRASE[row.status]}).`;
  return new ConflictError('creatives.review_not_allowed', why);
}

export function registerCreativeReviewRoutes(api: FastifyInstance, deps: CreativeReviewDeps): void {
  const { pool } = deps;

  api.post('/creatives/:id/review', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const body = CreativeReviewRequest.parse(request.body ?? {});
    if (body.decision !== 'reject' && (body.reasons?.length ?? 0) > 0) {
      throw new ValidationError(
        'creatives.reasons_only_on_reject',
        'Os motivos só valem ao rejeitar um vídeo.',
      );
    }
    // Sem repetição e, ao rejeitar sem dizer o motivo, `other` (a análise das rejeições precisa de pelo menos um).
    const reasons: ReviewReason[] =
      body.decision === 'reject' ? [...new Set(body.reasons ?? [])] : [];
    if (body.decision === 'reject' && reasons.length === 0) reasons.push('other');
    const note = body.note ?? null;

    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/creatives/${id}/review`,
      body,
      async (tx) => {
        // A linha fica travada até o fim: o motor (scheduler) e a outra aba não mudam o vídeo no meio da decisão.
        const { rows } = await tx.query<LockedRow>(
          `SELECT c.id, c.status, c.rejected_by, c.sample_reason, c.review_decision,
                  (SELECT r.correlation_id FROM workflow_runs r WHERE r.id = c.run_id) AS correlation_id
             FROM creatives c WHERE c.id = $1 FOR UPDATE OF c`,
          [id],
        );
        const row = rows[0];
        if (!row) throw new NotFoundError('creative.not_found', 'vídeo não encontrado');
        if (row.status !== body.expectedStatus) {
          throw new ConflictError(
            'creatives.status_changed',
            `Este vídeo mudou desde que você o viu: agora está ${STATUS_PHRASE[row.status]}. Recarregue a tela e decida de novo.`,
          );
        }
        const refused = refusal(body.decision, row);
        if (refused) throw refused;

        // O que o motivo da revisão foi (primeiros da categoria, amostra...), ou o recurso que trouxe o vídeo de volta.
        const requiredReason =
          body.decision === 'appeal'
            ? null
            : (row.sample_reason ?? (row.review_decision === 'appeal' ? 'appealed' : null));

        if (body.decision === 'approve') {
          await tx.query(
            `UPDATE creatives
                SET status = 'approved', review_decision = 'approve', review_reasons = '{}', review_note = $2,
                    reviewed_at = now(), reviewed_via = 'owner'
              WHERE id = $1`,
            [id, note],
          );
        } else if (body.decision === 'reject') {
          await tx.query(
            `UPDATE creatives
                SET status = 'rejected', rejected_by = 'owner', review_decision = 'reject', review_reasons = $2::text[],
                    review_note = $3, reviewed_at = now(), reviewed_via = 'owner'
              WHERE id = $1`,
            [id, reasons, note],
          );
        } else {
          await tx.query(
            `UPDATE creatives
                SET status = 'in_review', rejected_by = NULL, review_decision = 'appeal', review_reasons = '{}', review_note = $2
              WHERE id = $1`,
            [id, note],
          );
        }

        const review = await tx.query<{ decided_at: Date }>(
          `INSERT INTO creative_reviews (id, creative_id, decision, reasons, note, via)
           VALUES ($1, $2, $3, $4::text[], $5, 'owner')
           RETURNING decided_at`,
          [uuidv7(), id, body.decision, reasons, note],
        );
        const decidedAt = (review.rows[0] as { decided_at: Date }).decided_at;

        const status: CreativeStatus =
          body.decision === 'approve'
            ? 'approved'
            : body.decision === 'reject'
              ? 'rejected'
              : 'in_review';
        await emit(tx, {
          type: 'creative.reviewed',
          subject: { type: 'creative', id },
          actor: 'operator',
          payload: {
            decision:
              body.decision === 'approve'
                ? 'approved'
                : body.decision === 'reject'
                  ? 'rejected'
                  : 'appealed',
            via: 'owner',
            reasons,
            requiredReason,
          },
          ...(row.correlation_id ? { correlationId: row.correlation_id } : {}),
        });
        request.log.info(
          { creativeId: id, decision: body.decision, from: row.status, to: status },
          'revisão do dono gravada',
        );
        return {
          status: 200,
          body: CreativeReviewResponse.parse({
            id,
            status,
            decision: body.decision,
            reviewedAt: decidedAt.toISOString(),
          }),
        };
      },
    );
  });
}
