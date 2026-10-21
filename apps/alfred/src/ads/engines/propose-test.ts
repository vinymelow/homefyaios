/**
 * O motor `ads.propose_test` (M6; ADR-047 pontos 2 e 9; INV-005, INV-006, INV-011): entre o plano do A7 e o rascunho na Meta. Roda no
 * `alfred-scheduler` como `scheduler_rw`, sem modelo e sem credencial, na MESMA transação do avanço. Quem espera é o DONO
 * (`waitsFor: 'owner'`): o SLA não conta enquanto ele decide.
 *
 *   `start`   relê o plano e o confere DE NOVO contra o E2 de agora e contra os criativos aprovados de agora (o plano vale pelo que o E2 diz
 *             neste instante, não pelo que valia quando o A7 escreveu), exige exatamente uma conta de anúncios ingerível e só então grava a
 *             proposta `ads.create_paused` (origem `system`) e o evento `ads.plan.proposed`. Repetir o passo com o cartão ainda aberto não
 *             abre outro. Um plano `needs_input` nunca vira proposta: o dono lê o que falta, não aprova um rascunho sem número;
 *   `settle`  lê o estado da proposta: `executed` fecha o passo (o X2 criou campanha, conjuntos e anúncios, todos PAUSADOS); negada pela
 *             política, rejeitada, vencida ou falha para a execução com a frase do que aconteceu, e nada foi criado.
 *
 * Aprovar o cartão cria rascunho PAUSADO; ativar é outra ação (`ads.activate`), com política e cartão próprios (ADR-047 ponto 2).
 */
import { uuidv7 } from '@homefy/core';
import { AdTestPlan, planVerdict } from '@homefy/contracts/agents';
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import { readPlanCreatives } from '../../agents/tools/ads';
import { emit } from '../../ledger/emit';
import { EngineRefusal, type EngineSettled, type StepEngine } from '../../orchestrator/engines';
import { insertSystemProposal } from '../../orchestrator/proposal-store';
import { ACTION_CREATE_PAUSED } from '../../executors/x2-actions';
import { readProductEnvelope, storeToday, toAdPlanRound } from '../envelope';
import { adPlanProblems } from '../plan-check';

export interface ProposeTestEngineOptions {
  /** Quanto o cartão do rascunho espera pelo dono (horas). Vem da configuração, nunca fixo no código. */
  proposalTtlHours: number;
  /** O fuso da loja: escolhe o multiplicador sazonal do CPM do dia. */
  storeTimeZone: string;
}

/** Os estados em que o cartão deste plano ainda vale: um passo repetido continua nele em vez de abrir outro. */
const LIVE_STATUSES = [
  'pending_policy',
  'allowed',
  'awaiting_approval',
  'approved',
  'executing',
  'executed',
] as const;

const usd = (cents: number): string => `US$ ${(cents / 100).toFixed(2).replace('.', ',')}`;

