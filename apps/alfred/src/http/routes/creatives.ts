/**
 * Os criativos pela API (M5; IMPLEMENTATION.md §10.6 e §11.2; ADR-041): o pedido de uma rodada (aqui) e, com o T-510, a leitura
 * (`creatives-read.ts`: lista, detalhe, resumo, opções e relatório por provedor), o proxy do vídeo (`creatives-media.ts`) e a revisão
 * do dono (`creatives-review.ts`).
 *
 * `POST /api/products/:id/creatives` é um PEDIDO, como cancelar e repetir uma execução: a rota confere se a rodada faz sentido AGORA
 * (para o dono receber o motivo na hora, em português, e nada ser gasto à toa), grava `creatives.requested` no Ledger e responde `202`.
 * Quem abre a execução é o orquestrador, o único que mexe nela e no estágio do produto (ADR-033), e ele confere tudo de novo ao
 * receber o evento. As conferências são as de `creatives/preflight.ts`, as mesmas que ele e o motor `creatives.produce` usam (G-124); dois
 * provedores só se têm duração em comum (G-129).
 */
import {
  CreativesRequestBody,
  CreativesRequestResponse,
  type VideoProviderId,
} from '@homefy/contracts';
import { ConflictError, NotFoundError, ValidationError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MediaReader } from '../../connectors/storage/types';
import type { CreativesConfig } from '../../creatives/config';
import {
  CREATIVE_START_STAGES,
  capsMissingMessage,
  commonSeconds,
  hasActiveCreativeRun,
  lastIntake,
  missingForCreatives,
  missingVideoCaps,
  providerLicenseProblem,
} from '../../creatives/preflight';
import type { VideoProviderCatalog } from '../../creatives/video-providers';
import { emit } from '../../ledger/emit';
import { runIdempotent } from '../idempotency';
import { registerCreativeMediaRoutes } from './creatives-media';
import { registerCreativeReadRoutes } from './creatives-read';
import { registerCreativeReviewRoutes } from './creatives-review';

export interface CreativeRouteDeps {
  pool: Pool;
  /** `knowledge/ops/creatives.yaml`: o provedor padrão do pedido. */
  creatives: CreativesConfig;
  /** `knowledge/ops/video-providers.yaml`: a licença e as durações de cada provedor. */
  videoProviders: VideoProviderCatalog;
  /** `CONNECTORS_MODE=fake`: só então o provedor falso existe (INV-013). */
  fakeConnectors: boolean;
  /** O leitor do armazenamento dos vídeos (credencial só de leitura). `null` = não configurado: o proxy responde 503. */
  media: MediaReader | null;
  /** O tamanho da janela de leitura do proxy do vídeo; os testes o encurtam. */
  mediaWindowBytes?: number;
}

export function registerCreativeRoutes(api: FastifyInstance, deps: CreativeRouteDeps): void {
  const { pool, creatives, videoProviders } = deps;

  registerCreativeReadRoutes(api, {
    pool,
    creatives,
    videoProviders,
    fakeConnectors: deps.fakeConnectors,
  });
  registerCreativeMediaRoutes(api, {
    pool,
    media: deps.media,
    ...(deps.mediaWindowBytes === undefined ? {} : { windowBytes: deps.mediaWindowBytes }),
  });
  registerCreativeReviewRoutes(api, { pool });

  api.post('/products/:id/creatives', async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const body = CreativesRequestBody.parse(request.body ?? {});
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/products/${id}/creatives`,
      body,
      async (tx) => {
        const product = await tx.query<{ stage: string }>(
          'SELECT stage FROM products WHERE id = $1',
          [id],
        );
        if (!product.rows[0])
          throw new NotFoundError('product.not_found', 'produto não encontrado');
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
          payload: { source: 'owner', providers, note: body.note ?? null },
        });
        return {
          status: 202,
          body: CreativesRequestResponse.parse({ productId: id, providers, eventId: event.id }),
        };
      },
    );
  });
}
