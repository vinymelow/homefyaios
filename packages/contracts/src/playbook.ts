/**
 * Formato do playbook (IMPLEMENTATION.md §7.1): YAML versionado que diz, passo a passo, o que o orquestrador faz. Este
 * arquivo é só a FORMA; as verificações que dependem do conjunto (passos e agentes que existem, ciclos, ordem) são do
 * carregador (`apps/alfred/src/orchestrator/playbook-loader.ts`). Fora do índice principal: o Jarvis não precisa dele.
 * Uso: `import { Playbook } from '@homefy/contracts/playbook'`.
 */
import { z } from 'zod';
import { ArtifactKind } from './agents/common';
import { PRODUCT_DECISIONS } from './agents/intel-brief';
import { EVENT_TYPES } from './events/catalog';
import { AgentId, ProductStage } from './primitives';

const strict = z.strictObject;

export const StepKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/, 'chave de passo inválida (minúsculas, números e _)');
const Semver = z.string().regex(/^\d+\.\d+\.\d+$/, 'versão deve ser major.minor.patch');
const ProposalAction = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/);

/** Para onde ir conforme o desfecho do passo: um passo, ou voltar (`goto`) até `max` vezes e então `then`. */
export const Branch = z.union([
  StepKey,
  strict({ goto: StepKey, max: z.number().int().min(1).max(5), then: StepKey }),
]);
export type Branch = z.infer<typeof Branch>;

export const VERDICTS = ['PASS', 'REWORK', 'BLOCK'] as const;

/**
 * Todos os desfechos que um passo de agente pode ramificar: o veredicto do Auditor (A5), a decisão do Analista de Produto (A1)
 * e o status da copy (A3). Cada agente aceita só os dele (`AGENT_OUTPUTS[agent].labels`); o carregador confere.
 */
export const BRANCH_LABELS = [...VERDICTS, ...PRODUCT_DECISIONS, 'OK', 'THIN_FACTS'] as const;
export const BranchLabel = z.enum(BRANCH_LABELS);
export type BranchLabel = z.infer<typeof BranchLabel>;

/** O que fazer quando o passo de agente falha (§7.4). O que não está escrito segue o padrão da Especificação. */
export const AgentFailureHandlers = strict({
  invalid_output: z.enum(['retry_once', 'block']),
  budget_exceeded: z.literal('block'),
  error: z.enum(['retry', 'block']),
}).partial();

export const AgentStep = strict({
  key: StepKey,
  kind: z.literal('agent'),
  agent: AgentId,
  stage: ProductStage,
  output: ArtifactKind.nullable().optional(),
  needs: z.array(StepKey).default([]),
  branches: z.partialRecord(BranchLabel, Branch).optional(),
  on: AgentFailureHandlers.optional(),
});

export const ProposalStep = strict({
  key: StepKey,
  kind: z.literal('proposal'),
  action: ProposalAction,
  stage: ProductStage,
  needs: z.array(StepKey).default([]),
  /** Espera durável até a política liberar ou o dono decidir. */
  wait: z.literal('approval_or_allow'),
  /** Quando o executor (M3) conclui: o estágio seguinte e o evento a emitir. */
  on_executed: strict({
    stage: ProductStage,
    emit: z.enum(['page.published']).optional(),
  }).optional(),
});

/**
 * Os motores que um passo `engine` pode chamar (ADR-041 ponto 2; M5). Lista FECHADA: um motor é código determinístico, sem modelo e
 * sem credencial, que mora no `alfred-scheduler`; um playbook não inventa motor, só escolhe um destes. `research.approve_competitors` abre o
 * cartão dos concorrentes (D-20) e espera o dono marcar quais seguir; `page.produce_assets` (M5b, ADR-046) transforma o roteiro visual da cópia em imagens, que o executor gera, e `page.approve_assets` abre o cartão dos ativos e espera o dono marcar quais entram na página; `creatives.approve_round` abre o
 * cartão da rodada (a porta 4 da D-10, ADR-043) e espera o dono; `creatives.produce` transforma o brief auditado, e já aprovado pelo dono,
 * em vídeos e propostas e espera a produção; `creatives.review` espera a revisão do dono e fecha o que falta; `ads.propose_test` (M6, ADR-047)
 * confere o plano do A7 de novo contra o E2 e abre a proposta `ads.create_paused`, que só cria rascunho PAUSADO.
 */
export const ENGINE_IDS = [
  'research.approve_competitors',
  'page.produce_assets',
  'page.approve_assets',
  'creatives.approve_round',
  'creatives.produce',
  'creatives.review',
  'ads.propose_test',
] as const;
export const EngineId = z.enum(ENGINE_IDS);
export type EngineId = z.infer<typeof EngineId>;

export const EngineStep = strict({
  key: StepKey,
  kind: z.literal('engine'),
  engine: EngineId,
  stage: ProductStage,
  needs: z.array(StepKey).default([]),
});

export const TerminalStep = strict({
  key: StepKey,
  kind: z.literal('terminal'),
  stage: ProductStage,
  notify: z.enum(['operator']).optional(),
});

/** Tipos de passo que o orquestrador executa. `wait_event` e `fanout` chegam com os marcos que os usam. */
export const PlaybookStep = z.discriminatedUnion('kind', [
  AgentStep,
  ProposalStep,
  EngineStep,
  TerminalStep,
]);
export type PlaybookStep = z.infer<typeof PlaybookStep>;
export const SUPPORTED_STEP_KINDS = ['agent', 'proposal', 'engine', 'terminal'] as const;
export const FUTURE_STEP_KINDS = ['wait_event', 'fanout'] as const;

export const Playbook = strict({
  id: z.string().regex(/^PLB-[A-Z]+-\d{3}$/, 'id deve ser PLB-<ÁREA>-<nnn>'),
  version: Semver,
  subject: z.literal('product'),
  trigger: strict({ event: z.enum(EVENT_TYPES) }),
  sla_minutes: z.number().int().min(1).max(10_000),
  /** Teto de IA do fluxo inteiro, em dólares (o carregador converte para micro-dólares sem passar por float). */
  max_cost_usd: z.number().positive().max(1000),
  steps: z.array(PlaybookStep).min(1).max(40),
});
export type Playbook = z.infer<typeof Playbook>;
