/**
 * Os anúncios pela API (M6, T-610; IMPLEMENTATION.md §10.10 e §11.2; ADR-047 pontos 1, 10 e 12):
 *
 *   GET  /api/ads/overview               contas (com a defasagem do dado) e uma linha por produto
 *   GET  /api/ads/products/:id           a árvore campanha → conjunto → anúncio, os números e os registros de sombra do produto
 *   GET  /api/ads/shadow                 os registros de sombra (o que o E1 TERIA feito); `?open=1` só os sem resposta
 *   GET  /api/ads/shadow/report          o relatório de concordância (por regra) e as regras inativas por falta de parâmetro
 *   POST /api/ads/shadow/:id/answer      o dono responde: concordo, não concordo, adiar. Só isto; nada é executado por esta rota
 *
 * Tudo lê com `api_rw` (que só tem SELECT nas tabelas de anúncio e UPDATE de `answer` e `answered_at` no registro de sombra). Os números
 * são os da última coleta: a tela mostra a defasagem e o dado velho (INV-011).
 */
import { ShadowAnswerBody, ShadowListResponse, ShadowReport } from '@homefy/contracts/ads';
import { ConflictError, NotFoundError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { readAdsOverview, readAdsProduct, readShadow, readShadowReport } from '../../ads/view';
import { emit } from '../../ledger/emit';
import { runIdempotent } from '../idempotency';

export interface AdsRouteDeps {
  pool: Pool;
  /** `knowledge/ops/ads.yaml`: a janela das somas e o prazo do dado velho. */
  windowDays: number;
  staleAfterMinutes: number;
  clock?: () => Date;
}

const Id = z.object({ id: z.uuid() });
const ShadowQuery = z.object({
  open: z.enum(['0', '1']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export function registerAdsRoutes(api: FastifyInstance, deps: AdsRouteDeps): void {
  const { pool } = deps;
  const clock = deps.clock ?? (() => new Date());
  const options = () => ({
    now: clock(),
    windowDays: deps.windowDays,
    staleAfterMinutes: deps.staleAfterMinutes,
  });

  api.get('/ads/overview', async () => readAdsOverview(pool, options()));

  api.get('/ads/products/:id', async (request) => {
    const { id } = Id.parse(request.params);
    const detail = await readAdsProduct(pool, id, options());
    if (!detail) throw new NotFoundError('product.not_found', 'produto não encontrado');
    return detail;
  });

  api.get('/ads/shadow/report', async () => ShadowReport.parse(await readShadowReport(pool)));

  api.get('/ads/shadow', async (request) => {
    const query = ShadowQuery.parse(request.query);
    return ShadowListResponse.parse({
      items: await readShadow(pool, { open: query.open === '1', limit: query.limit ?? 50 }),
    });
  });

  api.post('/ads/shadow/:id/answer', async (request, reply) => {
    const { id } = Id.parse(request.params);
    const body = ShadowAnswerBody.parse(request.body ?? {});
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/ads/shadow/${id}/answer`,
      body,
      async (tx) => {
        const { rows } = await tx.query<{
          entity_id: string;
          answer: 'agree' | 'disagree' | 'defer' | null;
        }>('SELECT entity_id, answer FROM ad_shadow_proposals WHERE id = $1 FOR UPDATE', [id]);
        const row = rows[0];
        if (!row) throw new NotFoundError('ads.shadow_not_found', 'registro não encontrado');
        // Concordo e não concordo são definitivas (o banco também recusa); repetir a mesma resposta não muda nada.
        if (row.answer === body.answer) return { status: 200, body: { id, answer: row.answer } };
        if (row.answer === 'agree' || row.answer === 'disagree') {
          throw new ConflictError(
            'ads.shadow_answer_final',
            'Você já respondeu a este registro: "concordo" e "não concordo" não mudam.',
          );
        }
        await tx.query(
          `UPDATE ad_shadow_proposals SET answer = $2, answered_at = now() WHERE id = $1`,
          [id, body.answer],
        );
        await emit(tx, {
          type: 'ads.shadow.answered',
          subject: { type: 'ad_entity', id: row.entity_id },
          actor: 'operator',
          payload: { shadowId: id, answer: body.answer },
        });
        return { status: 200, body: { id, answer: body.answer } };
      },
    );
  });
}
