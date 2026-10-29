/**
 * O aprendizado pela API (M11; ADR-049; IMPLEMENTATION §8.8 e §11.2):
 *
 *   POST /api/feedback                        "Reportar falha": a queixa do dono sobre UMA entrega; grava, vai ao Ledger e pede a versão seguinte
 *   POST /api/agents/revisions/:id/approve    "1 Sim" no cartão "Aprender isto?": passkey recente; roda a regressão e aplica (ou diz o caso)
 *   POST /api/agents/revisions/:id/reject     "2 Não", ou "3 Ajustar" com `adjust` (o Instrutor propõe outra com o ajuste)
 *   POST /api/agents/revisions/:id/undo       desfazer uma revisão aplicada: passkey recente; grava e aplica a inversa (nada se apaga)
 *
 * Aprovar e rejeitar passam pelo MESMO motor de políticas do cartão (a resposta do Jarvis, do WhatsApp e destas rotas é uma só): a política
 * confere de novo e o efeito (`learning/apply.ts`) grava a decisão. A passkey recente é a do gancho das credenciais (INV-015).
 *
 * Toda rota exige a sessão (o gancho de `/api`) e a `Idempotency-Key` (§11.1). A API não roda modelo: o Instrutor roda no `alfred-agents`.
 */
import {
  FeedbackAccepted,
  OwnerFeedback,
  RevisionDecisionResponse,
  RevisionRejectRequest,
} from '@homefy/contracts/learning';
import { ConflictError, NotFoundError } from '@homefy/core';
import type { Pool, Queryable } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adjustRevision } from '../../learning/adjust';
import {
  REGRESSION_RULE,
  regressionReason,
  type ApplyResult,
  type RevisionApplier,
} from '../../learning/apply';
import type { PolicyEngine } from '../../policy/engine';
import type { AuthHooks } from '../auth-hooks';
import type { CreativesConfig } from '../../creatives/config';
import type { VideoProviderCatalog } from '../../creatives/video-providers';
import { reportFailure } from '../../learning/feedback';
import type { JobQueue } from '../../lib/queue';
import { runIdempotent } from '../idempotency';

export interface LearningRouteDeps {
  pool: Pool;
  hooks: AuthHooks;
  engine: PolicyEngine;
  /** Quem aplica, rejeita e desfaz (o mesmo efeito registrado no motor de políticas). */
  applier: RevisionApplier;
  /** A fila (o refazer de um rascunho de e-mail vai por ela). `null`/ausente: a queixa é gravada e o refazer diz que não dá agora. */
  jobs: JobQueue | null | undefined;
  creatives: CreativesConfig;
  videoProviders: VideoProviderCatalog;
  fakeConnectors: boolean;
  storeTimeZone: string;
  clock?: () => Date;
}

export function registerLearningRoutes(api: FastifyInstance, deps: LearningRouteDeps): void {
  const { pool } = deps;
  const clock = deps.clock ?? (() => new Date());
  registerRevisionRoutes(api, deps);

  api.post('/feedback', async (request, reply) => {
    const body = OwnerFeedback.parse(request.body);
    return runIdempotent(pool, request, reply, 'POST /api/feedback', body, async (tx) => ({
      status: 201,
      body: FeedbackAccepted.parse(
        await reportFailure(tx, body, {
          jobs: deps.jobs ?? null,
          creatives: deps.creatives,
          videoProviders: deps.videoProviders,
          fakeConnectors: deps.fakeConnectors,
          storeTimeZone: deps.storeTimeZone,
          clock,
        }),
      ),
    }));
  });
}

const RevisionId = z.object({ id: z.uuid() });

/** O cartão da revisão (o mais recente): o código, para responder pelo mesmo motor; `null` se a revisão não tem cartão. */
async function cardOf(
  db: Queryable,
  revisionId: string,
): Promise<{ code: number; proposalId: string }> {
  const revision = await db.query('SELECT 1 FROM agent_revisions WHERE id = $1', [revisionId]);
  if (revision.rows.length === 0) {
    throw new NotFoundError('revision.not_found', 'Revisão não encontrada.');
  }
  const { rows } = await db.query<{ short_code: number; proposal_id: string }>(
    `SELECT a.short_code, p.id AS proposal_id
       FROM proposals p JOIN approvals a ON a.proposal_id = p.id
      WHERE p.action_type = 'agent.apply_revision' AND p.payload ->> 'revisionId' = $1
      ORDER BY p.created_at DESC LIMIT 1`,
    [revisionId],
  );
  const row = rows[0];
  if (!row) {
    throw new ConflictError(
      'revision.no_card',
      'Esta revisão ainda não tem cartão para responder.',
    );
  }
  return { code: row.short_code, proposalId: row.proposal_id };
}

