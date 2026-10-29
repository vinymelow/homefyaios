/**
 * O pedido de uma rodada de criativos (M5; IMPLEMENTATION.md §10.6 e §11.2; ADR-041): confere se a rodada faz sentido AGORA (para o dono receber
 * o motivo na hora, em português, e nada ser gasto à toa) e grava `creatives.requested` no Ledger, na transação de quem pede. Quem abre a
 * execução é o orquestrador, que confere tudo de novo ao receber o evento. Serve à rota `POST /api/products/:id/creatives` e ao "Reportar
 * falha" de um brief ou de um vídeo (M11; ADR-049 §1), que pede a rodada seguinte com os mesmos provedores.
 */
import type { VideoProviderId } from '@homefy/contracts';
import { ConflictError, NotFoundError, ValidationError } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import { emit } from '../ledger/emit';
import type { CreativesConfig } from './config';
import {
  CREATIVE_START_STAGES,
  capsMissingMessage,
  commonSeconds,
  hasActiveCreativeRun,
  lastIntake,
  missingForCreatives,
  missingVideoCaps,
  providerLicenseProblem,
} from './preflight';
import type { VideoProviderCatalog } from './video-providers';

export interface CreativeRequestDeps {
  /** `knowledge/ops/creatives.yaml`: o provedor padrão do pedido. */
  creatives: CreativesConfig;
  /** `knowledge/ops/video-providers.yaml`: a licença e as durações de cada provedor. */
  videoProviders: VideoProviderCatalog;
  /** `CONNECTORS_MODE=fake`: só então o provedor falso existe (INV-013). */
  fakeConnectors: boolean;
}

export async function requestCreativeRound(
  tx: Queryable,
  id: string,
  body: { providers: VideoProviderId[] | null; note: string | null },
  deps: CreativeRequestDeps,
): Promise<{ providers: VideoProviderId[]; eventId: string }> {
  const { creatives, videoProviders } = deps;
  const product = await tx.query<{ stage: string }>('SELECT stage FROM products WHERE id = $1', [
    id,
  ]);
  if (!product.rows[0]) throw new NotFoundError('product.not_found', 'produto não encontrado');
  const { stage } = product.rows[0];

  // Uma rodada que anda (ou parou à espera do dono) já mudou o estágio: a resposta certa é "já há uma".
  if (await hasActiveCreativeRun(tx, id)) {
    throw new ConflictError(
      'creatives.already_in_progress',
      'Já há uma rodada de criativos andando (ou parada à espera de você) para este produto. Acompanhe-a, repita o passo que parou ou cancele-a.',
    );
  }
  if (!CREATIVE_START_STAGES.some((s) => s === stage)) {
    throw new ConflictError(
      'creatives.bad_stage',
      `O produto está em ${stage}: criativos só depois de a página estar no ar.`,
    );
  }
  if (!(await lastIntake(tx, id))) {
    throw new ConflictError(
      'creatives.no_intake',
      'Este produto não passou pelo envio do Alfred: não há o que o Diretor de Criação ler.',
    );
  }
  const missing = await missingForCreatives(tx, id);
  if (missing) throw new ConflictError('creatives.not_ready', missing);

  const providers: VideoProviderId[] = body.providers ?? [creatives.default_provider];
  if (new Set(providers).size !== providers.length) {
    throw new ValidationError(
      'creatives.providers_repeated',
      'Peça cada provedor uma vez só: dois provedores é o bake-off, o mesmo roteiro nos dois.',
    );
  }
  if (providers.includes('fake') && !deps.fakeConnectors) {
    throw new ValidationError(
      'creatives.provider_not_allowed',
      'O provedor falso só existe com conectores falsos: peça o Kling ou o Veo.',
    );
  }
  for (const provider of providers) {
    const problem = providerLicenseProblem(videoProviders, provider);
    if (problem) throw new ConflictError('creatives.provider_not_licensed', problem);
  }
  if (providers.length > 1 && commonSeconds(videoProviders, providers).length === 0) {
    throw new ConflictError(
      'creatives.no_common_length',
      `${providers.join(' e ')} não aceitam nenhuma duração de vídeo em comum: não dá para pedir o mesmo roteiro aos dois.`,
    );
  }
  const capsMissing = await missingVideoCaps(tx);
  if (capsMissing.length > 0) {
    throw new ConflictError('creatives.caps_missing', capsMissingMessage(capsMissing));
  }

  const event = await emit(tx, {
    type: 'creatives.requested',
    subject: { type: 'product', id },
    actor: 'operator',
    payload: { source: 'owner', providers, note: body.note },
  });
  return { providers, eventId: event.id };
}
