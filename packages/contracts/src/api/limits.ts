/**
 * Os tetos que o dono define (`PUT /api/limits/:key`, IMPLEMENTATION.md §11.2). A tabela `limits` sai vazia das migrações e nenhum
 * teto nasce com valor inventado (INV-011, P-08): sem teto, a ação que gasta não acontece. Esta é a lista FECHADA das chaves que o
 * Alfred já sabe usar; uma chave fora dela é recusada (400), porque um limite que ninguém lê dá a falsa sensação de proteção.
 * Cada marco acrescenta as suas (os tetos de anúncios entram com o M6).
 */
import { z } from 'zod';
import { IsoDateTime } from '../primitives';

export interface LimitDefinition {
  /** O nome que o dono lê no Jarvis. */
  label: string;
  /** Em que se mede (`minutos por dia`). */
  unit: string;
  /** Limites do valor aceito (inclusive). Zero é aceito: é o jeito de desligar o que gasta. */
  min: number;
  max: number;
  /** `true`: só inteiros (minutos, centavos, contagens). */
  integer: boolean;
}

export const LIMIT_DEFINITIONS = {
  /** M4 (ADR-040, G-88): sem este teto não há conversa de voz; com o dia gasto, não há mais conversa até amanhã. */
  'voice.daily_minutes_cap': {
    label: 'Teto diário de voz',
    unit: 'minutos por dia',
    min: 0,
    max: 600,
    integer: true,
  },
  /**
   * M5 (ADR-041, ponto 3; G-115): os três tetos de IA e vídeo. Definir os três é o ato de autorizar o gasto com vídeo; sem qualquer
   * um deles nenhum vídeo é gerado (`when_undefined: deny`, INV-011). Zero é aceito: desliga a geração.
   */
  'ai.video_max_cents': {
    label: 'Teto por vídeo',
    unit: 'centavos de dólar por vídeo',
    min: 0,
    max: 10_000,
    integer: true,
  },
  'ai.daily_cap_cents': {
    label: 'Teto diário de IA e vídeo',
    unit: 'centavos de dólar por dia',
    min: 0,
    max: 1_000_000,
    integer: true,
  },
  'ai.cost_per_product_cap_micros': {
    label: 'Teto de IA e vídeo por produto',
    unit: 'micro-dólares por produto',
    min: 0,
    max: 10_000_000_000,
    integer: true,
  },
  /**
   * M5b (ADR-046 ponto 3; G-163): os tetos de mídia da PÁGINA, separados dos de anúncio (pedido do dono, 20/10). Só APERTAM o teto geral
   * (`ai.daily_cap_cents` e o por produto): nenhum passa dele. Sem valor, nenhuma imagem é gerada (`when_undefined: deny`, INV-011).
   */
  'ai.site.image_max_cents': {
    label: 'Teto por imagem da página',
    unit: 'centavos de dólar por imagem',
    min: 0,
    max: 100_000,
    integer: true,
  },
  'ai.site.daily_cap_cents': {
    label: 'Teto diário de mídia da página',
    unit: 'centavos de dólar por dia',
    min: 0,
    max: 10_000_000,
    integer: true,
  },
  'ai.site.per_product_cap_cents': {
    label: 'Teto de mídia da página por produto',
    unit: 'centavos de dólar por produto',
    min: 0,
    max: 1_000_000,
    integer: true,
  },
  /**
   * M6 (ADR-047; D-18): os tetos e os limiares dos anúncios em modo sombra. NENHUM tem valor inicial: o dono não fixou número de corte nem de
   * escala (D-18), e os números saem dos 14 dias de sombra. Regra cujo parâmetro falta fica inativa e o relatório diz qual (INV-011); teto
   * indefinido nega a ação que gasta (`when_undefined: deny`).
   */
  /**
   * M12 (ADR-054 ponto 6; ADR-047): o portão dos 14 dias de modo sombra. `0` (padrão: a chave nem existe) = ainda em sombra: `ads.create_paused`
   * e a descrição em rascunho continuam pedindo o seu cartão. `1` = você declarou o portão passado: as duas ações passam a "avisa e desfaz"
   * (POL-ADS-001 e POL-PAGE-002, condição `gate.ads_shadow_passed`). Só você o define, com a passkey; nenhum job o liga sozinho.
   */
  'ads.shadow_gate_passed': {
    label: 'Portão dos 14 dias de sombra (anúncios)',
    unit: '0 = em sombra, 1 = passou',
    min: 0,
    max: 1,
    integer: true,
  },
  'ads.daily_spend_cap_cents': {
    label: 'Teto diário de anúncios da conta',
    unit: 'centavos de dólar por dia',
    min: 0,
    max: 10_000_000,
    integer: true,
  },
  'ads.max_test_budget_per_concept_cents': {
    label: 'Teto de teste por conceito',
    unit: 'centavos de dólar por conceito',
    min: 0,
    max: 1_000_000,
    integer: true,
  },
  'ads.min_daily_budget_per_adset_cents': {
    label: 'Piso diário por conjunto',
    unit: 'centavos de dólar por dia',
    min: 0,
    max: 100_000,
    integer: true,
  },
  'ads.test_window_days': {
    label: 'Janela de teste',
    unit: 'dias',
    min: 1,
    max: 30,
    integer: true,
  },
  /**
   * M12 (ADR-055 §5; T-1210): os parâmetros da regra teste→escala, definidos por você com a passkey. SEM os três (a janela, a verba e o par do
   * corte) nenhum veredicto sai e, no primeiro produto com dados reais, você recebe o cartão "Defina o corte do teste" com os números medidos
   * (INV-011). `ads.test_cutoff` é o par `metric`+`value`: o objeto da ADR mora em duas chaves porque `limits` guarda um número por chave (G-192).
   */
  'ads.test_daily_budget_cents': {
    label: 'Verba diária do teste',
    unit: 'centavos de dólar por dia',
    min: 0,
    max: 1_000_000,
    integer: true,
  },
  'ads.test_cutoff_metric': {
    label: 'Corte do teste: métrica',
    unit: '0 = CPA, 1 = ROAS',
    min: 0,
    max: 1,
    integer: true,
  },
  'ads.test_cutoff_value': {
    label: 'Corte do teste: valor',
    unit: 'centavos (se CPA) ou razão em milésimos (se ROAS: 2000 = 2,0×)',
    min: 1,
    max: 10_000_000,
    integer: true,
  },
  'ads.test_budget_breakeven_multiple': {
    label: 'Verba de teste em múltiplos do CPA de equilíbrio',
    unit: 'vezes o CPA de equilíbrio',
    min: 1,
    max: 20,
    integer: true,
  },
  'ads.target_cpa_ratio_bps': {
    label: 'CPA alvo sobre o de equilíbrio',
    unit: 'pontos-base (7000 = 70%)',
    min: 1000,
    max: 10_000,
    integer: true,
  },
  'ads.economics.payment_fee_bps': {
    label: 'Taxa do meio de pagamento',
    unit: 'pontos-base do preço (290 = 2,9%)',
    min: 0,
    max: 2000,
    integer: true,
  },
  'ads.economics.payment_fee_fixed_cents': {
    label: 'Taxa fixa por pedido',
    unit: 'centavos de dólar por pedido',
    min: 0,
    max: 500,
    integer: true,
  },
  'ads.economics.returns_allowance_bps': {
    label: 'Reembolsos esperados',
    unit: 'pontos-base do preço',
    min: 0,
    max: 5000,
    integer: true,
  },
  'ads.economics.taxes_bps': {
    label: 'Impostos sobre a venda',
    unit: 'pontos-base do preço',
    min: 0,
    max: 5000,
    integer: true,
  },
  'ads.rule.kill_no_purchase_bps': {
    label: 'Matar: gasto sem compra',
    unit: 'pontos-base do CPA de equilíbrio (20000 = 2×)',
    min: 5000,
    max: 100_000,
    integer: true,
  },
  'ads.rule.kill_cpa_over_bps': {
    label: 'Matar: CPA acima do equilíbrio',
    unit: 'pontos-base do CPA de equilíbrio (15000 = 1,5×)',
    min: 10_000,
    max: 50_000,
    integer: true,
  },
  'ads.rule.kill_cpa_min_spend_bps': {
    label: 'Matar por CPA: gasto mínimo antes de julgar',
    unit: 'pontos-base do CPA de equilíbrio (30000 = 3×)',
    min: 10_000,
    max: 100_000,
    integer: true,
  },
  'ads.rule.scale_candidate_cpa_bps': {
    label: 'Candidato a escalar: CPA no máximo',
    unit: 'pontos-base do CPA de equilíbrio (8000 = 0,8×)',
    min: 1000,
    max: 10_000,
    integer: true,
  },
  'ads.rule.scale_candidate_min_purchases': {
    label: 'Candidato a escalar: compras mínimas',
    unit: 'compras',
    min: 1,
    max: 100,
    integer: true,
  },
  'ads.rule.scale_candidate_min_days': {
    label: 'Candidato a escalar: dias mínimos',
    unit: 'dias',
    min: 1,
    max: 30,
    integer: true,
  },
  'ads.rule.scale_step_bps': {
    label: 'Passo de escala',
    unit: 'pontos-base do orçamento (2000 = +20%)',
    min: 100,
    max: 5000,
    integer: true,
  },
  'ads.rule.scale_min_hours_between_steps': {
    label: 'Espera entre passos de escala',
    unit: 'horas',
    min: 1,
    max: 336,
    integer: true,
  },
  'ads.rule.fatigue_ctr_drop_bps': {
    label: 'Fadiga: queda do CTR desde o pico',
    unit: 'pontos-base (3000 = 30%)',
    min: 500,
    max: 9000,
    integer: true,
  },
  'ads.rule.fatigue_min_impressions': {
    label: 'Fadiga: impressões mínimas para julgar',
    unit: 'impressões',
    min: 100,
    max: 10_000_000,
    integer: true,
  },
  'ads.rule.tracking_divergence_max_bps': {
    label: 'Divergência máxima Shopify × Meta',
    unit: 'pontos-base das compras (2500 = 25%)',
    min: 100,
    max: 10_000,
    integer: true,
  },
  /**
   * A taxa do euro (ADR-047 ponto 5): o dono orça em euros (D-18) e o Alfred guarda centavos de dólar. Conta fora do dólar só é ingerida
   * depois de ele registrar a taxa, uma vez, com a passkey. Dólares por euro, em milésimos (1,085 = 1085).
   */
  'ads.fx.eur_usd_milli': {
    label: 'Taxa do euro',
    unit: 'milésimos de dólar por euro (1085 = US$ 1,085)',
    min: 100,
    max: 10_000,
    integer: true,
  },
  /**
   * M12 (ADR-055 §6; T-1211): quantas aprovações SEM ajuste liberam, mais tarde, uma resposta pré-venda de um mesmo tipo. Vazio (a chave nem existe)
   * = nada é automático: toda resposta espera a sua aprovação. Fica em `limits` (tabela do dono, passkey), NÃO em `knowledge/ops/limits.yaml`, que
   * os agentes A0/A7/A8 citam (G-93): mexer no arquivo mudaria os prompts deles. Lê-lo fica para quando a resposta automática existir.
   */
  'retention.auto_reply_after_approved': {
    label: 'Resposta pré-venda automática depois de',
    unit: 'aprovações sem ajuste (vazio = nunca)',
    min: 1,
    max: 100,
    integer: true,
  },
  /**
   * M13 (ADR-056 ponto 3; G-194): por quanto tempo vale o cookie do login Google do domínio do Jarvis. Sem valor, vale o padrão de configuração
   * (`ACCESS_GATE_SESSION_MINUTES`, 480). O limite de cima é curto de propósito: o portão é a primeira de duas camadas.
   */
  'access.gate_session_minutes': {
    label: 'Validade do login Google (domínio)',
    unit: 'minutos',
    min: 15,
    max: 1440,
    integer: true,
  },
} as const satisfies Record<string, LimitDefinition>;

