/**
 * O motor `page.approve_assets` (M5b; ADR-046 ponto 6; a porta dos ativos): depois que o X5 GERA as imagens da página, o dono as vê ao lado da
 * foto real de onde partiram e MARCA quais entram na página. Quem espera é o DONO (`waitsFor: 'owner'`): o prazo do SLA não conta enquanto ele
 * decide. Roda no `alfred-scheduler`, como `scheduler_rw`, sem modelo e sem credencial. Mesmo molde da porta 4 (`creatives.approve_round`, ADR-043):
 * a aprovação É o efeito, ninguém executa nada.
 *
 * M12 (ADR-054 ponto 6; `approve.gate` em `page-assets.yaml`): com `with_page` (padrão) a porta 3 é UNIDA à porta 4: nenhum cartão próprio abre; as
 * imagens geradas passam a `approved` na hora (`page.assets.approved` no Ledger) e o dono as vê no cartão de PUBLICAR, que aprova ou rejeita a página
 * com elas. `separate_card` é o fluxo abaixo, de reserva.
 *
 *   `start`   se há ativos gerados, grava a proposta `page.approve_assets` (origem `system`) com os que o dono vai ver. Repetir o passo com o
 *             cartão destes ativos ainda aberto não abre outro; e uma execução que já passou pela porta (retrabalho da cópia) não pergunta de novo;
 *   `settle`  a cada avanço lê o estado da proposta. `approved`: aplica a escolha (os marcados vão a `approved`, os outros a `rejected`) e emite
 *             `page.assets.approved`. Rejeitada ou vencida: nenhum ativo entra na página (INV-011), a página segue só com as fotos do produto e a
 *             execução NÃO para (imagem é reforço, não requisito). Negada pela política: falha com a frase.
 *             Sem ativo nenhum gerado, o passo termina na hora: não há o que perguntar.
 */
import { uuidv7 } from '@homefy/core';
import { PROPOSAL_CONTRACTS, parseProposalParts } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import { emit } from '../../ledger/emit';
import {
  type EngineContext,
  type EngineSettled,
  type StepEngine,
} from '../../orchestrator/engines';
import { insertSystemProposal } from '../../orchestrator/proposal-store';
import type { PageAssetsConfig } from '../config';

export const ACTION_APPROVE_ASSETS = 'page.approve_assets' as const;

export interface ApproveAssetsEngineOptions {
  config: PageAssetsConfig;
}

/** Os estados em que o cartão destes ativos ainda vale: um passo repetido continua nele em vez de abrir outro. */
const LIVE_STATUSES = ['pending_policy', 'allowed', 'awaiting_approval', 'approved'] as const;
const APPROVED_STATUSES = ['approved', 'executing', 'executed'] as const;

/**
 * Os ativos que o dono marcou na aprovação desta proposta (`approvals.selection` guarda os números do cartão, 1, 2, …; sem escolha, valem todos
 * os listados). Só vale o que o cartão listou: um número fora dele é ignorado.
 */
export function pickedAssetIds(
  assetIds: readonly string[],
  selection: unknown,
): { approved: string[]; rejected: string[] } {
  const picked = Array.isArray(selection)
    ? new Set(
        selection.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= assetIds.length),
      )
    : null;
  const approved: string[] = [];
  const rejected: string[] = [];
  assetIds.forEach((id, i) =>
    (picked === null || picked.has(i + 1) ? approved : rejected).push(id),
  );
  return { approved, rejected };
}

