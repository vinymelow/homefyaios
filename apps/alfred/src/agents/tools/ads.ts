/**
 * Ferramentas do Estrategista de Anúncios (A7; M6, ADR-047 ponto 9): o envelope de orçamento calculado pelo E2, os criativos que podem entrar no
 * plano e as restrições da conta. Só LEEM, e só o que é do produto da tarefa. O A7 não define orçamento: pergunta ao E2 (`get_margin_envelope`)
 * e o validador do runtime confere que o plano repete o envelope (os números vêm de ferramenta, nunca de memória).
 */
import { defineTool } from './base';
import type { AgentTool } from '../runner';
import type { ToolContext } from './context';

/** Os criativos que o dono aprovou na revisão (o Auditor deu PASS e as checagens passaram): os ÚNICOS que podem entrar em um plano. */
export interface PlanCreative {
  id: string;
  name: string;
  conceptId: string;
  hookId: string;
  productionMode: string;
  aiGenerated: boolean;
  aiDisclosure: boolean;
}

export async function readPlanCreatives(
  db: ToolContext['db'],
  productId: string,
): Promise<PlanCreative[]> {
  const { rows } = await db.query<{
    id: string;
    name: string;
    concept_id: string;
    hook_id: string;
    production_mode: string;
    ai_generated: boolean;
    ai_disclosure: boolean;
  }>(
    `SELECT id, name, concept_id, hook_id, production_mode, ai_generated, ai_disclosure
       FROM creatives
      WHERE product_id = $1 AND status = 'approved' AND audit_verdict = 'PASS' AND media_uri IS NOT NULL
      ORDER BY concept_id, hook_id, name`,
    [productId],
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    conceptId: r.concept_id,
    hookId: r.hook_id,
    productionMode: r.production_mode,
    aiGenerated: r.ai_generated,
    aiDisclosure: r.ai_disclosure,
  }));
}

export function adsTools(ctx: ToolContext): AgentTool[] {
  return [
    defineTool({
      name: 'get_margin_envelope',
      description:
        'O envelope de orçamento do produto, calculado pelo E2 a partir do preço, do custo e das taxas do dono: CPA e ROAS de equilíbrio, CPA alvo, máximo de teste por conceito, orçamento diário por conjunto, teto diário da conta e multiplicador sazonal do CPM. Valores inteiros: dinheiro em centavos de dólar, ROAS e multiplicador em milésimos. Se faltar dado, devolve `missing` com o que falta e NENHUM plano pode ser escrito. Você nunca define orçamento: copie o envelope.',
      shape: {},
      run: async () => {
        const e = ctx.adPlan?.envelope;
        // Sem o envelope do orquestrador (faltou margem ou teto do dono) nenhum plano pode ser escrito (INV-011).
        if (!e)
          return {
            ok: false,
            reason: 'falta dado para a margem ou para os tetos do dono: nenhum plano',
          };
        return { ok: true, ...e, source: 'E2 + limits' };
      },
    }),

    defineTool({
      name: 'list_audited_creatives',
      description:
        'Os criativos deste produto que podem entrar no plano: aprovados pelo dono, com PASS do Auditor e o arquivo guardado. Cada um traz o conceito, o gancho, o modo de produção e se tem pessoa, voz ou cena realista gerada por IA (então o anúncio leva o rótulo de IA). Use SÓ estes ids em `creative_ref`.',
      shape: {},
      run: async () => ({ ok: true, creatives: await readPlanCreatives(ctx.db, ctx.productId) }),
    }),

    defineTool({
      name: 'get_account_constraints',
      description:
        'As contas de anúncios que o Alfred lê: moeda, fuso, se são ingeridas (conta fora do dólar só entra com a taxa do dono) e o teto de gasto da própria conta. Sem conta ingerida, nenhum plano pode ser criado.',
      shape: {},
      run: async () => {
        const { rows } = await ctx.db.query<{
          external_id: string;
          currency: string;
          time_zone: string;
          state: string;
          ingestible: boolean;
          spend_cap_cents: string | null;
        }>(
          `SELECT external_id, currency, time_zone, state, ingestible, spend_cap_cents::text FROM ad_accounts WHERE platform = 'meta' ORDER BY external_id`,
        );
        return {
          ok: true,
          accounts: rows.map((r) => ({
            accountId: r.external_id,
            currency: r.currency,
            timeZone: r.time_zone,
            state: r.state,
            ingestible: r.ingestible,
            spendCapCents: r.spend_cap_cents === null ? null : Number(r.spend_cap_cents),
          })),
        };
      },
    }),
  ];
}
