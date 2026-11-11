/**
 * Acesso às tabelas da execução (`workflow_runs`, `workflow_steps`) pelo `scheduler_rw` (ADR-033). Só SQL e tipos: as
 * decisões ficam em `resolve.ts` (pura) e `engine.ts` (efeitos). Uma execução só muda por aqui, dentro da transação que
 * trava a linha dela.
 */
import type { ProductStage, VideoProviderId } from '@homefy/contracts';
import type { Intake } from '@homefy/contracts/agents';
import type { Queryable } from '@homefy/db';
import { InvariantError } from '@homefy/core';
import type { StepOutcome, StepRecord, StepStatus } from './resolve';

export const RUN_STATES = ['running', 'waiting', 'blocked', 'done', 'failed', 'cancelled'] as const;
export type RunState = (typeof RUN_STATES)[number];
/** As que ocupam o índice único "uma execução ativa por playbook e produto". */
export const ACTIVE_RUN_STATES: readonly RunState[] = ['running', 'waiting', 'blocked'];

/** O que uma execução de criativos acrescenta ao contexto (M5; ADR-041): a rodada pedida e de onde o produto veio. */
export interface CreativeRunContext {
  /** O nome da rodada: `s<data>-<sufixo do pedido>`. O A6 devolve o mesmo e o motor o grava em cada vídeo. */
  sprintId: string;
  /** Quantos conceitos o A6 planeja (`creatives.yaml`, G-101). */
  roundConcepts: number;
  /** Quem gera: um provedor, ou dois no bake-off. */
  providers: VideoProviderId[];
  /** A nota do dono no pedido: DADO, nunca instrução (INV-004). */
  note: string | null;
  /** `owner`: o dono pediu no Jarvis; `auto`: o início automático depois de publicar (G-107). */
  source: 'owner' | 'auto';
  /** O estágio do produto antes da execução: se o dono cancelar, a página continua no ar e o produto volta para ele (G-126). */
  stageBefore: ProductStage;
}

/** O pedido de plano de anúncios (só nas execuções de `PLB-ADS-001`; M6, ADR-047). */
export interface AdsRunContext {
  /** A nota do dono no pedido: DADO, nunca instrução (INV-004). */
  note: string | null;
  /** O estágio do produto antes da execução: se o dono cancelar, os criativos continuam aprovados e o produto volta para ele. */
  stageBefore: ProductStage;
}

/** O que a execução guarda em `workflow_runs.context`. */
export interface RunContext {
  /** O que o dono informou no envio (o payload de `product.submitted`): é DADO, nunca instrução (INV-004). */
  intake: Intake;
  /** A rodada de criativos (só nas execuções de `PLB-CREATIVE-001`). */
  creative?: CreativeRunContext;
  /** O plano de teste de anúncios (só nas execuções de `PLB-ADS-001`). */
  ads?: AdsRunContext;
  /** O evento que iniciou a execução: é o que torna o início idempotente. */
  startedByEvent: string;
  /** Passos com `seq` até aqui são histórico de antes de o dono mandar repetir. */
  floorSeq?: number;
  /** O aviso de SLA estourado já foi dado (um por execução). */
  slaAlerted?: boolean;
  /** Quem e por que cancelou. */
  cancelled?: { note: string; eventId: string };
  /** Cada vez que o dono mandou repetir. */
  retries?: { eventId: string; step: string; note: string }[];
  /**
   * A frase em português de por que a execução parou em BLOCKED, com o detalhe (os problemas do Auditor, as regras que
   * negaram). Vale enquanto `block_reason` existir; sai junto com ele. É o que o Jarvis mostra (`GET /api/products/:id/runs`).
   */
  blockMessage?: string;
}

export interface RunRow {
  id: string;
  playbookId: string;
  playbookVersion: string;
  playbookHash: string;
  subjectId: string;
  state: RunState;
  currentStep: string | null;
  context: RunContext;
  blockReason: string | null;
  correlationId: string;
  slaDueAt: Date | null;
  startedAt: Date;
}

interface RunSql {
  id: string;
  playbook_id: string;
  playbook_version: string;
  playbook_hash: string;
  subject_id: string;
  state: RunState;
  current_step: string | null;
  context: RunContext;
  block_reason: string | null;
  correlation_id: string;
  sla_due_at: Date | null;
  started_at: Date;
}

const RUN_COLUMNS = `id, playbook_id, playbook_version, playbook_hash, subject_id, state, current_step, context,
  block_reason, correlation_id, sla_due_at, started_at`;

const toRun = (r: RunSql): RunRow => ({
  id: r.id,
  playbookId: r.playbook_id,
  playbookVersion: r.playbook_version,
  playbookHash: r.playbook_hash,
  subjectId: r.subject_id,
  state: r.state,
  currentStep: r.current_step,
  context: r.context,
  blockReason: r.block_reason,
  correlationId: r.correlation_id,
  slaDueAt: r.sla_due_at,
  startedAt: r.started_at,
});

/** Trava a execução até o fim da transação (espera, em vez de pular: um pedido de avanço nunca se perde). */
export async function lockRun(db: Queryable, runId: string): Promise<RunRow | undefined> {
  const { rows } = await db.query<RunSql>(
    `SELECT ${RUN_COLUMNS} FROM workflow_runs WHERE id = $1 FOR UPDATE`,
    [runId],
  );
  return rows[0] ? toRun(rows[0]) : undefined;
}