export function createApproveAssetsEngine(options: ApproveAssetsEngineOptions): StepEngine {
  const hasGate = async (tx: Queryable, runId: string): Promise<boolean> => {
    const { rows } = await tx.query(
      `SELECT 1 FROM proposals WHERE run_id = $1 AND action_type = $2 AND status::text = ANY($3::text[]) LIMIT 1`,
      [runId, ACTION_APPROVE_ASSETS, [...APPROVED_STATUSES]],
    );
    return rows.length > 0;
  };

  const generated = async (
    tx: Queryable,
    runId: string,
  ): Promise<{ id: string; copy_artifact_id: string }[]> => {
    const { rows } = await tx.query<{ id: string; copy_artifact_id: string }>(
      `SELECT id, copy_artifact_id FROM page_assets WHERE run_id = $1 AND status = 'generated' ORDER BY slot LIMIT 8`,
      [runId],
    );
    return rows;
  };

  return {
    id: ACTION_APPROVE_ASSETS,
    waitsFor: 'owner',

    async start(ctx: EngineContext) {
      if (options.config.approve.gate === 'with_page') return; // M12: nada a perguntar aqui; o `settle` libera e o cartão de publicar mostra
      if (await hasGate(ctx.tx, ctx.run.id)) return; // retrabalho da cópia: a porta já foi atravessada
      const assets = await generated(ctx.tx, ctx.run.id);
      if (assets.length === 0) return; // nada a perguntar; o `settle` termina o passo
      const copyArtifactId = (assets[0] as { copy_artifact_id: string }).copy_artifact_id;
      const assetIds = assets.map((a) => a.id);

      const live = await ctx.tx.query(
        `SELECT 1 FROM proposals
          WHERE run_id = $1 AND action_type = $2 AND status::text = ANY($3::text[])
          LIMIT 1`,
        [ctx.run.id, ACTION_APPROVE_ASSETS, [...LIVE_STATUSES]],
      );
      if (live.rows.length > 0) return;

      const parts = parseProposalParts(ACTION_APPROVE_ASSETS, {
        target: { type: 'product', productId: ctx.run.subjectId },
        payload: { copyArtifactId, assetIds },
      });
      await insertSystemProposal(ctx.tx, {
        id: uuidv7(),
        runId: ctx.run.id,
        actionType: ACTION_APPROVE_ASSETS,
        target: parts.target,
        payload: parts.payload,
        rationale: `Marcar as imagens da página: ${assetIds.length} ${assetIds.length === 1 ? 'imagem gerada' : 'imagens geradas'} por IA a partir de fotos reais do produto. Só entram as que você marcar.`,
        risk: PROPOSAL_CONTRACTS[ACTION_APPROVE_ASSETS].risk,
        moneyAtRiskCents: 0,
        ttlSeconds: options.config.approve.proposal_ttl_hours * 3_600,
        correlationId: ctx.run.correlationId,
        causationId: ctx.cause ?? null,
      });
    },

    async settle(ctx): Promise<EngineSettled> {
      const { tx, run } = ctx;
      if (options.config.approve.gate === 'with_page') {
        // M12: as imagens geradas entram na página; o dono as vê e decide no cartão de publicar (porta 4).
        const assets = await generated(tx, run.id);
        if (assets.length === 0) {
          return {
            state: 'done',
            outcome: {
              message: 'Nenhuma imagem para a página: ela segue só com as fotos do produto.',
            },
          };
        }
        await decide(ctx, {
          proposalId: `run:${run.id}`,
          copyArtifactId: (assets[0] as { copy_artifact_id: string }).copy_artifact_id,
          approved: assets.map((a) => a.id),
          rejected: [],
        });
        return {
          state: 'done',
          outcome: {
            message: `${assets.length} ${assets.length === 1 ? 'imagem entra' : 'imagens entram'} na página: você as vê no cartão de publicar.`,
          },
        };
      }
      const { rows } = await tx.query<{ id: string; status: string; payload: unknown }>(
        `SELECT id, status, payload FROM proposals WHERE run_id = $1 AND action_type = $2
          ORDER BY created_at DESC, id DESC LIMIT 1`,
        [run.id, ACTION_APPROVE_ASSETS],
      );
      const proposal = rows[0];
      if (!proposal) {
        return {
          state: 'done',
          outcome: {
            message: 'Nenhuma imagem para aprovar. A página segue só com as fotos do produto.',
          },
        };
      }
      const payload = PROPOSAL_CONTRACTS[ACTION_APPROVE_ASSETS].payload.safeParse(proposal.payload);
      if (!payload.success) {
        return { state: 'failed', message: 'A proposta dos ativos não está legível.' };
      }

      switch (proposal.status) {
        case 'approved':
        case 'executing':
        case 'executed': {
          const selection = await tx.query<{ selection: unknown }>(
            `SELECT selection FROM approvals WHERE proposal_id = $1 AND decision = 'approve'`,
            [proposal.id],
          );
          const { approved, rejected } = pickedAssetIds(
            payload.data.assetIds,
            selection.rows[0]?.selection ?? null,
          );
          await decide(ctx, {
            proposalId: proposal.id,
            copyArtifactId: payload.data.copyArtifactId,
            approved,
            rejected,
          });
          return {
            state: 'done',
            outcome: {
              message:
                approved.length === 0
                  ? 'Você não marcou nenhuma imagem: a página segue só com as fotos do produto.'
                  : `Você marcou ${approved.length} de ${payload.data.assetIds.length} imagens: só elas entram na página.`,
              proposalId: proposal.id,
            },
          };
        }
        case 'denied':
          return {
            state: 'failed',
            failure: 'denied',
            message:
              `As imagens não foram liberadas. ${await policyReason(tx, proposal.id)}`.trim(),
          };
        case 'rejected':
        case 'expired': {
          // Nenhum ativo entra (INV-011); a página segue só com as fotos do produto.
          const note = proposal.status === 'rejected' ? await ownerNote(tx, proposal.id) : '';
          await decide(ctx, {
            proposalId: proposal.id,
            copyArtifactId: payload.data.copyArtifactId,
            approved: [],
            rejected: payload.data.assetIds,
          });
          return {
            state: 'done',
            outcome: {
              message:
                proposal.status === 'rejected'
                  ? `Você rejeitou as imagens: a página segue só com as fotos do produto.${note ? ` Motivo: ${note}` : ''}`
                  : 'As imagens esperaram sua resposta e venceram: nenhuma entra na página, que segue só com as fotos do produto.',
              proposalId: proposal.id,
            },
          };
        }
        case 'failed':
        case 'rolled_back':
          return {
            state: 'failed',
            message: 'A proposta dos ativos falhou: nenhuma imagem entrou.',
          };
        default:
          return { state: 'waiting' }; // o dono ainda não respondeu (INV-011)
      }
    },
  };
}

