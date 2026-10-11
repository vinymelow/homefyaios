/**
 * `audit_page`: as verificações do Auditor que NÃO precisam de modelo (léxico, fatos, política do dono, validador de HTML;
 * `audit/auditor.ts`) rodadas sobre a página que o passo recebeu. Serve a três usos:
 *  - o A5 de verdade parte dos achados em vez de rediscuti-los (e complementa com julgamento);
 *  - o A5 do modo falso É este resultado;
 *  - o runtime roda a mesma função sobre o veredicto de QUALQUER A5 e junta o que o modelo deixou passar (rede de segurança:
 *    um modelo distraído não derruba um bloqueio que o código enxerga).
 */
import type { AuditVerdict } from '@homefy/contracts/agents';
import { auditPage } from '../../audit/auditor';
import { loadAuditInput, type AuditInputResult } from '../../audit/input';
import type { AgentTool } from '../runner';
import { defineTool, untrusted } from './base';
import type { ToolContext } from './context';

export type { AuditInputResult };

/** A entrada da auditoria desta tarefa: a versão EXATA do HTML (e da copy) que o orquestrador entregou. */
export function buildAuditInput(ctx: ToolContext): Promise<AuditInputResult> {
  return loadAuditInput(ctx.db, {
    productId: ctx.productId,
    htmlArtifactId: ctx.inputs.find((i) => i.kind === 'html')?.artifactId,
    copyArtifactId: ctx.inputs.find((i) => i.kind === 'copy')?.artifactId,
    supplierFallback: ctx.intake.supplier,
    now: ctx.now(),
    root: ctx.root,
  });
}

/** O veredicto determinístico da página, ou `null` se ainda não há página para auditar. */
export async function runDeterministicAudit(ctx: ToolContext): Promise<AuditVerdict | null> {
  const built = await buildAuditInput(ctx);
  return built.ok ? auditPage(built.input) : null;
}

export function auditTools(ctx: ToolContext): AgentTool[] {
  return [
    defineTool({
      name: 'audit_page',
      description:
        'Roda as verificações determinísticas do Auditor sobre a página em revisão: termos proibidos (C3 a C8), promessas de entrega contra a faixa do fornecedor, números contra os fatos, garantia e devolução contra a política do dono e o validador de HTML. Devolve os achados com regra, trecho e correção. Parta deles e complemente com o seu julgamento; não os reabra.',
      shape: {},
      run: async () => {
        const built = await buildAuditInput(ctx);
        if (!built.ok) return { ok: false, reason: built.reason };
        const verdict = auditPage(built.input);
        return {
          ok: true,
          target: verdict.target,
          verdict: verdict.verdict,
          legal_review_suggested: verdict.legal_review_suggested,
          checked_at: verdict.checked_at,
          inputs_hash: verdict.inputs_hash,
          issueCount: verdict.issues.length,
          ...untrusted('audit_findings', verdict.issues),
        };
      },
    }),
  ];
}
