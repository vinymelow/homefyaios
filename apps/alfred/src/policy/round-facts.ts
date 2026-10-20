/**
 * Os fatos de `creatives.approve_round` (M5; ADR-043, a porta 4 da D-10; IMPLEMENTATION.md §10.6). O motor de políticas os pede quando
 * a proposta chega e de novo quando o dono aprova (§9.4): se o veredicto do Auditor sobre o brief mudou no meio-tempo, a aprovação não
 * vale. Regra de ouro (INV-011): fato que não se consegue provar fica AUSENTE, e a condição que depende dele não vale.
 *
 * Os três tetos de dinheiro NÃO entram aqui: eles medem vídeo, e aprovar a rodada não gasta nada (o gasto de cada vídeo continua sendo
 * medido ao propor e ao executar, POL-VIDEO-001 e POL-LIMITS-001).
 */
import { ApproveRoundPayload } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import type { FactsDeps, StoredProposal } from './facts';
import { briefAuditPassed } from './video-facts';

export async function roundFacts(
  db: Queryable,
  proposal: StoredProposal,
  _deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const payload = ApproveRoundPayload.safeParse(proposal.payload);
  if (!payload.success) return facts; // sem brief legível, nenhuma condição vale
  const { briefArtifactId } = payload.data;

  // O brief existe e é do produto que a proposta diz (senão o veredicto de outro brief não prova nada sobre este).
  const { rows } = await db.query<{ product_id: string | null }>(
    `SELECT product_id FROM artifacts WHERE id = $1 AND kind = 'creative_brief'`,
    [briefArtifactId],
  );
  const row = rows[0];
  if (!row || row.product_id === null || proposal.target.productId !== row.product_id) return facts;

  // O Auditor aprovou os roteiros DESTE brief, o que o dono vai ler no cartão.
  facts['creative.audit_passed'] = await briefAuditPassed(db, briefArtifactId);
  return facts;
}
