/**
 * A descoberta na API (M5a; ADR-044 §2, G-158):
 *
 *   POST /api/discovery/batch          o dono pede um lote AGORA, fora do domingo
 *   POST /api/discovery/candidates/select o dono ESCOLHE candidatos: cada um vira um produto e abre o fluxo de venda (porta 1, G-161)
 *   GET  /api/discovery/batches/latest o lote mais recente com os candidatos e o dossiê (a tela Descoberta; só leitura)
 *
 * A API não busca nada e não tem a credencial do WinningHunter (INV-001): ela só ENFILEIRA o pedido (`discovery.batch`) na mesma
 * transação da idempotência; quem roda o lote é o `alfred-agents`, sob o teto de pesquisa e o crédito do plano (INV-011). O termo
 * (`query`) é dado do dono (INV-004). Só um pedido espera por vez: com um já na fila, a rota responde 409 em vez de empilhar custo.
 */
import {
  DiscoveryBatchAccepted,
  DiscoveryBatchRequest,
  DiscoveryLatestResponse,
  DiscoverySelectRequest,
  DiscoverySelectResponse,
} from '@homefy/contracts';
import { ConflictError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import { uuidv7 } from '@homefy/core';
import type { FastifyInstance } from 'fastify';
import { DISCOVERY_QUEUES } from '../../discovery/queues';
import { selectCandidates } from '../../discovery/select';
import type { JobQueue } from '../../lib/queue';
import { runIdempotent } from '../idempotency';
import { problemFor, sendProblem } from '../problem';
import { researchView } from '../../discovery/research';

export interface DiscoveryRouteDeps {
  pool: Pool;
  /** A fila. `null`/ausente = a descoberta não está ligada neste processo (503). */
  jobs: JobQueue | null | undefined;
}

const iso = (d: Date): string => d.toISOString();

interface BatchRow {
  id: string;
  source: 'winninghunter';
  trigger_kind: 'weekly' | 'manual';
  status: 'open' | 'closed' | 'failed';
  opened_at: Date;
  closed_at: Date | null;
  target: number;
  found: number;
  recommended: number;
  short_reason: string | null;
}
interface CandidateRow {
  id: string;
  source: 'winninghunter';
  source_urls: string[];
  retrieved_at: Date;
  title: string;
  evidence: unknown;
  score: number | null;
  status: 'recommended' | 'needs_data' | 'dismissed';
  reason: string;
  brief_artifact_id: string | null;
  product_id: string | null;
  research: unknown;
}

export function registerDiscoveryRoutes(api: FastifyInstance, deps: DiscoveryRouteDeps): void {
  const { pool, jobs } = deps;

  // O lote mais recente, com os candidatos na ordem que o dono lê: recomendados, depois os que esperam um dado, depois os descartados.
  // Dentro de cada grupo, os melhores primeiro pela conta do Research (A11; M14; ADR-057): "vale testar" antes de "investigar", e a nota do
  // Research (maior primeiro) antes da nota do A1. Sem resultado do Research, vale a ordem de antes. Só leitura (`api_rw` só tem SELECT nas tabelas do lote); tudo é dado não confiável, já saneado na escrita.
  api.get('/discovery/batches/latest', async () => {
    const { rows: batches } = await pool.query<BatchRow>(
      `SELECT id, source, trigger_kind, status, opened_at, closed_at, target, found, recommended, short_reason
         FROM discovery_batches ORDER BY opened_at DESC, id DESC LIMIT 1`,
    );
    const batch = batches[0];
    if (!batch) return DiscoveryLatestResponse.parse({ view: null });
    const { rows } = await pool.query<CandidateRow>(
      `SELECT c.id, c.source, c.source_urls, c.retrieved_at, c.title, c.evidence, c.score, c.status, c.reason, c.brief_artifact_id,
              c.research, s.product_id
         FROM discovery_candidates c LEFT JOIN discovery_selections s ON s.candidate_id = c.id
        WHERE c.batch_id = $1
        ORDER BY CASE c.status WHEN 'recommended' THEN 0 WHEN 'needs_data' THEN 1 ELSE 2 END,
                 CASE c.research_decision WHEN 'PROCEED' THEN 0 WHEN 'INVESTIGATE' THEN 1 WHEN 'STOP' THEN 3 ELSE 2 END,
                 c.research_score DESC NULLS LAST, c.score DESC NULLS LAST, c.created_at, c.id`,
      [batch.id],
    );
    return DiscoveryLatestResponse.parse({
      view: {
        batch: {
          id: batch.id,
          source: batch.source,
          trigger: batch.trigger_kind,
          status: batch.status,
          openedAt: iso(batch.opened_at),
          closedAt: batch.closed_at ? iso(batch.closed_at) : null,
          target: batch.target,
          found: batch.found,
          recommended: batch.recommended,
          shortReason: batch.short_reason,
        },
        candidates: rows.map((c) => ({
          id: c.id,
          source: c.source,
          sourceUrls: c.source_urls,
          retrievedAt: iso(c.retrieved_at),
          title: c.title,
          evidence: c.evidence,
          score: c.score,
          status: c.status,
          reason: c.reason,
          briefArtifactId: c.brief_artifact_id,
          productId: c.product_id,
          // O registro gravado pelo lote vira o resumo da tela; linha sem resultado (ou de antes do M14) sai como `null`.
          research: researchView(c.research),
        })),
      },
    });
  });

  api.post('/discovery/batch', async (request, reply) => {
    const body = DiscoveryBatchRequest.parse(request.body ?? {});
    if (!jobs) {
      return sendProblem(
        request,
        reply,
        problemFor(503, 'discovery.unavailable', 'Descoberta indisponível', {
          detail: 'A descoberta não está ligada neste ambiente.',
        }),
      );
    }
    return runIdempotent(pool, request, reply, 'POST /api/discovery/batch', body, async (tx) => {
      const requestId = uuidv7();
      const query = body.query && body.query.length > 0 ? body.query : null;
      const id = await jobs.send(
        DISCOVERY_QUEUES.batch,
        { trigger: 'manual', requestId, ...(query === null ? {} : { query }) },
        { tx },
      );
      if (id === null) {
        throw new ConflictError(
          'discovery.batch_pending',
          'Já há um lote na fila. Espere ele começar.',
        );
      }
      return { status: 202, body: DiscoveryBatchAccepted.parse({ requestId, query }) };
    });
  });

  // A porta 1 (G-161): quem decide quais candidatos seguem é o dono. A rota cria os produtos, e o fluxo de venda (A1, concorrentes, copy,
  // página) só roda para eles. Idempotente (a mesma chave devolve a mesma resposta), e escolher duas vezes o mesmo candidato é 409.
  api.post('/discovery/candidates/select', async (request, reply) => {
    const body = DiscoverySelectRequest.parse(request.body);
    return runIdempotent(
      pool,
      request,
      reply,
      'POST /api/discovery/candidates/select',
      body,
      async (tx) => ({
        status: 201,
        body: DiscoverySelectResponse.parse(await selectCandidates(tx, body)),
      }),
    );
  });
}
