/**
 * Ferramentas que leem o que os agentes anteriores produziram: os artefatos (Intel Brief, Evidence Pack, copy, HTML) e os fatos
 * do produto. O orquestrador entrega, em `inputs`, a VERSÃO EXATA de cada artefato que o passo deve ler; a ferramenta lê
 * essa versão (e só na falta dela, a mais recente), para o Auditor julgar o rascunho que o redator entregou e não outro.
 * Tudo o que veio de um agente (e portanto de conteúdo de fora) sai dentro de `untrusted`.
 */
import { FactClass, SUPPORTING_FACT_CLASSES, pageClaims, CopyDoc } from '@homefy/contracts/agents';
import type { ArtifactKind } from '@homefy/contracts/agents';
import { z } from 'zod';
import { checkClaims, type FactRef } from '../../audit/claims';
import type { AgentTool } from '../runner';
import { defineTool, untrusted } from './base';
import type { ToolContext } from './context';

export interface StoredArtifact {
  id: string;
  kind: ArtifactKind;
  version: number;
  status: string;
  content: unknown;
  createdAt: Date;
}

/** A versão que o passo recebeu em `inputs`, ou a mais recente do tipo. */
export async function readArtifact(
  ctx: ToolContext,
  kind: ArtifactKind,
): Promise<StoredArtifact | null> {
  const wanted = ctx.inputs.find((i) => i.kind === kind);
  const { rows } = wanted
    ? await ctx.db.query<{
        id: string;
        kind: ArtifactKind;
        version: number;
        status: string;
        content: unknown;
        created_at: Date;
      }>(
        `SELECT id, kind, version, status, content, created_at FROM artifacts
          WHERE id = $1 AND product_id = $2`,
        [wanted.artifactId, ctx.productId],
      )
    : await ctx.db.query(
        `SELECT id, kind, version, status, content, created_at FROM artifacts
          WHERE product_id = $1 AND kind = $2 ORDER BY version DESC LIMIT 1`,
        [ctx.productId, kind],
      );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    version: row.version,
    status: row.status,
    content: row.content,
    createdAt: row.created_at,
  };
}

export interface StoredFact {
  id: string;
  key: string;
  value: string;
  unit: string | null;
  class: FactClass;
  verifiedBy: string | null;
  supersededBy: string | null;
  evidence: { id: string; kind: string; url: string | null } | null;
}

export async function readFacts(
  ctx: ToolContext,
  options: { includeSuperseded?: boolean } = {},
): Promise<StoredFact[]> {
  const { rows } = await ctx.db.query<{
    id: string;
    key: string;
    value: string;
    unit: string | null;
    class: FactClass;
    verified_by: string | null;
    superseded_by: string | null;
    evidence_id: string | null;
    evidence_kind: string | null;
    evidence_url: string | null;
  }>(
    `SELECT f.id, f.key, f.value, f.unit, f.class, f.verified_by, f.superseded_by,
            e.id AS evidence_id, e.kind AS evidence_kind, e.url AS evidence_url
       FROM product_facts f LEFT JOIN evidence e ON e.id = f.evidence_id
      WHERE f.product_id = $1 AND ($2::boolean OR f.superseded_by IS NULL)
      ORDER BY f.key, f.created_at, f.id`,
    [ctx.productId, options.includeSuperseded ?? false],
  );
  return rows.map((r) => ({
    id: r.id,
    key: r.key,
    value: r.value,
    unit: r.unit,
    class: r.class,
    verifiedBy: r.verified_by,
    supersededBy: r.superseded_by,
    evidence: r.evidence_id
      ? { id: r.evidence_id, kind: r.evidence_kind ?? 'unknown', url: r.evidence_url }
      : null,
  }));
}

const artifactTool = (
  ctx: ToolContext,
  name: string,
  kind: ArtifactKind,
  description: string,
): AgentTool =>
  defineTool({
    name,
    description,
    shape: {},
    run: async () => {
      const found = await readArtifact(ctx, kind);
      if (!found) return { found: false, kind, note: `este produto ainda não tem ${kind}` };
      return {
        found: true,
        artifactId: found.id,
        kind,
        version: found.version,
        status: found.status,
        ...untrusted(`artifact:${kind}`, found.content),
      };
    },
  });

