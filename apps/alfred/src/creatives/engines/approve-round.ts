/**
 * O motor `creatives.approve_round` (M5; ADR-043; D-10, a porta 4; RECONCILIATION G-148, G-149): entre o Auditor do roteiro e o primeiro
 * vídeo, o dono vê o que vai ser feito e responde UM cartão por rodada. Quem espera é o DONO (`waitsFor: 'owner'`): o prazo do SLA não
 * conta enquanto ele decide. Roda no `alfred-scheduler`, como `scheduler_rw`, sem modelo e sem credencial.
 *
 *   `start`   confere, ANTES de perguntar, que a rodada é produzível (brief auditado, provedor com licença, duração aceita, os três
 *             tetos definidos e o teto por vídeo cobrindo o custo): perguntar ao dono se aprova o que o sistema já sabe que vai recusar
 *             gasta a atenção dele e a cota de cartões. Depois grava a proposta `creatives.approve_round` (origem `system`), com o
 *             brief que ele vai ver e o custo no PIOR caso. Repetir o passo com o cartão desta rodada ainda aberto não abre outro;
 *   `settle`  a cada avanço, lê o estado da proposta: `approved` fecha o passo (a aprovação É o efeito, ninguém executa nada);
 *             negada pela política, rejeitada ou vencida falha com a frase do que aconteceu, e nenhum vídeo é gerado (INV-011).
 *
 * Não tem `cancel`: o orquestrador não altera o estado de uma proposta (só a API o faz), então o cartão fica aberto até vencer, e
 * aprovar depois do cancelamento não faz nada, porque a execução já terminou e nenhum executor cumpre este tipo de ação.
 */
import { uuidv7 } from '@homefy/core';
import { HOOKS_PER_CONCEPT } from '@homefy/contracts/agents';
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import { EngineRefusal, type EngineSettled, type StepEngine } from '../../orchestrator/engines';
import { insertSystemProposal } from '../../orchestrator/proposal-store';
import type { CreativesConfig } from '../config';
import type { VideoProviderCatalog } from '../video-providers';
import { ACTION_APPROVE_ROUND, assertCanSpend, auditedBrief, roundCost, usd } from './round';

export interface ApproveRoundEngineOptions {
  providers: VideoProviderCatalog;
  config: CreativesConfig;
}

/** Os estados em que o cartão desta rodada ainda vale: um passo repetido continua nele em vez de abrir outro. */
const LIVE_STATUSES = ['pending_policy', 'allowed', 'awaiting_approval', 'approved'] as const;

