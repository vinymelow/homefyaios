/**
 * `resolveNext`: a função PURA do orquestrador (IMPLEMENTATION.md §7.3, "(definição, último resultado) → próximo passo").
 * Não toca banco, fila, relógio nem sorteio: recebe o playbook, o histórico de passos da execução e o custo já gasto, e
 * devolve UMA decisão. É aqui que moram as regras de §7.4 (retentativas, esperas, tetos), e por isso cada ramo tem teste.
 *
 * Decisões:
 *  - `wait`      há um passo em andamento (na fila, rodando ou esperando o dono): nada a fazer agora;
 *  - `start`     criar o passo `step` (tentativa `attempt`), com espera opcional e as pistas da retentativa;
 *  - `finish`    ir para um passo terminal (parada segura: vetos, falhas, teto de custo);
 *  - `complete`  o último passo que trabalha terminou: a execução está pronta.
 *
 * O padrão seguro é parar (INV-011): na dúvida, `finish` no terminal de BLOCKED, nunca andar.
 */
import { InvariantError } from '@homefy/core';
import type { Branch } from '@homefy/contracts/playbook';
import {
  blockingTerminal,
  nextInOrder,
  type AgentPlaybookStep,
  type LoadedPlaybook,
  type TerminalPlaybookStep,
  type WorkPlaybookStep,
} from './playbook-loader';

export type StepStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'waiting';
export type Verdict = 'PASS' | 'REWORK' | 'BLOCK';

/**
 * Por que um passo falhou. Os três primeiros vêm do runtime de agentes; os quatro seguintes, do ciclo de vida da proposta; o
 * último, de um motor determinístico (M5), que diz o que não conseguiu fazer.
 */
export type Failure =
  | 'invalid_output'
  | 'budget_exceeded'
  | 'error'
  | 'denied'
  | 'rejected'
  | 'expired'
  | 'proposal_failed'
  | 'engine_failed';

/** O que fica gravado em `workflow_steps.outcome`. */
export interface StepOutcome {
  /** O veredicto do Auditor (A5). */
  verdict?: Verdict;
  /**
   * O desfecho pelo qual o playbook ramifica: o veredicto do A5, a decisão do A1 (`TEST`, `REJECT`...) ou o status do A3
   * (`OK`, `THIN_FACTS`). É o campo que `AGENT_OUTPUTS[agente].label` extrai da saída.
   */
  label?: string;
  failure?: Failure;
  message?: string;
  proposalId?: string;
  /**
   * ADR-059: a proposta `shopify.create_draft_product` que este passo cumpriu ANTES da proposta da página (`proposalId` passa a
   * ser a da página). Só existe quando o produto não estava na loja.
   */
  draftProposalId?: string;
}

export interface StepRecord {
  id: string;
  key: string;
  attempt: number;
  /** Ordem de criação na execução (`UNIQUE (run_id, seq)`). */
  seq: number;
  status: StepStatus;
  outcome: StepOutcome | null;
}

/** Por que uma execução parou em BLOCKED (`workflow_runs.block_reason`). */
export type BlockReason =
  | 'cost_cap'
  | 'budget_exceeded'
  | 'invalid_output'
  | 'error'
  | 'audit_block'
  | 'rework_limit'
  | 'decision_reject'
  | 'decision_ask_owner'
  | 'decision_needs_data'
  | 'decision_kit_only'
  | 'thin_facts'
  | 'missing_verdict'
  | 'needs_unmet'
  | 'proposal_denied'
  | 'proposal_rejected'
  | 'proposal_expired'
  | 'proposal_failed'
  | 'engine_failed';

export type WorkStep = WorkPlaybookStep;

export type Decision =
  | { kind: 'wait' }
  | {
      kind: 'start';
      step: WorkStep;
      attempt: number;
      /** Espera antes de a tarefa começar, em segundos (só nas retentativas de erro transitório). */
      delaySeconds: number;
      /** Mensagem de validação da tentativa anterior (saída inválida): vai anexada ao prompt. */
      retryNote: string | null;
      /** Quando o Auditor mandou refazer: o passo do Auditor cujo veredicto o redator precisa ler. */
      reworkOf: string | null;
    }
  | { kind: 'finish'; terminal: TerminalPlaybookStep; reason: BlockReason | null; detail: string }
  | { kind: 'complete'; after: WorkStep };

export interface ResolveOptions {
  /** Passos com `seq` até aqui são histórico antigo (o dono mandou repetir): não contam como retentativa nem como volta. */
  floorSeq: number;
  /** Custo de IA já gasto na execução, em micro-dólares. */
  costMicros: number;
}

/** Esperas antes de cada retentativa de erro transitório (§7.4): 30 s, 2 min e 8 min. */
export const RETRY_DELAYS_SECONDS: readonly number[] = [30, 120, 480];
/** Saída inválida: uma nova tentativa, com a mensagem de validação anexada. */
export const INVALID_OUTPUT_RETRIES = 1;