export interface RunPatch {
  state: RunState;
  currentStep: string | null;
  blockReason: string | null;
  context: RunContext;
}

/** Grava o novo estado. `ended_at` acompanha os estados finais (o banco confere). */
export async function updateRun(db: Queryable, runId: string, patch: RunPatch): Promise<void> {
  // A frase do bloqueio só existe enquanto há motivo de bloqueio: ao destravar, ela sai do contexto.
  const { blockMessage: _stale, ...unblocked } = patch.context;
  const context = patch.blockReason === null ? unblocked : patch.context;
  await db.query(
    `UPDATE workflow_runs
        SET state = $2, current_step = $3, block_reason = $4, context = $5::jsonb,
            ended_at = CASE WHEN $2 IN ('done', 'failed', 'cancelled') THEN now() ELSE NULL END
      WHERE id = $1`,
    [runId, patch.state, patch.currentStep, patch.blockReason, JSON.stringify(context)],
  );
}

export interface StepRow extends StepRecord {
  runId: string;
  outputArtifact: string | null;
  startedAt: Date | null;
}

interface StepSql {
  id: string;
  run_id: string;
  step_key: string;
  attempt: number;
  seq: number;
  status: StepStatus;
  output_artifact: string | null;
  outcome: StepOutcome | null;
  started_at: Date | null;
}

export async function loadSteps(db: Queryable, runId: string): Promise<StepRow[]> {
  const { rows } = await db.query<StepSql>(
    `SELECT id, run_id, step_key, attempt, seq, status, output_artifact, outcome, started_at
       FROM workflow_steps WHERE run_id = $1 ORDER BY seq`,
    [runId],
  );
  return rows.map((r) => ({
    id: r.id,
    runId: r.run_id,
    key: r.step_key,
    attempt: r.attempt,
    seq: r.seq,
    status: r.status,
    outputArtifact: r.output_artifact,
    outcome: r.outcome,
    startedAt: r.started_at,
  }));
}

export async function insertStep(
  db: Queryable,
  step: {
    id: string;
    runId: string;
    key: string;
    attempt: number;
    seq: number;
    /** `running`: um passo de motor, que já nasce trabalhando (`startedAt` é o instante do avanço). */
    status: 'queued' | 'waiting' | 'running';
    outcome: StepOutcome | null;
    startedAt?: Date;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO workflow_steps (id, run_id, step_key, attempt, seq, status, outcome, started_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
    [
      step.id,
      step.runId,
      step.key,
      step.attempt,
      step.seq,
      step.status,
      step.outcome === null ? null : JSON.stringify(step.outcome),
      step.startedAt ?? null,
    ],
  );
}

/** O passo passou a rodar (a tarefa do agente começou). `started_at` é a hora em que a tarefa nasceu. */
export async function markStepRunning(db: Queryable, stepId: string, since: Date): Promise<void> {
  await db.query(
    `UPDATE workflow_steps SET status = 'running', started_at = coalesce(started_at, $2) WHERE id = $1`,
    [stepId, since],
  );
}

/** Troca o que um passo em espera guarda (ADR-059: a proposta do rascunho foi cumprida e a da página tomou o lugar dela). */
export async function setWaitingOutcome(
  db: Queryable,
  stepId: string,
  outcome: StepOutcome,
): Promise<void> {
  const done = await db.query(
    `UPDATE workflow_steps SET outcome = $2::jsonb WHERE id = $1 AND status = 'waiting'`,
    [stepId, JSON.stringify(outcome)],
  );
  if (done.rowCount !== 1) throw new InvariantError(`o passo ${stepId} não está mais em espera`);
}

/** Encerra o passo (o banco confere a transição e que `ended_at` acompanha o estado final). */
export async function closeStep(
  db: Queryable,
  stepId: string,
  result: {
    status: 'succeeded' | 'failed';
    outcome: StepOutcome;
    outputArtifact?: string | null;
    error?: { code: string; message: string } | null;
    startedAt?: Date | null;
  },
): Promise<void> {
  await db.query(
    `UPDATE workflow_steps
        SET status = $2, outcome = $3::jsonb, output_artifact = $4, error = $5::jsonb,
            started_at = coalesce(started_at, $6), ended_at = now()
      WHERE id = $1`,
    [
      stepId,
      result.status,
      JSON.stringify(result.outcome),
      result.outputArtifact ?? null,
      result.error ? JSON.stringify(result.error) : null,
      result.startedAt ?? null,
    ],
  );
}

/** O custo de IA da execução inteira, em micro-dólares (INV-010): soma das tarefas dos passos dela. */
export async function costOfRun(db: Queryable, runId: string): Promise<number> {
  const { rows } = await db.query<{ micros: string }>(
    `SELECT coalesce(sum(t.cost_usd_micros), 0)::text AS micros
       FROM agent_tasks t JOIN workflow_steps s ON s.id = t.step_id
      WHERE s.run_id = $1`,
    [runId],
  );
  return Number((rows[0] as { micros: string }).micros); // agregado: sempre uma linha
}