export function artifactTools(ctx: ToolContext): AgentTool[] {
  return [
    artifactTool(
      ctx,
      'get_intel_brief',
      'intel_brief',
      'O Intel Brief do A1 para este produto (fatos, custo, bandeiras de conformidade, nota e decisão).',
    ),
    artifactTool(
      ctx,
      'get_evidence_pack',
      'evidence_pack',
      'O Evidence Pack do A2: concorrentes, anúncios, linguagem de cliente, objeções e faixa de preço.',
    ),
    artifactTool(
      ctx,
      'get_copy',
      'copy',
      'O CopyDoc (estratégia, página e blocos de anúncio) em revisão: a versão que o passo recebeu.',
    ),
    artifactTool(
      ctx,
      'get_html',
      'html',
      'O HTML da página em revisão (com o relatório de validação do construtor): a versão que o passo recebeu.',
    ),
    artifactTool(
      ctx,
      'get_creative_brief',
      'creative_brief',
      'O brief de criativos do A6 em revisão (conceitos, ganchos e roteiros com tempo): a versão que o passo recebeu.',
    ),

    defineTool({
      name: 'list_facts',
      description:
        'Os fatos ATIVOS do produto, com id (é o id que a copy cita), chave, valor, unidade, classe (FACT, INFERENCE, CLAIM, UNVERIFIED) e a evidência. Só FACT e INFERENCE sustentam texto de venda.',
      shape: {
        includeSuperseded: z.boolean().optional(),
        classes: z.array(FactClass).max(4).optional(),
      },
      run: async ({ includeSuperseded, classes }) => {
        const all = await readFacts(
          ctx,
          includeSuperseded === undefined ? {} : { includeSuperseded },
        );
        const facts = classes ? all.filter((f) => classes.includes(f.class)) : all;
        return {
          count: facts.length,
          supportsCopy: SUPPORTING_FACT_CLASSES,
          ...untrusted(
            'product_facts',
            facts.map((f) => ({
              id: f.id,
              key: f.key,
              value: f.value,
              unit: f.unit,
              class: f.class,
              canSupportCopy: SUPPORTING_FACT_CLASSES.includes(f.class),
              confirmedByOwner: f.verifiedBy === 'operator',
              evidence: f.evidence,
              superseded: f.supersededBy !== null,
            })),
          ),
        };
      },
    }),

    defineTool({
      name: 'check_claims',
      description:
        'Confere cada frase da copy em revisão contra os fatos ativos do produto: devolve as frases sem fato FACT ou INFERENCE por trás (INV-020). Determinístico.',
      shape: {},
      run: async () => {
        const found = await readArtifact(ctx, 'copy');
        if (!found) return { found: false, note: 'este produto ainda não tem copy' };
        const parsed = CopyDoc.safeParse(found.content);
        if (!parsed.success) {
          return {
            found: true,
            artifactId: found.id,
            valid: false,
            note: 'a copy não bate com o contrato',
          };
        }
        const facts = await readFacts(ctx, { includeSuperseded: true });
        const refs: FactRef[] = facts.map((f) => ({
          id: f.id,
          productId: ctx.productId,
          key: f.key,
          class: f.class,
          supersededBy: f.supersededBy,
          value: f.value,
          unit: f.unit,
        }));
        const report = checkClaims(pageClaims(parsed.data), refs, ctx.productId);
        return {
          found: true,
          artifactId: found.id,
          version: found.version,
          valid: true,
          ok: report.ok,
          checked: report.checked,
          problemCount: report.problems.length,
          ...untrusted('copy_claims', report.problems),
        };
      },
    }),

    defineTool({
      name: 'search_lessons',
      description:
        'Lições aprendidas em experimentos encerrados. A memória de lições chega no marco M8: por enquanto não há nenhuma gravada.',
      shape: { query: z.string().min(2).max(120).optional() },
      run: async () => ({
        lessons: [],
        note: 'a memória de lições chega no M8; nenhuma lição gravada ainda. Não invente lições.',
      }),
    }),
  ];
}
