/**
 * O motor `research.approve_competitors` (M5a; ADR-044 §5; D-20, a porta dos concorrentes): depois que o A2 LISTA quem anuncia o produto
 * (nenhuma página foi lida), o dono vê a lista num cartão e MARCA quais concorrentes seguir; só nesses a extração roda. Quem espera é o
 * DONO (`waitsFor: 'owner'`): o prazo do SLA não conta enquanto ele decide. Roda no `alfred-scheduler`, como `scheduler_rw`, sem modelo e
 * sem credencial. Mesmo molde da porta 4 (`creatives.approve_round`, ADR-043): o efeito É a aprovação, ninguém executa nada.
 *
 *   `start`   confere, ANTES de perguntar, que a lista existe e tem concorrentes (perguntar sobre uma lista vazia gasta a atenção do
 *             dono e a cota de cartões), e grava a proposta `research.approve_competitors` (origem `system`) com a lista que ele vai ver.
 *             Repetir o passo com o cartão desta lista ainda aberto não abre outro;
 *   `settle`  a cada avanço, lê o estado da proposta: `approved` fecha o passo (os concorrentes marcados ficam na aprovação: ver
 *             `approvedCompetitorUrls`); negada, rejeitada ou vencida falha com a frase do que aconteceu, e nenhuma página é extraída (INV-011).
 */
import { uuidv7 } from '@homefy/core';
import { EvidencePack } from '@homefy/contracts/agents';
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import { EngineRefusal, type EngineSettled, type StepEngine } from '../orchestrator/engines';
import { insertSystemProposal } from '../orchestrator/proposal-store';

export const ACTION_APPROVE_COMPETITORS = 'research.approve_competitors' as const;

export interface ApproveCompetitorsEngineOptions {
  /** Quanto o cartão espera o dono (`knowledge/ops/discovery.yaml`, `competitors.proposal_ttl_hours`). */
  proposalTtlHours: number;
}

/** Os estados em que o cartão desta lista ainda vale: um passo repetido continua nele em vez de abrir outro. */
const LIVE_STATUSES = ['pending_policy', 'allowed', 'awaiting_approval', 'approved'] as const;
/** Os estados em que a lista está liberada: `allowed` é a liberação automática (T-1209), sem cartão; os demais, a aprovação do dono. */
const APPROVED_STATUSES = ['allowed', 'approved', 'executing', 'executed'] as const;

/**
 * Os endereços liberados para extração nesta execução, ou `null` se ainda não liberou. Liberação automática (T-1209, `allowed`, sem cartão) ou
 * do dono: `approvals.selection` guarda os números que ele marcou (1, 2, …); sem escolha (ou liberação automática), valem TODOS os listados. É a
 * ÚNICA fonte da lista que o A2 pode ler na extração (D-20).
 */
export async function approvedCompetitorUrls(
  db: Queryable,
  runId: string,
): Promise<string[] | null> {
  const { rows } = await db.query<{ payload: unknown; selection: unknown }>(
    `SELECT p.payload, a.selection
       FROM proposals p LEFT JOIN approvals a ON a.proposal_id = p.id
      WHERE p.run_id = $1 AND p.action_type = $2 AND p.status::text = ANY($3::text[])
      ORDER BY p.created_at DESC, p.id DESC LIMIT 1`,
    [runId, ACTION_APPROVE_COMPETITORS, [...APPROVED_STATUSES]],
  );
  const row = rows[0];
  if (!row) return null;
  const payload = PROPOSAL_CONTRACTS[ACTION_APPROVE_COMPETITORS].payload.safeParse(row.payload);
  if (!payload.success) return null;
  const { urls } = payload.data;
  const picked = Array.isArray(row.selection)
    ? row.selection.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= urls.length)
    : null;
  if (picked === null) return [...urls];
  const chosen = [...new Set(picked)].sort((a, b) => a - b).map((n) => urls[n - 1] as string);
  return chosen.length > 0 ? chosen : null;
}

