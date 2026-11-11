/**
 * O orquestrador (T-202, IMPLEMENTATION.md §7; ADR-033). Roda no `alfred-scheduler`, como `scheduler_rw`, SEM LLM e SEM token
 * externo. Ele nunca executa trabalho: lê o estado de uma execução, decide o próximo passo pelo playbook (`resolveNext`,
 * função pura) e enfileira esse passo. Toda a inteligência de negócio está nos playbooks e nos agentes.
 *
 * `advance(runId)` é a única porta de andamento, e é idempotente e "de nível" (não de borda): em vez de confiar no evento que
 * o acordou, relê o estado de verdade (a tarefa do agente terminou? a proposta mudou de status?) e então decide. Por isso
 * pode ser chamado por qualquer gatilho, em qualquer ordem e mais de uma vez:
 *   1. o evento que inicia o playbook (`product.submitted`);
 *   2. o evento que encerra um passo (`agent.task.finished`, `policy.decided`, `approval.decided`, `approval.expired`);
 *   3. a varredura de 1 minuto, que reencontra execuções paradas (um evento perdido, um processo que caiu).
 * A linha da execução é travada (`FOR UPDATE`, esperando, não pulando: um pedido de avanço nunca se perde) e o passo novo
 * nasce com `UNIQUE (run_id, step_key, attempt)`: chamar duas vezes, ou de dois workers, não cria passo duplicado.
 *
 * Tudo o que muda (passo, estágio do produto, proposta, evento no Ledger, job do agente) acontece NA MESMA transação: ou a
 * execução andou inteira, ou não andou (INV-003, INV-009). O padrão seguro é parar (INV-011).
 */
import { parsePayload, type AGENT_IDS, type RunControlRefusal } from '@homefy/contracts';
import {
  AGENT_OUTPUTS,
  AgentJob,
  type AdPlanRound,
  Intake,
  outputLabel,
  type ArtifactRef,
  type OutputAgentId,
} from '@homefy/contracts/agents';
import {
  PROPOSAL_CONTRACTS,
  isProposalAction,
  parseProposalParts,
  type ProposalActionType,
} from '@homefy/contracts/proposals';
import type { ProductStage } from '@homefy/contracts';
import { InvariantError, uuidv7 } from '@homefy/core';
import { getKillswitch, withTransaction, type Pool, type Queryable } from '@homefy/db';
import { storeToday, toAdPlanRound } from '../ads/envelope';
import { ADS_PLAN_START_STAGES, adsPlanReadiness, hasActiveAdsRun } from '../ads/preflight';
import type { CreativesConfig } from '../creatives/config';
import {
  CREATIVE_START_STAGES,
  hasActiveCreativeRun,
  lastIntake,
  missingForCreatives,
} from '../creatives/preflight';
import { emit } from '../ledger/emit';
import type { StoredEvent } from '../ledger/event-job';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { approvedCompetitorUrls } from '../research/approve-competitors';
import {
  EngineRefusal,
  engineRegistry,
  type EngineContext,
  type EngineRegistry,
  type StepEngine,
} from './engines';
import type {
  EnginePlaybookStep,
  LoadedPlaybook,
  PlaybookRegistry,
  ProposalPlaybookStep,
} from './playbook-loader';
import { describeOutcome, outcomeMissing } from './outcome-text';
import { insertSystemProposal } from './proposal-store';
import { ORCHESTRATOR_QUEUES } from './queues';
import {
  describeBlock,
  planStop,
  relaunchLast,
  resolveNext,
  type BlockReason,
  type Decision,
  type Failure,
  type StepOutcome,
  type StepRecord,
  type Verdict,
  type WorkStep,
} from './resolve';
import {
  closeStep,
  costOfRun,
  insertStep,
  loadSteps,
  lockRun,
  markStepRunning,
  setWaitingOutcome,
  updateRun,
  type RunContext,
  type RunRow,
  type RunState,
  type StepRow,
} from './store';

type Tx = Queryable;

/** Criar o produto na loja como RASCUNHO (ADR-059, RECONCILIATION G-202): a proposta que vem ANTES da página quando o produto não existe lá. */
const ACTION_CREATE_DRAFT = 'shopify.create_draft_product' satisfies ProposalActionType;
/** O título num texto de uma linha para o dono (dado do produto: entra como texto, nunca como instrução, INV-004). */
const oneLineTitle = (title: string | undefined): string =>
  (title ?? 'produto').replace(/\s+/g, ' ').trim().slice(0, 120) || 'produto';
type StartDecision = Extract<Decision, { kind: 'start' }>;
type FinishDecision = Extract<Decision, { kind: 'finish' }>;
type CompleteDecision = Extract<Decision, { kind: 'complete' }>;

export type AdvanceResult =
  | { outcome: 'missing' | 'inactive' | 'frozen' }
  | { outcome: 'waiting'; state: RunState; stepKey: string | null }
  | { outcome: 'started'; stepKey: string; attempt: number; stepId: string; state: RunState }
  | { outcome: 'blocked'; reason: BlockReason | null; terminal: string }
  | { outcome: 'finished' | 'completed'; state: RunState };

export type StartResult =
  | { started: true; runId: string }
  | {
      started: false;
      reason:
        | 'no_playbook'
        | 'bad_subject'
        | 'already_started'
        | 'active_run_exists'
        // Criativos (M5): o produto não está num estágio que aceita uma rodada, falta o que o A6 lê ou o envio que originou o produto.
        | 'bad_stage'
        | 'not_ready'
        | 'no_intake';
      runId?: string;
      /** Em português, para o dono: o que falta (só nos recusos dos criativos). */
      detail?: string;
    };

export type ControlResult =
  | { applied: true; command: 'cancel' | 'retry' }
  | {
      applied: false;
      reason: RunControlRefusal;
    };

export interface SweepResult {
  advanced: number;
  failed: number;
}

export interface OrchestratorOptions {
  /** Pool do papel `scheduler_rw`. */
  pool: Pool;
  jobs: JobQueue;
  playbooks: PlaybookRegistry;
  logger?: Logger;
  /** Relógio do SLA. Os testes passam um fixo. */
  clock?: () => Date;
  /** Quanto tempo uma proposta criada pelo orquestrador espera por política, aprovação e execução, em segundos. */
  proposalTtlSeconds?: number;
  /**
   * Os motores dos passos `engine` (M5): código determinístico que roda na transação do avanço. Todo motor que um playbook carregado
   * usa precisa estar aqui, senão o orquestrador não sobe (um fluxo de produção com defeito não pode sobrar para o meio de uma execução).
   */
  engines?: readonly StepEngine[];
  /**
   * Os parâmetros de `knowledge/ops/creatives.yaml` (M5): o tamanho da rodada e o início automático. Obrigatório para quem carrega um
   * playbook disparado por `creatives.requested`.
   */
  creatives?: CreativesConfig;
  /** O fuso da loja (M6): escolhe o multiplicador sazonal do CPM do envelope. Obrigatório para quem carrega um playbook disparado por `ads.plan.requested`. */
  storeTimeZone?: string;
}

/** Como o dono vê cada agente (no Pipeline e no feed). */
const AGENT_NAMES: Record<(typeof AGENT_IDS)[number], string> = {
  A0: 'Alfred',
  A1: 'Analista de Produto',
  A2: 'Pesquisador de Mercado',
  A3: 'Estrategista e Redator',
  A4: 'Construtor de Página',
  A5: 'Auditor',
  A6: 'Diretor de Criação',
  A7: 'Estrategista de Anúncios',
  A8: 'Analista de Insights',
  A9: 'Redator de Retenção',
  A10: 'Instrutor',
  A11: 'Research',
};

const DEFAULT_PROPOSAL_TTL_SECONDS = 86_400;
/** O cartão de um resultado terminal (M12; ADR-054 ponto 6) e os motivos de parada que o abrem. */
const ACTION_RESOLVE_OUTCOME = 'product.resolve_outcome' as const;
const OUTCOME_OF_REASON: Readonly<
  Partial<Record<BlockReason, 'ASK_OWNER' | 'NEEDS_DATA' | 'KIT_ONLY' | 'THIN_FACTS'>>
> = {
  decision_ask_owner: 'ASK_OWNER',
  decision_needs_data: 'NEEDS_DATA',
  decision_kit_only: 'KIT_ONLY',
  thin_facts: 'THIN_FACTS',
};
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `s20261016-3fa9c1`: a data do pedido e um sufixo do evento que o criou (único por pedido, igual a cada reentrega). */
export const sprintIdOf = (now: Date, eventId: string): string =>
  `s${now.toISOString().slice(0, 10).replaceAll('-', '')}-${eventId.replaceAll('-', '').slice(-6)}`;
