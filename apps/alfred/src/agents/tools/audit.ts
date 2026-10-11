/**
 * `audit_page`: as verificações do Auditor que NÃO precisam de modelo (léxico, fatos, política do dono, validador de HTML;
 * `audit/auditor.ts`) rodadas sobre a página que o passo recebeu. Serve a três usos:
 *  - o A5 de verdade parte dos achados em vez de rediscuti-los (e complementa com julgamento);
 *  - o A5 do modo falso É este resultado;
 *  - o runtime roda a mesma função sobre o veredicto de QUALQUER A5 e junta o que o modelo deixou passar (rede de segurança:
 *    um modelo distraído não derruba um bloqueio que o código enxerga).
 */
import { CopyDoc, HtmlFragment, type AuditVerdict } from '@homefy/contracts/agents';
import { auditPage, type AuditFact, type AuditInput } from '../../audit/auditor';
import { readPolicyFacts } from '../../audit/knowledge-facts';
import type { AgentTool } from '../runner';
import { readArtifact, readFacts } from './artifacts';
import { defineTool, untrusted } from './base';
import type { ToolContext } from './context';

export type AuditInputResult = { ok: true; input: AuditInput } | { ok: false; reason: string };

export async function buildAuditInput(ctx: ToolContext): Promise<AuditInputResult> {
  const htmlArtifact = await readArtifact(ctx, 'html');
  if (!htmlArtifact) return { ok: false, reason: 'este produto ainda não tem página (html)' };
  const html = HtmlFragment.safeParse(htmlArtifact.content);
  if (!html.success) return { ok: false, reason: 'o HTML guardado não bate com o contrato' };

  const copyArtifact = await readArtifact(ctx, 'copy');
  const copy = copyArtifact ? CopyDoc.safeParse(copyArtifact.content) : null;

  const product = await ctx.db.query<{
    id: string;
    title: string;
    vendor: string | null;
    product_type: string | null;
    tags: string[];
    supplier_name: string | null;
  }>(
    `SELECT p.id, p.title, p.vendor, p.product_type, p.tags, s.name AS supplier_name
       FROM products p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = $1`,
    [ctx.productId],
  );
  const row = product.rows[0];
  if (!row) return { ok: false, reason: 'produto inexistente' };
  const stock = await ctx.db.query<{ total: number | null }>(
    `SELECT sum(inventory_qty)::int AS total FROM product_variants WHERE product_id = $1 AND removed_at IS NULL`,
    [ctx.productId],
  );

  const facts: AuditFact[] = (await readFacts(ctx, { includeSuperseded: true })).map((f) => ({
    id: f.id,
    key: f.key,
    value: f.value,
    unit: f.unit,
    class: f.class,
    supersededBy: f.supersededBy,
  }));
  const parsedCopy = copy?.success ? copy.data : null;
  return {
    ok: true,
    input: {
      product: {
        id: row.id,
        title: row.title,
        vendor: row.vendor,
        productType: row.product_type,
        tags: row.tags,
        supplierName: row.supplier_name ?? ctx.intake.supplier,
        inventoryTotal: stock.rows[0]?.total ?? null,
      },
      html: html.data.html,
      copy: parsedCopy,
      facts,
      policies: readPolicyFacts(ctx.now(), ctx.root),
      now: ctx.now(),
      ref: htmlArtifact.id,
      ...(parsedCopy ? { awareness: parsedCopy.strategy.awareness } : {}),
    },
  };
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