const BLOCK_TEXT: Record<BlockReason, string> = {
  cost_cap: 'O teto de custo de IA desta execução foi atingido.',
  budget_exceeded: 'Um agente estourou o orçamento da tarefa.',
  invalid_output: 'Um agente devolveu saída inválida mesmo depois da nova tentativa.',
  error: 'Um agente falhou mesmo depois das retentativas.',
  audit_block: 'O Auditor vetou o conteúdo (BLOCK).',
  rework_limit: 'O Auditor pediu reescrita mais vezes do que o fluxo permite.',
  decision_reject: 'O Analista de Produto recomenda REJEITAR este produto.',
  decision_ask_owner: 'O Analista de Produto precisa da sua decisão antes de seguir.',
  decision_needs_data:
    'Falta um dado que só você dá (o custo unitário, por exemplo) para o Analista decidir.',
  decision_kit_only:
    'O Analista de Produto indica vender só em kit (o preço realista fica abaixo de US$ 15).',
  thin_facts: 'Faltam fatos verificados para escrever a página sem inventar.',
  missing_verdict: 'O agente terminou sem um resultado que diga qual é o próximo passo.',
  needs_unmet: 'Faltam as entradas que o passo precisa.',
  proposal_denied: 'A política negou a proposta.',
  proposal_rejected: 'Você rejeitou a proposta.',
  proposal_expired:
    'O prazo da proposta venceu antes de ela ser decidida ou executada: nada foi feito.',
  proposal_failed: 'A execução da proposta falhou.',
  engine_failed: 'Um passo automático do fluxo não conseguiu terminar.',
};

/** O texto para o dono (português do Brasil): o motivo e, se houver, o detalhe. */
export const describeBlock = (reason: BlockReason, detail: string): string =>
  detail ? `${BLOCK_TEXT[reason]} ${detail}` : BLOCK_TEXT[reason];

/** Por que a execução parou quando o ramo de um desfecho vai para o terminal. */
const LABEL_BLOCK_REASON: Readonly<Record<string, BlockReason>> = {
  BLOCK: 'audit_block',
  REWORK: 'rework_limit',
  REJECT: 'decision_reject',
  ASK_OWNER: 'decision_ask_owner',
  NEEDS_DATA: 'decision_needs_data',
  KIT_ONLY: 'decision_kit_only',
  THIN_FACTS: 'thin_facts',
};

const PROPOSAL_REASON: Partial<Record<Failure, BlockReason>> = {
  denied: 'proposal_denied',
  rejected: 'proposal_rejected',
  expired: 'proposal_expired',
  proposal_failed: 'proposal_failed',
};

/** Falha sem tipo registrado conta como erro transitório (e, por isso, também gasta as retentativas). */
const failureOf = (record: StepRecord): Failure => record.outcome?.failure ?? 'error';

const stepAt = (pb: LoadedPlaybook, key: string) => pb.definition.steps[pb.index.get(key) ?? -1];

const nextAttempt = (history: readonly StepRecord[], key: string): number =>
  history.reduce((max, r) => (r.key === key ? Math.max(max, r.attempt) : max), 0) + 1;

/** Para a execução no terminal de BLOCKED, com o motivo. */
export function planStop(
  pb: LoadedPlaybook,
  reason: BlockReason,
  detail = '',
): Extract<Decision, { kind: 'finish' }> {
  const terminal = blockingTerminal(pb.definition);
  if (!terminal)
    throw new InvariantError(`o playbook ${pb.definition.id} não tem terminal de BLOCKED`);
  return { kind: 'finish', terminal, reason, detail };
}

/**
 * Cria o passo, depois de conferir o teto de custo e as entradas (padrão seguro: na dúvida, para). Também é o que "repetir
 * o passo" usa: a tentativa seguinte do mesmo passo, com o teto de custo valendo de novo.
 */
export function planStart(
  pb: LoadedPlaybook,
  history: readonly StepRecord[],
  target: WorkStep,
  options: ResolveOptions,
  extra: { delaySeconds?: number; retryNote?: string | null; reworkOf?: string | null } = {},
): Decision {
  if (options.costMicros >= pb.maxCostMicros) {
    return planStop(
      pb,
      'cost_cap',
      `Gasto: ${options.costMicros} de ${pb.maxCostMicros} micro-dólares.`,
    );
  }
  for (const need of target.needs) {
    if (!history.some((r) => r.key === need && r.status === 'succeeded')) {
      return planStop(pb, 'needs_unmet', `O passo "${target.key}" precisa de "${need}".`);
    }
  }
  return {
    kind: 'start',
    step: target,
    attempt: nextAttempt(history, target.key),
    delaySeconds: extra.delaySeconds ?? 0,
    retryNote: extra.retryNote ?? null,
    reworkOf: extra.reworkOf ?? null,
  };
}

