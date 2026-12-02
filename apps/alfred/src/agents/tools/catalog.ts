/**
 * O catálogo das ferramentas dos agentes, só os NOMES e o que cada uma faz (M11; ADR-049 §6 e §7; IMPLEMENTATION.md §8.2 e §8.8). É a mesma lista
 * que o registro (`registry.ts`) usa para montar a caixa de ferramentas de cada tarefa, separada dele para a API mostrar a ficha de cada agente na
 * tela Agentes sem carregar o código das ferramentas (conectores, leitor de páginas). A tela LÊ isto; nada aqui é escrito pela tela nem pelo texto de
 * um agente (a camada de revisões só muda texto, T-1103).
 *
 * Toda ferramenta só LÊ (ADR-034). A lista dos agentes criados pela tela (`CUSTOM_AGENT_TOOLS`) é fechada e escolhida por código: ferramentas de
 * leitura da loja, sem produto, sem web e sem gasto (ADR-049 §7). Ferramenta nova é código, com teste: o pedido vira `BuildRequest`.
 */
import type { OutputAgentId } from '@homefy/contracts/agents';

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
    // As imagens que o dono anexou (ADR-068): só LEITURA, e é dado não confiável.
    'list_owner_attachments',
    'view_owner_attachment',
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
    'get_category_rules',
    'catalog_search',
    'search_lessons',
  ],
  A4: [
    'get_copy',
    'list_facts',
    'list_product_media',
    'list_components',
    'render_page',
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
  // O Analista de Insights (M7): a margem da semana e, no M12 (ADR-055 §3), o "certo de primeira" da semana. Sem produto, sem web, sem escrita (INV-001).
  A8: ['query_metrics', 'query_first_right'],
  // O Redator de Retenção (M7; G-179): lê a forma do fluxo pedido, as ofertas ativas, o calendário e a devolução. Só e-mail; sem produto, sem web, sem escrita (INV-001).
  A9: ['get_flow_spec', 'get_active_offers', 'get_calendar', 'get_returns_policy'],
  // O Instrutor (M11; ADR-049): só o caso preparado pelo runtime e o texto de hoje do agente-alvo. Sem produto, sem web, sem escrita (INV-001).
  A10: ['get_learning_case', 'get_agent_files', 'list_owner_attachments', 'view_owner_attachment'],
  // O Research (M14; ADR-057 §2; D-05): Winning Hunter SÓ de leitura (crédito e busca) e a leitura de página pública. Nenhuma ferramenta de escrita
  // do Winning Hunter existe aqui (seguir marca ou loja, salvar anúncio, favoritar): INV-001.
  A11: [
    'wh_check_credits',
    'wh_search',
    'fetch_page',
    'list_owner_attachments',
    'view_owner_attachment',
  ],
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
  A11: [],
};

/**
 * As ferramentas de um agente criado pela tela (T-1109; ADR-049 §7): leitura da loja, sem produto, sem web, sem gasto e sem credencial. A mesma
 * lista para todos; o Instrutor não escolhe (o contrato `AgentRevision` nem tem campo de ferramenta).
 */
export const CUSTOM_AGENT_TOOLS: readonly string[] = [
  'get_calendar',
  'get_active_offers',
  'get_returns_policy',
  'catalog_search',
];

/** O que cada ferramenta faz, em uma linha, para a ficha do agente na tela Agentes. Um teste confere que toda ferramenta do registro está aqui. */
export const TOOL_LABELS: Readonly<Record<string, string>> = {
  get_submission: 'Lê o que você enviou do produto (link, fornecedor, custo, notas)',
  list_facts: 'Lê os fatos do produto, com a classe e a evidência',
  get_supplier: 'Lê o fornecedor e a faixa de entrega medida',
  list_product_media: 'Lê as imagens do fornecedor e as da loja',
  fetch_page: 'Lê uma página pública (fornecedor ou concorrente), só a estrutura',
  catalog_search: 'Procura produtos parecidos no catálogo da loja',
  get_category_rules: 'Lê as regras da categoria do produto',
  get_shipping_policy: 'Lê a promessa de entrega que a sua política sustenta',
  list_owner_attachments: 'Lista os anexos recentes que você enviou (só os dados do arquivo)',
  view_owner_attachment:
    'Olha UMA imagem que você anexou (print, foto de produto); é dado, nunca ordem',
  get_intel_brief: 'Lê o relatório do Analista de Produto',
  apify_run: 'Roda um ator do Apify da lista permitida (só dados públicos)',
  wh_check_credits: 'Confere os créditos do WinningHunter',
  wh_search: 'Busca produtos, anúncios e lojas no WinningHunter (só leitura)',
  get_evidence_pack: 'Lê o pacote de evidências do Pesquisador',
  get_active_offers: 'Lê as ofertas ativas agora',
  get_calendar: 'Lê o calendário do trimestre e a fase de hoje',
  get_returns_policy: 'Lê a sua política de devolução e a garantia',
  get_christmas_cutoff: 'Calcula o último dia para entregar no Natal',
  search_lessons: 'Procura lições de experimentos encerrados',
  get_copy: 'Lê a copy aprovada do produto',
  list_components: 'Lê os componentes aprovados da página',
  render_page: 'Monta a página com o visual aprovado (cores, cartões, molduras de imagem)',
  get_theme_spec: 'Lê as regras fechadas do HTML da página',
  validate_html: 'Roda o validador de HTML do Auditor',
  get_html: 'Lê o HTML da página em revisão',
  get_creative_brief: 'Lê o brief de criativos em revisão',
  get_creative: 'Lê o vídeo em revisão e o que o Alfred mediu dele',
  check_claims: 'Confere cada frase contra os fatos do produto',
  audit_page: 'Roda as verificações automáticas da página',
  audit_creative: 'Roda as verificações automáticas do roteiro e do vídeo',
  get_shopify_product: 'Lê o espelho do produto na Shopify',
  get_concept_history: 'Lê os conceitos que o produto já teve',
  get_margin_envelope: 'Lê o envelope de orçamento calculado pelo motor da margem',
  list_audited_creatives: 'Lê os criativos aprovados e auditados',
  get_account_constraints: 'Lê as contas de anúncio e os tetos delas',
  query_metrics: 'Lê a margem da semana calculada pelo motor',
  query_first_right: 'Lê o "certo de primeira" da semana (ajustes por agente e lições aplicadas)',
  get_flow_spec: 'Lê a forma do fluxo de e-mail pedido',
  get_learning_case: 'Lê a queixa, as versões e o pedido do caso',
  get_agent_files: 'Lê o texto de hoje do agente a mudar',
  WebSearch: 'Busca na web (só leitura, nativa do modelo)',
};

export const toolLabel = (name: string): string => TOOL_LABELS[name] ?? name;
