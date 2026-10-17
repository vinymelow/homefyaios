/**
 * Roteiro do A5 (Auditor) no modo falso: o veredicto são as verificações determinísticas do código: `audit_page` na página (léxico
 * das regras C3 a C8, números contra os fatos, promessa de entrega contra a faixa do fornecedor, garantia e devolução contra a
 * política do dono, validador de HTML) e `audit_creative` no roteiro de vídeo (as mesmas regras sobre falas e textos na tela, mais
 * fatos citados, oferta ativa, quem fala não ter usado o produto e a divulgação de IA). É também a rede de segurança do A5 de
 * verdade: o runtime junta o veredicto de qualquer modelo com este (INV-019). O que um modelo acrescenta é o julgamento que regra
 * nenhuma enxerga (C1 em sentido amplo, C10).
 *
 * Na tarefa sobre UM vídeo já gerado (M5-g), lê o vídeo com `get_creative` (como o agente de verdade) e o veredicto é o de
 * `audit_creative` sobre o roteiro DELE.
 */
import type { AuditVerdict } from '@homefy/contracts/agents';
import { isScriptAudit } from '../task-input';
import { call, contentOf, type FakeScript } from './common';

export const a5: FakeScript = async (ctx) => {
  if (ctx.input.creativeAudit) await call(ctx, 'get_creative');
  const audit = await call(
    ctx,
    ctx.input.creativeAudit || isScriptAudit(ctx.input) ? 'audit_creative' : 'audit_page',
  );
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
