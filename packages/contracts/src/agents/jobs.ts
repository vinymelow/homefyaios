/**
 * O que o orquestrador (alfred-scheduler) entrega ao runtime de agentes (alfred-agents) pela fila `agents.run`
 * (IMPLEMENTATION.md §7.3 e §8.1; ADR-033, ADR-034). É um contrato entre dois processos, então os dois o validam.
 *
 * Tudo aqui é DADO, nunca instrução (INV-004): as notas do dono entram no prompt dentro de um bloco de dados delimitado.
 * O job nunca leva credencial, nem conteúdo bruto da web: só ids (o runtime lê o resto do banco, escopado ao produto).
 */
import { z } from 'zod';
import { EVENTS } from '../events/catalog';
import { StepKey } from '../playbook';
import { AgentId, Uuid } from '../primitives';
import { ArtifactKind } from './common';

const strict = z.strictObject;

/** O que o dono informou no envio do produto: é exatamente o payload de `product.submitted`. */
export const Intake = EVENTS['product.submitted'].payload;
export type Intake = z.infer<typeof Intake>;

/** Um artefato de entrada: a última versão que o passo `stepKey` produziu. */
export const ArtifactRef = strict({
  stepKey: StepKey,
  kind: ArtifactKind,
  artifactId: Uuid,
  version: z.number().int().positive(),
});
export type ArtifactRef = z.infer<typeof ArtifactRef>;

export const AgentJob = strict({
  runId: Uuid,
  stepId: Uuid,
  stepKey: StepKey,
  /** Tentativa deste passo na execução (1 na primeira; cada retentativa e cada volta do Auditor soma 1). */
  attempt: z.number().int().min(1),
  agent: AgentId,
  /** O ÚNICO produto que as ferramentas da tarefa enxergam (ADR-034). */
  productId: Uuid,
  correlationId: Uuid,
  intake: Intake,
  inputs: z.array(ArtifactRef),
  /** Mensagem de validação da tentativa anterior com saída inválida: vai anexada ao prompt (§7.4). */
  retryNote: z.string().max(2000).nullable(),
  /** A tarefa do Auditor cujo veredicto mandou este passo refazer (REWORK): o redator lê os problemas e as correções. */
  reworkOfTask: Uuid.nullable(),
});
export type AgentJob = z.infer<typeof AgentJob>;