/** Quantos passos de motor seguidos um único avanço atravessa (um motor que termina na hora leva ao seguinte na mesma transação). */
const MAX_ENGINE_HOPS = 8;
/** O que o dono lê no feed enquanto o motor trabalha. */
const ENGINE_LABELS: Record<EnginePlaybookStep['engine'], string> = {
  'research.approve_competitors': 'Esperando você marcar os concorrentes a seguir',
  'page.produce_assets': 'Gerando as imagens da página',
  'page.approve_assets': 'Esperando você marcar as imagens da página',
  'creatives.approve_round': 'Esperando a sua aprovação da rodada de criativos',
  'creatives.produce': 'Gerando os vídeos dos criativos',
  'creatives.review': 'Esperando a sua revisão dos vídeos',
  'ads.propose_test': 'Esperando a sua aprovação do rascunho dos anúncios (tudo pausado)',
};
const VERDICTS: readonly Verdict[] = ['PASS', 'REWORK', 'BLOCK'];

interface TaskRow {
  id: string;
  status: 'running' | 'succeeded' | 'invalid_output' | 'budget_exceeded' | 'error';
  output: Record<string, unknown> | null;
  error: string | null;
  created_at: Date;
}

export class Orchestrator {
  readonly #pool: Pool;
  readonly #jobs: JobQueue;
  readonly #playbooks: PlaybookRegistry;
  readonly #log: Logger;
  readonly #clock: () => Date;
  readonly #proposalTtl: number;
  readonly #engines: EngineRegistry;
  readonly #creatives: CreativesConfig | undefined;
  readonly #storeTimeZone: string | undefined;

  constructor(options: OrchestratorOptions) {
    this.#pool = options.pool;
    this.#jobs = options.jobs;
    this.#playbooks = options.playbooks;
    this.#log = options.logger ?? noopLogger;
    this.#clock = options.clock ?? (() => new Date());
    this.#proposalTtl = options.proposalTtlSeconds ?? DEFAULT_PROPOSAL_TTL_SECONDS;
    this.#engines = engineRegistry(options.engines ?? []);
    this.#creatives = options.creatives;
    this.#storeTimeZone = options.storeTimeZone;
    if (
      !this.#creatives &&
      this.#playbooks.all().some((pb) => pb.definition.trigger.event === 'creatives.requested')
    ) {
      throw new Error(
        'playbook de criativos sem parâmetros: passe os de knowledge/ops/creatives.yaml ao orquestrador',
      );
    }
    if (
      !this.#storeTimeZone &&
      this.#playbooks.all().some((pb) => pb.definition.trigger.event === 'ads.plan.requested')
    ) {
      throw new Error(
        'playbook de anúncios sem o fuso da loja: passe `storeTimeZone` ao orquestrador',
      );
    }
    const missing = this.#playbooks
      .all()
      .flatMap((pb) =>
        pb.definition.steps.flatMap((step) =>
          step.kind === 'engine' && !this.#engines.has(step.engine)
            ? [
                `${pb.definition.id}/${step.key} usa o motor ${step.engine}, que não está registrado`,
              ]
            : [],
        ),
      );
    if (missing.length > 0) throw new Error(`playbook sem motor:\n  - ${missing.join('\n  - ')}`);
  }

