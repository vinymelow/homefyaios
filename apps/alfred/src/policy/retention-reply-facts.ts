/**
 * Os fatos de `retention.send_reply` (M12; ADR-055 §6; POL-REPLY-001): o cartão que envia (falso) a resposta a uma dúvida pré-venda. O
 * motor os pede quando a proposta chega e de novo quando o dono aprova (§9.4): se o rascunho já foi enviado, não há o que enviar e a aprovação não
 * vale. Regra de ouro (INV-011): fato que não se prova fica AUSENTE.
 */
import { SendReplyTarget } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import type { FactsDeps, StoredProposal } from './facts';

export async function retentionReplyFacts(
  db: Queryable,
  proposal: StoredProposal,
  _deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const target = SendReplyTarget.safeParse(proposal.target);
  if (!target.success) return facts;
  const { rows } = await db.query<{ drafted: boolean; sent: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM retention_reply_drafts WHERE id = $1) AS drafted,
            EXISTS (SELECT 1 FROM retention_reply_sends WHERE reply_id = $1) AS sent`,
    [target.data.replyId],
  );
  const row = rows[0];
  if (!row) return facts;
  facts['retention_reply.pending'] = row.drafted && !row.sent;
  return facts;
}
