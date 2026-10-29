/**
 * As decisões do dono (IMPLEMENTATION.md §9.4, §11.2, §13.3):
 *
 *   GET  /api/approvals?status=open|decided|all   a fila de cartões (o que vence primeiro, primeiro)
 *   GET  /api/approvals/:code                     um cartão
 *   POST /api/approvals/:code/decision            aprovar, rejeitar ou adiar
 *   GET  /api/proposals/:id                       a proposta, as decisões da política com os fatos usados, a ação
 *   GET  /api/departments[/:id]                   o System Control (M12): números e cartões abertos por departamento (`routes/departments.ts`)
 *
 * Quem decide o que é permitido é o motor de políticas (`PolicyEngine`); a rota só entrega a resposta do dono e traduz o
 * resultado. Aprovar RODA A POLÍTICA DE NOVO com fatos frescos: se o mundo piorou depois de o dono ver o cartão, a resposta
 * volta `200` com `outcome: "voided"` e o motivo, e nada será executado. A confirmação forte (passkey recente) é exigida
 * pelo motor quando o valor em risco passa do limite (§11.2); aqui só se informa se ela está em vigor.
 */
import {
  ApprovalCard,
  ApprovalDecisionRequest,
  ApprovalDecisionResponse,
  ApprovalListQuery,
  ApprovalPage,
  ProposalDetail,
} from '@homefy/contracts';
import { NotFoundError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { PolicyEngine } from '../../policy/engine';
import { getApprovalCard, getProposalDetail, listApprovals } from '../../policy/cards';
import { runIdempotent } from '../idempotency';
import { registerDepartmentRoutes } from './departments';

export interface ApprovalRouteDeps {
  pool: Pool;
  engine: PolicyEngine;
  /** O cache de `GET /api/departments`, em ms (os testes o desligam com `0`). */
  cacheMs?: number;
  /** A meta de "certo de primeira" (`quality.target_adjust_rounds`; ADR-055 §3). */
  targetAdjustRounds?: number;
}

const Code = z.object({ code: z.coerce.number().int().positive() });

export function registerApprovalRoutes(api: FastifyInstance, deps: ApprovalRouteDeps): void {
  const { pool, engine } = deps;
  // M12 (ADR-054 ponto 2): o System Control lê a mesma fila de cartões, por departamento, com os números de cada área.
  registerDepartmentRoutes(api, {
    pool,
    engine,
    ...(deps.cacheMs !== undefined ? { cacheMs: deps.cacheMs } : {}),
    ...(deps.targetAdjustRounds !== undefined
      ? { targetAdjustRounds: deps.targetAdjustRounds }
      : {}),
  });

  api.get('/approvals', async (request) => {
    const query = ApprovalListQuery.parse(request.query);
    return ApprovalPage.parse(await listApprovals(pool, query, engine));
  });

  api.get('/approvals/:code', async (request) => {
    const { code } = Code.parse(request.params);
    const card = await getApprovalCard(pool, code, engine);
    if (!card) throw new NotFoundError('approval.not_found', `Não existe o cartão #${code}.`);
    return ApprovalCard.parse(card);
  });

  api.post('/approvals/:code/decision', async (request, reply) => {
    const { code } = Code.parse(request.params);
    const body = ApprovalDecisionRequest.parse(request.body);
    // A confirmação forte vale se a passkey foi usada nos últimos 5 minutos (o mesmo gancho do kill switch, INV-015).
    const strong = Boolean(request.auth?.strongUntil);
    return runIdempotent(
      pool,
      request,
      reply,
      `POST /api/approvals/${code}/decision`,
      body,
      async (tx) => {
        const result = await engine.decide(
          {
            shortCode: code,
            decision: body.decision,
            note: body.note,
            via: 'jarvis',
            strong,
            selection: body.selection,
          },
          tx,
        );
        if (result.outcome === 'voided') {
          request.log.warn(
            { shortCode: code, rules: result.ruleIds },
            'aprovação anulada pela reavaliação da política',
          );
        }
        return {
          status: 200,
          body: ApprovalDecisionResponse.parse({
            ...result,
            expiresAt: result.expiresAt.toISOString(),
          }),
        };
      },
    );
  });

  api.get('/proposals/:id', async (request) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const detail = await getProposalDetail(pool, id);
    if (!detail) throw new NotFoundError('proposal.not_found', 'proposta não encontrada');
    return ProposalDetail.parse(detail);
  });
}
