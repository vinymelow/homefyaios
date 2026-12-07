/**
 * O runtime de uma tarefa de agente (IMPLEMENTATION.md §8.1; ADR-034): recebe o job `agents.run` do orquestrador, roda o agente
 * pela porta `AgentRunner` e grava o resultado. É a mesma coisa com o Claude de verdade ou com o roteiro do modo falso; só
 * muda quem responde ao `run`.
 *
 *   1. grava a tarefa como `running` e emite `agent.task.started` (o orquestrador vê o passo andando);
 *   2. roda o agente com teto de turnos, de dólares e de tempo, e SÓ com as ferramentas de leitura dele;
 *   3. JULGA a saída: esquema do contrato (INV-005), regras de domínio (nota que soma, concorrente que foi lido, frase com
 *      fato) e, no Auditor, junta o veredicto com o que o código acha sozinho (INV-019);
 *   4. grava tudo numa transação só: tarefa, artefato, fatos, frases, custo e eventos. Ou a tarefa inteira existe, ou nada.
 *
 * Falha do trabalho (saída inválida, orçamento, erro do modelo) NÃO é falha do job: vira uma tarefa terminada com o status
 * certo, e o orquestrador decide o que fazer (§7.4). O job só falha por defeito de infraestrutura, e então o pg-boss tenta de novo.
 */
import {
  AGENT_OUTPUTS,
  AuditVerdict,
  CopyDoc,
  gatePrecedence,
  HtmlFragment,
  pageClaims,
  type AdTestPlan,
  type InsightReport,
  AgentNote as AgentNoteSchema,
  AgentProposal as AgentProposalSchema,
  type AgentProposal,
  type CustomAgentJob,
  type InstructorJob,
  type InstructorOutput,
  type RetentionDraft,
  type AgentJob,
  type ArtifactKind,
  type ArtifactRef,
  type CreativeAuditJob,
  type CreativeBrief,
  type Intake,
  IntelBrief as IntelBriefSchema,
  type IntelBrief,
  type OutputAgentId,
  ResearchReport as ResearchReportSchema,
  researchReportProblems,
  type ResearchReport,
} from '@homefy/contracts/agents';
import { DEFAULT_OPERATOR_TZ, localDate, uuidv7 } from '@homefy/core';
import { withTransaction, type Pool, type PoolClient } from '@homefy/db';
import { validateHtml } from '@homefy/html';
import { z } from 'zod';
import { checkClaims, type FactRef } from '../audit/claims';
import { adPlanProblems } from '../ads/plan-check';
import { lastIntake } from '../creatives/preflight';
import {
  allowedSeconds,
  supportsImageToVideo,
  type VideoProviderCatalog,
} from '../creatives/video-providers';
import { emit } from '../ledger/emit';
import { contentHashOf } from '../lib/canonical';
import { noopLogger, type Logger } from '../lib/logger';
import type { AssembledPrompt } from './prompts';
import { baseOnly, resolveCategory, type PromptOverlay } from './overlay';
import { knowledgeText } from './prompts';
import { loadLearningCase } from '../learning/case';
import { judgeInstructorOutput } from '../learning/instructor-check';
import { splitOwnerText } from '../learning/owner-text';
import { mergeVerdicts } from '../audit/merge';
import { readOwnConcepts } from './creative-history';
import { planFacts, type EvidenceRef, type LiveFact } from './facts-plan';
import {
  EMPTY_USAGE,
  type AgentRunner,
  type AgentRunSpec,
  type RunOutcome,
  type Toolbox,
  type Usage,
} from './runner';
import { DEFAULT_CUSTOM_AGENT_SETTINGS, type AgentSettings } from './settings';
import {
  buildCreativeAuditTaskInput,
  buildDiscoveryTaskInput,
  buildInsightTaskInput,
  buildInstructorTaskInput,
  buildResearchTaskInput,
  buildRetentionTaskInput,
  buildCustomTaskInput,
  buildTaskInput,
  customTaskPrompt,
  taskPrompt,
  type OwnerFeedbackInput,
  type PreviousAudit,
  type ProviderLimits,
  type TaskInput,
} from './task-input';
import type { InsightRound } from '../insights/round';
import { insightReportProblems } from '../insights/report-check';
import { loadRetentionConfig } from '../retention/config';
import { retentionDraftProblems, shippingRatesDefinedIn } from '../retention/draft-check';
import { roundOf, type RetentionRound } from '../retention/round';
import type { RetentionDraftJob } from '../retention/queues';
import { readPolicyFacts } from '../audit/knowledge-facts';
import { buildBrandIndex } from '../audit/lexicon';
import { resourceRoot } from '../lib/resources';
import { existsSync, readFileSync } from 'node:fs';
import { UnknownToolError } from './tools/base';
import { readArtifact, readFacts } from './tools/artifacts';
import { readPlanCreatives } from './tools/ads';
import { runDeterministicAudit } from './tools/audit';
import type { AgentFileText, ApifyRunner, LearningToolContext, ToolContext } from './tools/context';
import { untrusted } from './tools/base';
import { AGENT_BUILTIN_TOOLS, buildToolbox, buildToolboxOf } from './tools/registry';
import { CUSTOM_AGENT_TOOLS, toolLabel } from './tools/catalog';
import { agentState, GENERIC_CONTRACTS, readCustomAgent, type GenericContract } from './custom';
import { disableProblem } from './dependencies';
import { AI_DAILY_CAP_KEY, aiDailyCapReached, type DailyCapState } from './daily-cap';
import type { CandidateAnalysis, CandidateInput } from '../discovery/analyzer';
import { ResearchNotRunError, type ResearchRequest, type ResearchRun } from '../discovery/research';
import type { WinningHunterReader } from '../connectors/winninghunter';
import {
  creativeBriefProblems,
  evidencePackProblems,
  intelBriefProblems,
  joinProblems,
  normalizeUrl,
  copyStyleProblems,
  visualBlueprintProblems,
} from './validators';
import type { PageFetcher } from './web/fetch';

export type TaskStatus = 'succeeded' | 'invalid_output' | 'budget_exceeded' | 'error';

export type RunResult =
  | { kind: 'finished'; taskId: string; status: TaskStatus; artifactId: string | null }
  | { kind: 'skipped'; reason: 'already_finished' | 'busy' | 'superseded' | 'disabled' };

export interface AgentRuntimeOptions {
  /** O papel `agents_rw`. */
  pool: Pool;
  runner: AgentRunner;
  fetcher: PageFetcher;
  apify?: ApifyRunner | null;
  /** O WinningHunter só de leitura para o A2 listar quem anuncia (D-05). `null`/ausente = conta não conectada (P-05). */
  winningHunter?: WinningHunterReader | null;
  prompts: ReadonlyMap<string, AssembledPrompt>;
  /**
   * A camada de revisões aprovadas pelo dono (M11; ADR-049 §4): o prompt de cada tarefa = a base (`prompts`) + a camada, e a versão gravada é
   * o hash composto. Ausente ou `AGENT_OVERLAY=off`: só a base. A camada só troca TEXTO: modelo, turnos, teto, prazo e ferramentas continuam
   * vindo de `settings` e do registro de ferramentas.
   */
  overlay?: PromptOverlay | null;
  settings: Readonly<Record<OutputAgentId, AgentSettings>>;
  /** Os parâmetros dos agentes criados pela tela (`AGENT_*_CUSTOM`, T-1109). Ausente: os iniciais (`DEFAULT_CUSTOM_AGENT_SETTINGS`). */
  customSettings?: AgentSettings;
  /** Os playbooks que dependem de cada agente: o Instrutor não propõe desativar um deles (vira pedido de construção). */
  dependents?: ReadonlyMap<string, readonly string[]>;
  timeZone?: string;
  /** O fuso do dono: o "dia" do teto de IA (`ai.daily_cap_cents`) é o dele, como nos cartões de custo (G-208). */
  ownerTimeZone?: string;
  root?: string;
  logger?: Logger;
  clock?: () => Date;
  /** Quanto tempo depois do prazo uma tarefa `running` ainda conta como viva (outro worker a segue). Padrão: 60 s. */
  staleGraceMs?: number;
  /**
   * `video-providers.yaml` (M5): as durações que cada provedor aceita entram no input do A6 e valem na conferência do brief (G-112,
   * G-118). Sem ele, o runtime recusa qualquer tarefa que traga uma rodada de criativos.
   */
  videoProviders?: VideoProviderCatalog;
}

export interface ToolCallRecord {
  tool: string;
  ok: boolean;
  ms: number;
}

class SupersededError extends Error {}

const isOutputAgent = (agent: string): agent is OutputAgentId => agent in AGENT_OUTPUTS;

const looksFailed = (result: unknown): boolean =>
  typeof result === 'object' && result !== null && (result as { ok?: unknown }).ok === false;

/** Embrulha as ferramentas para registrar cada chamada (o runtime julga a saída com base no que o agente de fato fez). */
export function traced(toolbox: Toolbox, trace: ToolCallRecord[]): Toolbox {
  const tools = toolbox.tools.map((tool) => ({
    ...tool,
    async run(args: Record<string, unknown>): Promise<unknown> {
      const started = Date.now();
      try {
        const out = await tool.run(args);
        trace.push({ tool: tool.name, ok: !looksFailed(out), ms: Date.now() - started });
        return out;
      } catch (error) {
        trace.push({ tool: tool.name, ok: false, ms: Date.now() - started });
        throw error;
      }
    },
  }));
  return {
    tools,
    async call(name, args = {}) {
      const tool = tools.find((t) => t.name === name);
      if (!tool) throw new UnknownToolError(name);
      return tool.run(args);
    },
  };
}

export function describeZod(error: z.ZodError): string {
  const shown = error.issues
    .slice(0, 6)
    .map((i) => `${i.path.join('.') || '(raiz)'}: ${i.message}`)
    .join('; ');
  const extra = error.issues.length > 6 ? ` (e mais ${error.issues.length - 6} problemas)` : '';
  return `A saída não bate com o contrato. ${shown}${extra}`.slice(0, 1_800);
}

/**
 * Tudo o que uma tarefa precisa para rodar, seja ela de um passo de playbook (`AgentJob`) ou a auditoria de UM vídeo
 * (`CreativeAuditJob`, sem passo, sem artefato de entrada): é o que `#execute` consome.
 */