export type LimitKey = keyof typeof LIMIT_DEFINITIONS;
export const LIMIT_KEYS = Object.keys(LIMIT_DEFINITIONS) as LimitKey[];
export const isLimitKey = (key: string): key is LimitKey => Object.hasOwn(LIMIT_DEFINITIONS, key);

/** O motivo é opcional; quando vem, entra no Ledger (`limit.changed`). */
export const LimitSetRequest = z.strictObject({
  value: z.number(),
  reason: z.string().trim().min(1).max(500).optional(),
});
export type LimitSetRequest = z.infer<typeof LimitSetRequest>;

export const LimitSetResponse = z.strictObject({
  key: z.string(),
  value: z.number(),
  /** O valor de antes; `null` se este teto nunca tinha sido definido. */
  previous: z.number().nullable(),
  /** `false`: o valor pedido já era o atual, e nada foi gravado. */
  changed: z.boolean(),
  updatedAt: IsoDateTime,
});
export type LimitSetResponse = z.infer<typeof LimitSetResponse>;

/** Um teto na tela dos tetos (`GET /api/limits`): a definição, o valor que o dono pôs e a referência do pacote. */
export const LimitView = z.strictObject({
  key: z.string(),
  label: z.string(),
  unit: z.string(),
  min: z.number(),
  max: z.number(),
  integer: z.boolean(),
  /** O valor definido pelo dono; `null` = nunca definido (e, para o que gasta, nada acontece, INV-011). */
  value: z.number().nullable(),
  updatedAt: IsoDateTime.nullable(),
  /**
   * O número que o pacote de planejamento sugeria (`knowledge/ops/limits.yaml`), na MESMA unidade do teto. É só uma referência a
   * confirmar (G-115): a tela o mostra como dica, nunca como valor preenchido, e o Alfred nunca o usa no lugar do valor do dono.
   */
  reference: z.number().nullable(),
});
export type LimitView = z.infer<typeof LimitView>;

export const LimitsResponse = z.strictObject({ items: z.array(LimitView) });
export type LimitsResponse = z.infer<typeof LimitsResponse>;
