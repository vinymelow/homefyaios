/**
 * O catálogo de fatos que uma regra pode citar (IMPLEMENTATION.md §9.2): `proposal.*`, `entity.*`, `product.*`,
 * `account.*`, `data.*`, `audit.*` e `creative.*`. Uma regra que cita um fato fora desta lista (ou compara com o tipo errado)
 * falha NO CARREGAMENTO, não em produção. Fato novo entra aqui, com o tipo, e o adaptador do Alfred passa a fornecê-lo.
 */
import type { FactValue } from './types';

export type FactType = 'number' | 'string' | 'boolean';

export const FACT_CATALOG = {
  // A proposta (o motor preenche a partir da própria proposta)
  'proposal.action_type': 'string',
  'proposal.risk': 'string',
  'proposal.money_at_risk_cents': 'number',
  'proposal.delta_pct': 'number',
  /** Quem propôs: `operator`, `system`, `agent:A7`, `engine:E1`... (a reversão só vale se foi o dono, G-65). */
  'proposal.origin': 'string',
  // A entidade-alvo (campanha, conjunto, anúncio)
  'entity.budget_changes_today': 'number',
  'entity.age_days': 'number',
  // Numa reversão (G-65) a entidade-alvo é a AÇÃO que se desfaz: o estado dela e se é a última do produto
  'entity.action_status': 'string',
  'entity.is_latest_action': 'boolean',
  // O produto
  'product.stage': 'string',
  'product.regulated': 'boolean',
  'product.margin_ok': 'boolean',
  'product.stock_cover_days': 'number',
  'product.has_unit_cost': 'boolean',
  'product.page_matches_shopify': 'boolean',
  /** O custo de IA e vídeo do produto até agora, mais o que está em voo, mais a proposta (M5). Em micro-dólares. */
  'product.ai_cost_after_micros': 'number',
  /** O custo de mídia da PÁGINA do produto até agora, mais o que está em voo, mais a proposta (M5b, G-163). Em centavos inteiros. */
  'product.ai_site_cost_after_cents': 'number',
  // A conta de anúncios e o dia
  'account.spend_today_cents': 'number',
  'account.spend_after_cents': 'number',
  /** O gasto de IA e vídeo do dia do dono, mais o que está em voo, mais a proposta (M5, G-115). Em centavos inteiros. */
  'account.ai_spend_after_cents': 'number',
  /** O gasto de mídia da PÁGINA no dia do dono, mais o que está em voo, mais a proposta (M5b, G-163). Em centavos inteiros. */
  'account.ai_site_spend_after_cents': 'number',
  // Qualidade dos dados
  'data.tracking_divergence_pct': 'number',
  'data.metrics_age_hours': 'number',
  // O resultado da auditoria do que vai ser publicado
  'audit.verdict': 'string',
  'audit.issue_count': 'number',
  'audit.blocking_issue_count': 'number',
  'audit.claims_ok': 'boolean',
  'audit.html_valid': 'boolean',
  'audit.html_bytes': 'number',
  'audit.legal_review_suggested': 'boolean',
  // Criativos
  'creative.audit_passed': 'boolean',
  'creative.ai_disclosure_ok': 'boolean',
  /** O provedor existe, tem licença de uso comercial (`commercial_use_ok`) e a duração cabe no limite dele (M5, G-112). */
  'creative.provider_ok': 'boolean',
  // Ativos da página (M5b)
  /** O item do roteiro tem referência real, o provedor tem licença comercial e o tamanho cabe nele (POL-IMAGE-001, ADR-046). */
  'asset.provider_ok': 'boolean',
  /** O roteiro visual do A3 existe para este ativo e o ativo é do produto da proposta. */
  'asset.blueprint_ok': 'boolean',
  /** Os ativos que o dono vai ver existem, são deste produto e já foram gerados (POL-ASSETS-001). */
  'asset.set_ready': 'boolean',
  // Pesquisa (M5a)
  /** A lista de concorrentes que o dono vai ver existe, é deste produto e tem concorrentes (POL-COMPETITORS-001, D-20). */
  'research.candidates_ready': 'boolean',
} as const satisfies Record<string, FactType>;

export type FactPath = keyof typeof FACT_CATALOG;

export const isFactPath = (path: string): path is FactPath => Object.hasOwn(FACT_CATALOG, path);

/** Os tetos que a tabela `limits` conhece. Valor nunca fixo no código; só o NOME é contrato (IMPLEMENTATION.md §5.4). */
export const LIMIT_CATALOG = {
  'ads.daily_spend_cap_cents': 'cents',
  'ads.max_test_budget_per_concept_cents': 'cents',
  'ads.min_daily_budget_per_adset_cents': 'cents',
  'ads.changes_per_adset_per_day': 'count',
  'ai.cost_per_product_cap_micros': 'micros',
  'ai.daily_cap_cents': 'cents',
  'ai.video_max_cents': 'cents',
  'ai.site.image_max_cents': 'cents',
  'ai.site.daily_cap_cents': 'cents',
  'ai.site.per_product_cap_cents': 'cents',
  'agents.concurrency': 'count',
} as const;
export type LimitKey = keyof typeof LIMIT_CATALOG;
export const isLimitKey = (key: string): key is LimitKey => Object.hasOwn(LIMIT_CATALOG, key);

export const typeOfValue = (value: FactValue): FactType | 'null' =>
  value === null ? 'null' : (typeof value as FactType);
