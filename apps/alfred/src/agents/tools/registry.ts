/**
 * Quais ferramentas cada agente recebe (IMPLEMENTATION.md §8.2; as fichas em `.claude/agents/`). Lista fechada por agente: uma
 * ferramenta que não está na lista não existe para ele, no SDK (`allowedTools`, hook `PreToolUse`) e aqui (`Toolbox.call`).
 *
 * Diferenças deliberadas em relação à tabela da §8.2 (RECONCILIATION G-37):
 *  - `fetch_page` no lugar do `WebFetch` nativo (A1 e A2): o agente nunca recebe HTML bruto de fora (INV-004);
 *  - o A5 não tem `get_forbidden_claims`: a ficha dele não o cita e o conhecimento já vai no prompt (ADR-029);
 *  - o A3 recebe `get_returns_policy`: a copy tem `guarantee_line`, e a garantia só existe se o dono a definiu;
 *  - o A3 recebe `get_category_rules` (G-205): a ficha manda ler o arquivo da categoria do produto, e o prompt só carrega caminho fixo;
 *  - o A1 recebe `list_facts` (numa nova rodada ele precisa ver o que o dono já confirmou) e o A5 recebe `audit_page` (as
 *    verificações determinísticas que o código já sabe fazer; o runtime as junta ao veredicto de qualquer A5);
 *  - M5 (G-103, G-104): o A6 NÃO tem `request_video` (o motor `creatives.produce` cria os pedidos a partir do brief auditado) nem
 *    `get_strategy` (a estratégia é o `CopyDoc`) nem `search_lessons` (as lições são do M7); recebe `get_concept_history`. O A5 ganha
 *    `get_creative_brief` e `audit_creative` (o roteiro, antes de qualquer vídeo ser pago) e, na tarefa sobre UM vídeo já gerado,
 *    `get_creative` (o que o Alfred gravou e mediu dele) e o mesmo `audit_creative` sobre o roteiro daquele vídeo (G-131).
 */
import type { OutputAgentId } from '@homefy/contracts/agents';
import { makeToolbox } from './base';
import { AGENT_TOOLS } from './catalog';
import type { Toolbox } from '../runner';
import { adsTools } from './ads';
import { insightTools } from './insights';
import { learningTools } from './learning';
import { ownerAttachmentTools } from './attachments';
import { artifactTools } from './artifacts';
import { auditTools } from './audit';
import type { ToolContext } from './context';
import { creativeTools } from './creative';
import { pageTools } from './page';
import { policyTools } from './policy';
import { productTools } from './product';
import { researchTools } from './research';
import { retentionTools } from './retention';

export { AGENT_BUILTIN_TOOLS, AGENT_TOOLS, CUSTOM_AGENT_TOOLS } from './catalog';

export function buildToolbox(agent: OutputAgentId, ctx: ToolContext): Toolbox {
  return buildToolboxOf(AGENT_TOOLS[agent], ctx, agent);
}

/** A caixa de uma lista fechada de ferramentas (a de um agente do pacote, ou `CUSTOM_AGENT_TOOLS` de um agente criado pela tela). */
export function buildToolboxOf(names: readonly string[], ctx: ToolContext, who: string): Toolbox {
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
    ...ownerAttachmentTools(ctx),
  ];
  const byName = new Map(all.map((t) => [t.name, t]));
  const tools = names.map((name) => {
    const tool = byName.get(name);
    if (!tool) throw new Error(`a ferramenta ${name} do agente ${who} não existe`);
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
    ...ownerAttachmentTools(ctx),
  ].map((t) => t.name);