  #engineFor(id: EnginePlaybookStep['engine']): StepEngine {
    const engine = this.#engines.get(id);
    if (!engine) throw new InvariantError(`o motor ${id} não está registrado`);
    return engine;
  }

  /** Grava no banco as versões dos playbooks carregados (é o que deixa uma execução antiga seguir com o playbook dela). */
  async register(): Promise<void> {
    await this.#playbooks.register(this.#pool);
  }

  // --- Entrada: o que cada evento significa -----------------------------------------------------------------------

  /** O que fazer com um evento roteado para o orquestrador. Cada ramo relê o estado: o evento só diz ONDE olhar. */
  async handleEvent(event: StoredEvent): Promise<void> {
    switch (event.type) {
      case 'product.submitted': {
        const result = await this.startFromEvent(event);
        if (!result.started)
          this.#log.info(
            { eventId: event.id, reason: result.reason },
            'envio não iniciou execução',
          );
        return;
      }
      case 'creatives.requested': {
        const result = await this.startFromEvent(event);
        if (!result.started)
          this.#log.info(
            { eventId: event.id, reason: result.reason, detail: result.detail },
            'pedido de criativos não iniciou execução',
          );
        return;
      }
      case 'ads.plan.requested': {
        const result = await this.startFromEvent(event);
        if (!result.started)
          this.#log.info(
            { eventId: event.id, reason: result.reason, detail: result.detail },
            'pedido de plano de anúncios não iniciou execução',
          );
        return;
      }
      case 'page.published':
        await this.#autostartCreatives(event);
        return;
      // O que acontece com um vídeo acorda a execução que o pediu: o motor do passo relê as linhas e diz se terminou.
      case 'creative.ready':
      case 'creative.checked':
      case 'creative.audited':
      case 'creative.reviewed':
      case 'creative.failed': {
        const { rows } = await this.#pool.query<{ run_id: string | null }>(
          'SELECT run_id FROM creatives WHERE id = $1',
          [event.subject_id],
        );
        if (rows[0]?.run_id) await this.advance(rows[0].run_id, event.id);
        return;
      }
      case 'agent.task.finished': {
        const { taskId } = parsePayload('agent.task.finished', event.payload);
        const { rows } = await this.#pool.query<{ run_id: string }>(
          `SELECT s.run_id FROM agent_tasks t JOIN workflow_steps s ON s.id = t.step_id WHERE t.id = $1`,
          [taskId],
        );
        // Tarefa sem passo (o Alfred conversando, por exemplo) não pertence a nenhuma execução.
        if (rows[0]) await this.advance(rows[0].run_id, event.id);
        return;
      }
      case 'policy.decided':
      case 'approval.decided':
      case 'approval.expired': {
        const { proposalId } = parsePayload(event.type, event.payload);
        const { rows } = await this.#pool.query<{ run_id: string | null }>(
          'SELECT run_id FROM proposals WHERE id = $1',
          [proposalId],
        );
        if (rows[0]?.run_id) await this.advance(rows[0].run_id, event.id);
        return;
      }
      // G-70: o executor terminou a escrita, falhou ou a desfez. O evento só diz ONDE olhar: a execução que pediu a proposta relê
      // o estado dela (`executed` fecha o passo e leva o produto a PUBLISHED; `failed` o bloqueia com o motivo que o executor registrou).
      case 'action.succeeded':
      case 'action.failed': {
        const { actionId } = parsePayload(event.type, event.payload);
        const owner = await this.#ownerOfAction(actionId);
        // Uma reversão pedida pelo dono não tem execução de playbook: não há o que andar.
        if (owner?.runId) await this.advance(owner.runId, event.id);
        return;
      }
      case 'action.rolled_back':
        await this.#onRolledBack(event);
        return;
      case 'run.control_requested': {
        const result = await this.control(event);
        if (!result.applied)
          this.#log.warn({ eventId: event.id, reason: result.reason }, 'comando do dono ignorado');
        return;
      }
      default:
        this.#log.warn(
          { eventId: event.id, type: event.type },
          'evento sem tratamento no orquestrador',
        );
    }
  }

  // --- Início ---------------------------------------------------------------------------------------------------

  /**
   * O evento que dispara um playbook → uma execução nova dele. Idempotente por evento. `product.submitted` abre o fluxo da página
   * (M2); `creatives.requested` abre o dos criativos (M5), para um produto que já está no ar.
   */
  async startFromEvent(event: StoredEvent): Promise<StartResult> {
    const pb = this.#playbooks.forTrigger(event.type);
    if (!pb) return { started: false, reason: 'no_playbook' };
    if (!UUID_PATTERN.test(event.subject_id)) return { started: false, reason: 'bad_subject' };
    if (event.type === 'creatives.requested') return this.#startCreatives(event, pb);
    if (event.type === 'ads.plan.requested') return this.#startAds(event, pb);
    return this.#startSales(event, pb);
  }

  async #startSales(event: StoredEvent, pb: LoadedPlaybook): Promise<StartResult> {
    const intake = Intake.parse(event.payload);
    return withTransaction(this.#pool, async (tx) => {
      const prior = await this.#priorRun(tx, event);
      if (prior) return prior;
      const product = await tx.query<{ id: string }>('SELECT id FROM products WHERE id = $1', [
        event.subject_id,
      ]);
      if (!product.rows[0]) {
        // O envio grava o produto e o evento na mesma transação: produto ausente é defeito, e o job tenta de novo.
        throw new InvariantError(`o produto ${event.subject_id} do envio ${event.id} não existe`);
      }
      return this.#openRun(tx, event, pb, { intake, startedByEvent: event.id }, 'INTAKE');
    });
  }

  /**
   * Um pedido de criativos só abre execução para um produto que a página já pôs no ar, que tem o que o A6 lê (Intel Brief e copy
   * auditada) e que veio de um envio (o job do agente leva o `intake`). Recusar aqui custa nada; o Jarvis dá a mesma resposta ANTES de
   * emitir o evento (`POST /api/products/:id/creatives`), então este é o segundo portão, não o primeiro.
   */
  async #startCreatives(event: StoredEvent, pb: LoadedPlaybook): Promise<StartResult> {
    const config = this.#creatives;
    if (!config) {
      throw new InvariantError('o orquestrador não recebeu os parâmetros de criativos');
    }
    const request = parsePayload('creatives.requested', event.payload);
    return withTransaction(this.#pool, async (tx) => {
      const prior = await this.#priorRun(tx, event);
      if (prior) return prior;
      const product = await tx.query<{ stage: ProductStage }>(
        'SELECT stage FROM products WHERE id = $1 FOR UPDATE',
        [event.subject_id],
      );
      const stage = product.rows[0]?.stage;
      if (!stage) {
        throw new InvariantError(`o produto ${event.subject_id} do pedido ${event.id} não existe`);
      }
      // Uma rodada que anda (ou parou à espera do dono) já mudou o estágio do produto: a resposta certa é "já há uma", não "estágio errado" (G-125).
      if (await hasActiveCreativeRun(tx, event.subject_id)) {
        return { started: false, reason: 'active_run_exists' } as const;
      }
      if (!CREATIVE_START_STAGES.includes(stage)) {
        return {
          started: false,
          reason: 'bad_stage',
          detail: `O produto está em ${stage}: criativos só depois de a página estar no ar.`,
        } as const;
      }
      const intake = await lastIntake(tx, event.subject_id);
      if (!intake) {
        return {
          started: false,
          reason: 'no_intake',
          detail:
            'Este produto não passou pelo envio do Alfred: não há o que o Diretor de Criação ler.',
        } as const;
      }
      const missing = await missingForCreatives(tx, event.subject_id);
      if (missing) return { started: false, reason: 'not_ready', detail: missing } as const;

      const context: RunContext = {
        intake,
        startedByEvent: event.id,
        creative: {
          sprintId: sprintIdOf(this.#clock(), event.id),
          roundConcepts: config.round.concepts,
          providers: request.providers,
          note: request.note,
          source: request.source,
          stageBefore: stage,
        },
      };
      // O estágio muda com o primeiro passo (CREATIVE_BRIEF): o produto não volta a INTAKE só porque uma rodada começou.
      return this.#openRun(tx, event, pb, context, null);
    });
  }

  /**
   * Um pedido de plano só abre execução para um produto com criativos aprovados (`AD_TEST_READY`), com a margem e os tetos do dono fechados
   * (o E2 devolve o envelope) e que veio de um envio (o job do agente leva o `intake`). Recusar aqui custa nada; a rota dá a mesma resposta
   * ANTES de emitir o evento, então este é o segundo portão (as conferências são as de `ads/preflight.ts`).
   */
  async #startAds(event: StoredEvent, pb: LoadedPlaybook): Promise<StartResult> {
    const request = parsePayload('ads.plan.requested', event.payload);
    return withTransaction(this.#pool, async (tx) => {
      const prior = await this.#priorRun(tx, event);
      if (prior) return prior;
      const product = await tx.query<{ stage: ProductStage }>(
        'SELECT stage FROM products WHERE id = $1 FOR UPDATE',
        [event.subject_id],
      );
      const stage = product.rows[0]?.stage;
      if (!stage) {
        throw new InvariantError(`o produto ${event.subject_id} do pedido ${event.id} não existe`);
      }
      if (await hasActiveAdsRun(tx, event.subject_id)) {
        return { started: false, reason: 'active_run_exists' } as const;
      }
      if (!ADS_PLAN_START_STAGES.includes(stage)) {
        return {
          started: false,
          reason: 'bad_stage',
          detail: `O produto está em ${stage}: o plano de anúncios só vem depois de os criativos serem aprovados.`,
        } as const;
      }
      const intake = await lastIntake(tx, event.subject_id);
      if (!intake) {
        return {
          started: false,
          reason: 'no_intake',
          detail:
            'Este produto não passou pelo envio do Alfred: não há o que o Estrategista de Anúncios leia.',
        } as const;
      }
      const readiness = await adsPlanReadiness(
        tx,
        event.subject_id,
        storeToday(this.#clock(), this.#storeTimeZone as string),
      );
      if (!readiness.ready) {
        return { started: false, reason: 'not_ready', detail: readiness.message } as const;
      }
      const context: RunContext = {
        intake,
        startedByEvent: event.id,
        ads: { note: request.note, stageBefore: stage },
      };
      // O estágio é o mesmo do primeiro passo (AD_TEST_READY): o produto não muda só porque um plano começou.
      return this.#openRun(tx, event, pb, context, null);
    });
  }

  async #priorRun(tx: Tx, event: StoredEvent): Promise<StartResult | null> {
    const prior = await tx.query<{ id: string }>(
      `SELECT id FROM workflow_runs WHERE context ->> 'startedByEvent' = $1`,
      [event.id],
    );
    return prior.rows[0]
      ? { started: false, reason: 'already_started', runId: prior.rows[0].id }
      : null;
  }

  /** Cria a execução, trava a linha e dá o primeiro passo. `initialStage`: o estágio com que o fluxo começa, se ele muda o produto. */
  async #openRun(
    tx: Tx,
    event: StoredEvent,
    pb: LoadedPlaybook,
    context: RunContext,
    initialStage: ProductStage | null,
  ): Promise<StartResult> {
    const runId = uuidv7();
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO workflow_runs
         (id, playbook_id, playbook_version, playbook_hash, subject_type, subject_id, state, context,
          correlation_id, sla_due_at)
       VALUES ($1, $2, $3, $4, 'product', $5, 'running', $6::jsonb, $7, now() + make_interval(mins => $8))
       ON CONFLICT DO NOTHING RETURNING id`,
      [
        runId,
        pb.definition.id,
        pb.definition.version,
        pb.hash,
        event.subject_id,
        JSON.stringify(context),
        event.correlation_id,
        pb.definition.sla_minutes,
      ],
    );
    // O índice único "uma execução ativa por playbook e produto" recusou: já há uma andando para este produto.
    if (!inserted.rows[0]) return { started: false, reason: 'active_run_exists' };

    const run = (await lockRun(tx, runId)) as RunRow;
    if (initialStage) {
      await this.#setStage(
        tx,
        run,
        initialStage,
        `playbook ${pb.definition.id} iniciado`,
        event.id,
      );
    }
    await this.#step(tx, run, pb, event.id);
    this.#log.info(
      { runId, playbook: pb.definition.id, productId: event.subject_id },
      'execução iniciada',
    );
    return { started: true, runId };
  }

  /**
   * `page.published` + `autostart_after_publish` ligado → o orquestrador pede a rodada pelo dono (G-107, G-128). Desligado (o padrão), nada
   * acontece. O produto só chega a PUBLISHED quando o orquestrador processa o `action.succeeded` da mesma publicação; se este evento
   * chegar antes, o erro faz o job tentar de novo (a fila do orquestrador repete), em vez de perder o início.
   */
  async #autostartCreatives(event: StoredEvent): Promise<void> {
    const config = this.#creatives;
    if (!config?.autostart_after_publish) return;
    const { rows } = await this.#pool.query<{ stage: ProductStage }>(
      'SELECT stage FROM products WHERE id = $1',
      [event.subject_id],
    );
    if (rows[0]?.stage !== 'PUBLISHED') {
      throw new Error(
        `o produto ${event.subject_id} ainda não está em PUBLISHED (${rows[0]?.stage ?? 'inexistente'}): o início automático dos criativos espera`,
      );
    }
    await emit(this.#pool, {
      type: 'creatives.requested',
      subject: { type: 'product', id: event.subject_id },
      actor: 'system',
      payload: { source: 'auto', providers: [config.default_provider], note: null },
      correlationId: event.correlation_id,
      causationId: event.id,
      idempotencyKey: `creatives-autostart:${event.id}`,
    });
  }

  // --- Avanço ---------------------------------------------------------------------------------------------------

  /** Anda a execução um passo, se houver o que andar. Seguro de chamar a qualquer momento, quantas vezes for. */
  async advance(runId: string, cause?: string): Promise<AdvanceResult> {
    return withTransaction(this.#pool, async (tx) => {
      const run = await lockRun(tx, runId);
      if (!run) return { outcome: 'missing' };
      if (run.state !== 'running' && run.state !== 'waiting') return { outcome: 'inactive' };
      // Congelado: não avança nada (o job que chamou fica adiado pelo `defineWorker`; a varredura volta depois).
      if ((await getKillswitch(tx)).level >= 3) return { outcome: 'frozen' };
      const pb = await this.#playbooks.resolve(tx, run.playbookId, run.playbookHash);
      return this.#step(tx, run, pb, cause);
    });
  }

  /** O laço de avanço (§7.3) com a execução já travada. */
  async #step(
    tx: Tx,
    run: RunRow,
    pb: LoadedPlaybook,
    cause: string | undefined,
    hops = 0,
  ): Promise<AdvanceResult> {
    let steps = await loadSteps(tx, run.id);
    steps = await this.#settle(tx, run, pb, steps, cause);
    const history: StepRecord[] = steps;
    const decision = resolveNext(pb, history, {
      floorSeq: run.context.floorSeq ?? 0,
      costMicros: await costOfRun(tx, run.id),
    });

    let result: AdvanceResult;
    switch (decision.kind) {
      case 'wait': {
        // `resolveNext` só espera quando há um último passo em andamento.
        const last = steps[steps.length - 1] as StepRow;
        const state: RunState = last.status === 'waiting' ? 'waiting' : 'running';
        if (run.state !== state || run.currentStep !== last.key) {
          await updateRun(tx, run.id, {
            state,
            currentStep: last.key,
            blockReason: null,
            context: run.context,
          });
        }
        result = { outcome: 'waiting', state, stepKey: last.key };
        break;
      }
      case 'start': {
        result = await this.#launch(tx, run, pb, steps, decision, cause);
        // Um motor que termina na hora (nada a esperar) deixa o fluxo andar no MESMO avanço: ninguém mais acordaria a execução.
        if (result.outcome === 'started' && decision.step.kind === 'engine') {
          if (hops >= MAX_ENGINE_HOPS) {
            throw new InvariantError(
              `a execução ${run.id} atravessou ${MAX_ENGINE_HOPS} passos de motor num avanço só`,
            );
          }
          const fresh = (await lockRun(tx, run.id)) as RunRow;
          return this.#step(tx, fresh, pb, cause, hops + 1);
        }
        break;
      }
      case 'finish':
        result = await this.#finish(tx, run, decision, cause);
        break;
      case 'complete':
        result = await this.#complete(tx, run, decision, cause);
        break;
    }
    if (result.outcome === 'waiting' || result.outcome === 'started') {
      await this.#checkSla(tx, run, result.state);
    }
    return result;
  }

  // --- Fechar o passo em andamento, a partir do que de fato aconteceu --------------------------------------------

  async #settle(
    tx: Tx,
    run: RunRow,
    pb: LoadedPlaybook,
    steps: StepRow[],
    cause: string | undefined,
  ): Promise<StepRow[]> {
    const last = steps[steps.length - 1];
    if (
      !last ||
      (last.status !== 'queued' && last.status !== 'running' && last.status !== 'waiting')
    ) {
      return steps;
    }
    const def = pb.definition.steps[pb.index.get(last.key) ?? -1];
    if (!def || def.kind === 'terminal') {
      throw new InvariantError(
        `o passo "${last.key}" não existe (ou é terminal) em ${pb.definition.id}`,
      );
    }
    const settled =
      def.kind === 'agent'
        ? await this.#settleAgent(tx, last, def.agent)
        : def.kind === 'engine'
          ? await this.#settleEngine(tx, run, last, def, cause)
          : await this.#settleProposal(tx, run, last, def, cause);
    return settled ? [...steps.slice(0, -1), settled] : steps;
  }

  /** O contexto que um motor recebe a cada chamada. */
  async #engineContext(
    tx: Tx,
    run: RunRow,
    step: Pick<StepRow, 'id' | 'key' | 'attempt'>,
    def: EnginePlaybookStep,
    cause: string | undefined,
  ): Promise<EngineContext> {
    return {
      tx,
      run,
      step: { id: step.id, key: step.key, attempt: step.attempt },
      inputs: await this.#inputsFor(tx, run.id, def.needs),
      now: this.#clock(),
      cause,
    };
  }

  /** Pergunta ao motor se o passo terminou, a cada avanço: o mundo é que diz, não o evento que acordou o orquestrador. */
  async #settleEngine(
    tx: Tx,
    run: RunRow,
    step: StepRow,
    def: EnginePlaybookStep,
    cause: string | undefined,
  ): Promise<StepRow | undefined> {
    const settled = await this.#engineFor(def.engine).settle(
      await this.#engineContext(tx, run, step, def, cause),
    );
    switch (settled.state) {
      case 'waiting':
        return undefined;
      case 'done': {
        // O estágio do produto no fim do passo (o motor sabe se o resultado foi o esperado) e o passo, na mesma transação.
        if (settled.stage)
          await this.#setStage(tx, run, settled.stage.to, settled.stage.reason, cause);
        await closeStep(tx, step.id, { status: 'succeeded', outcome: settled.outcome });
        return { ...step, status: 'succeeded', outcome: settled.outcome };
      }
      case 'failed':
        return this.#failEngineStep(tx, step, settled.message, settled.failure);
    }
  }

  async #failEngineStep(
    tx: Tx,
    step: StepRow,
    message: string,
    failure: Failure = 'engine_failed',
  ): Promise<StepRow> {
    const outcome: StepOutcome = { failure, message };
    await closeStep(tx, step.id, {
      status: 'failed',
      outcome,
      error: { code: failure, message },
    });
    return { ...step, status: 'failed', outcome };
  }

  async #settleAgent(tx: Tx, step: StepRow, agent: string): Promise<StepRow | undefined> {
    const { rows } = await tx.query<TaskRow>(
      `SELECT id, status, output, error, created_at FROM agent_tasks
        WHERE step_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [step.id],
    );
    const task = rows[0];
    if (!task) return undefined; // ainda na fila: o job do agente não foi pego
    if (task.status === 'running') {
      if (step.status !== 'queued') return undefined;
      await markStepRunning(tx, step.id, task.created_at);
      return { ...step, status: 'running', startedAt: task.created_at };
    }

    const fail = async (failure: Failure, message: string): Promise<StepRow> => {
      const outcome: StepOutcome = { failure, message };
      await closeStep(tx, step.id, {
        status: 'failed',
        outcome,
        error: { code: failure, message },
        startedAt: task.created_at,
      });
      return { ...step, status: 'failed', outcome };
    };

    const why = task.error ?? '';
    if (task.status === 'invalid_output') return fail('invalid_output', why);
    if (task.status === 'budget_exceeded') return fail('budget_exceeded', why);
    if (task.status === 'error') return fail('error', why);

    // Sucesso: o artefato que o contrato do agente manda precisa existir (o runtime grava os dois na mesma transação).
    // O carregador só aceita agentes com contrato de saída registrado.
    const produces = AGENT_OUTPUTS[agent as keyof typeof AGENT_OUTPUTS].artifact;
    let artifactId: string | null = null;
    if (produces !== null) {
      const found = await tx.query<{ id: string }>(
        'SELECT id FROM artifacts WHERE produced_by_task = $1 ORDER BY version DESC LIMIT 1',
        [task.id],
      );
      artifactId = found.rows[0]?.id ?? null;
      if (!artifactId) return fail('error', 'a tarefa terminou sem registrar o artefato');
    }
    // O desfecho que o agente declarou (decisão do A1, status do A3, veredicto do A5) é o que o playbook ramifica.
    const label = outputLabel(agent as OutputAgentId, task.output);
    const verdict = VERDICTS.find((v) => v === label);
    const message = label ? describeOutcome({ agent, label, output: task.output }) : '';
    const outcome: StepOutcome = {
      ...(verdict ? { verdict } : {}),
      ...(label ? { label } : {}),
      ...(message ? { message } : {}),
    };
    await closeStep(tx, step.id, {
      status: 'succeeded',
      outcome,
      outputArtifact: artifactId,
      startedAt: task.created_at,
    });
    if (verdict) await this.#markAudited(tx, step.runId, verdict);
    if (agent === 'A1') await this.#recordCategory(tx, step.runId, task.output);
    return { ...step, status: 'succeeded', outcome, outputArtifact: artifactId };
  }

  /**
   * A categoria que o A1 identificou vai para o produto (só o orquestrador escreve `products.category`, ADR-033). A que o dono
   * preencheu no envio nunca é trocada, e "uncategorized" não é categoria.
   */
  async #recordCategory(
    tx: Tx,
    runId: string,
    output: Record<string, unknown> | null,
  ): Promise<void> {
    const product = output?.product;
    const category =
      typeof product === 'object' && product !== null
        ? (product as { category?: unknown }).category
        : undefined;
    if (typeof category !== 'string' || category.trim() === '' || category === 'uncategorized')
      return;
    await tx.query(
      `UPDATE products SET category = $2, updated_at = now()
        WHERE id = (SELECT subject_id::uuid FROM workflow_runs WHERE id = $1) AND category IS NULL`,
      [runId, category.trim().slice(0, 80)],
    );
  }

  /**
   * O veredicto do Auditor fecha o ciclo dos rascunhos: PASS os dá como auditados; REWORK e BLOCK, como rejeitados. Vale para a
   * página (copy e html) e para o roteiro de vídeo (`creative_brief`, M5): só o brief AUDITADO vira pedido de vídeo.
   */
  async #markAudited(tx: Tx, runId: string, verdict: Verdict): Promise<void> {
    await tx.query(
      `UPDATE artifacts SET status = $2
        WHERE status = 'draft' AND kind IN ('copy', 'html', 'creative_brief')
          AND id IN (SELECT output_artifact FROM workflow_steps WHERE run_id = $1 AND output_artifact IS NOT NULL)`,
      [runId, verdict === 'PASS' ? 'audited' : 'rejected'],
    );
  }

  /** A execução (se houver) e o estado da proposta a que uma ação pertence. */
  async #ownerOfAction(
    actionId: string,
  ): Promise<{ runId: string | null; status: string } | undefined> {
    const { rows } = await this.#pool.query<{ run_id: string | null; status: string }>(
      `SELECT p.run_id, p.status FROM actions a JOIN proposals p ON p.id = a.proposal_id WHERE a.id = $1`,
      [actionId],
    );
    return rows[0] ? { runId: rows[0].run_id, status: rows[0].status } : undefined;
  }

  /**
   * A publicação foi revertida (a proposta original virou `rolled_back`): o produto deixa de estar no ar, mas a página continua
   * pronta e auditada. O estágio volta de PUBLISHED a STAGED (G-70). Uma reposição automática depois de uma verificação que falhou
   * (a proposta ficou `failed`) não passa por aqui: o produto nunca chegou a PUBLISHED.
   */
  async #onRolledBack(event: StoredEvent): Promise<void> {
    const { actionId } = parsePayload('action.rolled_back', event.payload);
    await withTransaction(this.#pool, async (tx) => {
      const { rows } = await tx.query<{ run_id: string | null; status: string }>(
        `SELECT p.run_id, p.status FROM actions a JOIN proposals p ON p.id = a.proposal_id WHERE a.id = $1`,
        [actionId],
      );
      const owner = rows[0];
      if (!owner?.run_id || owner.status !== 'rolled_back') return;
      const run = await lockRun(tx, owner.run_id);
      if (!run) return;
      const product = await tx.query<{ stage: ProductStage }>(
        'SELECT stage FROM products WHERE id = $1',
        [run.subjectId],
      );
      if (product.rows[0]?.stage !== 'PUBLISHED') return;
      await this.#setStage(
        tx,
        run,
        'STAGED',
        'publicação revertida: a página continua pronta e já não está no ar',
        event.id,
      );
    });
  }

  async #settleProposal(
    tx: Tx,
    run: RunRow,
    step: StepRow,
    def: ProposalPlaybookStep,
    cause: string | undefined,
  ): Promise<StepRow | undefined> {
    const proposalId = step.outcome?.proposalId;
    const fail = async (failure: Failure, message: string): Promise<StepRow> => {
      const outcome: StepOutcome = { ...step.outcome, failure, message };
      await closeStep(tx, step.id, {
        status: 'failed',
        outcome,
        error: { code: failure, message },
      });
      return { ...step, status: 'failed', outcome };
    };
    if (!proposalId) return fail('proposal_failed', 'o passo de proposta não registrou a proposta');

    const { rows } = await tx.query<{ status: string }>(
      'SELECT status FROM proposals WHERE id = $1',
      [proposalId],
    );
    const status = rows[0]?.status;
    switch (status) {
      case 'executed': {
        // ADR-059: a proposta cumprida era a de CRIAR O RASCUNHO. O passo não terminou: o produto ganha o endereço da loja e
        // a proposta da página (a do playbook) nasce agora, no mesmo passo.
        const draft = await this.#afterDraftCreated(tx, run, step, def, proposalId, cause);
        if (draft.kind === 'waiting') return undefined;
        if (draft.kind === 'failed') return fail('proposal_failed', draft.message);
        const outcome: StepOutcome = { ...step.outcome };
        await closeStep(tx, step.id, { status: 'succeeded', outcome });
        return { ...step, status: 'succeeded', outcome };
      }
      case 'denied': {
        // A decisão mais recente: a do pedido, ou a da reavaliação que anulou a aprovação do dono (§9.4).
        const decided = await tx.query<{ rule_ids: string[]; reason: string }>(
          `SELECT rule_ids, reason FROM policy_decisions
            WHERE proposal_id = $1 ORDER BY evaluated_at DESC, id DESC LIMIT 1`,
          [proposalId],
        );
        const latest = decided.rows[0];
        const rules = latest?.rule_ids.join(', ');
        return fail(
          'denied',
          [latest?.reason, rules ? `Regras: ${rules}.` : ''].filter(Boolean).join(' '),
        );
      }
      case 'rejected':
        return fail('rejected', '');
      case 'expired':
        return fail('expired', '');
      case 'failed': {
        // O executor registra o motivo em português na ação (`actions.error`): é ele que o dono lê no bloqueio.
        const action = await tx.query<{ error: string | null }>(
          'SELECT error FROM actions WHERE proposal_id = $1',
          [proposalId],
        );
        const reason = action.rows[0]?.error;
        return fail(
          'proposal_failed',
          reason ? `A publicação não foi concluída: ${reason}` : 'A publicação não foi concluída.',
        );
      }
      case 'rolled_back':
        return fail('proposal_failed', 'A publicação foi revertida.');
      case undefined:
        return fail('proposal_failed', 'a proposta do passo não existe mais');
      default:
        return undefined; // pending_policy, allowed, awaiting_approval, approved, executing: segue esperando
    }
  }

  /**
   * Depois de `shopify.create_draft_product` executada (ADR-059, RECONCILIATION G-202): liga o GID do rascunho ao produto (só de
   * NULL para o GID que a ação registrou; o sincronizador pode ter ligado antes, pela etiqueta) e cria a proposta da página no
   * MESMO passo, que continua em espera. `none`: a proposta executada não era a do rascunho.
   */
  async #afterDraftCreated(
    tx: Tx,
    run: RunRow,
    step: StepRow,
    def: ProposalPlaybookStep,
    proposalId: string,
    cause: string | undefined,
  ): Promise<{ kind: 'none' } | { kind: 'waiting' } | { kind: 'failed'; message: string }> {
    const done = await tx.query<{
      action_type: string;
      external_ref: string | null;
      status: string | null;
    }>(
      `SELECT p.action_type, a.external_ref, a.response ->> 'status' AS status
         FROM proposals p LEFT JOIN actions a ON a.proposal_id = p.id AND a.status = 'succeeded'
        WHERE p.id = $1`,
      [proposalId],
    );
    if (done.rows[0]?.action_type !== ACTION_CREATE_DRAFT) return { kind: 'none' };
    const gid = done.rows[0].external_ref;
    if (gid === null || !/^gid:\/\/shopify\/Product\/\d+$/.test(gid)) {
      return {
        kind: 'failed',
        message:
          'O rascunho foi criado, mas a ação não registrou o endereço dele na loja. Confira o produto na Shopify.',
      };
    }
    const taken = await tx.query<{ id: string }>('SELECT id FROM products WHERE shopify_gid = $1', [
      gid,
    ]);
    if (taken.rows[0] && taken.rows[0].id !== run.subjectId) {
      return {
        kind: 'failed',
        message:
          'O rascunho foi criado na loja, mas o catálogo já o registrou como outro produto. Nada mais foi escrito; avise o suporte do Alfred.',
      };
    }
    const status = ['ACTIVE', 'DRAFT', 'ARCHIVED'].includes(done.rows[0].status ?? '')
      ? done.rows[0].status
      : 'DRAFT';
    await tx.query(
      `UPDATE products SET shopify_gid = $2, shopify_status = COALESCE(shopify_status, $3), updated_at = now()
        WHERE id = $1 AND shopify_gid IS NULL`,
      [run.subjectId, gid, status],
    );
    const linked = await tx.query<{ shopify_gid: string | null }>(
      'SELECT shopify_gid FROM products WHERE id = $1',
      [run.subjectId],
    );
    if (linked.rows[0]?.shopify_gid !== gid) {
      return {
        kind: 'failed',
        message:
          'O rascunho foi criado na loja, mas o produto já tinha outro endereço na Shopify. Nada mais foi escrito; confira a loja.',
      };
    }

    const built = await this.#buildProposal(tx, run, def.action, def.needs);
    if (!built.ok) return { kind: 'failed', message: built.detail };
    if (built.action === ACTION_CREATE_DRAFT) {
      return {
        kind: 'failed',
        message: 'O produto continua sem endereço na loja depois do rascunho.',
      };
    }
    const nextId = uuidv7();
    await setWaitingOutcome(tx, step.id, {
      ...step.outcome,
      proposalId: nextId,
      draftProposalId: proposalId,
    });
    await insertSystemProposal(tx, {
      id: nextId,
      runId: run.id,
      actionType: built.action,
      target: built.target,
      payload: built.payload,
      rationale: built.rationale,
      risk: built.risk,
      moneyAtRiskCents: built.moneyAtRiskCents,
      ttlSeconds: this.#proposalTtl,
      correlationId: run.correlationId,
      causationId: cause ?? null,
    });
    this.#log.info(
      { runId: run.id, step: step.key, draftProposalId: proposalId, proposalId: nextId },
      'rascunho criado na loja: proposta da página criada',
    );
    return { kind: 'waiting' };
  }

  // --- Efeitos de cada decisão ------------------------------------------------------------------------------------

  async #launch(
    tx: Tx,
    run: RunRow,
    pb: LoadedPlaybook,
    steps: StepRow[],
    decision: StartDecision,
    cause: string | undefined,
  ): Promise<AdvanceResult> {
    const { step, attempt } = decision;
    const stepId = uuidv7();
    const seq = (steps[steps.length - 1]?.seq ?? 0) + 1;

    if (step.kind === 'proposal') {
      const built = await this.#buildProposal(tx, run, step.action, step.needs);
      if (!built.ok) {
        return this.#finish(tx, run, planStop(pb, 'needs_unmet', built.detail), cause);
      }
      const proposalId = uuidv7();
      await insertStep(tx, {
        id: stepId,
        runId: run.id,
        key: step.key,
        attempt,
        seq,
        status: 'waiting',
        outcome: { proposalId },
      });
      await this.#setStage(
        tx,
        run,
        step.stage,
        `proposta ${built.action} aguardando a política (passo "${step.key}")`,
        cause,
      );
      await insertSystemProposal(tx, {
        id: proposalId,
        runId: run.id,
        actionType: built.action,
        target: built.target,
        payload: built.payload,
        rationale: built.rationale,
        risk: built.risk,
        moneyAtRiskCents: built.moneyAtRiskCents,
        ttlSeconds: this.#proposalTtl,
        correlationId: run.correlationId,
        causationId: cause ?? null,
      });
      await updateRun(tx, run.id, {
        state: 'waiting',
        currentStep: step.key,
        blockReason: null,
        context: run.context,
      });
      this.#log.info({ runId: run.id, step: step.key, proposalId }, 'proposta criada');
      return { outcome: 'started', stepKey: step.key, attempt, stepId, state: 'waiting' };
    }

    if (step.kind === 'engine') return this.#launchEngine(tx, run, stepId, seq, decision, cause);

    await insertStep(tx, {
      id: stepId,
      runId: run.id,
      key: step.key,
      attempt,
      seq,
      status: 'queued',
      outcome: null,
    });
    const why =
      decision.reworkOf !== null
        ? `${AGENT_NAMES[step.agent]} refazendo a pedido do Auditor (tentativa ${attempt})`
        : attempt > 1
          ? `${AGENT_NAMES[step.agent]} tentando de novo (tentativa ${attempt})`
          : `${AGENT_NAMES[step.agent]} trabalhando (passo "${step.key}")`;
    await this.#setStage(tx, run, step.stage, why, cause);
    await this.#enqueueAgent(tx, run, stepId, decision, step);
    await updateRun(tx, run.id, {
      state: 'running',
      currentStep: step.key,
      blockReason: null,
      context: run.context,
    });
    this.#log.info({ runId: run.id, step: step.key, attempt, agent: step.agent }, 'passo criado');
    return { outcome: 'started', stepKey: step.key, attempt, stepId, state: 'running' };
  }

  /**
   * Um passo de motor nasce trabalhando (ou esperando o dono, conforme o motor), e o motor faz o trabalho de entrada NESTA transação.
   * Se ele recusa começar (`EngineRefusal`, lançada antes de gravar qualquer coisa), o passo termina `failed` com a frase dele, e
   * `resolveNext` leva a execução ao terminal de BLOCKED. Qualquer outro erro desfaz o avanço inteiro: o job tenta de novo.
   */
  async #launchEngine(
    tx: Tx,
    run: RunRow,
    stepId: string,
    seq: number,
    decision: StartDecision,
    cause: string | undefined,
  ): Promise<AdvanceResult> {
    const { step, attempt } = decision;
    if (step.kind !== 'engine') throw new InvariantError(`o passo "${step.key}" não é de motor`);
    const engine = this.#engineFor(step.engine);
    const owner = engine.waitsFor === 'owner';
    const state: RunState = owner ? 'waiting' : 'running';
    const startedAt = this.#clock();
    await insertStep(tx, {
      id: stepId,
      runId: run.id,
      key: step.key,
      attempt,
      seq,
      status: owner ? 'waiting' : 'running',
      outcome: null,
      startedAt,
    });
    await this.#setStage(
      tx,
      run,
      step.stage,
      attempt > 1
        ? `${ENGINE_LABELS[step.engine]} (tentativa ${attempt})`
        : `${ENGINE_LABELS[step.engine]} (passo "${step.key}")`,
      cause,
    );
    await updateRun(tx, run.id, {
      state,
      currentStep: step.key,
      blockReason: null,
      context: run.context,
    });
    const record = { id: stepId, key: step.key, attempt, runId: run.id } as const;
    // O motor trabalha dentro de um ponto de salvamento: uma recusa descarta o que ele tenha começado a gravar.
    await tx.query('SAVEPOINT engine_start');
    try {
      await engine.start(await this.#engineContext(tx, run, record, step, cause));
      await tx.query('RELEASE SAVEPOINT engine_start');
    } catch (error) {
      if (!(error instanceof EngineRefusal)) throw error;
      await tx.query('ROLLBACK TO SAVEPOINT engine_start');
      await this.#failEngineStep(
        tx,
        {
          ...record,
          seq,
          status: owner ? 'waiting' : 'running',
          outcome: null,
          outputArtifact: null,
          startedAt,
        },
        error.message,
      );
    }
    this.#log.info(
      { runId: run.id, step: step.key, attempt, engine: step.engine },
      'passo de motor criado',
    );
    return { outcome: 'started', stepKey: step.key, attempt, stepId, state };
  }

  async #enqueueAgent(
    tx: Tx,
    run: RunRow,
    stepId: string,
    decision: StartDecision,
    step: Extract<WorkStep, { kind: 'agent' }>,
  ): Promise<void> {
    let reworkOfTask: string | null = null;
    if (decision.reworkOf !== null) {
      const { rows } = await tx.query<{ id: string }>(
        'SELECT id FROM agent_tasks WHERE step_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
        [decision.reworkOf],
      );
      reworkOfTask = rows[0]?.id ?? null;
    }
    const job = AgentJob.parse({
      runId: run.id,
      stepId,
      stepKey: step.key,
      attempt: decision.attempt,
      agent: step.agent,
      productId: run.subjectId,
      correlationId: run.correlationId,
      intake: run.context.intake,
      inputs: await this.#inputsFor(tx, run.id, step.needs),
      retryNote: decision.retryNote,
      reworkOfTask,
      competitorSelection: await this.#competitorSelection(tx, run.id, step.agent),
      adPlan: await this.#adPlanRound(tx, run, step.agent),
      creativeRound: run.context.creative
        ? {
            sprintId: run.context.creative.sprintId,
            roundConcepts: run.context.creative.roundConcepts,
            providers: run.context.creative.providers,
            note: run.context.creative.note,
          }
        : null,
    });
    await this.#jobs.send(ORCHESTRATOR_QUEUES.agents, job, {
      tx,
      singletonKey: stepId,
      ...(decision.delaySeconds > 0 ? { startAfterSeconds: decision.delaySeconds } : {}),
    });
  }

  /**
   * O envelope do E2 que o A7 recebe (M6): `agents_rw` não lê `limits` (§5.6), então o orquestrador o calcula AGORA e o entrega no job.
   * Faltou dado desde o início da execução (o dono apagou um teto, a margem acabou): o job não nasce e o passo falha com a frase, em vez
   * de o A7 planejar com número velho (INV-011).
   */
  async #adPlanRound(tx: Tx, run: RunRow, agent: string): Promise<AdPlanRound | null> {
    if (agent !== 'A7') return null;
    const readiness = await adsPlanReadiness(
      tx,
      run.subjectId,
      storeToday(this.#clock(), this.#storeTimeZone as string),
    );
    if (!readiness.ready) throw new InvariantError(readiness.message);
    return toAdPlanRound(readiness.envelope);
  }

  /**
   * Os concorrentes que o dono marcou (D-20): só o A2 os recebe, e só depois da aprovação. Sem aprovação, `null`: o A2 só lista e
   * nenhuma página de concorrente é lida.
   */
  async #competitorSelection(
    tx: Tx,
    runId: string,
    agent: string,
  ): Promise<{ urls: string[] } | null> {
    if (agent !== 'A2') return null;
    const urls = await approvedCompetitorUrls(tx, runId);
    return urls ? { urls } : null;
  }

  /** A última versão que cada passo de que este depende produziu. */
  async #inputsFor(tx: Tx, runId: string, needs: readonly string[]): Promise<ArtifactRef[]> {
    if (needs.length === 0) return [];
    const { rows } = await tx.query<{
      step_key: string;
      artifact_id: string;
      kind: ArtifactRef['kind'];
      version: number;
    }>(
      `SELECT DISTINCT ON (s.step_key) s.step_key, a.id AS artifact_id, a.kind, a.version
         FROM workflow_steps s JOIN artifacts a ON a.id = s.output_artifact
        WHERE s.run_id = $1 AND s.step_key = ANY($2::text[]) AND s.status = 'succeeded'
        ORDER BY s.step_key, s.seq DESC`,
      [runId, [...needs]],
    );
    return rows.map((r) => ({
      stepKey: r.step_key,
      kind: r.kind,
      artifactId: r.artifact_id,
      version: r.version,
    }));
  }

  /** Monta a proposta de um passo `proposal`. Cada ação tem o seu contrato (`@homefy/contracts/proposals`). */
  async #buildProposal(
    tx: Tx,
    run: RunRow,
    action: string,
    needs: readonly string[],
  ): Promise<
    | {
        ok: true;
        /** A ação da proposta: a do playbook, ou a que o estado do produto na loja pede (G-69). */
        action: ProposalActionType;
        target: unknown;
        payload: unknown;
        rationale: string;
        risk: 'low' | 'medium' | 'high';
        moneyAtRiskCents: number;
      }
    | { ok: false; detail: string }
  > {
    if (!isProposalAction(action)) {
      return { ok: false, detail: `A ação ${action} não tem contrato de proposta.` };
    }
    const inputs = await this.#inputsFor(tx, run.id, needs);
    const product = await tx.query<{
      shopify_gid: string | null;
      shopify_status: string | null;
      title: string;
    }>('SELECT shopify_gid, shopify_status, title FROM products WHERE id = $1', [run.subjectId]);
    const gid = product.rows[0]?.shopify_gid ?? null;
    // G-69: o playbook fixa `shopify.publish_page`; um produto que está em RASCUNHO na loja recebe a descrição pela ação
    // própria, de risco menor (`shopify.update_description`, nível de autonomia 2 em vez de 1, §10.2).
    // ADR-059 (G-202): um produto que AINDA NÃO existe na loja (veio da descoberta ou de um link) recebe primeiro a proposta de
    // criar o rascunho; a da página nasce depois que ele existe (`#afterDraftCreated`).
    const kind: ProposalActionType =
      action === 'shopify.publish_page' && gid === null
        ? ACTION_CREATE_DRAFT
        : action === 'shopify.publish_page' && product.rows[0]?.shopify_status === 'DRAFT'
          ? 'shopify.update_description'
          : action;
    const html = inputs.find((i) => i.kind === 'html');
    if (!html) return { ok: false, detail: 'Não há página (HTML) para publicar.' };
    const parts = parseProposalParts(kind, {
      target: {
        type: 'product',
        productId: run.subjectId,
        shopifyGid: gid,
      },
      payload: { productId: run.subjectId, htmlArtifactId: html.artifactId },
    });
    return {
      ok: true,
      action: kind,
      ...parts,
      rationale:
        kind === ACTION_CREATE_DRAFT
          ? `Criar o rascunho de "${oneLineTitle(product.rows[0]?.title)}" na loja (não fica visível para clientes). Página auditada pelo Auditor (veredicto PASS, versão ${html.version} do HTML). Sem preço, estoque nem imagem; ativar é com você.`
          : `Página auditada pelo Auditor (veredicto PASS) e pronta para publicar (versão ${html.version} do HTML).`,
      risk: PROPOSAL_CONTRACTS[kind].risk,
      moneyAtRiskCents: 0,
    };
  }

  /** A execução chegou a um terminal: parada segura (BLOCKED) ou fim. */
  async #finish(
    tx: Tx,
    run: RunRow,
    decision: FinishDecision,
    cause: string | undefined,
  ): Promise<AdvanceResult> {
    const { terminal, reason, detail } = decision;
    const blocked = terminal.stage === 'BLOCKED';
    const state: RunState = blocked ? 'blocked' : 'done';
    const message = blocked && reason ? describeBlock(reason, detail) : null;
    await updateRun(tx, run.id, {
      state,
      currentStep: terminal.key,
      blockReason: blocked ? (reason ?? 'blocked') : null,
      context: message === null ? run.context : { ...run.context, blockMessage: message },
    });
    // O aviso ao dono é o próprio `product.stage.changed` para BLOCKED: o Jarvis o mostra; o WhatsApp o consome no M6.
    await this.#setStage(
      tx,
      run,
      terminal.stage,
      message ?? `execução encerrada em "${terminal.key}"`,
      cause,
    );
    // M12 (ADR-054 ponto 6): um resultado terminal de agente (ASK_OWNER, NEEDS_DATA, KIT_ONLY, THIN_FACTS) vira CARTÃO em vez de travar em silêncio.
    if (blocked && reason && Object.hasOwn(OUTCOME_OF_REASON, reason)) {
      await this.#openOutcomeCard(tx, run, reason, message ?? '', cause);
    }
    this.#log.warn({ runId: run.id, state, reason, terminal: terminal.key }, 'execução encerrada');
    return blocked
      ? { outcome: 'blocked', reason, terminal: terminal.key }
      : { outcome: 'finished', state };
  }

  /**
   * O cartão de um resultado terminal (`product.resolve_outcome`, POL-OUTCOME-001): a pergunta e o que falta, lidos da saída do agente que parou
   * o fluxo (texto, INV-004). Um por execução parada: repetir o avanço com o cartão ainda vivo não abre outro. A política abre o cartão (nunca
   * libera sozinha); aprovar pede a repetição da execução, rejeitar deixa parada (INV-011).
   */
  async #openOutcomeCard(
    tx: Tx,
    run: RunRow,
    reason: BlockReason,
    message: string,
    cause: string | undefined,
  ): Promise<void> {
    const outcome = OUTCOME_OF_REASON[reason];
    if (!outcome) return;
    // Um cartão ainda aberto vale; um já aprovado pertence à rodada anterior (o dono mandou repetir e o fluxo parou de novo): abre outro.
    const live = await tx.query(
      `SELECT 1 FROM proposals
        WHERE run_id = $1 AND action_type = $2
          AND status IN ('pending_policy', 'allowed', 'awaiting_approval')
        LIMIT 1`,
      [run.id, ACTION_RESOLVE_OUTCOME],
    );
    if (live.rows.length > 0) return;
    const last = await tx.query<{ agent: string; output: unknown }>(
      `SELECT t.agent, t.output
         FROM agent_tasks t JOIN workflow_steps s ON s.id = t.step_id
        WHERE s.run_id = $1 AND t.status = 'succeeded'
        ORDER BY s.seq DESC, t.created_at DESC LIMIT 1`,
      [run.id],
    );
    const agent = last.rows[0]?.agent ?? (outcome === 'THIN_FACTS' ? 'A3' : 'A1');
    const missing = last.rows[0]
      ? outcomeMissing({ agent, label: outcome, output: last.rows[0].output })
      : [];
    const parts = parseProposalParts(ACTION_RESOLVE_OUTCOME, {
      target: { type: 'product', productId: run.subjectId, runId: run.id },
      payload: {
        outcome,
        agent,
        message: (message || describeBlock(reason, '')).slice(0, 1_000),
        missing,
        department: outcome === 'THIN_FACTS' ? 'generate_1' : 'research',
      },
    });
    await insertSystemProposal(tx, {
      id: uuidv7(),
      runId: run.id,
      actionType: ACTION_RESOLVE_OUTCOME,
      target: parts.target,
      payload: parts.payload,
      rationale:
        outcome === 'KIT_ONLY'
          ? 'O produto só vale em kit. Aprovar = já defini o kit, rode de novo; rejeitar = deixar parado.'
          : outcome === 'THIN_FACTS'
            ? 'Faltam fatos verificados para a página. Aprovar = já confirmei os fatos, rode de novo; rejeitar = deixar parado.'
            : 'O analista parou e precisa de você. Aprovar = já resolvi (dado preenchido ou pergunta respondida), rode de novo; rejeitar = deixar parado.',
      risk: PROPOSAL_CONTRACTS[ACTION_RESOLVE_OUTCOME].risk,
      moneyAtRiskCents: 0,
      ttlSeconds: this.#proposalTtl,
      correlationId: run.correlationId,
      causationId: cause ?? null,
    });
  }

  /** O último passo que trabalha terminou: a execução está pronta. */
  async #complete(
    tx: Tx,
    run: RunRow,
    decision: CompleteDecision,
    cause: string | undefined,
  ): Promise<AdvanceResult> {
    const after = decision.after;
    await updateRun(tx, run.id, {
      state: 'done',
      currentStep: after.key,
      blockReason: null,
      context: run.context,
    });
    // Proposta executada: o playbook diz em que estágio o produto fica (o evento `page.published` é do executor, M3).
    if (after.kind === 'proposal' && after.on_executed) {
      // O HTML que foi para a loja passa de `audited` a `published` (só esse passo existe na máquina de estados do artefato, G-70).
      await tx.query(
        `UPDATE artifacts SET status = 'published'
          WHERE status = 'audited'
            AND id IN (SELECT (payload ->> 'htmlArtifactId')::uuid FROM proposals
                        WHERE run_id = $1 AND status = 'executed')`,
        [run.id],
      );
      await this.#setStage(
        tx,
        run,
        after.on_executed.stage,
        `proposta ${after.action} executada`,
        cause,
      );
    }
    this.#log.info({ runId: run.id, last: after.key }, 'execução concluída');
    return { outcome: 'completed', state: 'done' };
  }

  // --- Comandos do dono --------------------------------------------------------------------------------------------

  /** `run.control_requested`: cancelar ou repetir (§11.2). O orquestrador é o único que mexe na execução. */
  async control(event: StoredEvent): Promise<ControlResult> {
    const { runId, command, note } = parsePayload('run.control_requested', event.payload);
    return withTransaction(this.#pool, async (tx): Promise<ControlResult> => {
      // A resposta ao dono vai ao Ledger na mesma transação do que o orquestrador fez (INV-009): cumprido ou recusado, e por quê.
      const resolve = async (
        outcome: ControlResult,
        correlationId: string,
      ): Promise<ControlResult> => {
        await emit(tx, {
          type: 'run.control_resolved',
          subject: { type: 'product', id: event.subject_id },
          actor: 'system',
          payload: {
            runId,
            command,
            applied: outcome.applied,
            reason: outcome.applied ? null : outcome.reason,
          },
          correlationId,
          causationId: event.id,
        });
        return outcome;
      };
      const refuse = (reason: RunControlRefusal, correlationId: string) =>
        resolve({ applied: false, reason }, correlationId);

      const run = await lockRun(tx, runId);
      if (!run) return refuse('unknown_run', event.correlation_id);
      // O comando vem com o produto como assunto: não vale mandar em uma execução que é de outro produto.
      if (run.subjectId !== event.subject_id) return refuse('wrong_product', event.correlation_id);
      const pb = await this.#playbooks.resolve(tx, run.playbookId, run.playbookHash);

      if (command === 'cancel') {
        if (run.state !== 'running' && run.state !== 'waiting' && run.state !== 'blocked') {
          return refuse('not_active', run.correlationId);
        }
        await this.#cancel(tx, run, pb, note, event.id);
        return resolve({ applied: true, command }, run.correlationId);
      }

      if (run.state !== 'blocked') return refuse('not_blocked', run.correlationId);
      if (run.blockReason === 'cost_cap') return refuse('cost_cap', run.correlationId);
      const steps = await loadSteps(tx, run.id);
      const floorSeq = steps[steps.length - 1]?.seq ?? 0;
      const decision = relaunchLast(pb, steps, {
        floorSeq,
        costMicros: await costOfRun(tx, run.id),
      });
      if (!decision || decision.kind !== 'start')
        return refuse('nothing_to_retry', run.correlationId);

      const context: RunContext = {
        ...run.context,
        floorSeq,
        retries: [
          ...(run.context.retries ?? []),
          { eventId: event.id, step: decision.step.key, note },
        ],
      };
      const reopened: RunRow = { ...run, state: 'running', blockReason: null, context };
      await this.#launch(tx, reopened, pb, steps, decision, event.id);
      return resolve({ applied: true, command }, run.correlationId);
    });
  }

  async #cancel(
    tx: Tx,
    run: RunRow,
    pb: LoadedPlaybook,
    note: string,
    eventId: string,
  ): Promise<void> {
    // O que ainda estava em andamento não vai terminar: o histórico não pode deixar passo "rodando" numa execução cancelada.
    for (const step of await loadSteps(tx, run.id)) {
      if (step.status === 'queued' || step.status === 'running' || step.status === 'waiting') {
        // Um motor desfaz o que ainda não custou nada (um vídeo que o provedor não aceitou) antes de o passo fechar.
        const def = pb.definition.steps[pb.index.get(step.key) ?? -1];
        if (def?.kind === 'engine') {
          await this.#engineFor(def.engine).cancel?.(
            await this.#engineContext(tx, run, step, def, eventId),
          );
        }
        const message = 'execução cancelada pelo dono';
        await closeStep(tx, step.id, {
          status: 'failed',
          outcome: { ...step.outcome, failure: 'error', message },
          error: { code: 'cancelled', message },
        });
      }
    }
    await updateRun(tx, run.id, {
      state: 'cancelled',
      currentStep: run.currentStep,
      blockReason: run.blockReason,
      context: { ...run.context, cancelled: { note, eventId } },
    });
    // Uma rodada de criativos (ou um plano de anúncios) cancelada devolve o produto ao estágio de antes: a página continua no ar, nada de BLOCKED por isso (G-126).
    await this.#setStage(
      tx,
      run,
      run.context.creative?.stageBefore ?? run.context.ads?.stageBefore ?? 'BLOCKED',
      `execução cancelada por você${note ? `: ${note}` : ''}`,
      eventId,
    );
    this.#log.info({ runId: run.id }, 'execução cancelada pelo dono');
  }

  // --- Varredura ---------------------------------------------------------------------------------------------------

  /** Reencontra as execuções paradas (evento perdido, processo que caiu) e confere o SLA. Roda a cada minuto. */
  async sweep(): Promise<SweepResult> {
    const { rows } = await this.#pool.query<{ id: string }>(
      `SELECT id FROM workflow_runs WHERE state IN ('running', 'waiting') ORDER BY started_at LIMIT 500`,
    );
    const result: SweepResult = { advanced: 0, failed: 0 };
    for (const { id } of rows) {
      try {
        await this.advance(id);
        result.advanced += 1;
      } catch (error) {
        result.failed += 1;
        this.#log.error({ err: error, runId: id }, 'a varredura não conseguiu avançar a execução');
      }
    }
    return result;
  }

  // --- Estágio do produto e SLA ------------------------------------------------------------------------------------

  /** Muda o estágio do produto e grava `product.stage.changed`, na mesma transação. Sem mudança, nada é gravado. */
  async #setStage(
    tx: Tx,
    run: RunRow,
    to: ProductStage,
    reason: string,
    cause: string | undefined,
  ): Promise<void> {
    const { rows } = await tx.query<{ stage: ProductStage }>(
      'SELECT stage FROM products WHERE id = $1 FOR UPDATE',
      [run.subjectId],
    );
    const from = rows[0]?.stage;
    if (!from)
      throw new InvariantError(`o produto ${run.subjectId} da execução ${run.id} não existe`);
    if (from === to) return;
    await tx.query(
      'UPDATE products SET stage = $2::product_stage, updated_at = now() WHERE id = $1',
      [run.subjectId, to],
    );
    await emit(tx, {
      type: 'product.stage.changed',
      subject: { type: 'product', id: run.subjectId },
      actor: 'system',
      payload: { from, to, reason },
      correlationId: run.correlationId,
      causationId: cause ?? null,
    });
  }

  /** A execução passou do prazo: avisa uma vez (`health.degraded`) e a execução continua (§7.4). */
  async #checkSla(tx: Tx, run: RunRow, state: RunState): Promise<void> {
    if (state !== 'running' || run.context.slaAlerted || !run.slaDueAt) return;
    if (this.#clock() <= run.slaDueAt) return;
    await emit(tx, {
      type: 'health.degraded',
      subject: { type: 'component', id: `workflow:${run.id}` },
      actor: 'system',
      payload: {
        component: `workflow:${run.playbookId}`,
        detail: `A execução ${run.id.slice(0, 8)} do produto ${run.subjectId.slice(0, 8)} passou do prazo (SLA) e continua em andamento.`,
      },
      correlationId: run.correlationId,
    });
    // Só o contexto: o resto da execução acabou de ser gravado nesta mesma transação e este `run` está desatualizado.
    await tx.query(
      `UPDATE workflow_runs SET context = jsonb_set(context, '{slaAlerted}', 'true') WHERE id = $1`,
      [run.id],
    );
  }
}
