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
  /** O produto já tem endereço (GID) na Shopify? Criar o rascunho só vale enquanto não tem (ADR-059, POL-DRAFT-001). */
  'product.in_store': 'boolean',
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
  // Anúncios (M6; ADR-047): o plano de teste e o estado da entidade-alvo
  /** O plano do A7 existe, é deste produto, não é `needs_input` e continua valendo contra o E2 e os criativos de AGORA (POL-ADS-001). */
  'plan.ok': 'boolean',
  /** A soma dos orçamentos diários dos conjuntos do plano, em centavos de USD. */
  'plan.daily_budget_cents': 'number',
  /** O maior orçamento de teste de um conceito: o diário do maior conjunto vezes a janela do teste (`ads.test_window_days`), em centavos. */
  'plan.max_adset_test_budget_cents': 'number',
  /** A entidade existe, está pausada (o que `ads.activate` supõe). */
  'entity.is_paused': 'boolean',
  /** A entidade existe e está ativa (o que `ads.pause` e `ads.budget_change` supõem). */
  'entity.is_active': 'boolean',
  /** O orçamento diário que a proposta diz ser o de agora é o que o Alfred tem para a entidade. */
  'entity.budget_matches': 'boolean',
  // Pesquisa (M5a)
  /** A lista de concorrentes que o dono vai ver existe, é deste produto e tem concorrentes (POL-COMPETITORS-001, D-20). */
  'research.candidates_ready': 'boolean',
  /** A lista cabe nos limites da escolha automática (T-1209; ADR-055 §1): até `research.max_competitors`, todos anunciando há `research.min_ad_days`+. Fora deles, o dono decide. */
  'research.competitors_within_limits': 'boolean',
  // Aprendizado (M11; ADR-049 §3)
  /** A revisão do cartão "Aprender isto?" existe, é do agente da proposta e ninguém a decidiu ainda (POL-LEARN-001). */
  'revision.pending': 'boolean',
  /** Gravados quando a regressão anula a aprovação (T-1107): o caso que voltaria a falhar e se é o da própria revisão. */
  'regression.case_id': 'string',
  'regression.own': 'boolean',
  // Portões (M12; ADR-054 ponto 6)
  /** O dono declarou passado o portão dos 14 dias de sombra (`limits.ads.shadow_gate_passed = 1`, ADR-047). Antes dele, nenhuma ação de anúncio é automática. */
  'gate.ads_shadow_passed': 'boolean',
  // Resultados terminais do fluxo (M12; ADR-054 ponto 6)
  /** A execução que o cartão do resultado cita ainda está parada (BLOCKED) neste resultado: há o que resolver (POL-OUTCOME-001). */
  'outcome.open': 'boolean',
  // Regra teste→escala (M12; ADR-055 §5; T-1210)
  /** Falta ao menos um dos quatro parâmetros do corte do teste: o cartão "Defina o corte" ainda vale (POL-TESTCUTOFF-001). */
  'test_cutoff.pending': 'boolean',
  // Resposta pré-venda (M12; ADR-055 §6; T-1211)
  /** O rascunho de resposta existe e ainda não foi enviado: o cartão de aprovação ainda vale (POL-RETENTION-REPLY-001). */
  'retention_reply.pending': 'boolean',
  // T-730 (ADR-071; POL-KLAVIYO-001): o rascunho do A9 existe e ainda não foi criado no Klaviyo.
  'retention_klaviyo.pending': 'boolean',
  // Comentário → direct (M15; ADR-073; POL-SOCIAL-001)
  /** O comentário existe e ainda não recebeu a resposta privada (a Meta só aceita uma). */
  'social_reply.pending': 'boolean',
  /** O comentário ainda está no prazo (`reply_window_hours` de `social.yaml`, abaixo dos 7 dias da Meta). */
  'social_reply.within_window': 'boolean',
  /** O produto da proposta ainda é o do post (ou do anúncio) e está ATIVO na loja, com `handle`: nunca o link de um rascunho. */
  'social_reply.product_live': 'boolean',
  /** As respostas das últimas 24 h estão abaixo do teto de `social.yaml` (`max_replies_per_day`). */
  'social_reply.under_daily_cap': 'boolean',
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