/** Aplica a escolha do dono, uma vez só: os marcados viram `approved`, os outros `rejected`. Idempotente (repetir não muda nem emite de novo). */
async function decide(
  ctx: EngineContext,
  args: { proposalId: string; copyArtifactId: string; approved: string[]; rejected: string[] },
): Promise<void> {
  const { tx, run } = ctx;
  const approved = await tx.query<{ id: string }>(
    `UPDATE page_assets SET status = 'approved', decided_at = now()
      WHERE id = ANY($1::uuid[]) AND status = 'generated' RETURNING id`,
    [args.approved],
  );
  const rejected = await tx.query<{ id: string }>(
    `UPDATE page_assets SET status = 'rejected', decided_at = now()
      WHERE id = ANY($1::uuid[]) AND status = 'generated' RETURNING id`,
    [args.rejected],
  );
  if (approved.rows.length + rejected.rows.length === 0) return; // já aplicado numa passada anterior
  await emit(tx, {
    type: 'page.assets.approved',
    subject: { type: 'product', id: run.subjectId },
    actor: 'system',
    payload: {
      copyArtifactId: args.copyArtifactId,
      approvedAssetIds: approved.rows.map((r) => r.id),
      rejectedAssetIds: rejected.rows.map((r) => r.id),
    },
    correlationId: run.correlationId,
    causationId: ctx.cause ?? null,
    idempotencyKey: `page.assets.approved:${args.proposalId}`,
  });
}

async function policyReason(tx: Queryable, proposalId: string): Promise<string> {
  const { rows } = await tx.query<{ rule_ids: string[]; reason: string }>(
    `SELECT rule_ids, reason FROM policy_decisions
      WHERE proposal_id = $1 ORDER BY evaluated_at DESC, id DESC LIMIT 1`,
    [proposalId],
  );
  const latest = rows[0];
  const rules = latest?.rule_ids.join(', ');
  return [latest?.reason ?? 'A política negou os ativos.', rules ? `Regras: ${rules}.` : '']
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
