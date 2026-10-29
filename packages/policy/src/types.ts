/** Tipos do motor de políticas (IMPLEMENTATION.md §9). Sem I/O: quem busca os fatos é um adaptador. */

export type FactValue = string | number | boolean | null;

export const OPERATORS = ['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'in'] as const;
export type Operator = (typeof OPERATORS)[number];

/** Um limite citado numa condição: o valor vem da tabela `limits` (nunca fixo no código, nem na regra). */
export interface LimitRef {
  limit: string;
}

export interface Condition {
  /** Caminho do fato (`product.margin_ok`); precisa existir no catálogo de fatos. */
  fact: string;
  op: Operator;
  value: FactValue | FactValue[] | LimitRef;
}

export interface ApprovalTerms {
  /** Prazo para o dono decidir; passado o prazo, a proposta expira e nada acontece (INV-011). */
  expiresInMs: number;
  maxDefers: number;
  push: 'whatsapp' | 'jarvis';
}

export interface PolicyRule {
  id: string;
  version: string;
  /** Tipo de ação, com `*` como curinga de um ou mais segmentos (`ads.*`). */
  action: string;
  /** Nível de autonomia a partir do qual a ação pode ser liberada sem aprovação. */
  minLevelForAuto: number;
  allowIf: Condition[];
  approval: ApprovalTerms;
  /**
   * Liberada sozinha (ALLOW), a ação AVISA o dono (M12; ADR-054 ponto 6: "automático com aviso", "avisa e desfaz"). O aviso é do planejador
   * dos canais, que lê esta marca pela regra que decidiu; a decisão em si não muda. Ausente = não avisa.
   */
  autoNotice?: boolean;
}

/** Proibição absoluta: nega sem exceção, antes de olhar limites ou níveis. */
export interface DenyRule {
  id: string;
  action: string;
  reason: string;
}

/** Um teto da tabela `limits` aplicado a certas ações. Estourou: nega e emite `limit.breached`. */
export interface LimitRule {
  id: string;
  /** Chave em `limits` (`ads.daily_spend_cap_cents`). */
  key: string;
  appliesTo: string[];
  /** Fato observado que não pode passar do teto. */
  observed: string;
  /**
   * O que fazer se o dono ainda não definiu o teto: `deny` para o que gasta (sem teto, ação que gasta é negada, P-08) e
   * `ignore` para o que não gasta.
   */
  whenUndefined: 'deny' | 'ignore';
}

export interface PolicyConfig {
  /** Identifica o conjunto de regras que decidiu (hash do conteúdo), gravado em `policy_decisions.policy_version`. */
  version: string;
  rules: PolicyRule[];
  denyRules: DenyRule[];
  limits: LimitRule[];
  /** Ações que escalam gasto ou exposição: o nível 1 do kill switch as nega. */
  escalationActions: string[];
}

export interface PolicyProposal {
  actionType: string;
  risk: 'low' | 'medium' | 'high';
  moneyAtRiskCents: number;
}

/** O retrato dos fatos no instante da decisão. Quem o monta é o adaptador (consulta o banco). */
export interface FactSnapshot {
  killswitch: { level: 0 | 1 | 2 | 3 };
  /** Nível de autonomia por tipo de ação; ausente = 0 (padrão seguro). */
  autonomy: Readonly<Record<string, number | undefined>>;
  /** Valores de `limits`; ausente = o dono ainda não definiu. */
  limits: Readonly<Record<string, number | undefined>>;
  /** Fatos por caminho. Ausente = sem dado, e a condição que depende dele não vale. */
  facts: Readonly<Record<string, FactValue | undefined>>;
}

export interface FailedCondition {
  fact: string;
  op: Operator;
  expected: FactValue | FactValue[] | undefined;
  observed: FactValue | undefined;
}

export type DecisionKind = 'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY';

export interface Decision {
  decision: DecisionKind;
  ruleIds: string[];
  /** Em português, para o dono e para o Jarvis. */
  reason: string;
  /** Os números exatos que decidiram (vão para `policy_decisions.facts`). */
  facts: Record<string, FactValue>;
  failed?: FailedCondition[];
  /** A chave de `limits` que estourou (a Alfred emite `limit.breached`). */
  limitBreached?: string;
  /** Prazo e adiamentos da regra casada, para criar o cartão de aprovação. */
  approval?: ApprovalTerms;
}
