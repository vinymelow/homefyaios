/**
 * `audit_page` e `audit_creative`: as verificações do Auditor que NÃO precisam de modelo (léxico, fatos, política do dono;
 * `audit/auditor.ts` para a página, `audit/brief.ts` para o roteiro de vídeo) rodadas sobre o que o passo recebeu. Servem a três usos:
 *  - o A5 de verdade parte dos achados em vez de rediscuti-los (e complementa com julgamento);
 *  - o A5 do modo falso É este resultado;
 *  - o runtime roda a mesma função sobre o veredicto de QUALQUER A5 e junta o que o modelo deixou passar (rede de segurança:
 *    um modelo distraído não derruba um bloqueio que o código enxerga).
 * A tarefa do A5 é sobre UM vídeo quando traz o id dele (`creativeId`, M5-g), sobre o roteiro quando o passo entregou um
 * `creative_brief` (`isScriptAudit`); senão, é sobre a página.
 */
import type { AuditVerdict } from '@homefy/contracts/agents';
import { auditPage } from '../../audit/auditor';
import { auditBrief } from '../../audit/brief';
import {
  auditCreativeVideo,
  loadCreativeAuditInput,
  type CreativeAuditInputResult,
} from '../../audit/creative';
import {
  loadAuditInput,
  loadBriefAuditInput,
  type AuditInputResult,
  type BriefAuditInputResult,
} from '../../audit/input';
import type { AgentTool } from '../runner';
import { isScriptAudit } from '../task-input';
import { defineTool, untrusted } from './base';
import type { ToolContext } from './context';

export type { AuditInputResult, BriefAuditInputResult, CreativeAuditInputResult };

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

/** A entrada da auditoria do roteiro: a versão EXATA do brief que o orquestrador entregou. */
export function buildBriefAuditInput(ctx: ToolContext): Promise<BriefAuditInputResult> {
  return loadBriefAuditInput(ctx.db, {
    productId: ctx.productId,
    briefArtifactId: ctx.inputs.find((i) => i.kind === 'creative_brief')?.artifactId,
    supplierFallback: ctx.intake.supplier,
    now: ctx.now(),
    root: ctx.root,
  });
}

/** A entrada da auditoria de UM vídeo: o roteiro DELE, com as regras e os fatos de agora. */
export function buildCreativeAuditInput(
  ctx: ToolContext,
  creativeId: string,
): Promise<CreativeAuditInputResult> {
  return loadCreativeAuditInput(ctx.db, {
    productId: ctx.productId,
    creativeId,
    supplierFallback: ctx.intake.supplier,
    now: ctx.now(),
    root: ctx.root,
  });
}

/** O veredicto determinístico do que o passo deve auditar (a página, o roteiro do brief ou o de UM vídeo), ou `null` se ainda não há o que auditar. */
export async function runDeterministicAudit(ctx: ToolContext): Promise<AuditVerdict | null> {
  if (ctx.creativeId) {
    const built = await buildCreativeAuditInput(ctx, ctx.creativeId);
    return built.ok ? auditCreativeVideo(built.input, ctx.creativeId) : null;
  }
  if (isScriptAudit(ctx)) {
    const built = await buildBriefAuditInput(ctx);
    return built.ok ? auditBrief(built.input) : null;
  }
  const built = await buildAuditInput(ctx);
  return built.ok ? auditPage(built.input) : null;
}

/** O que as duas ferramentas devolvem: o veredicto, com os achados dentro do envelope de dado. */
function reportOf(verdict: AuditVerdict): Record<string, unknown> {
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
        return reportOf(auditPage(built.input));
      },
    }),

    defineTool({
      name: 'audit_creative',
      description:
        'Roda as verificações determinísticas do Auditor sobre o roteiro de vídeo em revisão, ANTES de qualquer vídeo ser pago (o brief do A6) ou, quando a tarefa é sobre UM vídeo já gerado, sobre o roteiro DELE com as regras e os fatos de hoje: termos proibidos (C3 a C8) nas falas e nos textos na tela, marcas de terceiros e vigilância no que o vídeo mostra, fatos citados que existem e sustentam texto, números contra os fatos, oferta ativa, e quem fala não ter usado o produto. Devolve os achados com regra, trecho e correção. Parta deles e complemente com o seu julgamento; não os reabra.',
      shape: {},
      run: async () => {
        if (ctx.creativeId) {
          const video = await buildCreativeAuditInput(ctx, ctx.creativeId);
          if (!video.ok) return { ok: false, reason: video.reason };
          return reportOf(auditCreativeVideo(video.input, ctx.creativeId));
        }
        const built = await buildBriefAuditInput(ctx);
        if (!built.ok) return { ok: false, reason: built.reason };
        return reportOf(auditBrief(built.input));
      },
    }),
  ];
}
