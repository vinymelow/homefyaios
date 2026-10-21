/**
 * O motor `page.produce_assets` (M5b; ADR-046 pontos 2, 3 e 5; RECONCILIATION G-163): transforma o roteiro visual da cópia em ativos e propostas
 * `image.generate`. Roda no `alfred-scheduler`, como `scheduler_rw`, sem modelo e sem credencial, dentro da transação em que o orquestrador cria o
 * passo. Mesmo molde de `creatives.produce` (ADR-041), com uma diferença: imagem é um REFORÇO da página, não um requisito.
 *
 *   `start`   decide (`planAssets`) ANTES de gravar qualquer coisa. Sem provedor, sem licença, sem os tetos do dono ou sem item com foto real do
 *             produto, não grava nada e o passo termina dizendo por quê; a página segue só com as fotos do produto e nenhum dólar sai (INV-011).
 *             Com plano, grava uma linha de `page_assets` por item COM referência (o item sem referência nunca vira linha) e uma proposta
 *             `image.generate` por linha (origem `system`). Uma execução que volta ao passo (retrabalho da cópia) não planeja de novo: os ativos
 *             que ela já tem valem, e ninguém paga duas vezes;
 *   `settle`  a cada avanço, passa as linhas cuja proposta foi negada ou nunca será executada ao estado certo e diz se terminou: nenhuma linha em
 *             andamento. Que nenhuma imagem tenha saído NÃO falha a execução (o motivo de cada uma fica na biblioteca);
 *   `cancel`  o dono cancelou a execução: o que ainda não custou nada deixa de acontecer. Uma imagem que o provedor já recebeu termina.
 */
import { microUsd, microUsdToCents, uuidv7 } from '@homefy/core';
import type { ImageProviderId } from '@homefy/contracts';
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
import type { ImageProviderCatalog } from '../image-providers';
import { planAssets, type PlannedItem } from '../plan';

export const ENGINE_PRODUCE_ASSETS = 'page.produce_assets' as const;

export interface ProduceAssetsEngineOptions {
  provider: ImageProviderId | null;
  catalog: ImageProviderCatalog;
  config: PageAssetsConfig;
}

/** Os estados em que um ativo ainda anda sozinho: a produção só termina quando nenhum está aqui. */
export const OPEN_ASSET_STATUSES = ['planned', 'requested', 'generating'] as const;

const usd = (micros: number): string => `US$ ${(micros / 1_000_000).toFixed(2).replace('.', ',')}`;

