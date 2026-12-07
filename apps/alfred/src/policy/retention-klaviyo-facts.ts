/**
 * Os fatos de `retention.klaviyo_draft` (T-730; ADR-071; POL-KLAVIYO-001): o cartão que cria no Klaviyo, em rascunho, um e-mail do A9. O motor os
 * pede quando a proposta chega e de novo quando o dono aprova (§9.4): se o rascunho já foi criado no Klaviyo, não há o que criar e a aprovação não
 * vale. Regra de ouro (INV-011): fato que não se prova fica AUSENTE.
 */
import { KlaviyoDraftTarget } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import type { FactsDeps, StoredProposal } from './facts';

export async function retentionKlaviyoFacts(
  db: Queryable,
  proposal: StoredProposal,
  _deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const target = KlaviyoDraftTarget.safeParse(proposal.target);
  if (!target.success) return facts;
  const { rows } = await db.query<{ drafted: boolean; created: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM retention_drafts WHERE id = $1) AS drafted,
            EXISTS (SELECT 1 FROM retention_klaviyo_drafts WHERE draft_id = $1) AS created`,
    [target.data.draftId],
  );
  const row = rows[0];
  if (!row) return facts;
  facts['retention_klaviyo.pending'] = row.drafted && !row.created;
  return facts;
}