export function resolveNext(
  pb: LoadedPlaybook,
  history: readonly StepRecord[],
  options: ResolveOptions,
): Decision {
  const { floorSeq } = options;
  const def = pb.definition;
  const stop = (reason: BlockReason, detail = ''): Decision => planStop(pb, reason, detail);
  const launch = (
    target: WorkStep,
    extra: { delaySeconds?: number; retryNote?: string | null; reworkOf?: string | null } = {},
  ): Decision => planStart(pb, history, target, options, extra);

  const goTo = (
    key: string,
    label: string,
    last: StepRecord,
    reason: BlockReason | null,
  ): Decision => {
    const target = stepAt(pb, key);
    if (!target) throw new InvariantError(`o ramo vai para "${key}", que não existe em ${def.id}`);
    // O detalhe do bloqueio é o que o próprio passo escreveu (por exemplo, as perguntas do A1 ao dono).
    if (target.kind === 'terminal')
      return { kind: 'finish', terminal: target, reason, detail: last.outcome?.message ?? '' };
    return launch(target, { reworkOf: label === 'REWORK' ? last.id : null });
  };

  const afterLabel = (step: AgentPlaybookStep, last: StepRecord): Decision => {
    const label = last.outcome?.label ?? last.outcome?.verdict;
    const branch: Branch | undefined = label
      ? step.branches?.[label as keyof typeof step.branches]
      : undefined;
    if (!label || branch === undefined) {
      return stop('missing_verdict', `Passo "${step.key}", tentativa ${last.attempt}.`);
    }
    const stopReason: BlockReason | null = LABEL_BLOCK_REASON[label] ?? null;
    if (typeof branch === 'string') return goTo(branch, label, last, stopReason);
    // `goto` com limite: conta quantas vezes este mesmo desfecho já voltou o fluxo (incluindo esta).
    const rounds = history.filter(
      (r) =>
        r.key === step.key &&
        r.seq > floorSeq &&
        r.status === 'succeeded' &&
        (r.outcome?.label ?? r.outcome?.verdict) === label,
    ).length;
    return rounds <= branch.max
      ? goTo(branch.goto, label, last, stopReason)
      : goTo(branch.then, label, last, 'rework_limit');
  };

  const afterFailure = (step: WorkStep, last: StepRecord): Decision => {
    const failure = failureOf(last);
    const detail = last.outcome?.message ?? '';
    // Um motor é código determinístico: repetir o mesmo passo daria o mesmo resultado. Quem repete é o dono (`retry`), depois de ler o motivo.
    // O motor que espera uma proposta diz como ela acabou (negada, rejeitada, vencida) e o motivo é o de qualquer proposta.
    if (step.kind === 'engine') return stop(PROPOSAL_REASON[failure] ?? 'engine_failed', detail);
    const proposalReason = PROPOSAL_REASON[failure];
    if (step.kind === 'proposal' || proposalReason) {
      return stop(proposalReason ?? 'proposal_failed', detail);
    }
    if (failure === 'budget_exceeded') return stop('budget_exceeded', detail);

    // Falhas do mesmo tipo neste passo, desde o último sucesso dele (e depois de uma eventual ordem de repetir do dono).
    const lastSuccess = history.reduce(
      (max, r) => (r.key === step.key && r.status === 'succeeded' ? Math.max(max, r.seq) : max),
      0,
    );
    const count = history.filter(
      (r) =>
        r.key === step.key &&
        r.seq > Math.max(floorSeq, lastSuccess) &&
        r.status === 'failed' &&
        failureOf(r) === failure,
    ).length;

    if (failure === 'invalid_output') {
      const limit = step.on?.invalid_output === 'block' ? 0 : INVALID_OUTPUT_RETRIES;
      return count <= limit
        ? launch(step, { retryNote: detail || null })
        : stop('invalid_output', detail);
    }
    const limit = step.on?.error === 'block' ? 0 : RETRY_DELAYS_SECONDS.length;
    return count <= limit
      ? launch(step, { delaySeconds: RETRY_DELAYS_SECONDS[count - 1] as number }) // 1 <= count <= limit
      : stop('error', detail);
  };

  const last = history[history.length - 1];
  if (!last) {
    const first = def.steps[0];
    if (!first || first.kind === 'terminal') {
      throw new InvariantError(`o playbook ${def.id} não começa por um passo que trabalha`);
    }
    return launch(first);
  }
  if (last.status !== 'succeeded' && last.status !== 'failed') return { kind: 'wait' };

  const step = stepAt(pb, last.key);
  if (!step || step.kind === 'terminal') {
    throw new InvariantError(`o passo "${last.key}" não existe (ou é terminal) em ${def.id}`);
  }
  if (last.status === 'failed') return afterFailure(step, last);

  if (step.kind === 'agent' && step.branches) return afterLabel(step, last);
  // Uma proposta concluída (executada) fecha o fluxo; os demais passos andam para o seguinte, se houver.
  const next = step.kind === 'proposal' ? undefined : nextInOrder(def, step.key);
  return next ? launch(next) : { kind: 'complete', after: step };
}

/**
 * Repete o passo em que a execução parou, como uma tentativa nova (o dono mandou: `POST /api/runs/:id/retry`).
 * `null` se não há passo para repetir (nada foi tentado ainda).
 */
export function relaunchLast(
  pb: LoadedPlaybook,
  history: readonly StepRecord[],
  options: ResolveOptions,
): Decision | null {
  const last = history[history.length - 1];
  const step = last ? stepAt(pb, last.key) : undefined;
  if (!last || !step || step.kind === 'terminal') return null;
  return planStart(pb, history, step, options);
}