/** Quem roda uma tarefa: um agente do pacote com contrato próprio, ou um criado pela tela (`U01`…, T-1109). */
type TaskAgent = OutputAgentId | `U${string}`;

interface TaskPlan {
  agent: TaskAgent;
  prompt: AssembledPrompt;
  settings: AgentSettings;
  productId: string;
  correlationId: string;
  /** `null` na auditoria de um vídeo: não há passo de playbook. */
  stepId: string | null;
  intake: Intake;
  inputs: readonly ArtifactRef[];
  /** O vídeo sob auditoria (só a tarefa do A5 sobre um vídeo). */
  creativeId: string | null;
  input: TaskInput;
  /** O que se grava em `agent_tasks.input.job`: a tarefa pode ser reproduzida depois (§7.5). */
  record: unknown;
  /** A análise de um candidato da descoberta: não há produto (o `productId` é só um id sem linha), nem artefato, nem fatos. */
  discovery?: boolean;
  /** A retro semanal do A8: da loja, sem produto, sem passo de playbook e sem artefato; a saída vai para `insight_reports` (G-176). */
  insight?: InsightRound;
  /** O fluxo de e-mail do A9: da loja, sem produto, sem passo de playbook e sem artefato; a saída vai para `retention_drafts` (G-179). */
  retention?: RetentionRound;
  /** O garimpo do Research (A11; M14; ADR-057): do lote, sem produto, sem passo e sem artefato; o relatório fica na tarefa e o lote faz a conta. */
  research?: boolean;
  /** O caso do Instrutor (A10; M11): sem produto, sem passo e sem artefato; a saída vai para `agent_revisions` ou `build_requests`. */
  instructor?: { job: InstructorJob; learning: LearningToolContext };
  /** Um agente criado pela tela (T-1109): só ferramentas de leitura do catálogo e um contrato genérico; a saída fica na tarefa. */
  custom?: { contract: GenericContract };
}

interface Judged {
  status: TaskStatus;
  message: string | null;
  /** A saída que se grava (a validada, já transformada quando for o caso). */
  output: unknown;
  /** O que o julgamento descobriu para a persistência. */
  extras: { facts?: ReturnType<typeof planFacts>; facts_in?: IntelBrief['facts'] };
}

export class AgentRuntime {
  readonly #pool: Pool;
  readonly #runner: AgentRunner;
  readonly #fetcher: PageFetcher;
  readonly #apify: ApifyRunner | null;
  readonly #winningHunter: WinningHunterReader | null;
  readonly #prompts: ReadonlyMap<string, AssembledPrompt>;
  readonly #overlay: PromptOverlay | null;
  readonly #settings: Readonly<Record<OutputAgentId, AgentSettings>>;
  readonly #customSettings: AgentSettings;
  readonly #dependents: ReadonlyMap<string, readonly string[]>;
  readonly #timeZone: string;
  readonly #ownerTimeZone: string;
  readonly #root: string | undefined;
  readonly #log: Logger;
  readonly #clock: () => Date;
  readonly #staleGraceMs: number;
  readonly #videoProviders: VideoProviderCatalog | null;

  constructor(options: AgentRuntimeOptions) {
    this.#pool = options.pool;
    this.#runner = options.runner;
    this.#fetcher = options.fetcher;
    this.#apify = options.apify ?? null;
    this.#winningHunter = options.winningHunter ?? null;
    this.#prompts = options.prompts;
    this.#overlay = options.overlay ?? null;
    this.#settings = options.settings;
    this.#customSettings = options.customSettings ?? DEFAULT_CUSTOM_AGENT_SETTINGS;
    this.#dependents = options.dependents ?? new Map();
    this.#timeZone = options.timeZone ?? 'America/Denver';
    this.#ownerTimeZone = options.ownerTimeZone ?? DEFAULT_OPERATOR_TZ;
    this.#root = options.root;
    this.#log = options.logger ?? noopLogger;
    this.#clock = options.clock ?? (() => new Date());
    this.#staleGraceMs = options.staleGraceMs ?? 60_000;
    this.#videoProviders = options.videoProviders ?? null;
  }

  get mode(): 'sdk' | 'fake' {
    return this.#runner.mode;
  }

  // --- A tarefa -------------------------------------------------------------------------------------------------

