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
import { VideoProviderId } from '../creatives';
import { AgentId, Uuid } from '../primitives';
import { ArtifactKind } from './common';
import { MAX_CONCEPTS_PER_BRIEF, MIN_ROUND_CONCEPTS } from './creative-brief';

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

/**
 * O que o orquestrador sabe da rodada de criativos (M5; ADR-041): o A6 planeja `roundConcepts` conceitos para o(s) provedor(es) do
 * pedido, e o runtime confere o brief contra isso. Vem do pedido do dono e de `knowledge/ops/creatives.yaml`. A nota do dono é DADO
 * (INV-004). O limite de duração de cada provedor NÃO viaja aqui: o runtime o lê de `video-providers.yaml` (uma fonte só, G-112).
 */
export const CreativeRound = strict({
  /** O nome da rodada: `s` mais a data do pedido e um sufixo do pedido. O brief devolve o mesmo (o runtime confere). */
  sprintId: z.string().min(1).max(60),
  roundConcepts: z.number().int().min(MIN_ROUND_CONCEPTS).max(MAX_CONCEPTS_PER_BRIEF),
  providers: z.array(VideoProviderId).min(1).max(2),
  note: z.string().max(500).nullable(),
});
export type CreativeRound = z.infer<typeof CreativeRound>;

/**
 * Os concorrentes que o dono marcou no cartão da porta dos concorrentes (D-20): é a ÚNICA lista de páginas que o A2 pode ler na fase de
 * extração (`fetch_page` recusa qualquer outra). `null` na fase de listar (nada é lido) e nos demais agentes. São endereços da web:
 * DADO, nunca instrução (INV-004).
 */
export const CompetitorSelection = strict({
  urls: z.array(z.string().max(2000)).min(1).max(8),
});
export type CompetitorSelection = z.infer<typeof CompetitorSelection>;

/**
 * O que o orquestrador entrega ao A7 (M6; ADR-047 ponto 9): o envelope de orçamento que o E2 calculou AGORA, com as taxas e os tetos do dono. O
 * runtime de agentes NÃO lê `limits` (§5.6: `agents_rw` não toca nos tetos), então o envelope viaja no job, como dado pronto; a ferramenta do A7
 * (`get_margin_envelope`) o devolve e o validador do plano confere que o plano o repete. Inteiros: dinheiro em centavos de dólar, ROAS e
 * multiplicador em milésimos.
 */
export const AdPlanRound = strict({
  envelope: strict({
    breakevenCpaCents: z.number().int().min(0).safe(),
    breakevenRoasMilli: z.number().int().min(0).safe(),
    targetCpaCents: z.number().int().min(0).safe(),
    maxTestBudgetPerConceptCents: z.number().int().min(0).safe(),
    dailyPerConceptCents: z.number().int().min(0).safe(),
    dailyAccountCapCents: z.number().int().min(0).safe(),
    cpmMultiplierMilli: z.number().int().min(1).safe(),
    expectedPeakCpaCents: z.number().int().min(0).safe(),
    peakExceedsBreakeven: z.boolean(),
  }),
});
export type AdPlanRound = z.infer<typeof AdPlanRound>;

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
  /** A rodada de criativos (A6 e a auditoria do roteiro); `null` nos fluxos de venda. */
  creativeRound: CreativeRound.nullable().default(null),
  /** Os concorrentes aprovados (só o A2 na fase de extração); `null` na fase de listar. */
  competitorSelection: CompetitorSelection.nullable().default(null),
  /** O envelope do E2 para o plano de teste (só o A7, M6); `null` nos demais. */
  adPlan: AdPlanRound.nullable().default(null),
}).superRefine((job, ctx) => {
  // Sem o envelope o A7 não pode planejar orçamento nenhum (e não pode defini-lo sozinho): o job nem deveria ser criado (INV-011).
  if (job.agent === 'A7' && job.adPlan === null) {
    ctx.addIssue({
      code: 'custom',
      path: ['adPlan'],
      message: 'a tarefa do A7 precisa do envelope de orçamento do E2',
    });
  }
  // Sem a rodada o A6 não sabe quantos conceitos planejar nem que durações o provedor aceita: o job nem deveria ser criado.
  if (job.agent === 'A6' && job.creativeRound === null) {
    ctx.addIssue({
      code: 'custom',
      path: ['creativeRound'],
      message: 'a tarefa do A6 precisa da rodada de criativos',
    });
  }
});
export type AgentJob = z.infer<typeof AgentJob>;

/**
 * O que o motor de criativos (alfred-scheduler) entrega ao runtime de agentes pela fila `agents.audit` (M5; ADR-041 ponto 8): a
 * auditoria de UM vídeo já gerado e checado, feita pelo A5 sem passo de playbook (cada vídeo tem o seu veredicto, independente e de
 * custo limitado). Só ids: o runtime lê o resto do banco, escopado ao produto, e nada que veio do provedor viaja no job (INV-004).
 */
export const CreativeAuditJob = strict({
  creativeId: Uuid,
  /** O ÚNICO produto que as ferramentas da tarefa enxergam (ADR-034); o runtime confere que o vídeo é dele. */
  productId: Uuid,
  correlationId: Uuid,
});
export type CreativeAuditJob = z.infer<typeof CreativeAuditJob>;
