/**
 * Roteiro do A5 (Auditor) no modo falso: o veredicto são as verificações determinísticas do código (`audit_page`): léxico das
 * regras C3 a C8, números contra os fatos, promessa de entrega contra a faixa do fornecedor, garantia e devolução contra a
 * política do dono, e o validador de HTML. É também a rede de segurança do A5 de verdade: o runtime junta o veredicto de qualquer
 * modelo com este (INV-019). O que um modelo acrescenta é o julgamento que regra nenhuma enxerga (C1 em sentido amplo, C10).
 */
import type { AuditVerdict } from '@homefy/contracts/agents';
import { call, contentOf, type FakeScript } from './common';

export const a5: FakeScript = async (ctx) => {
  const audit = await call(ctx, 'audit_page');
  if (!audit.ok) throw new Error(`não há o que auditar: ${audit.reason}`);
  return {
    target: audit.target,
    verdict: audit.verdict,
    issues: contentOf(audit),
    legal_review_suggested: audit.legal_review_suggested,
    checked_at: audit.checked_at,
    inputs_hash: audit.inputs_hash,
  } satisfies AuditVerdict;
};