export function createApproveRoundEngine(options: ApproveRoundEngineOptions): StepEngine {
  const { providers: catalog, config } = options;

  return {
    id: 'creatives.approve_round',
    waitsFor: 'owner',

    async start(ctx) {
      const round = ctx.run.context.creative;
      if (!round) throw new EngineRefusal('Esta execução não é uma rodada de criativos.');
      const { artifactId, brief } = await auditedBrief(ctx);
      await assertCanSpend(ctx.tx, catalog, brief, round.providers);
      const cost = roundCost(catalog, brief, round.providers);
      if (cost.videos === 0) {
        throw new EngineRefusal(
          'Nenhum conceito desta rodada gera vídeo: todos pedem um criador de verdade, e o Alfred não gera esse vídeo. O roteiro fica no brief para você mandar ao criador.',
        );
      }

      const live = await ctx.tx.query(
        `SELECT 1 FROM proposals
          WHERE run_id = $1 AND action_type = $2 AND payload ->> 'briefArtifactId' = $3
            AND status::text = ANY($4::text[])
          LIMIT 1`,
        [ctx.run.id, ACTION_APPROVE_ROUND, artifactId, [...LIVE_STATUSES]],
      );
      if (live.rows.length > 0) return;

      const parts = parseProposalParts(ACTION_APPROVE_ROUND, {
        target: { type: 'product', productId: ctx.run.subjectId },
        payload: {
          briefArtifactId: artifactId,
          concepts: brief.concepts.length,
          hooksPerConcept: HOOKS_PER_CONCEPT,
          videos: cost.videos,
          providers: round.providers,
          worstCaseUsdMicros: cost.worstCaseUsdMicros,
          worstCaseCents: cost.worstCaseCents,
        },
      });
      await insertSystemProposal(ctx.tx, {
        id: uuidv7(),
        runId: ctx.run.id,
        actionType: ACTION_APPROVE_ROUND,
        target: parts.target,
        payload: parts.payload,
        rationale: `Aprovar a rodada de criativos: ${brief.concepts.length} conceitos e ${cost.videos} vídeos, até ${usd(cost.worstCaseUsdMicros)} no pior caso. O Auditor já aprovou os roteiros; nenhum vídeo é gerado antes da sua resposta.`,
        risk: PROPOSAL_CONTRACTS[ACTION_APPROVE_ROUND].risk,
        moneyAtRiskCents: cost.worstCaseCents,
        ttlSeconds: config.round.proposal_ttl_hours * 3_600,
        correlationId: ctx.run.correlationId,
        causationId: ctx.cause ?? null,
      });
    },

    async settle(ctx): Promise<EngineSettled> {
      const { rows } = await ctx.tx.query<{ id: string; status: string }>(
        `SELECT id, status FROM proposals WHERE run_id = $1 AND action_type = $2
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [ctx.run.id, ACTION_APPROVE_ROUND],
      );
      const proposal = rows[0];
      if (!proposal) return { state: 'failed', message: 'A proposta da rodada não existe mais.' };

      switch (proposal.status) {
        // `allowed` é a liberação automática dentro dos tetos (T-1209, ADR-055 §1); os demais, a aprovação do dono.
        case 'allowed':
        case 'approved':
        case 'executing':
        case 'executed':
          return {
            state: 'done',
            outcome: {
              message:
                proposal.status === 'allowed'
                  ? 'Rodada liberada automaticamente dentro dos tetos: os vídeos começam agora (você pode desfazer enquanto nenhum foi gerado).'
                  : 'Você aprovou a rodada: os vídeos começam agora.',
              proposalId: proposal.id,
            },
          };
        case 'denied':
          return {
            state: 'failed',
            failure: 'denied',
            message: `Nenhum vídeo foi gerado. ${await policyReason(ctx.tx, proposal.id)}`.trim(),
          };
        case 'rejected': {
          const note = await ownerNote(ctx.tx, proposal.id);
          return {
            state: 'failed',
            failure: 'rejected',
            message: `A rodada foi rejeitada: nenhum vídeo foi gerado.${note ? ` Motivo: ${note}` : ''}`,
          };
        }
        case 'expired':
          return {
            state: 'failed',
            failure: 'expired',
            message: 'A rodada venceu sem resposta: nenhum vídeo foi gerado.',
          };
        case 'failed':
        case 'rolled_back':
          return {
            state: 'failed',
            message: 'A proposta da rodada falhou: nenhum vídeo foi gerado.',
          };
        default:
          return { state: 'waiting' }; // pending_policy, awaiting_approval: a política ainda não decidiu ou o dono ainda não respondeu (INV-011)
      }
    },
  };
}

/** A frase da política, com as regras, da decisão mais recente (a do pedido ou a que anulou a aprovação). */
async function policyReason(tx: Queryable, proposalId: string): Promise<string> {
  const { rows } = await tx.query<{ rule_ids: string[]; reason: string }>(
    `SELECT rule_ids, reason FROM policy_decisions
      WHERE proposal_id = $1 ORDER BY evaluated_at DESC, id DESC LIMIT 1`,
    [proposalId],
  );
  const latest = rows[0];
  const rules = latest?.rule_ids.join(', ');
  return [latest?.reason ?? 'A política negou a rodada.', rules ? `Regras: ${rules}.` : '']
    .filter(Boolean)
    .join(' ')
    .slice(0, 500);
}

/** O que o dono escreveu ao rejeitar, se escreveu. */
async function ownerNote(tx: Queryable, proposalId: string): Promise<string> {
  const { rows } = await tx.query<{ note: string | null }>(
    `SELECT note FROM approvals WHERE proposal_id = $1 AND decision = 'reject'`,
    [proposalId],
  );
  return (rows[0]?.note ?? '').trim().slice(0, 300);
}
