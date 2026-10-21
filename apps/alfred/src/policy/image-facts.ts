/**
 * Os fatos de `image.generate` e de `page.approve_assets` (M5b; IMPLEMENTATION.md §10.9, ADR-046 pontos 3, 4 e 6; RECONCILIATION G-163). O
 * motor de políticas os pede quando a proposta chega e de novo quando o dono aprova; o X5 os pede uma terceira vez, no instante da execução,
 * sob a trava `x5:budget` (INV-002). Regra de ouro (INV-011): fato que não se consegue provar fica AUSENTE, e a condição que depende dele não vale.
 *
 * O gasto conta o que já aconteceu E o que está em voo, como o do vídeo (`video-facts.ts`): o livro (`cost_ledger`) mais as reservas de
 * ativos (`requested` com proposta liberada, e `generating`) que ainda não têm custo no livro, mais a estimativa desta proposta, sempre em
 * micro-dólar inteiro; só no fim vira centavo, arredondado PARA CIMA (INV-010). No instante da execução cada ativo vê as reservas que vieram
 * ANTES da dele, nunca as que vieram depois.
 */
import { CopyDoc } from '@homefy/contracts/agents';
import { microsToCentsCeil } from '@homefy/contracts';
import { ApproveAssetsPayload, ImageGeneratePayload } from '@homefy/contracts/proposals';
import { DEFAULT_OPERATOR_TZ, dayBoundsUtc, localDate } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import { sizeFits } from '../page-assets/image-providers';
import { assetFlight, turnOf } from './asset-flight';
import type { FactsDeps, StoredProposal } from './facts';

/** O tipo de ação da imagem (§10.9): o X5 a cumpre e o motor de políticas a decide. */
export const ACTION_IMAGE = 'image.generate';
export const ACTION_APPROVE_ASSETS = 'page.approve_assets';

const toNumber = (text: string | null | undefined): number => Number(text ?? '0');

/**
 * A trava consultiva do gasto de mídia: quem DECIDE um ativo (o motor de políticas, ao propor e ao aprovar) e quem o PASSA a "gerando" (o X5,
 * ao executar) a tomam, na mesma transação em que leem a conta. É a MESMA trava do vídeo (`x5:budget`): o teto diário e o do produto são um
 * só para vídeo e imagem (G-163), então os dois precisam enxergar a mesma conta ao mesmo tempo.
 */
export { lockVideoBudget as lockAssetBudget } from './video-facts';

interface AssetRow {
  product_id: string;
  copy_artifact_id: string;
  slot: string;
  reference_url: string;
  provider: string;
  width: number;
  height: number;
  estimate_usd_micros: string;
  fact_ids: string[];
}

