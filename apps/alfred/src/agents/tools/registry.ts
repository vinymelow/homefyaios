/**
 * Quais ferramentas cada agente recebe (IMPLEMENTATION.md §8.2; as fichas em `.claude/agents/`). Lista fechada por agente: uma
 * ferramenta que não está na lista não existe para ele, no SDK (`allowedTools`, hook `PreToolUse`) e aqui (`Toolbox.call`).
 *
 * Diferenças deliberadas em relação à tabela da §8.2 (RECONCILIATION G-37):
 *  - `fetch_page` no lugar do `WebFetch` nativo (A1 e A2): o agente nunca recebe HTML bruto de fora (INV-004);
 *  - o A5 não tem `get_forbidden_claims`: a ficha dele não o cita e o conhecimento já vai no prompt (ADR-029);
 *  - o A3 recebe `get_returns_policy`: a copy tem `guarantee_line`, e a garantia só existe se o dono a definiu;
 *  - o A1 recebe `list_facts` (numa nova rodada ele precisa ver o que o dono já confirmou) e o A5 recebe `audit_page` (as
 *    verificações determinísticas que o código já sabe fazer; o runtime as junta ao veredicto de qualquer A5);
 *  - M5 (G-103, G-104): o A6 NÃO tem `request_video` (o motor `creatives.produce` cria os pedidos a partir do brief auditado) nem
 *    `get_strategy` (a estratégia é o `CopyDoc`) nem `search_lessons` (as lições são do M7); recebe `get_concept_history`. O A5 ganha
 *    `get_creative_brief` e `audit_creative` (o roteiro, antes de qualquer vídeo ser pago) e, na tarefa sobre UM vídeo já gerado,
 *    `get_creative` (o que o Alfred gravou e mediu dele) e o mesmo `audit_creative` sobre o roteiro daquele vídeo (G-131).
 */
import type { OutputAgentId } from '@homefy/contracts/agents';
import { makeToolbox } from './base';
import type { Toolbox } from '../runner';
import { adsTools } from './ads';
import { insightTools } from './insights';
import { learningTools } from './learning';
import { artifactTools } from './artifacts';
import { auditTools } from './audit';
import type { ToolContext } from './context';
import { creativeTools } from './creative';
import { pageTools } from './page';
import { policyTools } from './policy';
import { productTools } from './product';
import { researchTools } from './research';
import { retentionTools } from './retention';

export const AGENT_TOOLS: Readonly<Record<OutputAgentId, readonly string[]>> = {
  A1: [
    'get_submission',
    'list_facts',
    'get_supplier',
    'list_product_media',
    'fetch_page',
    'catalog_search',
    'get_category_rules',
    'get_shipping_policy',
  ],
  A2: [
    'get_intel_brief',
    'list_facts',
    'get_category_rules',
    'fetch_page',
    'apify_run',
    'wh_check_credits',
    'wh_search',
  ],
  A3: [
    'get_intel_brief',
    'list_product_media',
    'get_evidence_pack',
    'list_facts',
    'get_active_offers',
    'get_calendar',
    'get_shipping_policy',
    'get_returns_policy',
    'get_christmas_cutoff',
    'catalog_search',
    'search_lessons',
  ],
  A4: [
    'get_copy',
    'list_facts',
    'list_product_media',
    'list_components',
    'get_theme_spec',
    'get_shipping_policy',
    'get_returns_policy',
    'validate_html',
  ],
  A5: [
    'get_html',
    'get_copy',
    'get_creative_brief',
    'get_creative',
    'list_facts',
    'check_claims',
    'audit_page',
    'audit_creative',
    'get_shopify_product',
    'get_active_offers',
    'get_shipping_policy',
    'get_returns_policy',
    'get_christmas_cutoff',
    'validate_html',
  ],
  A6: [
    'get_intel_brief',
    'get_copy',
    'list_facts',
    'list_product_media',
    'get_active_offers',
    'get_calendar',
    'get_concept_history',
  ],
  // O Estrategista de Anúncios (M6; ADR-047): lê o envelope do E2, os criativos aprovados e as contas; o plano sai como saída validada.
  A7: [
    'get_margin_envelope',
    'list_audited_creatives',
    'get_account_constraints',
    'get_calendar',
    'get_active_offers',
  ],
  // O Analista de Insights (M7): só a margem da semana, já calculada pelo motor. Sem produto, sem web, sem escrita (INV-001).
  A8: ['query_metrics'],
  // O Redator de Retenção (M7; G-179): lê a forma do fluxo pedido, as ofertas ativas, o calendário e a devolução. Só e-mail; sem produto, sem web, sem escrita (INV-001).
  A9: ['get_flow_spec', 'get_active_offers', 'get_calendar', 'get_returns_policy'],
  // O Instrutor (M11; ADR-049): só o caso preparado pelo runtime e o texto de hoje do agente-alvo. Sem produto, sem web, sem escrita (INV-001).
  A10: ['get_learning_case', 'get_agent_files'],
};

/** Ferramentas NATIVAS do SDK liberadas (`[]` para quase todos: nada de arquivo, terminal ou internet aberta). */
export const AGENT_BUILTIN_TOOLS: Readonly<Record<OutputAgentId, readonly string[]>> = {
  A1: [],
  A2: ['WebSearch'],
  A3: [],
  A4: [],
  A5: [],
  A6: [],
  A7: [],
  A8: [],
  A9: [],
  A10: [],
};

export function buildToolbox(agent: OutputAgentId, ctx: ToolContext): Toolbox {
  const all = [
    ...productTools(ctx),
    ...artifactTools(ctx),
    ...policyTools(ctx),
    ...pageTools(ctx),
    ...researchTools(ctx),
    ...auditTools(ctx),
    ...creativeTools(ctx),
    ...adsTools(ctx),
    ...insightTools(ctx),
    ...retentionTools(ctx),
    ...learningTools(ctx),
  ];
  const byName = new Map(all.map((t) => [t.name, t]));
  const tools = AGENT_TOOLS[agent].map((name) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`a ferramenta ${name} do agente ${agent} não existe`);
    return tool;
  });
  return makeToolbox(tools);
}

/** Todos os nomes que existem, para os testes provarem que cada agente cita só ferramentas reais. */
export const ALL_TOOL_NAMES = (ctx: ToolContext): string[] =>
  [
    ...productTools(ctx),
    ...artifactTools(ctx),
    ...policyTools(ctx),
    ...pageTools(ctx),
    ...researchTools(ctx),
    ...auditTools(ctx),
    ...creativeTools(ctx),
    ...adsTools(ctx),
    ...insightTools(ctx),
    ...retentionTools(ctx),
    ...learningTools(ctx),
  ].map((t) => t.name);