export function createProposeTestEngine(options: ProposeTestEngineOptions): StepEngine {
  return {
    id: 'ads.propose_test',
    waitsFor: 'owner',

    async start(ctx) {
      const ref = ctx.inputs.find((i) => i.kind === 'ad_plan');
      if (!ref) throw new EngineRefusal('Não há plano de teste de anúncios para propor.');
      const { rows } = await ctx.tx.query<{ content: unknown }>(
        `SELECT content FROM artifacts WHERE id = $1 AND kind = 'ad_plan' AND product_id = $2`,
        [ref.artifactId, ctx.run.subjectId],
      );
      const parsed = AdTestPlan.safeParse(rows[0]?.content);
      if (!parsed.success) throw new EngineRefusal('O plano guardado não bate com o contrato.');
      const plan = parsed.data;

      if (planVerdict(plan) === 'needs_input') {
        throw new EngineRefusal(
          `O plano precisa de dado seu antes de virar rascunho: ${plan.owner_note.join(' ')}`.slice(
            0,
            500,
          ),
        );
      }

      const live = await ctx.tx.query(
        `SELECT 1 FROM proposals
          WHERE run_id = $1 AND action_type = $2 AND payload ->> 'planArtifactId' = $3
            AND status::text = ANY($4::text[])
          LIMIT 1`,
        [ctx.run.id, ACTION_CREATE_PAUSED, ref.artifactId, [...LIVE_STATUSES]],
      );
      if (live.rows.length > 0) return;

      // O E2 de AGORA e os criativos de AGORA: o plano vale contra isto, não contra o que valia quando o A7 escreveu.
      const envelope = await readProductEnvelope(ctx.tx, ctx.run.subjectId, {
        today: storeToday(ctx.now, options.storeTimeZone),
      });
      if (envelope.status !== 'ok') {
        throw new EngineRefusal(
          'O E2 não fecha o envelope de agora (falta dado ou a margem acabou): nenhum rascunho é proposto.',
        );
      }
      const problems = adPlanProblems(plan, {
        envelope: toAdPlanRound(envelope.envelope).envelope,
        creatives: await readPlanCreatives(ctx.tx, ctx.run.subjectId),
      });
      if (problems.length > 0) {
        throw new EngineRefusal(
          `O plano não passou na conferência contra o E2 e os criativos: ${problems.slice(0, 3).join('; ')}.`.slice(
            0,
            500,
          ),
        );
      }

      const accounts = await ctx.tx.query<{ external_id: string }>(
        `SELECT external_id FROM ad_accounts
          WHERE platform = 'meta' AND ingestible AND state = 'active' ORDER BY external_id`,
      );
      if (accounts.rows.length === 0) {
        throw new EngineRefusal(
          'Não há conta de anúncios da Meta ligada e pronta (em dólar, ou com a taxa registrada): nada é criado.',
        );
      }
      if (accounts.rows.length > 1) {
        throw new EngineRefusal(
          'Há mais de uma conta de anúncios da Meta: o Alfred não escolhe sozinho onde gastar. Deixe uma só ativa.',
        );
      }
      const accountExternalId = accounts.rows[0]!.external_id;

      const dailyCents = plan.ad_sets.reduce((sum, s) => sum + s.daily_budget_cents, 0);
      const parts = parseProposalParts(ACTION_CREATE_PAUSED, {
        target: { type: 'product', productId: ctx.run.subjectId },
        payload: { planArtifactId: ref.artifactId, accountExternalId },
      });
      const verdict = planVerdict(plan) ?? 'provisional';
      await insertSystemProposal(ctx.tx, {
        id: uuidv7(),
        runId: ctx.run.id,
        actionType: ACTION_CREATE_PAUSED,
        target: parts.target,
        payload: parts.payload,
        rationale: `Criar o rascunho PAUSADO do teste: ${plan.ad_sets.length} conjuntos, ${usd(dailyCents)} por dia se você ativar. Nada vai ao ar com esta aprovação.`,
        risk: PROPOSAL_CONTRACTS[ACTION_CREATE_PAUSED].risk,
        // O gasto de um dia se o dono ativar depois: a aprovação cria rascunho, mas é esse o dinheiro que o plano põe em jogo.
        moneyAtRiskCents: dailyCents,
        ttlSeconds: options.proposalTtlHours * 3_600,
        correlationId: ctx.run.correlationId,
        causationId: ctx.cause ?? null,
      });
      await emit(ctx.tx, {
        type: 'ads.plan.proposed',
        subject: { type: 'product', id: ctx.run.subjectId },
        actor: 'system',
        payload: {
          planArtifactId: ref.artifactId,
          verdict,
          adSets: plan.ad_sets.length,
          dailyBudgetCents: dailyCents,
        },
        correlationId: ctx.run.correlationId,
        causationId: ctx.cause ?? null,
        idempotencyKey: `ads-plan-proposed:${ctx.run.id}:${ref.artifactId}`,
      });
    },

    async settle(ctx): Promise<EngineSettled> {
      const { rows } = await ctx.tx.query<{ id: string; status: string }>(
        `SELECT id, status FROM proposals WHERE run_id = $1 AND action_type = $2
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [ctx.run.id, ACTION_CREATE_PAUSED],
      );
      const proposal = rows[0];
      if (!proposal) return { state: 'failed', message: 'A proposta do rascunho não existe mais.' };

      switch (proposal.status) {
        case 'executed':
          return {
            state: 'done',
            outcome: {
              message:
                'O rascunho do teste foi criado na Meta, tudo pausado. Ativar é outra decisão sua.',
              proposalId: proposal.id,
            },
          };
        case 'denied':
          return {
            state: 'failed',
            failure: 'denied',
            message: `Nada foi criado na Meta. ${await policyReason(ctx.tx, proposal.id)}`.trim(),
          };
        case 'rejected':
          return {
            state: 'failed',
            failure: 'rejected',
            message: 'Você rejeitou o rascunho: nada foi criado na Meta.',
          };
        case 'expired':
          return {
            state: 'failed',
            failure: 'expired',
            message: 'O rascunho venceu sem resposta: nada foi criado na Meta.',
          };
        case 'failed':
        case 'rolled_back':
          return {
            state: 'failed',
            message:
              'A criação do rascunho falhou ou foi desfeita. Veja o que o executor registrou.',
          };
        default:
          return { state: 'waiting' }; // pending_policy, allowed, awaiting_approval, approved, executing: o dono ou o executor ainda não terminou (INV-011)
      }
    },
  };
}

/** A frase da política, com as regras, da decisão mais recente. */
async function policyReason(tx: Queryable, proposalId: string): Promise<string> {
  const { rows } = await tx.query<{ rule_ids: string[]; reason: string }>(
    `SELECT rule_ids, reason FROM policy_decisions
      WHERE proposal_id = $1 ORDER BY evaluated_at DESC, id DESC LIMIT 1`,
    [proposalId],
  );
  const latest = rows[0];
  const rules = latest?.rule_ids.join(', ');
  return [latest?.reason ?? 'A política negou o rascunho.', rules ? `Regras: ${rules}.` : '']
    .filter(Boolean)
    .join(' ')
    .slice(0, 500);
}