export function createProduceAssetsEngine(options: ProduceAssetsEngineOptions): StepEngine {
  const { provider, catalog, config } = options;

  async function insertAsset(
    ctx: EngineContext,
    args: { copyArtifactId: string; provider: ImageProviderId; planned: PlannedItem },
  ): Promise<{ id: string; fresh: boolean }> {
    const { tx, run } = ctx;
    const { item, estimateUsdMicros } = args.planned;
    const id = uuidv7();
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO page_assets
         (id, product_id, run_id, copy_artifact_id, slot, kind, section, purpose, width, height, alt, variant, fact_ids,
          reference_url, reference_role, text_on_image, provenance, provider, estimate_usd_micros, client_ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::uuid[], $14, $15, $16, 'ai_generated', $17, $18, $19)
       ON CONFLICT (run_id, slot) WHERE run_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        id,
        run.subjectId,
        run.id,
        args.copyArtifactId,
        item.slot,
        item.kind,
        item.section,
        item.purpose,
        item.width,
        item.height,
        item.alt,
        item.variant,
        item.fact_ids,
        item.reference?.url,
        item.reference?.role,
        item.text_on_image,
        args.provider,
        estimateUsdMicros,
        `hfy-img-${id}`,
      ],
    );
    if (!inserted.rows[0]) return { id, fresh: false };
    await emit(tx, {
      type: 'page.asset.planned',
      subject: { type: 'page_asset', id },
      actor: 'system',
      payload: { assetId: id, slot: item.slot, kind: item.kind, estimateUsdMicros },
      correlationId: run.correlationId,
      causationId: ctx.cause ?? null,
      idempotencyKey: `page.asset.planned:${id}`,
    });
    return { id, fresh: true };
  }

  async function request(
    ctx: EngineContext,
    args: { assetId: string; provider: ImageProviderId; planned: PlannedItem },
  ): Promise<void> {
    const { item, estimateUsdMicros } = args.planned;
    const proposalId = uuidv7();
    const parts = parseProposalParts('image.generate', {
      target: { type: 'page_asset', assetId: args.assetId, productId: ctx.run.subjectId },
      payload: {
        assetId: args.assetId,
        provider: args.provider,
        width: item.width,
        height: item.height,
        estimateUsdMicros,
      },
    });
    await insertSystemProposal(ctx.tx, {
      id: proposalId,
      runId: ctx.run.id,
      actionType: 'image.generate',
      target: parts.target,
      payload: parts.payload,
      rationale: `Gerar a imagem ${item.slot} da página (${item.width}×${item.height}, cerca de ${usd(estimateUsdMicros)}), a partir de uma foto real do produto.`,
      risk: PROPOSAL_CONTRACTS['image.generate'].risk,
      moneyAtRiskCents: microUsdToCents(microUsd(estimateUsdMicros), 'ceil'),
      ttlSeconds: config.produce.proposal_ttl_hours * 3_600,
      correlationId: ctx.run.correlationId,
      causationId: ctx.cause ?? null,
    });
    await ctx.tx.query(
      `UPDATE page_assets SET status = 'requested', proposal_id = $2 WHERE id = $1 AND status = 'planned'`,
      [args.assetId, proposalId],
    );
  }

  const hasAssets = async (tx: Queryable, runId: string): Promise<boolean> => {
    const { rows } = await tx.query('SELECT 1 FROM page_assets WHERE run_id = $1 LIMIT 1', [runId]);
    return rows.length > 0;
  };

  return {
    id: ENGINE_PRODUCE_ASSETS,
    waitsFor: 'system',

    async start(ctx) {
      // Retrabalho da cópia: os ativos que a execução já tem valem; ninguém paga duas vezes.
      if (await hasAssets(ctx.tx, ctx.run.id)) return;
      const plan = await planAssets(ctx, { provider, catalog });
      if (plan.kind === 'skip') return; // nada é gravado; o `settle` diz o motivo
      for (const planned of plan.items) {
        const row = await insertAsset(ctx, {
          copyArtifactId: plan.copyArtifactId,
          provider: plan.provider,
          planned,
        });
        if (!row.fresh) continue;
        await request(ctx, { assetId: row.id, provider: plan.provider, planned });
      }
    },

    async settle(ctx): Promise<EngineSettled> {
      const { tx, run } = ctx;
      // A proposta de uma imagem que ainda não saiu pode ter sido negada, rejeitada ou vencido: a linha acompanha.
      const pending = await tx.query<{ id: string; proposal_id: string; proposal_status: string }>(
        `SELECT a.id, a.proposal_id, p.status AS proposal_status
           FROM page_assets a JOIN proposals p ON p.id = a.proposal_id
          WHERE a.run_id = $1 AND a.status = 'requested' AND p.status IN ('denied', 'rejected', 'expired')`,
        [run.id],
      );
      for (const row of pending.rows) {
        if (row.proposal_status === 'denied') {
          const decided = await tx.query<{ rule_ids: string[]; reason: string }>(
            `SELECT rule_ids, reason FROM policy_decisions
              WHERE proposal_id = $1 ORDER BY evaluated_at DESC, id DESC LIMIT 1`,
            [row.proposal_id],
          );
          const latest = decided.rows[0];
          const rules = latest?.rule_ids.join(', ');
          const message = [
            latest?.reason ?? 'A política negou esta imagem.',
            rules ? `Regras: ${rules}.` : '',
          ]
            .filter(Boolean)
            .join(' ')
            .slice(0, 500);
          await tx.query(
            `UPDATE page_assets SET status = 'denied', failure_message = $2 WHERE id = $1 AND status = 'requested'`,
            [row.id, message],
          );
        } else {
          const message =
            row.proposal_status === 'rejected'
              ? 'Você rejeitou o pedido desta imagem: nada foi gerado.'
              : 'O pedido desta imagem venceu sem ser executado: nada foi gerado.';
          await tx.query(
            `UPDATE page_assets SET status = 'cancelled', failure_message = $2 WHERE id = $1 AND status = 'requested'`,
            [row.id, message],
          );
        }
      }

      const { rows } = await tx.query<{ status: string; n: number }>(
        `SELECT status, count(*)::int AS n FROM page_assets WHERE run_id = $1 GROUP BY status`,
        [run.id],
      );
      if (rows.length === 0) {
        // Nada foi planejado: o motivo é o mesmo que o `start` viu (função pura sobre o mundo de agora).
        const plan = await planAssets(ctx, { provider, catalog });
        return {
          state: 'done',
          outcome: {
            message:
              plan.kind === 'skip'
                ? plan.reason
                : 'Nenhuma imagem foi planejada. A página segue só com as fotos do produto.',
          },
        };
      }
      const count = new Map(rows.map((r) => [r.status, r.n]));
      const total = rows.reduce((sum, r) => sum + r.n, 0);
      const open = OPEN_ASSET_STATUSES.reduce((sum, s) => sum + (count.get(s) ?? 0), 0);
      if (open > 0) return { state: 'waiting' };
      const lost =
        (count.get('failed') ?? 0) + (count.get('denied') ?? 0) + (count.get('cancelled') ?? 0);
      const made = total - lost;
      if (made === 0) {
        return {
          state: 'done',
          outcome: {
            message: `Nenhuma das ${total} imagens saiu (o motivo de cada uma está na biblioteca). A página segue só com as fotos do produto.`,
          },
        };
      }
      const parts = [`${made} de ${total} imagens foram geradas`];
      if (lost > 0) parts.push(`${lost} não saíram (o motivo de cada uma está na biblioteca)`);
      return { state: 'done', outcome: { message: `${parts.join('; ')}.` } };
    },

    async cancel(ctx) {
      const { tx, run } = ctx;
      const message = 'Você cancelou a execução antes de esta imagem ser gerada: nada foi gasto.';
      const { rows } = await tx.query<{ id: string }>(
        `UPDATE page_assets SET status = 'cancelled', failure_code = 'run_cancelled', failure_message = $2
          WHERE run_id = $1 AND status IN ('planned', 'requested') RETURNING id`,
        [run.id, message],
      );
      for (const row of rows) {
        await emit(tx, {
          type: 'page.asset.failed',
          subject: { type: 'page_asset', id: row.id },
          actor: 'system',
          payload: { code: 'run_cancelled', message },
          correlationId: run.correlationId,
          causationId: ctx.cause ?? null,
          idempotencyKey: `page.asset.failed:${row.id}:run_cancelled`,
        });
      }
    },
  };
}