export function createApproveCompetitorsEngine(
  options: ApproveCompetitorsEngineOptions,
): StepEngine {
  return {
    id: ACTION_APPROVE_COMPETITORS,
    waitsFor: 'owner',

    async start(ctx) {
      const ref = [...ctx.inputs].reverse().find((i) => i.kind === 'evidence_pack');
      if (!ref)
        throw new EngineRefusal(
          'A lista de concorrentes ainda não existe: o A2 precisa listar antes.',
        );
      const artifact = await ctx.tx.query<{ content: unknown; product_id: string | null }>(
        `SELECT content, product_id FROM artifacts WHERE id = $1 AND kind = 'evidence_pack'`,
        [ref.artifactId],
      );
      const row = artifact.rows[0];
      const pack = EvidencePack.safeParse(row?.content);
      if (
        !row ||
        row.product_id !== ctx.run.subjectId ||
        !pack.success ||
        pack.data.phase !== 'candidates'
      ) {
        throw new EngineRefusal(
          'A lista de concorrentes não está legível: peça para o A2 listar de novo.',
        );
      }
      if (pack.data.candidates.length === 0) {
        throw new EngineRefusal(
          'O A2 não achou concorrentes para listar. Sem lista não há o que aprovar: confira o produto ou tente de novo.',
        );
      }

      const live = await ctx.tx.query(
        `SELECT 1 FROM proposals
          WHERE run_id = $1 AND action_type = $2 AND payload ->> 'candidatesArtifactId' = $3
            AND status::text = ANY($4::text[])
          LIMIT 1`,
        [ctx.run.id, ACTION_APPROVE_COMPETITORS, ref.artifactId, [...LIVE_STATUSES]],
      );
      if (live.rows.length > 0) return;

      const urls = pack.data.candidates.map((c) => c.url);
      const parts = parseProposalParts(ACTION_APPROVE_COMPETITORS, {
        target: { type: 'product', productId: ctx.run.subjectId },
        payload: { candidatesArtifactId: ref.artifactId, urls },
      });
      await insertSystemProposal(ctx.tx, {
        id: uuidv7(),
        runId: ctx.run.id,
        actionType: ACTION_APPROVE_COMPETITORS,
        target: parts.target,
        payload: parts.payload,
        rationale: `Marcar os concorrentes a seguir: o A2 achou ${urls.length}. Nenhuma página foi lida; só leio as que você marcar.`,
        risk: PROPOSAL_CONTRACTS[ACTION_APPROVE_COMPETITORS].risk,
        moneyAtRiskCents: 0,
        ttlSeconds: options.proposalTtlHours * 3_600,
        correlationId: ctx.run.correlationId,
        causationId: ctx.cause ?? null,
      });
    },

    async settle(ctx): Promise<EngineSettled> {
      const { rows } = await ctx.tx.query<{ id: string; status: string }>(
        `SELECT id, status FROM proposals WHERE run_id = $1 AND action_type = $2
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [ctx.run.id, ACTION_APPROVE_COMPETITORS],
      );
      const proposal = rows[0];
      if (!proposal)
        return { state: 'failed', message: 'A proposta dos concorrentes não existe mais.' };

      switch (proposal.status) {
        // `allowed` é a liberação automática dentro dos limites (T-1209, ADR-055 §1); os demais, a aprovação do dono.
        case 'allowed':
        case 'approved':
        case 'executing':
        case 'executed': {
          const urls = await approvedCompetitorUrls(ctx.tx, ctx.run.id);
          const auto = proposal.status === 'allowed';
          return {
            state: 'done',
            outcome: {
              message: auto
                ? `Escolha automática: ${urls?.length ?? 0} ${urls?.length === 1 ? 'concorrente' : 'concorrentes'} dentro dos limites. Só neles eu leio a página; você pode desfazer enquanto nada foi lido.`
                : `Você marcou ${urls?.length ?? 0} ${urls?.length === 1 ? 'concorrente' : 'concorrentes'}: só nesses eu leio a página.`,
              proposalId: proposal.id,
            },
          };
        }
        case 'denied':
          return {
            state: 'failed',
            failure: 'denied',
            message:
              `Nenhuma página foi extraída. ${await policyReason(ctx.tx, proposal.id)}`.trim(),
          };
        case 'rejected': {
          const note = await ownerNote(ctx.tx, proposal.id);
          return {
            state: 'failed',
            failure: 'rejected',
            message: `Você não marcou nenhum concorrente: nada foi extraído.${note ? ` Motivo: ${note}` : ''}`,
          };
        }
        case 'expired':
          return {
            state: 'failed',
            failure: 'expired',
            message: 'A lista de concorrentes venceu sem resposta: nada foi extraído.',
          };
        case 'failed':
        case 'rolled_back':
          return {
            state: 'failed',
            message: 'A proposta dos concorrentes falhou: nada foi extraído.',
          };
        default:
          return { state: 'waiting' }; // o dono ainda não respondeu (INV-011)
      }
    },
  };
}

async function policyReason(tx: Queryable, proposalId: string): Promise<string> {
  const { rows } = await tx.query<{ rule_ids: string[]; reason: string }>(
    `SELECT rule_ids, reason FROM policy_decisions
      WHERE proposal_id = $1 ORDER BY evaluated_at DESC, id DESC LIMIT 1`,
    [proposalId],
  );
  const latest = rows[0];
  const rules = latest?.rule_ids.join(', ');
  return [latest?.reason ?? 'A política negou a lista.', rules ? `Regras: ${rules}.` : '']
    .filter(Boolean)
    .join(' ')
    .slice(0, 500);
}

async function ownerNote(tx: Queryable, proposalId: string): Promise<string> {
  const { rows } = await tx.query<{ note: string | null }>(
    `SELECT note FROM approvals WHERE proposal_id = $1 AND decision = 'reject'`,
    [proposalId],
  );
  return (rows[0]?.note ?? '').trim().slice(0, 300);
}
