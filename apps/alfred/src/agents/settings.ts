/**
 * Os parâmetros de execução de cada agente (IMPLEMENTATION.md §8.2): modelo, turnos, teto em dólares e prazo. São
 * configuração, não código: o valor abaixo é o inicial, e cada um pode ser trocado por variável de ambiente
 * (`AGENT_MODEL_A1`, `AGENT_MAX_TURNS_A1`, `AGENT_BUDGET_USD_A1`, `AGENT_TIMEOUT_SECONDS_A1`, `AGENT_MAX_FETCHES_A1`).
 * Dinheiro é inteiro em micro-dólares (INV-010): "0.40" vira 400000 sem passar por ponto flutuante.
 */
import type { OutputAgentId } from '@homefy/contracts/agents';

export const OUTPUT_AGENT_IDS: readonly OutputAgentId[] = [
  'A1',
  'A2',
  'A3',
  'A4',
  'A5',
  'A6',
  'A7',
  'A8',
  'A9',
  'A10',
  'A11',
];
/** Os agentes do lançamento de uma página (PLB-SALES-001): a soma dos tetos deles é o pior caso comparado ao teto do playbook. */
export const SALES_AGENT_IDS: readonly OutputAgentId[] = ['A1', 'A2', 'A3', 'A4', 'A5'];

/**
 * `AGENT_OVERLAY` (M11; ADR-049 §4): `on` aplica a camada de revisões aprovadas sobre o prompt; `off` volta só aos arquivos do repositório.
 * Fica aqui, com os outros parâmetros dos agentes, para a configuração não carregar o carregador (`overlay.ts`).
 */
export const AGENT_OVERLAY_MODES = ['on', 'off'] as const;
export type AgentOverlayMode = (typeof AGENT_OVERLAY_MODES)[number];

export const MODEL_ALIASES = ['haiku', 'sonnet', 'opus'] as const;
export type ModelAlias = (typeof MODEL_ALIASES)[number];

export interface AgentSettings {
  model: ModelAlias;
  maxTurns: number;
  /** Teto da tarefa, em micro-dólares. Estourar leva a execução a BLOCKED, sem nova tentativa (§7.4). */
  maxBudgetMicros: number;
  timeoutMs: number;
  /** Páginas de fora que a tarefa pode ler com `fetch_page`. */
  maxFetches: number;
  /** Imagens que o dono anexou e que a tarefa pode olhar com `view_owner_attachment` (ADR-068). Zero: o agente não tem a ferramenta. */
  maxAttachmentViews: number;
}

export const DEFAULT_AGENT_SETTINGS: Readonly<Record<OutputAgentId, AgentSettings>> = {
  A1: {
    model: 'sonnet',
    maxTurns: 12,
    maxBudgetMicros: 400_000,
    timeoutMs: 180_000,
    maxFetches: 4,
    maxAttachmentViews: 3,
  },
  A2: {
    model: 'sonnet',
    maxTurns: 25,
    maxBudgetMicros: 800_000,
    timeoutMs: 480_000,
    maxFetches: 12,
    maxAttachmentViews: 0,
  },
  A3: {
    model: 'opus',
    maxTurns: 8,
    maxBudgetMicros: 600_000,
    timeoutMs: 240_000,
    maxFetches: 0,
    maxAttachmentViews: 0,
  },
  A4: {
    model: 'sonnet',
    maxTurns: 10,
    maxBudgetMicros: 400_000,
    timeoutMs: 240_000,
    maxFetches: 0,
    maxAttachmentViews: 0,
  },
  A5: {
    model: 'opus',
    maxTurns: 10,
    maxBudgetMicros: 500_000,
    timeoutMs: 240_000,
    maxFetches: 0,
    maxAttachmentViews: 0,
  },
  // O Diretor de Criativos (M5; ficha: model sonnet, até 30 turnos): lê fatos, copy e histórico e escreve o brief da rodada inteira.
  A6: {
    model: 'sonnet',
    maxTurns: 20,
    maxBudgetMicros: 800_000,
    timeoutMs: 300_000,
    maxFetches: 0,
    maxAttachmentViews: 0,
  },
  // O Estrategista de Anúncios (M6): lê o envelope e os criativos e escreve o plano de teste, sempre PAUSADO.
  A7: {
    model: 'opus',
    maxTurns: 12,
    maxBudgetMicros: 600_000,
    timeoutMs: 240_000,
    maxFetches: 0,
    maxAttachmentViews: 0,
  },
  // O Analista de Insights (M7; ficha: sonnet, até 20 turnos, US$ 0,60): explica a semana que o motor da margem calculou. Não lê a web.
  A8: {
    model: 'sonnet',
    maxTurns: 20,
    maxBudgetMicros: 600_000,
    timeoutMs: 300_000,
    maxFetches: 0,
    maxAttachmentViews: 0,
  },
  // O Redator de Retenção (M7; ficha: sonnet, até 25 turnos): escreve UM fluxo de e-mail por tarefa a partir da forma do fluxo, das ofertas ativas e da política. Não lê a web.
  A9: {
    model: 'sonnet',
    maxTurns: 12,
    maxBudgetMicros: 500_000,
    timeoutMs: 300_000,
    maxFetches: 0,
    maxAttachmentViews: 0,
  },
  // O Instrutor (M11; ficha: sonnet, até 12 turnos): lê a queixa, as duas versões e os arquivos do agente e propõe UMA revisão de texto. Não lê a web.
  A10: {
    model: 'sonnet',
    maxTurns: 12,
    maxBudgetMicros: 400_000,
    timeoutMs: 240_000,
    maxFetches: 0,
    maxAttachmentViews: 4,
  },
  // O Research (M14; ADR-057; ficha: opus, até 40 turnos): UMA tarefa por lote de descoberta, sobre o lote inteiro. Teto duro por tarefa (INV-011):
  // US$ 3,00, 15 minutos, 20 buscas no Winning Hunter e 20 páginas; estourou, a tarefa falha e o lote segue sem a triagem dele.
  A11: {
    model: 'opus',
    maxTurns: 40,
    maxBudgetMicros: 3_000_000,
    timeoutMs: 900_000,
    maxFetches: 20,
    maxAttachmentViews: 3,
  },
};

/**
 * Os agentes criados pela tela Agentes (T-1109; ADR-049 §7): os mesmos parâmetros para todos, trocáveis por `AGENT_MODEL_CUSTOM`,
 * `AGENT_MAX_TURNS_CUSTOM`, `AGENT_BUDGET_USD_CUSTOM` e `AGENT_TIMEOUT_SECONDS_CUSTOM`. Sem web (`maxFetches` 0). O texto deles não muda nada disto.
 */
export const DEFAULT_CUSTOM_AGENT_SETTINGS: Readonly<AgentSettings> = {
  model: 'sonnet',
  maxTurns: 8,
  maxBudgetMicros: 250_000,
  timeoutMs: 180_000,
  maxFetches: 0,
  maxAttachmentViews: 0,
};

/** "0.40" → 400000; `null` se não for um valor em dólares com até 6 casas. */
export function dollarsToMicros(text: string): number | null {
  const m = /^(\d{1,4})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 1_000_000 + Number((m[2] ?? '').padEnd(6, '0'));
}

/** A soma dos tetos por tarefa de A1 a A5: o pior caso de um lançamento (comparado ao teto do playbook). */
export const sumBudgetMicros = (settings: Readonly<Record<OutputAgentId, AgentSettings>>): number =>
  SALES_AGENT_IDS.reduce((sum, id) => sum + settings[id].maxBudgetMicros, 0);