/** O caso que a regressão disse que voltaria a falhar (o fato que a anulação gravou). */
async function failedCaseOf(
  db: Queryable,
  proposalId: string,
  revisionId: string,
): Promise<{ caseId: string; input: string; mustNot: string } | null> {
  const { rows } = await db.query<{ case_id: string | null }>(
    `SELECT facts ->> 'regression.case_id' AS case_id FROM policy_decisions
      WHERE proposal_id = $1 AND moment = 'approval' ORDER BY evaluated_at DESC LIMIT 1`,
    [proposalId],
  );
  const caseId = rows[0]?.case_id;
  if (!caseId) return null;
  if (caseId === revisionId) {
    const own = await db.query<{ input: string | null; must_not: string | null; summary: string }>(
      `SELECT content #>> '{test_case,input}' AS input, content #>> '{test_case,must_not}' AS must_not,
              content ->> 'owner_summary' AS summary
         FROM agent_revisions WHERE id = $1`,
      [revisionId],
    );
    const r = own.rows[0];
    return r
      ? {
          caseId,
          input: r.input ?? r.summary,
          mustNot: r.must_not ?? 'a mudança não entra no texto de hoje',
        }
      : null;
  }
  const c = await db.query<{ input: string; must_not: string }>(
    'SELECT input, must_not FROM agent_eval_cases WHERE id = $1',
    [caseId],
  );
  return c.rows[0] ? { caseId, input: c.rows[0].input, mustNot: c.rows[0].must_not } : null;
}

const failedOf = (result: Extract<ApplyResult, { applied: false }>) => ({
  caseId: result.failed.id,
  input: result.failed.input,
  mustNot: result.failed.mustNot,
});

export function registerRevisionRoutes(api: FastifyInstance, deps: LearningRouteDeps): void {
  const { pool, hooks, engine, applier } = deps;

  api.post('/agents/revisions/:id/approve', async (request, reply) => {
    // A passkey ANTES de olhar o pedido (INV-015): aplicar muda o comportamento dos agentes.
    await hooks.requireStrong(request);
    const { id } = RevisionId.parse(request.params);
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/agents/revisions/${id}/approve`,
      {},
      async (tx) => {
        const card = await cardOf(tx, id);
        const result = await engine.decide(
          { shortCode: card.code, decision: 'approve', note: '', via: 'jarvis', strong: true },
          tx,
        );
        // Anulada pela regressão (um caso antigo voltaria a falhar) ou pela política (já decidida, kill switch): fica registrado, nada muda.
        const regression = result.outcome === 'voided' && result.ruleIds.includes(REGRESSION_RULE);
        return {
          status: 200,
          body: RevisionDecisionResponse.parse({
            revisionId: id,
            outcome: regression ? 'regression' : result.outcome === 'voided' ? 'voided' : 'applied',
            reason: result.outcome === 'voided' ? result.reason : null,
            failedCase: regression ? await failedCaseOf(tx, card.proposalId, id) : null,
            undoRevisionId: null,
          }),
        };
      },
    );
  });

  api.post('/agents/revisions/:id/reject', async (request, reply) => {
    const { id } = RevisionId.parse(request.params);
    const body = RevisionRejectRequest.parse(request.body ?? {});
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/agents/revisions/${id}/reject`,
      body,
      async (tx) => {
        const card = await cardOf(tx, id);
        if (body.adjust) {
          await adjustRevision(
            tx,
            { engine, jobs: deps.jobs ?? null },
            { shortCode: card.code, revisionId: id, text: body.adjust, via: 'jarvis' },
          );
        } else {
          await engine.decide(
            {
              shortCode: card.code,
              decision: 'reject',
              note: body.note ?? '',
              via: 'jarvis',
              strong: false,
            },
            tx,
          );
        }
        return {
          status: 200,
          body: RevisionDecisionResponse.parse({
            revisionId: id,
            outcome: body.adjust ? 'adjusting' : 'rejected',
            reason: null,
            failedCase: null,
            undoRevisionId: null,
          }),
        };
      },
    );
  });

  api.post('/agents/revisions/:id/undo', async (request, reply) => {
    await hooks.requireStrong(request);
    const { id } = RevisionId.parse(request.params);
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/agents/revisions/${id}/undo`,
      {},
      async (tx) => {
        const { undoRevisionId, result } = await applier.undo(tx, id, 'jarvis');
        return {
          status: 200,
          body: RevisionDecisionResponse.parse({
            revisionId: id,
            outcome: result.applied ? 'applied' : 'regression',
            reason: result.applied ? null : regressionReason(result),
            failedCase: result.applied ? null : failedOf(result),
            undoRevisionId,
          }),
        };
      },
    );
  });
}
