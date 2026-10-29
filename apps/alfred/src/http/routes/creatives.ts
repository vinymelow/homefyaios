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
import { CreativesRequestBody, CreativesRequestResponse } from '@homefy/contracts';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MediaReader } from '../../connectors/storage/types';
import type { CreativesConfig } from '../../creatives/config';
import { requestCreativeRound } from '../../creatives/request';
import type { VideoProviderCatalog } from '../../creatives/video-providers';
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
        const { providers, eventId } = await requestCreativeRound(
          tx,
          id,
          { providers: body.providers ?? null, note: body.note ?? null },
          { creatives, videoProviders, fakeConnectors: deps.fakeConnectors },
        );
        return {
          status: 202,
          body: CreativesRequestResponse.parse({ productId: id, providers, eventId }),
        };
      },
    );
  });
}