export async function imageFacts(
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const payload = ImageGeneratePayload.safeParse(proposal.payload);
  if (!payload.success) return facts; // sem alvo legível, nenhuma condição vale
  const { assetId, provider, width, height, estimateUsdMicros } = payload.data;
  if (proposal.target.assetId !== assetId) return facts;

  const { rows } = await db.query<AssetRow>(
    `SELECT product_id, copy_artifact_id, slot, reference_url, provider, width, height, fact_ids,
            estimate_usd_micros::text AS estimate_usd_micros
       FROM page_assets WHERE id = $1`,
    [assetId],
  );
  const row = rows[0];
  // O ativo não existe, ou é de outro produto que não o do alvo da proposta: nada do que ele diz vale.
  if (!row || proposal.target.productId !== row.product_id) return facts;

  // O ativo vem do roteiro visual DESTA cópia (o A3 o escreveu, o validador o conferiu) e a proposta diz o mesmo que ele guarda.
  const copy = await db.query<{ content: unknown; product_id: string | null }>(
    `SELECT content, product_id FROM artifacts WHERE id = $1 AND kind = 'copy'`,
    [row.copy_artifact_id],
  );
  const doc = CopyDoc.safeParse(copy.rows[0]?.content);
  const item = doc.success ? doc.data.visual_blueprint.find((i) => i.slot === row.slot) : undefined;
  facts['asset.blueprint_ok'] =
    copy.rows[0]?.product_id === row.product_id &&
    item !== undefined &&
    item.reference?.url === row.reference_url &&
    item.width === row.width &&
    item.height === row.height &&
    provider === row.provider &&
    width === row.width &&
    height === row.height;

  // O provedor (G-163): existe, tem licença de uso comercial e o tamanho cabe nele. Sem o catálogo o fato fica ausente (INV-011).
  if (deps.imageProviders && deps.imageProviders.has(provider)) {
    const config = deps.imageProviders.get(provider);
    facts['asset.provider_ok'] = config.commercial_use_ok && sizeFits(config, width, height);
  }

  // --- O gasto: o livro, mais o que está em voo, mais esta proposta -----------------------------------------------------
  const tz = deps.ownerTimeZone ?? DEFAULT_OPERATOR_TZ;
  const { start, end } = dayBoundsUtc(localDate(deps.now, tz), tz);
  const today = await db.query<{ all_micros: string; site_micros: string }>(
    `SELECT COALESCE(sum(cost_usd_micros), 0)::text AS all_micros,
            COALESCE(sum(cost_usd_micros) FILTER (WHERE ref_type = 'page_asset'), 0)::text AS site_micros
       FROM cost_ledger WHERE ts >= $1 AND ts < $2`,
    [start, end],
  );
  const product = await db.query<{ all_micros: string; site_micros: string }>(
    `SELECT COALESCE(sum(cost_usd_micros), 0)::text AS all_micros,
            COALESCE(sum(cost_usd_micros) FILTER (WHERE ref_type = 'page_asset'), 0)::text AS site_micros
       FROM cost_ledger WHERE product_id = $1`,
    [row.product_id],
  );
  const turnAt = await turnOf(db, proposal.id);
  const assets = await assetFlight(db, {
    excludeAssetId: assetId,
    productId: row.product_id,
    turnAt,
    proposalId: proposal.id,
  });
  // Os vídeos em voo também são gasto de IA do dia e do produto (o teto geral é um só, G-163).
  const videos = await videoFlightMicros(db, row.product_id);
  const own = Math.max(estimateUsdMicros, toNumber(row.estimate_usd_micros));
  facts['account.ai_spend_after_cents'] = microsToCentsCeil(
    toNumber(today.rows[0]?.all_micros) + assets.allMicros + videos.allMicros + own,
  );
  facts['product.ai_cost_after_micros'] =
    toNumber(product.rows[0]?.all_micros) + assets.productMicros + videos.productMicros + own;
  facts['account.ai_site_spend_after_cents'] = microsToCentsCeil(
    toNumber(today.rows[0]?.site_micros) + assets.allMicros + own,
  );
  facts['product.ai_site_cost_after_cents'] = microsToCentsCeil(
    toNumber(product.rows[0]?.site_micros) + assets.productMicros + own,
  );
  return facts;
}

/** O que os vídeos em voo (reservados e ainda sem custo no livro) somam: total e do produto, em micro-dólares. */
export async function videoFlightMicros(
  db: Queryable,
  productId: string,
): Promise<{ allMicros: number; productMicros: number }> {
  const { rows } = await db.query<{ all_micros: string; product_micros: string }>(
    `SELECT COALESCE(sum(c.estimate_usd_micros), 0)::text AS all_micros,
            COALESCE(sum(c.estimate_usd_micros) FILTER (WHERE c.product_id = $1), 0)::text AS product_micros
       FROM creatives c LEFT JOIN proposals p ON p.id = c.proposal_id
      WHERE NOT EXISTS (SELECT 1 FROM cost_ledger l WHERE l.ref_type = 'creative' AND l.ref_id = c.id::text)
        AND (c.status = 'generating' OR (c.status = 'requested' AND p.status IN ('allowed', 'approved', 'executing')))`,
    [productId],
  );
  return {
    allMicros: toNumber(rows[0]?.all_micros),
    productMicros: toNumber(rows[0]?.product_micros),
  };
}

/** `page.approve_assets`: os ativos que o dono vai ver existem, são deste produto, da cópia certa e já foram gerados. */
export async function assetsFacts(
  db: Queryable,
  proposal: StoredProposal,
  _deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const payload = ApproveAssetsPayload.safeParse(proposal.payload);
  if (!payload.success) return facts;
  const productId = proposal.target.productId;
  if (typeof productId !== 'string') return facts;
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM page_assets
      WHERE id = ANY($1::uuid[]) AND product_id = $2 AND copy_artifact_id = $3 AND status IN ('generated', 'approved')`,
    [payload.data.assetIds, productId, payload.data.copyArtifactId],
  );
  facts['asset.set_ready'] = rows.length === payload.data.assetIds.length;
  return facts;
}
