/**
 * O motor `creatives.review` (M5; ADR-041 pontos 2 e 9; RECONCILIATION G-108, G-109): o passo em que a execução espera a revisão do
 * dono. Quem espera é o DONO (`waitsFor: 'owner'`): a revisão leva o tempo que ele levar, e o prazo do SLA não conta. Não há nada a
 * gravar na entrada (os vídeos já estão em `in_review` ou aprovados pela amostragem); o motor só lê o mundo a cada avanço.
 *
 * Termina quando não resta vídeo desta execução esperando o dono. O produto vai a `AD_TEST_READY` se tem ao menos
 * `min_approved_for_test` vídeos APROVADOS (os de todas as rodadas: o teste de anúncios do M6 escolhe de um banco só); com menos, fica
 * em `CREATIVE_REVIEW` e a frase diz quantos faltam. Nada é aprovado por omissão (INV-011).
 */
import type { EngineSettled, StepEngine } from '../../orchestrator/engines';
import type { CreativesConfig } from '../config';
import { OPEN_STATUSES } from './produce';

export interface ReviewEngineOptions {
  config: CreativesConfig;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function createReviewEngine(options: ReviewEngineOptions): StepEngine {
  const minApproved = options.config.min_approved_for_test;
  return {
    id: 'creatives.review',
    waitsFor: 'owner',

    async start() {
      // Nada a gravar: o dono revisa pela tela Criativos, e cada decisão acorda esta execução (`creative.reviewed`).
    },

    async settle(ctx): Promise<EngineSettled> {
      const { rows } = await ctx.tx.query<{ waiting: number; approved: number }>(
        `SELECT count(*) FILTER (WHERE run_id = $1 AND (status = 'in_review' OR status = ANY($3::text[])))::int AS waiting,
                count(*) FILTER (WHERE status = 'approved')::int AS approved
           FROM creatives WHERE product_id = $2`,
        [ctx.run.id, ctx.run.subjectId, [...OPEN_STATUSES]],
      );
      const waiting = rows[0]?.waiting ?? 0;
      const approved = rows[0]?.approved ?? 0;
      if (waiting > 0) return { state: 'waiting' };

      if (approved >= minApproved) {
        const message = `${plural(approved, 'vídeo aprovado', 'vídeos aprovados')}: o produto está pronto para o teste de anúncios.`;
        return {
          state: 'done',
          outcome: { message },
          stage: {
            to: 'AD_TEST_READY',
            reason: `${plural(approved, 'vídeo aprovado', 'vídeos aprovados')} (o mínimo para o teste é ${minApproved})`,
          },
        };
      }
      const missing = minApproved - approved;
      return {
        state: 'done',
        outcome: {
          message: `${plural(approved, 'vídeo aprovado', 'vídeos aprovados')}; o teste de anúncios pede ${minApproved}. Faltam ${missing}: o produto fica em revisão de criativos e você pode pedir outra rodada.`,
        },
      };
    },
  };
}
