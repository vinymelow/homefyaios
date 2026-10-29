/**
 * O pedido do plano de teste de anúncios (M6; ADR-047 ponto 9; IMPLEMENTATION.md §10.10): confere se o plano faz sentido AGORA (o dono recebe o
 * motivo na hora, em português) e grava `ads.plan.requested` no Ledger, na transação de quem pede. Quem abre a execução é o orquestrador, que
 * confere tudo de novo. Serve à rota `POST /api/products/:id/ads/plan` e ao "Reportar falha" de um plano (M11; ADR-049 §1). Nada é criado na Meta.
 */
import { ConflictError, NotFoundError } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import { lastIntake } from '../creatives/preflight';
import { emit } from '../ledger/emit';
import { storeToday } from './envelope';
import { ADS_PLAN_START_STAGES, adsPlanReadiness, hasActiveAdsRun } from './preflight';

export async function requestAdsPlan(
  tx: Queryable,
  id: string,
  note: string | null,
  deps: { storeTimeZone: string; clock: () => Date },
): Promise<{ eventId: string }> {
  const product = await tx.query<{ stage: string }>('SELECT stage FROM products WHERE id = $1', [
    id,
  ]);
  if (!product.rows[0]) throw new NotFoundError('product.not_found', 'produto não encontrado');
  const { stage } = product.rows[0];

  if (await hasActiveAdsRun(tx, id)) {
    throw new ConflictError(
      'ads.plan_already_in_progress',
      'Já há um plano de anúncios andando (ou parado à espera de você) para este produto. Acompanhe-o, repita o passo que parou ou cancele-o.',
    );
  }
  if (!ADS_PLAN_START_STAGES.some((s) => s === stage)) {
    throw new ConflictError(
      'ads.bad_stage',
      `O produto está em ${stage}: o plano de anúncios só vem depois de os criativos serem aprovados.`,
    );
  }
  if (!(await lastIntake(tx, id))) {
    throw new ConflictError(
      'ads.no_intake',
      'Este produto não passou pelo envio do Alfred: não há o que o Estrategista de Anúncios leia.',
    );
  }
  const readiness = await adsPlanReadiness(tx, id, storeToday(deps.clock(), deps.storeTimeZone));
  if (!readiness.ready) throw new ConflictError('ads.not_ready', readiness.message);

  const event = await emit(tx, {
    type: 'ads.plan.requested',
    subject: { type: 'product', id },
    actor: 'operator',
    payload: { source: 'owner', note },
  });
  return { eventId: event.id };
}