  async run(job: AgentJob): Promise<RunResult> {
    const agent = job.agent;
    if (!isOutputAgent(agent)) {
      throw new Error(`o agente ${agent} não tem contrato de saída neste marco`);
    }
    const prompt = this.#prompts.get(agent);
    if (!prompt) throw new Error(`o agente ${agent} não tem prompt montado`);
    const settings = this.#settings[agent];

    const existing = await this.#existingTask(job, settings);
    if (existing) return { kind: 'skipped', reason: existing };

    const previousAudit = await this.#previousAudit(job);
    return this.#execute({
      agent,
      prompt,
      settings,
      productId: job.productId,
      correlationId: job.correlationId,
      stepId: job.stepId,
      intake: job.intake,
      inputs: job.inputs,
      creativeId: null,
      input: buildTaskInput(job, previousAudit, this.#providerLimits(job)),
      record: job,
    });
  }

  /**
   * A auditoria de UM vídeo já gerado e checado (M5-g; ADR-041 ponto 8): o A5 sem passo de playbook, uma tarefa por vídeo, para o
   * veredicto ser independente e o custo limitado. Quem decide o que fazer com o veredicto é o motor de criativos (que lê a tarefa
   * terminada); o runtime só roda, julga a saída (o pior do modelo e do código, INV-019) e grava a tarefa.
   */
  async auditCreative(job: CreativeAuditJob): Promise<RunResult> {
    const agent = 'A5' as const;
    const prompt = this.#prompts.get(agent);
    if (!prompt) throw new Error(`o agente ${agent} não tem prompt montado`);
    const settings = this.#settings[agent];

    const skipped = await this.#creativeAuditState(job, settings);
    if (skipped) return { kind: 'skipped', reason: skipped };

    // O envio do produto dá ao Auditor o fornecedor (a faixa de entrega); sem ele não há como auditar: defeito, o job tenta de novo.
    const intake = await lastIntake(this.#pool, job.productId);
    if (!intake) throw new Error(`o produto ${job.productId} não tem envio registrado`);
    return this.#execute({
      agent,
      prompt,
      settings,
      productId: job.productId,
      correlationId: job.correlationId,
      stepId: null,
      intake,
      inputs: [],
      creativeId: job.creativeId,
      input: buildCreativeAuditTaskInput(job, intake),
      record: { kind: 'creative_audit', ...job },
    });
  }

  /**
   * A análise de UM candidato que o lote semanal trouxe (M5a; ADR-044 §1, Q-19 opção B): o A1 em modo descoberta, sem produto, sem
   * passo de playbook, sem artefato e sem fatos. Quem busca e deduplica é o lote; o A1 só ANALISA e RECOMENDA, e o `IntelBrief` fica
   * na tarefa (`agent_tasks.output`). Se o dono aprovar o candidato na porta 1, o produto nasce e o A1 roda de novo, no playbook normal.
   * Falha do trabalho (saída inválida, orçamento, erro do modelo) lança: o lote registra o candidato como "espera" (INV-011).
   */
  async analyzeDiscoveryCandidate(candidate: CandidateInput): Promise<CandidateAnalysis> {
    const agent = 'A1' as const;
    const prompt = this.#prompts.get(agent);
    if (!prompt) throw new Error(`o agente ${agent} não tem prompt montado`);
    const settings = this.#settings[agent];
    const landing = candidate.sourceUrls[0] as string;
    const intake: Intake = {
      sourceUrl: landing,
      supplier: new URL(landing).hostname.slice(0, 120),
      market: candidate.market,
      notes: '',
      unitCostCents: null,
      sourceMode: 'proactive_discovery',
      discovery: {
        source: 'winninghunter',
        sourceUrls: [...candidate.sourceUrls],
        retrievedAt: candidate.retrievedAt,
      },
    };
    const productId = uuidv7(); // sem linha no catálogo: só identifica a tarefa para as ferramentas
    const input = buildDiscoveryTaskInput(productId, intake, {
      title: candidate.title,
      evidence: candidate.evidence,
    });
    const result = await this.#execute({
      agent,
      prompt,
      settings,
      productId,
      correlationId: candidate.correlationId,
      stepId: null,
      intake,
      inputs: [],
      creativeId: null,
      input,
      record: {
        kind: 'discovery_candidate',
        title: candidate.title,
        sourceUrls: candidate.sourceUrls,
      },
      discovery: true,
    });
    if (result.kind !== 'finished')
      throw new Error(`a análise do candidato não rodou (${result.reason})`);
    if (result.status !== 'succeeded') {
      throw new Error(`a análise do A1 terminou como ${result.status}`);
    }
    const { rows } = await this.#pool.query<{ output: unknown }>(
      'SELECT output FROM agent_tasks WHERE id = $1',
      [result.taskId],
    );
    return analysisOf(IntelBriefSchema.parse(rows[0]?.output), candidate);
  }

  /**
   * A retro semanal do A8 (M7; AGENTS-MANUAL §13; G-176): sem produto, sem passo de playbook e sem artefato. O motor da margem já calculou a
   * semana (`insights/week-margin.ts`); o A8 a explica e o relatório é gravado em `insight_reports`. Uma retro por janela: se já existe, não roda
   * (nem gasta modelo). Falha do trabalho (saída inválida, orçamento) fica na tarefa e NÃO se repete sozinha: a retro é cara e o dono pede outra (INV-011).
   */
  async runInsightRetro(job: { correlationId: string; round: InsightRound }): Promise<RunResult> {
    const agent = 'A8' as const;
    const prompt = this.#prompts.get(agent);
    if (!prompt) throw new Error(`o agente ${agent} não tem prompt montado`);
    const settings = this.#settings[agent];

    const done = await this.#pool.query(
      `SELECT 1 FROM insight_reports WHERE kind = 'weekly_retro' AND window_key = $1`,
      [job.round.windowKey],
    );
    if (done.rowCount) return { kind: 'skipped', reason: 'already_finished' };

    const productId = uuidv7(); // sem linha no catálogo: só identifica a tarefa para as ferramentas
    const intakeInput = buildInsightTaskInput(productId, job.round);
    return this.#execute({
      agent,
      prompt,
      settings,
      productId,
      correlationId: job.correlationId,
      stepId: null,
      intake: {
        sourceUrl: 'urn:homefy:store',
        supplier: 'store',
        market: 'US',
        notes: '',
        unitCostCents: null,
        sourceMode: 'owner_submission',
        discovery: null,
      },
      inputs: [],
      creativeId: null,
      input: intakeInput,
      record: { kind: 'insight_retro', windowKey: job.round.windowKey },
      insight: job.round,
    });
  }

  /**
   * Um fluxo de e-mail do Klaviyo (A9; M7; G-179): da loja, sem produto, sem passo de playbook e sem artefato. O dono pediu pelo Jarvis; o A9 escreve
   * a versão seguinte do fluxo e o rascunho vai para `retention_drafts`. NADA é enviado nem criado no Klaviyo (INV-001): o dono cola à mão. Um pedido
   * escreve uma versão só: se `request_id` já existe, não roda (nem gasta modelo). Falha do trabalho fica na tarefa e NÃO se repete sozinha (INV-011).
   */
  async runRetentionDraft(job: RetentionDraftJob & { correlationId?: string }): Promise<RunResult> {
    const agent = 'A9' as const;
    const prompt = this.#prompts.get(agent);
    if (!prompt) throw new Error(`o agente ${agent} não tem prompt montado`);
    const settings = this.#settings[agent];

    const done = await this.#pool.query(`SELECT 1 FROM retention_drafts WHERE request_id = $1`, [
      job.requestId,
    ]);
    if (done.rowCount) return { kind: 'skipped', reason: 'already_finished' };

    const last = await this.#pool.query<{ version: number }>(
      `SELECT COALESCE(MAX(version), 0)::int AS version FROM retention_drafts WHERE flow = $1`,
      [job.flow],
    );
    const round = roundOf(
      loadRetentionConfig(this.#root ? `${this.#root}/knowledge/ops/retention.yaml` : undefined),
      job.flow,
      job.requestId,
      (last.rows[0]?.version ?? 0) + 1,
      job.brief ?? null,
    );
    // A campanha sem tema não roda (o contrato da API já recusa; `disabled` = não há o que escrever): o padrão seguro é parar (INV-011).
    if (round.flow === 'campaign' && round.brief === null)
      return { kind: 'skipped', reason: 'disabled' };
    const productId = uuidv7(); // sem linha no catálogo: só identifica a tarefa para as ferramentas
    return this.#execute({
      agent,
      prompt,
      settings,
      productId,
      correlationId: job.correlationId ?? uuidv7(),
      stepId: null,
      intake: {
        sourceUrl: 'urn:homefy:store',
        supplier: 'store',
        market: 'US',
        notes: '',
        unitCostCents: null,
        sourceMode: 'owner_submission',
        discovery: null,
      },
      inputs: [],
      creativeId: null,
      input: buildRetentionTaskInput(productId, round),
      record: { kind: 'retention_draft', flow: job.flow, requestId: job.requestId },
      retention: round,
    });
  }

  /**
   * O garimpo do Research (A11; M14; ADR-057 §8; G-197): UMA tarefa por lote de descoberta, antes do A1. Recebe os candidatos do lote como dado
   * não confiável (INV-004) e devolve o `ResearchReport`, que fica na tarefa (`agent_tasks.output`). Do lote, sem produto, sem passo e sem
   * artefato; o custo de IA vai ao livro como o de qualquer agente. Quem calcula a nota e decide é o lote, em código.
   * Falha do trabalho (desativado, teto de custo, saída inválida, erro do modelo) lança `ResearchNotRunError`: o lote segue como antes (INV-011).
   */
  async runResearch(request: ResearchRequest): Promise<ResearchRun> {
    const agent = 'A11' as const;
    const prompt = this.#prompts.get(agent);
    if (!prompt) throw new ResearchNotRunError('error');
    const settings = this.#settings[agent];
    const { config } = request;
    const productId = uuidv7(); // sem linha no catálogo: só identifica a tarefa para as ferramentas
    const input = buildResearchTaskInput(productId, {
      market: config.market,
      niches: [...config.niches],
      priceBandCents: {
        min: config.thresholds.priceBandMinCents,
        max: config.thresholds.priceBandMaxCents,
      },
      sessionDate: localDate(this.#clock(), this.#timeZone),
      collectedAt: this.#clock().toISOString(),
      shortlistMax: config.shortlist.shortlistSize.max,
      credits: { ...config.credits },
      pool: untrusted('discovery_pool', {
        candidates: request.candidates.map((c) => ({
          ref: c.ref,
          title: c.title,
          url: c.url,
          platform: c.platform,
          daysRunning: c.daysRunning,
          priceCents: c.priceCents,
          offerText: c.offerText,
          triggers: [...c.triggers],
          hasReviews: c.hasReviews,
        })),
      }),
    });
    const result = await this.#execute({
      agent,
      prompt,
      settings,
      productId,
      correlationId: request.correlationId,
      stepId: null,
      intake: {
        sourceUrl: 'urn:homefy:store',
        supplier: 'store',
        market: config.market,
        notes: '',
        unitCostCents: null,
        sourceMode: 'owner_submission',
        discovery: null,
      },
      inputs: [],
      creativeId: null,
      input,
      record: {
        kind: 'discovery_research',
        batchId: request.batchId,
        candidates: request.candidates.length,
      },
      research: true,
    });
    if (result.kind !== 'finished') {
      throw new ResearchNotRunError(result.reason === 'disabled' ? 'disabled' : 'busy');
    }
    if (result.status !== 'succeeded') throw new ResearchNotRunError(result.status);
    const { rows } = await this.#pool.query<{ output: unknown }>(
      'SELECT output FROM agent_tasks WHERE id = $1',
      [result.taskId],
    );
    const parsed = ResearchReportSchema.safeParse(rows[0]?.output);
    if (!parsed.success) throw new ResearchNotRunError('invalid_output');
    return { taskId: result.taskId, report: parsed.data };
  }

  /**
   * O Instrutor (A10; M11; ADR-049 §2; T-1104): transforma a queixa do dono (com a versão reprovada e a aprovada) numa lição, ou o pedido de
   * mudança numa edição, ou qualquer dos dois num pedido de construção. Da loja, sem produto nas ferramentas, sem passo e sem artefato. Um pedido
   * roda uma vez: a chave (`lesson:<queixa>:<ajuste>` ou `change:<pedido>`) não repete a tarefa que já terminou. Falha do trabalho fica na tarefa e
   * NÃO se repete sozinha (a fila não tenta de novo, INV-011).
   */
  async runInstructor(job: InstructorJob): Promise<RunResult> {
    const agent = 'A10' as const;
    const prompt = this.#prompts.get(agent);
    if (!prompt) throw new Error(`o agente ${agent} não tem prompt montado`);
    const settings = this.#settings[agent];
    const key = instructorKey(job);

    const existing = await this.#keyedTaskState(agent, key, settings);
    if (existing) return { kind: 'skipped', reason: existing };

    const learningCase = await loadLearningCase(this.#pool, job);
    // O agente-alvo: um do pacote, ou um criado pela tela (a base dele vem da revisão `create`). Ao criar um agente não há alvo (T-1109).
    let target: AssembledPrompt | null = null;
    if (learningCase.agent !== null) {
      target =
        this.#prompts.get(learningCase.agent) ??
        (await readCustomAgent(this.#pool, learningCase.agent))?.prompt ??
        null;
      if (!target) throw new Error(`o agente ${learningCase.agent} não tem prompt montado`);
    }
    const root = this.#root ?? resourceRoot();
    const composed = !target
      ? null
      : this.#overlay
        ? await this.#overlay.compose(this.#pool, target, { productId: learningCase.productId })
        : baseOnly(target);
    const category = learningCase.productId
      ? await resolveCategory(this.#pool, learningCase.productId, root)
      : null;
    const files: AgentFileText[] = composed
      ? [
          ...composed.sources.map((s) => ({ path: s.path, kind: s.kind, text: s.text })),
          ...[...composed.files].map(([path, text]) => ({
            path,
            kind: 'knowledge' as const,
            text,
          })),
        ]
      : [];
    const newAgent =
      learningCase.mode === 'create_request'
        ? {
            tools: CUSTOM_AGENT_TOOLS.map((name) => ({ name, label: toolLabel(name) })),
            contracts: [...GENERIC_CONTRACTS],
            takenSlugs: await this.#takenSlugs(),
          }
        : null;
    const categoryFile = category ? `knowledge/categories/${category}.md` : null;
    if (categoryFile && !files.some((f) => f.path === categoryFile)) {
      const full = `${root}/${categoryFile}`;
      if (existsSync(full)) {
        files.push({
          path: categoryFile,
          kind: 'knowledge',
          text: knowledgeText(readFileSync(full, 'utf8')),
        });
      }
    }

    const said = splitOwnerText(learningCase.feedback?.text ?? learningCase.request?.text ?? '');
    const adjust = job.kind === 'lesson' && job.adjust ? splitOwnerText(job.adjust.text) : null;
    const productId = uuidv7(); // sem linha no catálogo: só identifica a tarefa para as ferramentas
    const input = buildInstructorTaskInput(productId, {
      mode: learningCase.mode,
      agent: learningCase.agent,
      feedbackId: learningCase.feedback?.id ?? null,
      requestId: learningCase.request?.id ?? null,
      ownerInstruction: said.instruction,
      adjust:
        job.kind === 'lesson' && job.adjust && adjust
          ? { revisionId: job.adjust.revisionId, ownerInstruction: adjust.instruction }
          : null,
      quotes: untrusted('owner_quotes', { quotes: [...said.quotes, ...(adjust?.quotes ?? [])] }),
    });
    return this.#execute({
      agent,
      prompt,
      settings,
      productId,
      correlationId: job.correlationId,
      stepId: null,
      intake: STORE_INTAKE,
      inputs: [],
      creativeId: null,
      input,
      record: { ...job, key },
      instructor: { job, learning: { case: learningCase, category, files, newAgent } },
    });
  }

  /** Os nomes de arquivo que um agente novo não pode usar: os do pacote, os criados e os de criações que ainda esperam o dono. */
  async #takenSlugs(): Promise<string[]> {
    const { rows } = await this.#pool.query<{ slug: string }>(
      `SELECT slug FROM agent_registry WHERE action = 'created'
       UNION
       SELECT r.content #>> '{new_agent,slug}' FROM agent_revisions r
        WHERE r.kind = 'create'
          AND NOT EXISTS (SELECT 1 FROM agent_revision_decisions d WHERE d.revision_id = r.id AND d.decision = 'rejected')`,
    );
    const pkg = [...this.#prompts.values()].map((p) => p.name);
    return [...new Set([...pkg, ...rows.map((r) => r.slug).filter(Boolean)])].sort();
  }

  /**
   * "Rodar" um agente criado pela tela (M11; ADR-049 §7; T-1109): a pergunta do dono vira UMA tarefa do agente, só com as ferramentas de leitura
   * do catálogo e o contrato genérico dele. A nota fica na tarefa; a proposta vira o cartão `agent.owner_decision` (só registra a decisão do
   * dono). Agente desativado não roda (INV-011). Um pedido roda uma vez (`run:<pedido>`); falha não se repete sozinha.
   */
  async runCustomAgent(job: CustomAgentJob): Promise<RunResult> {
    const custom = await readCustomAgent(this.#pool, job.agent);
    if (!custom) throw new Error(`o agente ${job.agent} não existe (ou ainda não foi aplicado)`);
    if ((await agentState(this.#pool, job.agent)).status === 'disabled') {
      return { kind: 'skipped', reason: 'disabled' };
    }
    const settings = this.#customSettings;
    const key = `run:${job.requestId}`;
    const existing = await this.#keyedTaskState(job.agent, key, settings);
    if (existing) return { kind: 'skipped', reason: existing };

    const said = splitOwnerText(job.question);
    const productId = uuidv7(); // sem linha no catálogo: só identifica a tarefa para as ferramentas
    return this.#execute({
      agent: job.agent as TaskAgent,
      prompt: custom.prompt,
      settings,
      productId,
      correlationId: job.correlationId,
      stepId: null,
      intake: STORE_INTAKE,
      inputs: [],
      creativeId: null,
      input: buildCustomTaskInput(productId, {
        contract: custom.outputContract,
        requestId: job.requestId,
        ownerQuestion: said.instruction,
        quotes: untrusted('owner_quotes', { quotes: said.quotes }),
      }),
      record: { ...job, contract: custom.outputContract, key },
      custom: { contract: custom.outputContract },
    });
  }

  /** Uma tarefa sem passo identificada por chave (`agent_tasks.input.job.key`): já terminou, está viva, ou pode rodar. */
  async #keyedTaskState(
    agent: string,
    key: string,
    settings: AgentSettings,
  ): Promise<'already_finished' | 'busy' | null> {
    const { rows } = await this.#pool.query<{ id: string; status: string; age_ms: number }>(
      `SELECT id, status, (extract(epoch FROM (now() - created_at)) * 1000)::bigint AS age_ms
         FROM agent_tasks WHERE agent = $1 AND step_id IS NULL AND input #>> '{job,key}' = $2
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [agent, key],
    );
    const last = rows[0];
    if (!last) return null;
    if (last.status === 'succeeded') return 'already_finished';
    if (last.status !== 'running') return null; // a anterior falhou: um pedido novo pode tentar de novo
    if (last.age_ms < settings.timeoutMs + this.#staleGraceMs) return 'busy';
    await this.#pool.query(
      `UPDATE agent_tasks SET status = 'error', error = $2, finished_at = now() WHERE id = $1 AND status = 'running'`,
      [last.id, 'a tarefa foi interrompida (o processo parou antes de terminar)'],
    );
    return null;
  }

  async #execute(plan: TaskPlan): Promise<RunResult> {
    const { agent, settings } = plan;
    // Um agente desativado pela tela não recebe tarefa nova (INV-011): nada roda, nada se gasta; a ficha e o histórico ficam (ADR-049 §7).
    if ((await agentState(this.#pool, agent)).status === 'disabled') {
      this.#log.warn({ agent }, 'agente desativado: a tarefa não rodou');
      return { kind: 'skipped', reason: 'disabled' };
    }
    // "Reportar falha" (M11): as queixas do dono ainda não atendidas sobre esta entrega entram na tarefa como instrução dele.
    const input: TaskInput = { ...plan.input, ownerFeedback: await this.#pendingFeedback(plan) };
    const taskId = uuidv7();
    const actor = `agent:${agent}`;
    const storeTask = Boolean(
      plan.discovery ||
      plan.insight ||
      plan.retention ||
      plan.instructor ||
      plan.custom ||
      plan.research,
    );
    // A camada (M11): só texto. Tarefa da loja não tem produto, então só valem as revisões de escopo `agent` e `all`.
    const prompt = this.#overlay
      ? await this.#overlay.compose(this.#pool, plan.prompt, {
          productId: storeTask ? null : plan.productId,
        })
      : baseOnly(plan.prompt);
    if (prompt.skipped.length > 0) {
      this.#log.warn({ agent, skipped: prompt.skipped }, 'revisões da camada que ficaram de fora');
    }
    const promptRecord = prompt.layerHash
      ? { prompt: { base: prompt.baseHash, layer: prompt.layerHash, revisions: prompt.revisions } }
      : {};

    const startedEvent = await withTransaction(this.#pool, async (tx) => {
      await tx.query(
        `INSERT INTO agent_tasks (id, step_id, product_id, agent, model, prompt_version, input, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'running')`,
        [
          taskId,
          plan.stepId,
          storeTask ? null : plan.productId,
          agent,
          settings.model,
          prompt.hash,
          JSON.stringify({ job: plan.record, taskInput: input, ...promptRecord }),
        ],
      );
      return emit(tx, {
        type: 'agent.task.started',
        subject: { type: 'agent_task', id: taskId },
        actor,
        payload: { taskId, agent, model: settings.model },
        correlationId: plan.correlationId,
        idempotencyKey: `agent-task-started:${taskId}`,
      });
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), settings.timeoutMs);
    const trace: ToolCallRecord[] = [];
    const ctx: ToolContext = {
      db: this.#pool,
      productId: plan.productId,
      taskId,
      agent,
      intake: plan.intake,
      inputs: plan.inputs,
      creativeId: plan.creativeId,
      adPlan: input.adPlan,
      insight: input.insight,
      retention: input.retention,
      learning: plan.instructor?.learning ?? null,
      ...(storeTask ? { ephemeral: true } : {}),
      fetcher: this.#fetcher,
      apify: this.#apify,
      winningHunter: this.#winningHunter,
      ...(agent === 'A2' ? { research: researchModeOf(input) } : {}),
      maxFetches: settings.maxFetches,
      maxAttachmentViews: settings.maxAttachmentViews,
      now: this.#clock,
      timeZone: this.#timeZone,
      log: this.#log,
      signal: controller.signal,
      ...(this.#root ? { root: this.#root } : {}),
      ...(prompt.files.size > 0 ? { overlayFiles: prompt.files } : {}),
    };
    const spec: AgentRunSpec = {
      agent,
      model: settings.model,
      systemPrompt: prompt.text,
      promptVersion: prompt.hash,
      taskPrompt: plan.custom ? customTaskPrompt(input) : taskPrompt(agent as OutputAgentId, input),
      input,
      outputSchema: plan.custom
        ? genericSchemaOf(plan.custom.contract)
        : jsonSchemaOf(agent as OutputAgentId),
      maxTurns: settings.maxTurns,
      maxBudgetMicros: settings.maxBudgetMicros,
      timeoutMs: settings.timeoutMs,
      // Um agente criado pela tela: só as ferramentas de leitura do catálogo, nenhuma nativa (ADR-049 §7, INV-001).
      builtinTools: plan.custom ? [] : AGENT_BUILTIN_TOOLS[agent as OutputAgentId],
      toolbox: traced(
        plan.custom
          ? buildToolboxOf(CUSTOM_AGENT_TOOLS, ctx, agent)
          : buildToolbox(agent as OutputAgentId, ctx),
        trace,
      ),
      signal: controller.signal,
    };

    const started = Date.now();
    let outcome: RunOutcome;
    try {
      // O teto de IA do dia (G-208; INV-011): com o gasto do dia no teto que o dono definiu, a tarefa termina aqui, sem chamar o modelo.
      const capped = await aiDailyCapReached(this.#pool, this.#clock(), this.#ownerTimeZone);
      outcome = capped
        ? await this.#refuseForDailyCap(capped, actor, plan.correlationId, startedEvent.id)
        : await this.#runner.run(spec);
    } catch (error) {
      outcome = {
        status: 'error',
        message: `o runner falhou: ${error instanceof Error ? error.message : 'erro desconhecido'}`,
        usage: EMPTY_USAGE,
      };
    } finally {
      clearTimeout(timer);
    }
    const usage: Usage = {
      ...outcome.usage,
      durationMs: outcome.usage.durationMs || Date.now() - started,
    };

    const judged = plan.custom
      ? judgeGeneric(plan.custom.contract, settings, outcome, usage)
      : await this.#judge(agent as OutputAgentId, settings, outcome, usage, ctx, trace, input);
    this.#log.info(
      {
        taskId,
        agent,
        status: judged.status,
        costUsdMicros: usage.costUsdMicros,
        tools: trace.length,
      },
      'tarefa de agente terminou',
    );

    try {
      const artifactId = await withTransaction(this.#pool, (tx) =>
        this.#persist(tx, {
          plan,
          taskId,
          agent,
          settings,
          usage,
          judged,
          causationId: startedEvent.id,
        }),
      );
      return { kind: 'finished', taskId, status: judged.status, artifactId };
    } catch (error) {
      if (error instanceof SupersededError) return { kind: 'skipped', reason: 'superseded' };
      throw error;
    }
  }

  /** O teto de IA do dia barrou a tarefa: o dono é avisado UMA vez por dia (`limit.breached`, crítico nos canais) e nada é gasto. */
  async #refuseForDailyCap(
    cap: DailyCapState,
    actor: string,
    correlationId: string,
    causationId: string,
  ): Promise<RunOutcome> {
    await emit(this.#pool, {
      type: 'limit.breached',
      subject: { type: 'limit', id: AI_DAILY_CAP_KEY },
      actor,
      payload: { limitKey: AI_DAILY_CAP_KEY, value: cap.capCents, observed: cap.spentCents },
      correlationId,
      causationId,
      idempotencyKey: `limit.breached:${AI_DAILY_CAP_KEY}:${cap.day}`,
    });
    this.#log.warn({ cap }, 'teto de IA do dia atingido: a tarefa não rodou');
    return {
      status: 'budget_exceeded',
      message: `o teto de IA do dia foi atingido (${cap.spentCents} de ${cap.capCents} centavos em ${cap.day}): a tarefa não rodou`,
      usage: EMPTY_USAGE,
    };
  }

  /**
   * As queixas do dono (`owner_feedback`) que a versão seguinte desta entrega ainda não atendeu (M11; ADR-049 §1; T-1105): da mesma linha da
   * entrega (o agente e o produto; o fluxo de e-mail; a retro) e feitas depois da última versão que deu certo. O texto vira a instrução do dono;
   * as citações dele ficam em `untrusted` (INV-004). O Instrutor e a análise da descoberta não refazem entrega nenhuma.
   */
  async #pendingFeedback(plan: TaskPlan): Promise<OwnerFeedbackInput[]> {
    if (plan.discovery || plan.instructor || plan.custom || plan.research) return [];
    let rows: { id: string; target_kind: string; target_id: string; text: string }[];
    if (plan.retention) {
      ({ rows } = await this.#pool.query(
        `SELECT f.id, f.target_kind, f.target_id, f.text
           FROM owner_feedback f JOIN retention_drafts d ON d.id = f.target_id
          WHERE f.target_kind = 'retention_draft' AND d.flow = $1
            AND NOT EXISTS (SELECT 1 FROM retention_drafts n WHERE n.flow = $1 AND n.created_at > f.created_at)
          ORDER BY f.created_at, f.id LIMIT 5`,
        [plan.retention.flow],
      ));
    } else if (plan.insight) {
      ({ rows } = await this.#pool.query(
        `SELECT f.id, f.target_kind, f.target_id, f.text
           FROM owner_feedback f
          WHERE f.target_kind = 'insight_report'
            AND NOT EXISTS (SELECT 1 FROM insight_reports n WHERE n.created_at > f.created_at)
          ORDER BY f.created_at, f.id LIMIT 5`,
      ));
    } else {
      ({ rows } = await this.#pool.query(
        `SELECT f.id, f.target_kind, f.target_id, f.text
           FROM owner_feedback f
          WHERE f.agent = $1 AND f.product_id = $2
            AND NOT EXISTS (SELECT 1 FROM agent_tasks t
                             WHERE t.agent = $1 AND t.product_id = $2 AND t.status = 'succeeded' AND t.created_at > f.created_at)
          ORDER BY f.created_at, f.id LIMIT 5`,
        [plan.agent, plan.productId],
      ));
    }
    return rows.map((r) => {
      const said = splitOwnerText(r.text);
      return {
        feedbackId: r.id,
        target: { kind: r.target_kind, id: r.target_id },
        ownerInstruction: said.instruction,
        quotes: untrusted('owner_quotes', { quotes: said.quotes }),
      };
    });
  }

  /** O que cada provedor do pedido aceita, do `video-providers.yaml` (uma fonte só, G-112). Sem rodada, nada. */
  #providerLimits(job: AgentJob): ProviderLimits[] {
    const round = job.creativeRound;
    if (!round) return [];
    const catalog = this.#videoProviders;
    if (!catalog) {
      throw new Error(
        'o runtime não tem o catálogo de provedores de vídeo (video-providers.yaml), mas a tarefa traz uma rodada de criativos',
      );
    }
    return round.providers.map((id) => {
      const config = catalog.get(id);
      return {
        id,
        minSeconds: config.min_seconds,
        maxSeconds: config.max_seconds,
        allowedSeconds: allowedSeconds(config),
        imageToVideo: supportsImageToVideo(config),
      };
    });
  }

  // --- Duplicata e tarefa interrompida -----------------------------------------------------------------------------

  async #existingTask(
    job: AgentJob,
    settings: AgentSettings,
  ): Promise<'already_finished' | 'busy' | null> {
    // A idade vem do relógio do BANCO (o mesmo que carimbou `created_at`): o relógio deste processo pode estar defasado.
    const { rows } = await this.#pool.query<{ id: string; status: string; age_ms: number }>(
      `SELECT id, status, (extract(epoch FROM (now() - created_at)) * 1000)::bigint AS age_ms
         FROM agent_tasks WHERE step_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [job.stepId],
    );
    const last = rows[0];
    if (!last) return null;
    if (last.status !== 'running') return 'already_finished'; // o job chegou duas vezes: o trabalho já foi feito
    if (last.age_ms < settings.timeoutMs + this.#staleGraceMs) return 'busy';
    // A tarefa está parada além do prazo: o worker dela morreu. Fecha-a como erro e deixa o job seguir.
    const closed = await this.#pool.query(
      `UPDATE agent_tasks SET status = 'error', error = $2, finished_at = now() WHERE id = $1 AND status = 'running'`,
      [last.id, 'a tarefa foi interrompida (o processo parou antes de terminar)'],
    );
    this.#log.warn({ taskId: last.id, closed: closed.rowCount }, 'tarefa interrompida reaberta');
    return null;
  }

  /**
   * A auditoria de um vídeo pode ser pedida de novo DEPOIS de uma tentativa que falhou (o motor decide quantas vezes), mas nunca
   * depois de uma que deu certo, nem para um vídeo que já saiu da fila do Auditor.
   */
  async #creativeAuditState(
    job: CreativeAuditJob,
    settings: AgentSettings,
  ): Promise<'already_finished' | 'busy' | 'superseded' | null> {
    const creative = await this.#pool.query<{ status: string; audit_verdict: string | null }>(
      `SELECT status, audit_verdict FROM creatives WHERE id = $1 AND product_id = $2`,
      [job.creativeId, job.productId],
    );
    const row = creative.rows[0];
    // O motor só enfileira vídeo do produto que existe: se não existe, algo está errado e o job tenta de novo.
    if (!row) throw new Error(`o vídeo ${job.creativeId} não existe no produto ${job.productId}`);
    if (row.status !== 'checked' || row.audit_verdict !== null) return 'superseded';

    const { rows } = await this.#pool.query<{ id: string; status: string; age_ms: number }>(
      `SELECT id, status, (extract(epoch FROM (now() - created_at)) * 1000)::bigint AS age_ms
         FROM agent_tasks
        WHERE agent = 'A5' AND step_id IS NULL AND product_id = $1 AND input #>> '{job,creativeId}' = $2
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [job.productId, job.creativeId],
    );
    const last = rows[0];
    if (!last) return null;
    if (last.status === 'succeeded') return 'already_finished';
    if (last.status !== 'running') return null; // a tentativa anterior falhou: o motor pediu outra
    if (last.age_ms < settings.timeoutMs + this.#staleGraceMs) return 'busy';
    await this.#pool.query(
      `UPDATE agent_tasks SET status = 'error', error = $2, finished_at = now() WHERE id = $1 AND status = 'running'`,
      [last.id, 'a tarefa foi interrompida (o processo parou antes de terminar)'],
    );
    return null;
  }

  async #previousAudit(job: AgentJob): Promise<PreviousAudit | null> {
    if (!job.reworkOfTask) return null;
    const { rows } = await this.#pool.query<{ output: unknown }>(
      `SELECT output FROM agent_tasks WHERE id = $1 AND product_id = $2 AND agent = 'A5'`,
      [job.reworkOfTask, job.productId],
    );
    const parsed = AuditVerdict.safeParse(rows[0]?.output);
    return parsed.success ? { verdict: parsed.data.verdict, issues: parsed.data.issues } : null;
  }

  // --- O julgamento da saída ---------------------------------------------------------------------------------------

  async #judge(
    agent: OutputAgentId,
    settings: AgentSettings,
    outcome: RunOutcome,
    usage: Usage,
    ctx: ToolContext,
    trace: readonly ToolCallRecord[],
    input: TaskInput,
  ): Promise<Judged> {
    const fail = (status: TaskStatus, message: string): Judged => ({
      status,
      message,
      output: null,
      extras: {},
    });
    if (outcome.status !== 'success') return fail(outcome.status, outcome.message);
    if (usage.costUsdMicros > settings.maxBudgetMicros) {
      return fail(
        'budget_exceeded',
        `o custo da tarefa (${usage.costUsdMicros} micro-dólares) passou do teto de ${settings.maxBudgetMicros}`,
      );
    }

    // O Instrutor: o que o contrato recusa por tocar política, teto, invariante, ferramenta, modelo ou credencial vira pedido de construção.
    if (agent === 'A10') return this.#judgeInstructor(outcome.output, ctx);

    const schema = AGENT_OUTPUTS[agent].schema;
    const parsed = schema.safeParse(outcome.output);
    if (!parsed.success) return fail('invalid_output', describeZod(parsed.error));
    const output = parsed.data as unknown;

    switch (agent) {
      case 'A1': {
        const brief = output as IntelBrief;
        const problems = intelBriefProblems(brief);
        if (problems.length > 0) return fail('invalid_output', joinProblems(problems));
        const evidence = await this.#evidenceOf(ctx.productId);
        const live = await readFacts(ctx);
        const plan = planFacts(
          brief.facts,
          evidence,
          live.map<LiveFact>((f) => ({
            id: f.id,
            key: f.key,
            value: f.value,
            unit: f.unit,
            class: f.class,
            verifiedBy: f.verifiedBy,
          })),
        );
        return { status: 'succeeded', message: null, output, extras: { facts: plan } };
      }
      case 'A2': {
        const selected = input.competitorSelection?.untrusted.content.urls;
        const urls = await this.#pool.query<{ url: string | null }>(
          `SELECT url FROM evidence WHERE product_id = $1 AND kind = 'competitor'`,
          [ctx.productId],
        );
        const problems = evidencePackProblems(output as never, {
          fetchedUrls: new Set(urls.rows.flatMap((r) => (r.url ? [normalizeUrl(r.url)] : []))),
          apifyOk: trace.some((t) => t.tool === 'apify_run' && t.ok),
          phase: selected ? { mode: 'extract', approvedUrls: selected } : { mode: 'list' },
        });
        if (problems.length > 0) return fail('invalid_output', joinProblems(problems));
        return { status: 'succeeded', message: null, output, extras: {} };
      }
      case 'A3': {
        const copy = output as CopyDoc;
        if (copy.status === 'OK') {
          const facts = await readFacts(ctx, { includeSuperseded: true });
          const refs: FactRef[] = facts.map((f) => ({
            id: f.id,
            productId: ctx.productId,
            key: f.key,
            class: f.class,
            supersededBy: f.supersededBy,
            value: f.value,
            unit: f.unit,
          }));
          const visualProblems = visualBlueprintProblems(
            copy.visual_blueprint,
            facts.map((f) => ({
              id: f.id,
              value: f.value,
              unit: f.unit,
              class: f.class,
              supersededBy: f.supersededBy,
            })),
            await this.#productImageUrls(ctx.productId),
          );
          if (visualProblems.length > 0)
            return fail('invalid_output', joinProblems(visualProblems));
          const styleProblems = copyStyleProblems(copy);
          if (styleProblems.length > 0) return fail('invalid_output', joinProblems(styleProblems));
          const report = checkClaims(pageClaims(copy), refs, ctx.productId);
          if (!report.ok) {
            return fail(
              'invalid_output',
              joinProblems(
                report.problems.map(
                  (p) =>
                    `${p.claimId} (${p.location}): ${p.message}. Use só ids de list_facts de classe FACT ou INFERENCE`,
                ),
              ),
            );
          }
        }
        return { status: 'succeeded', message: null, output, extras: {} };
      }
      case 'A4': {
        const fragment = output as HtmlFragment;
        const copyArtifact = await readArtifact(ctx, 'copy');
        const copy = copyArtifact ? CopyDoc.safeParse(copyArtifact.content) : null;
        const report = validateHtml(
          fragment.html,
          copy?.success ? { awareness: copy.data.strategy.awareness } : {},
        );
        // Nunca se guarda o HTML cru do agente: guarda-se o que o sanitizador devolve, e o relatório é o do código.
        const stored = HtmlFragment.safeParse({
          html: report.html,
          bytes: Buffer.byteLength(report.html),
          sections: report.sections,
          images_used: fragment.images_used.filter((i) => report.html.includes(i.url)),
          missing_assets: fragment.missing_assets,
          theme_gaps: fragment.theme_gaps,
          validation_report: {
            passed: report.passed,
            errors: report.errors.map((e) => `${e.code}: ${e.message}`.slice(0, 300)).slice(0, 50),
            self_check: fragment.validation_report.self_check,
          },
        });
        if (!stored.success) return fail('invalid_output', describeZod(stored.error));
        return { status: 'succeeded', message: null, output: stored.data, extras: {} };
      }
      case 'A5': {
        // Página, roteiro do brief ou UM vídeo: `runDeterministicAudit` escolhe pelo que a tarefa entregou.
        const model = output as AuditVerdict;
        const deterministic = await runDeterministicAudit(ctx);
        // Sem a auditoria do código o veredicto de um vídeo não vale (o alvo e o hash vêm dela): é defeito, e o motor repete.
        if (ctx.creativeId && !deterministic) {
          return fail('error', 'não consegui montar a auditoria determinística deste vídeo');
        }
        return {
          status: 'succeeded',
          message: null,
          output: mergeVerdicts(model, deterministic),
          extras: {},
        };
      }
      case 'A6': {
        const round = input.creativeRound;
        if (!round) return fail('error', 'a tarefa do A6 chegou sem a rodada de criativos');
        const [facts, existing] = await Promise.all([
          readFacts(ctx, { includeSuperseded: true }),
          readOwnConcepts(ctx.db, ctx.productId),
        ]);
        const problems = creativeBriefProblems(output as CreativeBrief, {
          sprintId: round.sprintId,
          roundConcepts: round.roundConcepts,
          providers: round.providers.map((p) => ({ id: p.id, allowedSeconds: p.allowedSeconds })),
          facts: facts.map((f) => ({ id: f.id, class: f.class, supersededBy: f.supersededBy })),
          existing: existing.map((c) => ({
            conceptId: c.conceptId,
            angle: c.angle,
            format: c.format,
            persona: c.persona,
            setting: c.setting,
            proofType: c.proofType,
            made: c.made,
          })),
        });
        if (problems.length > 0) return fail('invalid_output', joinProblems(problems));
        return { status: 'succeeded', message: null, output, extras: {} };
      }
      case 'A8': {
        // O relatório repete os números do motor da margem (nenhum vem do modelo) e não afirma o que não tem ferramenta para ver.
        if (!input.insight)
          return fail('error', 'a tarefa do A8 chegou sem a semana para explicar');
        const problems = insightReportProblems(output as InsightReport, input.insight);
        if (problems.length > 0) return fail('invalid_output', joinProblems(problems));
        return { status: 'succeeded', message: null, output, extras: {} };
      }
      case 'A9': {
        // O rascunho tem a forma pedida e não promete o que a política do dono não sustenta (oferta, prazo, devolução, garantia, frete).
        const round = input.retention;
        if (!round) return fail('error', 'a tarefa do A9 chegou sem o fluxo para escrever');
        const root = ctx.root ?? resourceRoot();
        const now = this.#clock();
        const problems = retentionDraftProblems(output as RetentionDraft, round, {
          facts: readPolicyFacts(now, root),
          shippingRatesDefined: shippingRatesDefinedIn(
            readFileSync(`${root}/knowledge/ops/shipping_policy.md`, 'utf8'),
          ),
          brands: buildBrandIndex(readFileSync(`${root}/knowledge/compliance/ip-terms.md`, 'utf8')),
          now,
        });
        if (problems.length > 0) return fail('invalid_output', joinProblems(problems));
        return { status: 'succeeded', message: null, output, extras: {} };
      }
      case 'A11': {
        // Só a forma e a coerência interna (evidência única, portão que aponta evidência que existe). A nota e a decisão NÃO são julgadas aqui:
        // o lote as recalcula do zero (`discovery/research.ts`, `@homefy/core`), e a conta do modelo serve só para medir a divergência.
        const problems = researchReportProblems(output as ResearchReport);
        if (problems.length > 0) return fail('invalid_output', joinProblems(problems));
        return { status: 'succeeded', message: null, output, extras: {} };
      }
      case 'A7': {
        // O envelope é o que o orquestrador calculou ao abrir o passo (o E2 com os tetos do dono); os criativos são relidos AGORA, do banco.
        const creatives = await readPlanCreatives(ctx.db, ctx.productId);
        const problems = adPlanProblems(output as AdTestPlan, {
          envelope: input.adPlan?.envelope ?? null,
          creatives,
        });
        if (problems.length > 0) return fail('invalid_output', joinProblems(problems));
        return { status: 'succeeded', message: null, output, extras: {} };
      }
    }
  }

  /** A saída do Instrutor no contexto da tarefa (`learning/instructor-check.ts`): válida, convertida em pedido de construção, ou inválida. */
  #judgeInstructor(raw: unknown, ctx: ToolContext): Judged {
    const learning = ctx.learning;
    if (!learning) {
      return {
        status: 'error',
        message: 'a tarefa do A10 chegou sem o caso',
        output: null,
        extras: {},
      };
    }
    const c = learning.case;
    const root = ctx.root ?? resourceRoot();
    const verdict = judgeInstructorOutput(raw, {
      mode: c.mode,
      agent: c.agent,
      feedbackId: c.feedback?.id ?? null,
      productId: c.productId,
      category: learning.category,
      files: new Map(learning.files.map((f) => [f.path, f.text])),
      ownerText: c.ownerText,
      disableRefusal: c.agent ? disableProblem(c.agent, this.#dependents.get(c.agent) ?? []) : null,
      ...(learning.newAgent
        ? {
            create: {
              takenSlugs: new Set(learning.newAgent.takenSlugs),
              exists: (path: string) => existsSync(`${root}/${path}`),
            },
          }
        : {}),
    });
    if (verdict.kind === 'invalid') {
      return {
        status: 'invalid_output',
        message: joinProblems(verdict.problems),
        output: null,
        extras: {},
      };
    }
    if (verdict.kind === 'converted') {
      this.#log.info(
        { agent: c.agent, needs: verdict.needs.map((n) => n.kind) },
        'a revisão do Instrutor tocava o que não é texto de agente: virou pedido de construção',
      );
    }
    return { status: 'succeeded', message: null, output: verdict.output, extras: {} };
  }

  async #evidenceOf(productId: string): Promise<EvidenceRef[]> {
    const { rows } = await this.#pool.query<EvidenceRef>(
      `SELECT id, kind, url FROM evidence WHERE product_id = $1 ORDER BY fetched_at DESC, id DESC`,
      [productId],
    );
    return rows;
  }

  // --- A gravação (uma transação) ----------------------------------------------------------------------------------

  async #persist(
    tx: PoolClient,
    args: {
      plan: TaskPlan;
      taskId: string;
      agent: TaskAgent;
      settings: AgentSettings;
      usage: Usage;
      judged: Judged;
      causationId: string;
    },
  ): Promise<string | null> {
    const { plan, taskId, agent, usage, judged, causationId } = args;
    const actor = `agent:${agent}`;
    const common = { correlationId: plan.correlationId, causationId };

    const update = await tx.query(
      `UPDATE agent_tasks
          SET status = $2, output = $3::jsonb, error = $4, num_turns = $5, input_tokens = $6, output_tokens = $7,
              cost_usd_micros = $8, duration_ms = $9, sdk_session_id = $10, finished_at = now()
        WHERE id = $1 AND status = 'running'`,
      [
        taskId,
        judged.status,
        judged.status === 'succeeded' ? JSON.stringify(judged.output) : null,
        judged.message,
        usage.numTurns,
        usage.inputTokens,
        usage.outputTokens,
        usage.costUsdMicros,
        usage.durationMs,
        usage.sdkSessionId,
      ],
    );
    if (update.rowCount !== 1) throw new SupersededError();

    // O custo da IA vai ao livro mesmo quando a tarefa falha: dinheiro gasto é dinheiro gasto (INV-010).
    if (usage.costUsdMicros > 0) {
      await tx.query(
        `INSERT INTO cost_ledger (id, provider, kind, units, cost_usd_micros, product_id, ref_type, ref_id)
         VALUES ($1, 'anthropic', 'llm', $2, $3, $4, 'agent_task', $5)`,
        [
          uuidv7(),
          usage.inputTokens + usage.outputTokens,
          usage.costUsdMicros,
          plan.discovery ||
          plan.insight ||
          plan.retention ||
          plan.instructor ||
          plan.custom ||
          plan.research
            ? null
            : plan.productId,
          taskId,
        ],
      );
    }

    let artifactId: string | null = null;
    if (judged.status === 'succeeded') {
      const kind =
        plan.discovery || plan.custom ? null : AGENT_OUTPUTS[agent as OutputAgentId].artifact;
      if (kind !== null) {
        artifactId = await this.#insertArtifact(tx, plan, taskId, kind, judged.output);
        await emit(tx, {
          type: 'artifact.created',
          subject: { type: 'artifact', id: artifactId },
          actor,
          payload: { kind, version: await this.#versionOf(tx, artifactId), artifactId },
          idempotencyKey: `artifact-created:${artifactId}`,
          ...common,
        });
        if (agent === 'A1' && judged.extras.facts) {
          await this.#insertFacts(tx, plan.productId, judged.extras.facts);
        }
        if (agent === 'A3') {
          const copy = judged.output as CopyDoc;
          if (copy.status === 'OK') await this.#insertClaims(tx, artifactId, copy);
        }
      }
      if (agent === 'A8' && plan.insight) {
        await this.#insertInsightReport(tx, plan.insight, taskId, judged.output as InsightReport, {
          actor,
          ...common,
        });
      }
      if (agent === 'A9' && plan.retention) {
        await this.#insertRetentionDraft(
          tx,
          plan.retention,
          taskId,
          judged.output as RetentionDraft,
          {
            actor,
            ...common,
          },
        );
      }
      // A proposta de um agente criado pela tela vira o cartão da decisão do dono (POL-AGENT-001): nada é executado (INV-001).
      if (plan.custom?.contract === 'AgentProposal') {
        await this.#insertOwnerDecision(tx, taskId, agent, judged.output as AgentProposal, {
          actor,
          ...common,
        });
      }
      if (agent === 'A10' && plan.instructor) {
        await this.#insertInstructorOutput(tx, taskId, judged.output as InstructorOutput, {
          actor,
          ...common,
        });
      }
      // O veredicto sobre UM vídeo não é sobre um artefato: o motor de criativos o lê na tarefa e emite `creative.audited`.
      if (agent === 'A5' && plan.creativeId === null) {
        const verdict = judged.output as AuditVerdict;
        await emit(tx, {
          type: 'audit.verdict',
          subject: { type: 'artifact', id: verdict.target.ref },
          actor,
          payload: {
            verdict: verdict.verdict,
            artifactId: verdict.target.ref,
            issues: verdict.issues.map((i) => ({
              ruleId: i.rule_id,
              check: i.check,
              severity: i.severity,
              location: i.location,
              ...(i.quote ? { quote: i.quote } : {}),
              fix: i.fix,
            })),
          },
          idempotencyKey: `audit-verdict:${taskId}`,
          ...common,
        });
      }
    }

    await emit(tx, {
      type: 'agent.task.finished',
      subject: { type: 'agent_task', id: taskId },
      actor,
      payload: {
        taskId,
        agent,
        model: args.settings.model,
        status: judged.status,
        costUsdMicros: usage.costUsdMicros,
      },
      idempotencyKey: `agent-task-finished:${taskId}`,
      ...common,
    });
    return artifactId;
  }

  /** A retro da semana: da loja, só-acréscimo, única por tipo e janela (G-176). Repetir a tarefa não duplica: o conflito não grava nem emite. */
  async #insertInsightReport(
    tx: PoolClient,
    round: InsightRound,
    taskId: string,
    report: InsightReport,
    meta: { actor: string; correlationId: string; causationId: string },
  ): Promise<void> {
    const id = uuidv7();
    const inserted = await tx.query(
      `INSERT INTO insight_reports (id, kind, window_key, period_from, period_to, headline, contribution_cents, content, content_hash, produced_by_task)
       VALUES ($1, 'weekly_retro', $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
       ON CONFLICT (kind, window_key) DO NOTHING`,
      [
        id,
        round.windowKey,
        round.periodFromUtc,
        round.periodToUtc,
        report.headline,
        report.margin_view.contribution_cents,
        JSON.stringify(report),
        contentHashOf(report),
        taskId,
      ],
    );
    if (inserted.rowCount !== 1) return;
    await emit(tx, {
      type: 'insight.report.created',
      subject: { type: 'insight_report', id },
      actor: meta.actor,
      payload: {
        reportId: id,
        kind: 'weekly_retro',
        windowKey: round.windowKey,
        periodFrom: round.periodFromUtc,
        periodTo: round.periodToUtc,
        headline: report.headline,
        contributionCents: report.margin_view.contribution_cents,
      },
      idempotencyKey: `insight-report-created:${round.windowKey}`,
      correlationId: meta.correlationId,
      causationId: meta.causationId,
    });
  }

  /** O rascunho de e-mail: da loja, só-acréscimo, uma versão por pedido (G-179). A versão é a seguinte à última do fluxo, escolhida sob trava. */
  async #insertRetentionDraft(
    tx: PoolClient,
    round: RetentionRound,
    taskId: string,
    draft: RetentionDraft,
    meta: { actor: string; correlationId: string; causationId: string },
  ): Promise<void> {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `retention:${round.flow}`,
    ]);
    const id = uuidv7();
    const inserted = await tx.query<{ version: number }>(
      `INSERT INTO retention_drafts (id, flow, version, request_id, flow_name, offer_id, content, content_hash, produced_by_task, brief)
       SELECT $1, $2, COALESCE(MAX(version), 0) + 1, $3, $4, $5, $6::jsonb, $7, $8, $9 FROM retention_drafts WHERE flow = $2
       ON CONFLICT (request_id) DO NOTHING
       RETURNING version`,
      [
        id,
        round.flow,
        round.requestId,
        draft.flow_name,
        draft.offer_id,
        JSON.stringify(draft),
        contentHashOf(draft),
        taskId,
        round.brief,
      ],
    );
    const version = inserted.rows[0]?.version;
    if (inserted.rowCount !== 1 || version === undefined) return;
    await emit(tx, {
      type: 'retention.draft.created',
      subject: { type: 'retention_draft', id },
      actor: meta.actor,
      payload: {
        draftId: id,
        flow: round.flow,
        version,
        emails: draft.emails.length,
        offerId: draft.offer_id,
      },
      idempotencyKey: `retention-draft-created:${round.requestId}`,
      correlationId: meta.correlationId,
      causationId: meta.causationId,
    });
  }

  /**
   * O que o Instrutor propôs (M11; ADR-049): uma revisão (só-acréscimo, "proposta" enquanto não houver decisão do dono) ou um pedido de
   * construção. Nada se aplica aqui: aplicar é do dono, pela API (INV-001). Uma tarefa grava uma coisa só.
   */
  async #insertInstructorOutput(
    tx: PoolClient,
    taskId: string,
    output: InstructorOutput,
    meta: { actor: string; correlationId: string; causationId: string },
  ): Promise<void> {
    const id = uuidv7();
    const common = { correlationId: meta.correlationId, causationId: meta.causationId };
    if (output.outcome === 'build_request') {
      const request = output.build_request;
      await tx.query(
        `INSERT INTO build_requests (id, agent, origin, title, content, content_hash, feedback_id, produced_by_task)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
        [
          id,
          request.agent,
          request.origin,
          request.title,
          JSON.stringify(request),
          contentHashOf(request),
          request.feedback_id,
          taskId,
        ],
      );
      await emit(tx, {
        type: 'build.requested',
        subject: { type: 'build_request', id },
        actor: meta.actor,
        payload: {
          buildRequestId: id,
          agent: request.agent,
          origin: request.origin,
          title: request.title,
        },
        idempotencyKey: `build-requested:${taskId}`,
        ...common,
      });
      return;
    }
    const revision = output.revision;
    // O validador conferiu: é o agente-alvo. Num `create` o código escolhe o número do agente novo (`U01`…, T-1109).
    const agent =
      revision.kind === 'create' ? await nextCustomAgentId(tx) : (revision.agent as string);
    await tx.query(
      `INSERT INTO agent_revisions (id, agent, kind, scope, scope_ref, paths, content, content_hash, feedback_id, produced_by_task)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
      [
        id,
        agent,
        revision.kind,
        revision.scope,
        revision.scope_ref,
        [...new Set(revision.changes.map((c) => c.path))],
        JSON.stringify(revision),
        contentHashOf(revision),
        revision.feedback_id,
        taskId,
      ],
    );
    // O cartão "Aprender isto?" (T-1106): a proposta `agent.apply_revision`, que só o dono cumpre (POL-LEARN-001). O prazo de partida é
    // curto; a regra o estende (o motor nunca encurta). O Instrutor só propõe esta ação (`proposals_instructor_only_learns`, INV-001).
    const proposalId = uuidv7();
    await tx.query(
      `INSERT INTO proposals (id, agent_task_id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, $2, 'agent:A10', 'agent.apply_revision', $3::jsonb, $4::jsonb, $5, 'low', 0, now() + interval '1 hour')`,
      [
        proposalId,
        taskId,
        JSON.stringify({ type: 'agent_revision', revisionId: id, agent }),
        JSON.stringify({
          revisionId: id,
          agent,
          kind: revision.kind,
          scope: revision.scope,
          scopeRef: revision.scope_ref,
        }),
        revision.owner_summary,
      ],
    );
    await emit(tx, {
      type: 'proposal.created',
      subject: { type: 'proposal', id: proposalId },
      actor: meta.actor,
      payload: { proposalId, actionType: 'agent.apply_revision', risk: 'low' },
      idempotencyKey: `proposal-created:${proposalId}`,
      ...common,
    });
    if (revision.kind === 'lesson') {
      await emit(tx, {
        type: 'lesson.proposed',
        subject: { type: 'agent_revision', id },
        actor: meta.actor,
        payload: {
          revisionId: id,
          agent,
          scope: revision.scope,
          rule: revision.rule ?? revision.owner_summary.slice(0, 300),
          feedbackId: revision.feedback_id,
        },
        idempotencyKey: `agent-revision-proposed:${taskId}`,
        ...common,
      });
    } else {
      // O Instrutor nunca propõe `enable` (só o "Reativar" da tela o grava, T-1109; o validador recusa).
      if (revision.kind === 'enable') throw new Error('o Instrutor não propõe reativar');
      await emit(tx, {
        type: 'agent.revision.proposed',
        subject: { type: 'agent_revision', id },
        actor: meta.actor,
        payload: {
          revisionId: id,
          agent,
          kind: revision.kind,
          scope: revision.scope,
          files: revision.changes.length,
        },
        idempotencyKey: `agent-revision-proposed:${taskId}`,
        ...common,
      });
    }
  }

  /** A decisão que um agente criado pela tela pede ao dono: a proposta `agent.owner_decision`, que a política transforma em cartão. */
  async #insertOwnerDecision(
    tx: PoolClient,
    taskId: string,
    agent: string,
    proposal: AgentProposal,
    meta: { actor: string; correlationId: string; causationId: string },
  ): Promise<void> {
    const proposalId = uuidv7();
    await tx.query(
      `INSERT INTO proposals (id, agent_task_id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, $2, $3, 'agent.owner_decision', $4::jsonb, $5::jsonb, $6, $7, $8, now() + interval '1 hour')`,
      [
        proposalId,
        taskId,
        `agent:${agent}`,
        JSON.stringify({ type: 'agent', agent }),
        JSON.stringify({
          agent,
          title: proposal.title,
          proposal: proposal.proposal,
          rationale: proposal.rationale,
          ownerNote: proposal.owner_note,
          evidence: proposal.evidence,
          assumptions: proposal.assumptions,
        }),
        proposal.proposal,
        proposal.risk,
        proposal.money_at_risk_cents,
      ],
    );
    await emit(tx, {
      type: 'proposal.created',
      subject: { type: 'proposal', id: proposalId },
      actor: meta.actor,
      payload: { proposalId, actionType: 'agent.owner_decision', risk: proposal.risk },
      idempotencyKey: `proposal-created:${proposalId}`,
      correlationId: meta.correlationId,
      causationId: meta.causationId,
    });
  }

  async #insertArtifact(
    tx: PoolClient,
    plan: TaskPlan,
    taskId: string,
    kind: ArtifactKind,
    content: unknown,
  ): Promise<string> {
    // Duas tarefas do mesmo produto e tipo não escolhem a mesma versão: a trava dura até o fim da transação.
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `artifact:${plan.productId}:${kind}`,
    ]);
    const next = await tx.query<{ next: number }>(
      `SELECT coalesce(max(version), 0) + 1 AS next FROM artifacts WHERE product_id = $1 AND kind = $2`,
      [plan.productId, kind],
    );
    const id = uuidv7();
    await tx.query(
      `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash, produced_by_task)
       VALUES ($1, $2, $3, $4, 'draft', $5::jsonb, $6, $7)`,
      [
        id,
        plan.productId,
        kind,
        next.rows[0]?.next ?? 1,
        JSON.stringify(content),
        contentHashOf(content),
        taskId,
      ],
    );
    return id;
  }

  async #versionOf(tx: PoolClient, artifactId: string): Promise<number> {
    const { rows } = await tx.query<{ version: number }>(
      'SELECT version FROM artifacts WHERE id = $1',
      [artifactId],
    );
    return rows[0]?.version ?? 1;
  }

  async #insertFacts(
    tx: PoolClient,
    productId: string,
    plan: NonNullable<Judged['extras']['facts']>,
  ): Promise<void> {
    const firstId = new Map<string, string>();
    for (const fact of plan.inserts) {
      const id = uuidv7();
      if (!firstId.has(fact.key)) firstId.set(fact.key, id);
      await tx.query(
        `INSERT INTO product_facts (id, product_id, key, value, unit, class, evidence_id)
         VALUES ($1, $2, $3, $4, $5, $6::fact_class, $7)`,
        [id, productId, fact.key, fact.value, fact.unit, fact.class, fact.evidenceId],
      );
    }
    for (const old of plan.supersede) {
      const replacement = firstId.get(old.key);
      if (!replacement) continue;
      await tx.query(
        'UPDATE product_facts SET superseded_by = $2 WHERE id = $1 AND superseded_by IS NULL',
        [old.id, replacement],
      );
    }
  }

  /**
   * As imagens REAIS do produto (as que a página do fornecedor mostrou): a lista de onde uma referência do roteiro visual pode vir. `null`
   * quando o produto ainda não tem página do fornecedor lida (não dá para conferir, e o validador não inventa a lista).
   */
  async #productImageUrls(productId: string): Promise<Set<string> | null> {
    const { rows } = await this.#pool.query<{ images: unknown }>(
      `SELECT extracted -> 'images' AS images FROM evidence
        WHERE product_id = $1 AND kind = 'supplier_page' ORDER BY fetched_at DESC LIMIT 1`,
      [productId],
    );
    const images = rows[0]?.images;
    if (!Array.isArray(images)) return null;
    return new Set(
      images.flatMap((i) =>
        typeof (i as { url?: unknown }).url === 'string'
          ? [normalizeUrl((i as { url: string }).url)]
          : [],
      ),
    );
  }

  async #insertClaims(tx: PoolClient, artifactId: string, copy: CopyDoc): Promise<void> {
    for (const claim of pageClaims(copy)) {
      await tx.query(
        `INSERT INTO copy_claims (artifact_id, claim_id, text, fact_ids) VALUES ($1, $2, $3, $4::uuid[])`,
        [artifactId, claim.claimId, claim.text, claim.factIds],
      );
    }
  }
}

/** O envio sintético das tarefas da loja (sem produto): as ferramentas não leem produto nenhum. */
const STORE_INTAKE: Intake = {
  sourceUrl: 'urn:homefy:store',
  supplier: 'store',
  market: 'US',
  notes: '',
  unitCostCents: null,
  sourceMode: 'owner_submission',
  discovery: null,
};

/** A chave de um pedido ao Instrutor: a mesma queixa (com o mesmo ajuste) ou o mesmo pedido de mudança não roda duas vezes. */
export const instructorKey = (job: InstructorJob): string =>
  job.kind === 'lesson'
    ? `lesson:${job.feedbackId}:${job.adjust?.revisionId ?? 'first'}`
    : `change:${job.requestId}`;

/** A fase do A2 pela entrada da tarefa: com concorrentes marcados pelo dono, extrai só esses; sem eles, só lista (D-20). */
function researchModeOf(input: TaskInput): NonNullable<ToolContext['research']> {
  const selected = input.competitorSelection?.untrusted.content.urls;
  return selected ? { mode: 'extract', approvedUrls: selected } : { mode: 'list' };
}

/** O próximo número de agente criado (`U01`…`U99`): um `create` por número, mesmo se rejeitado (nada se apaga). */
async function nextCustomAgentId(tx: PoolClient): Promise<string> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['agent-create']);
  const { rows } = await tx.query<{ n: number | null }>(
    `SELECT max(substring(agent FROM 2)::int) AS n FROM agent_revisions WHERE kind = 'create'`,
  );
  const next = (rows[0]?.n ?? 0) + 1;
  if (next > 99) throw new Error('não há mais número de agente criado (U01 a U99)');
  return `U${String(next).padStart(2, '0')}`;
}

/** A saída de um agente criado pela tela: o contrato genérico dele, e só (sem regra de domínio além do esquema, INV-005). */
function judgeGeneric(
  contract: GenericContract,
  settings: AgentSettings,
  outcome: RunOutcome,
  usage: Usage,
): Judged {
  const fail = (status: TaskStatus, message: string): Judged => ({
    status,
    message,
    output: null,
    extras: {},
  });
  if (outcome.status !== 'success') return fail(outcome.status, outcome.message);
  if (usage.costUsdMicros > settings.maxBudgetMicros) {
    return fail(
      'budget_exceeded',
      `o custo da tarefa (${usage.costUsdMicros} micro-dólares) passou do teto de ${settings.maxBudgetMicros}`,
    );
  }
  const schema = contract === 'AgentNote' ? AgentNoteSchema : AgentProposalSchema;
  const parsed = schema.safeParse(outcome.output);
  if (!parsed.success) return fail('invalid_output', describeZod(parsed.error));
  return { status: 'succeeded', message: null, output: parsed.data, extras: {} };
}

/** O JSON Schema do contrato genérico de um agente criado pela tela. */
export function genericSchemaOf(contract: GenericContract): Record<string, unknown> {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(
    contract === 'AgentNote' ? AgentNoteSchema : AgentProposalSchema,
  ) as Record<string, unknown>;
  return schema;
}

/** O JSON Schema que o SDK recebe: gerado do mesmo zod que valida depois. */
export function jsonSchemaOf(agent: OutputAgentId): Record<string, unknown> {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(AGENT_OUTPUTS[agent].schema) as Record<
    string,
    unknown
  >;
  return schema;
}

export type { TaskInput };

const MISSING_LABEL: Readonly<Record<string, string>> = {
  unit_cost: 'o custo unitário',
  shipping_cost: 'o frete',
  supplier: 'o fornecedor',
};

/** Traduz o `IntelBrief` do A1 para a linha da tela (G-153: curta, pt-BR): TEST recomenda; NEEDS_DATA espera; o resto fica de fora. */
export function analysisOf(brief: IntelBrief, candidate: CandidateInput): CandidateAnalysis {
  const days = candidate.evidence.ad.daysRunning;
  const signals = days === null ? '' : ` Anúncio rodando há ${days} dias.`;
  // A conformidade vence tudo (T-523, INV-011): uma trava `red` tira o candidato de vez, mesmo que o dado do custo também falte.
  const verdict = gatePrecedence(brief);
  if (verdict.outcome === 'blocked_compliance') {
    return {
      status: 'dismissed',
      score: brief.total,
      reason: verdict.reason.slice(0, 300),
      briefArtifactId: null,
    };
  }
  switch (brief.decision) {
    case 'TEST':
      return {
        status: 'recommended',
        score: brief.total,
        reason: `Recomendado: nota ${brief.total}.${signals}`.slice(0, 300),
        briefArtifactId: null,
      };
    case 'NEEDS_DATA': {
      const what = brief.missing_data.map((m) => MISSING_LABEL[m.field] ?? m.field).join(', ');
      return {
        status: 'needs_data',
        score: brief.total,
        reason: `Falta ${what || 'um dado'} para decidir.`.slice(0, 300),
        briefArtifactId: null,
      };
    }
    case 'KIT_ONLY':
      return {
        status: 'dismissed',
        score: brief.total,
        reason: `Só serve em kit (nota ${brief.total}).`,
        briefArtifactId: null,
      };
    case 'ASK_OWNER':
      return {
        status: 'dismissed',
        score: brief.total,
        reason: `Precisa da sua decisão antes (nota ${brief.total}).`,
        briefArtifactId: null,
      };
    case 'REJECT':
      return {
        status: 'dismissed',
        score: brief.total,
        reason: `Descartado pelo A1 (nota ${brief.total}).`,
        briefArtifactId: null,
      };
  }
}
