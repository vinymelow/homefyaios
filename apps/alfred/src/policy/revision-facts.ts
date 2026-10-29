/**
 * Os fatos de `agent.apply_revision` (M11; ADR-049 §3; o cartão "Aprender isto?"). O motor de políticas os pede quando a proposta chega e de novo
 * quando o dono aprova (§9.4): se a revisão já foi decidida (por outro canal), a aprovação não vale. Regra de ouro (INV-011): fato que não se
 * consegue provar fica AUSENTE, e a condição que depende dele não vale.
 */
import { ApplyRevisionPayload } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import type { FactsDeps, StoredProposal } from './facts';

export async function revisionFacts(
  db: Queryable,
  proposal: StoredProposal,
  _deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const payload = ApplyRevisionPayload.safeParse(proposal.payload);
  if (!payload.success) return facts;
  const { rows } = await db.query<{ agent: string; decided: boolean }>(
    `SELECT r.agent, EXISTS (SELECT 1 FROM agent_revision_decisions d WHERE d.revision_id = r.id) AS decided
       FROM agent_revisions r WHERE r.id = $1`,
    [payload.data.revisionId],
  );
  const row = rows[0];
  if (!row || row.agent !== payload.data.agent) return facts;
  facts['revision.pending'] = !row.decided;
  return facts;
}
