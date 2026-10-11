/**
 * DTOs das execuções do Product Engine (`GET /api/products/:id/runs`, `POST /api/runs/:id/cancel|retry`),
 * IMPLEMENTATION.md §7, §11.2 e §13.2 (aba "Execuções": passos, tentativas, erros, modelo e custo).
 *
 * O Jarvis só mostra: quem anda a execução é o orquestrador, e cancelar ou repetir é um PEDIDO (um evento no Ledger,
 * `run.control_requested`) que ele cumpre ou recusa, nunca uma escrita direta. A resposta dele também é um evento
 * (`run.control_resolved`) e volta na execução como `lastControl`.
 */
import { z } from 'zod';
import { RUN_CONTROL_REFUSALS } from '../events/catalog';
import { AgentId, IsoDateTime, MicroUsd, Uuid } from '../primitives';

export const RUN_STATES = ['running', 'waiting', 'blocked', 'done', 'failed', 'cancelled'] as const;
export const RunState = z.enum(RUN_STATES);
export type RunState = z.infer<typeof RunState>;

export const STEP_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'waiting'] as const;
export const StepStatus = z.enum(STEP_STATUSES);

export const TASK_STATUSES = [
  'running',
  'succeeded',
  'invalid_output',
  'budget_exceeded',
  'error',
] as const;
export const TaskStatus = z.enum(TASK_STATUSES);

/** Uma chamada de agente (`agent_tasks`). */
export const AgentTaskView = z.strictObject({
  id: Uuid,
  agent: AgentId,
  model: z.string(),
  /** Os 12 primeiros caracteres do SHA-256 do prompt montado: a versão do prompt que rodou. */
  promptVersion: z.string(),
  status: TaskStatus,
  numTurns: z.number().int().min(0).nullable(),
  inputTokens: z.number().int().min(0).nullable(),
  outputTokens: z.number().int().min(0).nullable(),
  costUsdMicros: MicroUsd.nullable(),
  durationMs: z.number().int().min(0).nullable(),
  /** `true`: veio do modo falso (sem sessão do SDK). O Jarvis marca a execução como simulada. */
  simulated: z.boolean(),
  error: z.string().nullable(),
  createdAt: IsoDateTime,
  finishedAt: IsoDateTime.nullable(),
});
export type AgentTaskView = z.infer<typeof AgentTaskView>;

export const RunStepView = z.strictObject({
  id: Uuid,
  key: z.string(),
  attempt: z.number().int().min(1),
  seq: z.number().int().min(1),
  status: StepStatus,
  /** O desfecho que o passo declarou: decisão do A1, status do A3 ou veredicto do A5. */
  label: z.string().nullable(),
  /** Por que o passo falhou (`invalid_output`, `budget_exceeded`, `error`, `denied`, `rejected`, `expired`...). */
  failure: z.string().nullable(),
  message: z.string().nullable(),
  startedAt: IsoDateTime.nullable(),
  endedAt: IsoDateTime.nullable(),
  /** O artefato que o passo produziu. */
  outputArtifact: z
    .strictObject({ id: Uuid, kind: z.string(), version: z.number().int() })
    .nullable(),
  task: AgentTaskView.nullable(),
  /** A proposta que o passo criou (passo `proposal`). */
  proposalId: Uuid.nullable(),
});
export type RunStepView = z.infer<typeof RunStepView>;

export const RunView = z.strictObject({
  id: Uuid,
  playbookId: z.string(),
  playbookVersion: z.string(),
  state: RunState,
  currentStep: z.string().nullable(),
  /** Por que parou em BLOCKED (`decision_reject`, `audit_block`, `cost_cap`...). */
  blockReason: z.string().nullable(),
  /** A frase para o dono, em português, com o detalhe (os problemas do Auditor, as regras que negaram...). */
  blockMessage: z.string().nullable(),
  startedAt: IsoDateTime,
  endedAt: IsoDateTime.nullable(),
  slaDueAt: IsoDateTime.nullable(),
  /** Custo de IA da execução inteira, em micro-dólares (INV-010). */
  costUsdMicros: MicroUsd,
  /** Dá para mandar repetir o passo que parou (bloqueada e fora do teto de custo). */
  canRetry: z.boolean(),
  /** Dá para cancelar (rodando, esperando ou bloqueada). */
  canCancel: z.boolean(),
  /**
   * O que o orquestrador respondeu ao último pedido seu de repetir ou cancelar esta execução (`run.control_resolved`): cumpriu,
   * ou recusou e `reason` diz por quê. `null`: você nunca pediu.
   */
  lastControl: z
    .strictObject({
      command: z.enum(['cancel', 'retry']),
      applied: z.boolean(),
      reason: z.enum(RUN_CONTROL_REFUSALS).nullable(),
      at: IsoDateTime,
    })
    .nullable(),
  /** Do mais antigo para o mais novo. */
  steps: z.array(RunStepView),
});
export type RunView = z.infer<typeof RunView>;

export const PRODUCT_RUNS_LIMIT = 10;
/** As execuções do produto, da mais nova para a mais antiga (no máximo as últimas 10). */
export const ProductRuns = z.strictObject({ items: z.array(RunView) });
export type ProductRuns = z.infer<typeof ProductRuns>;

// --- Cancelar e repetir -------------------------------------------------------------------------

export const RUN_COMMANDS = ['cancel', 'retry'] as const;

export const RunControlRequest = z.strictObject({
  /** Fica no Ledger e vai para a tentativa seguinte como DADO (ex.: "confirmei o peso com o fornecedor"). */
  note: z.string().trim().max(500).default(''),
});
export type RunControlRequest = z.infer<typeof RunControlRequest>;

/** `202`: o pedido está no Ledger; o orquestrador o cumpre em seguida e o Jarvis vê o resultado pelo fluxo de eventos. */
export const RunControlResponse = z.strictObject({
  runId: Uuid,
  command: z.enum(RUN_COMMANDS),
  eventId: Uuid,
});
export type RunControlResponse = z.infer<typeof RunControlResponse>;
