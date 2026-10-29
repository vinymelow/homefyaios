/**
 * Os fatos de `product.define_test_cutoff` (M12; ADR-055 §5; POL-TESTCUTOFF-001): o cartão "Defina o corte do teste". O motor os pede quando a
 * proposta chega e de novo quando o dono aprova (§9.4): se ele já definiu os quatro parâmetros do corte, não há mais o que definir e o cartão
 * é anulado. Regra de ouro (INV-011): fato que não se prova fica AUSENTE, e a condição que depende dele não vale.
 */
import { TEST_SCALE_LIMIT_KEYS } from '@homefy/contracts/ads';
import { DefineTestCutoffTarget } from '@homefy/contracts/proposals';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import type { FactsDeps, StoredProposal } from './facts';

export async function testCutoffFacts(
  db: Queryable,
  proposal: StoredProposal,
  _deps: FactsDeps,
): Promise<Record<string, FactValue>> {
  const facts: Record<string, FactValue> = {};
  const target = DefineTestCutoffTarget.safeParse(proposal.target);
  if (!target.success) return facts;
  const { rows } = await db.query<{ set_count: string }>(
    'SELECT count(*)::text AS set_count FROM limits WHERE key = ANY($1::text[])',
    [[...TEST_SCALE_LIMIT_KEYS]],
  );
  // Pendente enquanto faltar qualquer um dos parâmetros do corte: definidos todos, o cartão não vale mais.
  facts['test_cutoff.pending'] = Number(rows[0]?.set_count ?? 0) < TEST_SCALE_LIMIT_KEYS.length;
  return facts;
}
