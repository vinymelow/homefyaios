/**
 * Os fatos de `research.approve_competitors` (M5a; ADR-044 §5, a porta dos concorrentes, D-20). O motor de políticas os pede quando a
 * proposta chega e de novo quando o dono aprova (§9.4): se a lista que ele viu deixou de existir, a aprovação não vale. Regra de ouro
 * (INV-011): fato que não se consegue provar fica AUSENTE, e a condição que depende dele não vale.
 */
import { EvidencePack } from '@homefy/contracts/agents';
import { ApproveCompetitorsPayload } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import type { FactsDeps, StoredProposal } from './facts';

export async function competitorsFacts(
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const payload = ApproveCompetitorsPayload.safeParse(proposal.payload);
  if (!payload.success) return facts; // sem lista legível, nenhuma condição vale

  const { rows } = await db.query<{ product_id: string | null; content: unknown }>(
    `SELECT product_id, content FROM artifacts WHERE id = $1 AND kind = 'evidence_pack'`,
    [payload.data.candidatesArtifactId],
  );
  const row = rows[0];
  // A lista é do produto que a proposta diz (a de outro produto não prova nada sobre este).
  if (!row || row.product_id === null || proposal.target.productId !== row.product_id) return facts;
  const pack = EvidencePack.safeParse(row.content);
  const ready = pack.success && pack.data.phase === 'candidates' && pack.data.candidates.length > 0;
  facts['research.candidates_ready'] = ready;
  // T-1209 (ADR-055 §1): a lista cabe na escolha automática? Até `maxCompetitors`, todos anunciando há `minAdDays`+ (um `days_running`
  // ausente NÃO cabe: sem o dado, o dono decide, INV-011). Sem os limites carregados, o fato fica ausente e a regra pede o dono.
  if (ready && pack.success && deps.competitorLimits) {
    const { maxCompetitors, minAdDays } = deps.competitorLimits;
    const candidates = pack.data.candidates;
    facts['research.competitors_within_limits'] =
      candidates.length <= maxCompetitors &&
      candidates.every((c) => c.days_running !== null && c.days_running >= minAdDays);
  }
  return facts;
}
