/**
 * A bancada dos testes do orquestrador: Postgres 17 real, fila real (pg-boss), o orquestrador conectado como `scheduler_rw` e
 * os "agentes" simulados pelo papel `agents_rw` (que escreve exatamente o que o runtime de agentes escreverá no M2-f).
 * Nada aqui chama modelo nenhum: o que se prova é a MÁQUINA (passos, retentativas, tetos, propostas), não a inteligência.
 */
import type { StepEngine } from '../../src/orchestrator/engines';
import { createProposeTestEngine } from '../../src/ads/engines/propose-test';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { EVENTS } from '@homefy/contracts';
import { AGENT_OUTPUTS, AgentJob } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { createPool, installQueueSchema, type Pool } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { loadCreativesConfig, type CreativesConfig } from '../../src/creatives/config';
import { createCreativeEngines } from '../../src/creatives/engines';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { createApproveCompetitorsEngine } from '../../src/research/approve-competitors';
import { loadPageAssetsConfig } from '../../src/page-assets/config';
import { createPageAssetEngines } from '../../src/page-assets/engines';
import { loadImageProviders } from '../../src/page-assets/image-providers';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { emit } from '../../src/ledger/emit';
import { loadEvent, type StoredEvent } from '../../src/ledger/event-job';
import { PgBossQueue } from '../../src/lib/queue';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/engine';
import {
  PlaybookRegistry,
  compilePlaybook,
  loadPlaybooks,
} from '../../src/orchestrator/playbook-loader';
import { ORCHESTRATOR_QUEUES } from '../../src/orchestrator/queues';
import { allQueueSpecs } from '../../src/queues';
import { knowledgePath } from '../../src/lib/resources';
import { captureLogger } from '../helpers';

export const PLAYBOOK_TEXT = readFileSync(knowledgePath('playbooks', 'PLB-SALES-001.yaml'), 'utf8');

export interface Rig {
  db: TestDatabase;
  /** Pool do `scheduler_rw`: o do orquestrador. */
  pool: Pool;
  queue: PgBossQueue;
  orchestrator: Orchestrator;
  log: ReturnType<typeof captureLogger>;
  /** Pools de apoio, um por papel que o teste simula. */
  api: Pool;
  agents: Pool;
  admin: Pool;
  close(): Promise<void>;
}

/**
 * Os parâmetros de `creatives.yaml` e os motores do fluxo de criativos (M5): todo orquestrador que carrega `loadPlaybooks()` precisa
 * deles, senão o boot recusa (um fluxo de produção com defeito não pode sobrar para o meio de uma execução).
 */
/** O fuso da loja nos testes do orquestrador (escolhe o multiplicador sazonal do CPM do envelope). */
export const STORE_TIME_ZONE = 'America/Denver';

export function creativeKit(config: CreativesConfig = loadCreativesConfig()): {
  creatives: CreativesConfig;
  storeTimeZone: string;
  engines: StepEngine[];
} {
  return {
    creatives: config,
    storeTimeZone: STORE_TIME_ZONE,
    // O motor da porta dos concorrentes (D-20) é do fluxo de venda; o resto é do fluxo de criativos.
    engines: [
      createApproveCompetitorsEngine({ proposalTtlHours: 48 }),
      // Os ativos da página (M5b): sem provedor configurado o motor termina na hora, e o fluxo de venda segue como antes.
      ...createPageAssetEngines({
        provider: null,
        catalog: loadImageProviders(),
        config: loadPageAssetsConfig(),
      }),
      ...createCreativeEngines({ providers: loadVideoProviders(), config }),
      // O rascunho de anúncios (M6): o plano do A7 vira um cartão `ads.create_paused`.
      createProposeTestEngine({ proposalTtlHours: 48, storeTimeZone: STORE_TIME_ZONE }),
    ],
  };
}

export async function createRig(
  options: Partial<
    Pick<
      OrchestratorOptions,
      'clock' | 'proposalTtlSeconds' | 'playbooks' | 'engines' | 'creatives'
    >
  > = {},
): Promise<Rig> {
  const db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: allQueueSpecs() });
  const pool = createPool(db.url('scheduler_rw'), { max: 8, applicationName: 'orchestrator-test' });
  const queue = new PgBossQueue({ pool });
  await queue.start();
  const log = captureLogger();
  const defaults = creativeKit(options.creatives);
  // Quem passa a própria lista de motores não precisa lembrar do rascunho de anúncios (M6): ele entra sozinho, como o fluxo de venda.
  const withAds = (engines: readonly StepEngine[]): StepEngine[] =>
    engines.some((engine) => engine.id === 'ads.propose_test')
      ? [...engines]
      : [
          ...engines,
          createProposeTestEngine({ proposalTtlHours: 48, storeTimeZone: STORE_TIME_ZONE }),
        ];
  const kit = {
    creatives: defaults.creatives,
    engines: withAds(options.engines ?? defaults.engines),
  };
  const orchestrator = new Orchestrator({
    pool,
    jobs: queue,
    playbooks: options.playbooks ?? loadPlaybooks(),
    logger: log,
    storeTimeZone: STORE_TIME_ZONE,
    ...(options.clock ? { clock: options.clock } : {}),
    ...(options.proposalTtlSeconds ? { proposalTtlSeconds: options.proposalTtlSeconds } : {}),
    ...kit,
  });
  await orchestrator.register();
  return {
    db,
    pool,
    queue,
    orchestrator,
    log,
    api: db.pool('api_rw'),
    agents: db.pool('agents_rw'),
    admin: db.admin,
    async close() {
      await queue.stop();
      await pool.end();
      await db.close();
    },
  };
}

export interface TestIntake {
  sourceUrl: string;
  supplier: string;
  market: string;
  notes: string;
  unitCostCents: number | null;
  sourceMode: 'owner_submission' | 'proactive_discovery';
  discovery: { source: 'winninghunter'; sourceUrls: string[]; retrievedAt: string } | null;
}

export const INTAKE: TestIntake = {
  sourceUrl: 'https://supplier.example/item/1',
  supplier: 'cj',
  market: 'US',
  notes: 'herói do Q4',
  unitCostCents: 620,
  sourceMode: 'owner_submission',
  discovery: null,
};

/** Um candidato da descoberta (M5a): modo proativo, com a fonte e a data, e SEM custo (o dono ainda não deu). */
export const DISCOVERY_INTAKE: TestIntake = {
  sourceUrl: 'https://supplier.example/item/9',
  supplier: 'winninghunter',
  market: 'US',
  notes: '',
  unitCostCents: null,
  sourceMode: 'proactive_discovery',
  discovery: {
    source: 'winninghunter',
    sourceUrls: ['https://winninghunter.example/ad/1'],
    retrievedAt: '2026-10-21T00:00:00.000Z',
  },
};

/** Um endereço de produto na loja que nenhum outro produto de teste usa (`products.shopify_gid` é único). */
export const nextStoreGid = (): string =>
  `gid://shopify/Product/${randomInt(10_000_000_000, 900_000_000_000)}`;

/**
 * Um produto no estágio SUBMITTED (como a rota de envio o cria, com o papel `api_rw`).
 *
 * Por padrão ele JÁ EXISTE na loja (o espelho tem o GID, como o sincronizador o deixa): é o caminho de publicar a página, que a
 * maior parte dos testes exercita. `inStore: false` é o produto que só existe no Alfred (descoberta ou link): o motor propõe
 * primeiro criar o rascunho (ADR-059, G-202).
 */
export async function seedProduct(
  rig: Rig,
  title = 'Escorredor de silicone',
  options: { inStore?: boolean } = {},
): Promise<string> {
  const id = uuidv7();
  await rig.api.query(`INSERT INTO products (id, title, stage) VALUES ($1, $2, 'SUBMITTED')`, [
    id,
    title,
  ]);
  if (options.inStore !== false) {
    await rig.admin.query(
      `UPDATE products SET shopify_gid = $2, shopify_status = 'ACTIVE' WHERE id = $1`,
      [id, nextStoreGid()],
    );
  }
  return id;
}

/** O que a rota de envio faz: o evento `product.submitted`, como `operator`. Devolve o evento como o worker o lê. */
export async function submit(
  rig: Rig,
  productId: string,
  intake: TestIntake = INTAKE,
): Promise<StoredEvent> {
  const sent = await emit(rig.api, {
    type: 'product.submitted',
    subject: { type: 'product', id: productId },
    actor: 'operator',
    payload: intake,
  });
  return loadEvent(rig.pool, sent.id);
}

/** Produto + envio + início da execução. */
export async function startRun(
  rig: Rig,
  options: { title?: string; intake?: Partial<TestIntake>; inStore?: boolean } = {},
): Promise<{ productId: string; runId: string }> {
  const productId = await seedProduct(
    rig,
    options.title,
    options.inStore === undefined ? {} : { inStore: options.inStore },
  );
  const event = await submit(rig, productId, { ...INTAKE, ...options.intake });
  const result = await rig.orchestrator.startFromEvent(event);
  if (!result.started) throw new Error(`a execução não iniciou: ${result.reason}`);
  return { productId, runId: result.runId };
}

// --- Leitura do estado ---------------------------------------------------------------------------------------------

export interface StepView {
  id: string;
  key: string;
  attempt: number;
  seq: number;
  status: string;
  outcome: Record<string, unknown> | null;
  output_artifact: string | null;
}

export async function stepsOf(rig: Rig, runId: string): Promise<StepView[]> {
  const { rows } = await rig.admin.query<StepView>(
    `SELECT id, step_key AS key, attempt, seq, status, outcome, output_artifact
       FROM workflow_steps WHERE run_id = $1 ORDER BY seq`,
    [runId],
  );
  return rows;
}

export async function lastStep(rig: Rig, runId: string): Promise<StepView> {
  const steps = await stepsOf(rig, runId);
  const last = steps[steps.length - 1];
  if (!last) throw new Error('a execução não tem passos');
  return last;
}

export interface RunView {
  id: string;
  state: string;
  current_step: string | null;
  block_reason: string | null;
  ended_at: Date | null;
  context: Record<string, unknown>;
  sla_due_at: Date | null;
  correlation_id: string;
}

export async function runOf(rig: Rig, runId: string): Promise<RunView> {
  const { rows } = await rig.admin.query<RunView>(
    `SELECT id, state, current_step, block_reason, ended_at, context, sla_due_at, correlation_id
       FROM workflow_runs WHERE id = $1`,
    [runId],
  );
  return rows[0] as RunView;
}

export async function stageOf(rig: Rig, productId: string): Promise<string> {
  const { rows } = await rig.admin.query<{ stage: string }>(
    'SELECT stage FROM products WHERE id = $1',
    [productId],
  );
  return rows[0]?.stage ?? '';
}

/** Os eventos de um tipo, do mais antigo ao mais novo. */
export async function eventsOf(
  rig: Rig,
  type: string,
  subjectId?: string,
): Promise<
  { id: string; payload: Record<string, unknown>; correlation_id: string; actor: string }[]
> {
  const { rows } = await rig.admin.query<{
    id: string;
    payload: Record<string, unknown>;
    correlation_id: string;
    actor: string;
  }>(
    `SELECT id, payload, correlation_id, actor FROM events
      WHERE type = $1 AND ($2::text IS NULL OR subject_id = $2) ORDER BY seq`,
    [type, subjectId ?? null],
  );
  return rows;
}

export interface JobView {
  id: string;
  data: Record<string, unknown>;
  singleton_key: string | null;
  delay_seconds: number;
}

/** Os jobs da fila de agentes, com a espera programada (start_after − created_on). */
export async function agentJobs(rig: Rig): Promise<JobView[]> {
  const { rows } = await rig.admin.query<JobView>(
    `SELECT id, data, singleton_key,
            round(extract(epoch FROM (start_after - created_on)))::int AS delay_seconds
       FROM pgboss.job WHERE name = $1 ORDER BY created_on, id`,
    [ORCHESTRATOR_QUEUES.agents],
  );
  return rows;
}

// --- Os agentes simulados (papel agents_rw) --------------------------------------------------------------------------

export interface FakeTask {
  status?: 'succeeded' | 'invalid_output' | 'budget_exceeded' | 'error';
  /** Custo da tarefa em micro-dólares. */
  cost?: number;
  error?: string;
  /** Veredicto do Auditor (só A5). */
  verdict?: 'PASS' | 'REWORK' | 'BLOCK';
  /** O desfecho do passo: a decisão do A1, o status do A3 ou o veredicto do A5 (padrão: TEST, OK, PASS). */
  label?: string;
  /** A categoria que o A1 identificou (padrão: home-organization). */
  category?: string | null;
  /** Deixa a tarefa em `running` (o agente ainda trabalha). */
  stillRunning?: boolean;
  /** O conteúdo do artefato que o agente grava (padrão: um objeto qualquer; o A3 do M5b leva uma cópia com o roteiro visual). */
  content?: unknown;
}

/** A saída mínima que cada agente grava: o desfecho pelo qual o playbook ramifica e o que o texto do dono lê. */
function outputFor(agent: string, task: FakeTask): Record<string, unknown> {
  switch (agent) {
    case 'A1':
      return {
        decision: task.label ?? 'TEST',
        total: 80,
        product: { title_working: 'Escorredor', category: task.category ?? 'home-organization' },
        compliance_flags: [],
        open_questions: ['Qual é o frete?'],
        price_floor_cents: 2890,
      };
    case 'A3':
      return {
        status: task.label ?? 'OK',
        facts_needed: task.label === 'THIN_FACTS' ? ['Dimensões confirmadas'] : [],
      };
    case 'A5':
      return { verdict: task.verdict ?? task.label ?? 'PASS' };
    default:
      return { ok: true };
  }
}

/**
 * O que o runtime de agentes faz com o passo em andamento da execução: cria a tarefa, e, ao fim, grava o artefato que o
 * contrato do agente manda (na mesma transação) e fecha a tarefa. Devolve o id da tarefa.
 */
/** Um pacote da fase `candidates` (D-20): dois concorrentes listados, nenhuma página lida. */
export const CANDIDATES_PACK = {
  phase: 'candidates',
  candidates: [
    {
      url: 'https://shop-a.example/products/fridge-organizer-rack',
      name: 'Shop A',
      platform: 'facebook',
      days_running: 73,
      ad_format: 'video',
      offer: 'Buy 2 get 1 free',
    },
    {
      url: 'https://shop-b.example/products/stackable-fridge-shelf',
      name: 'Shop B',
      platform: 'web',
      days_running: null,
      ad_format: 'unknown',
      offer: null,
    },
  ],
  queries: [],
  competitors: [],
  ads: [],
  customer_language: [],
  objections: [],
  price_band: null,
  dominant_angles: [],
  angle_gaps: [],
  summary: 'duas lojas listadas',
} as const;

export async function runAgent(rig: Rig, runId: string, task: FakeTask = {}): Promise<string> {
  const step = await lastStep(rig, runId);
  const job = AgentJob.parse((await agentJobs(rig)).find((j) => j.singleton_key === step.id)?.data);
  const status = task.status ?? 'succeeded';
  const taskId = uuidv7();
  const client = await rig.agents.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO agent_tasks (id, step_id, product_id, agent, model, prompt_version, input, status)
       VALUES ($1, $2, $3, $4, 'sonnet', $5, $6::jsonb, 'running')`,
      [taskId, step.id, job.productId, job.agent, 'f'.repeat(64), JSON.stringify(job)],
    );
    if (!task.stillRunning) {
      const output = outputFor(job.agent, task);
      if (status === 'succeeded') {
        const artifact = AGENT_OUTPUTS[job.agent as keyof typeof AGENT_OUTPUTS].artifact;
        if (artifact !== null) {
          const { rows } = await client.query<{ next: number }>(
            `SELECT coalesce(max(version), 0) + 1 AS next FROM artifacts WHERE product_id = $1 AND kind = $2`,
            [job.productId, artifact],
          );
          await client.query(
            `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash, produced_by_task)
             VALUES ($1, $2, $3, $4, 'draft', $5::jsonb, $6, $7)`,
            [
              uuidv7(),
              job.productId,
              artifact,
              rows[0]?.next ?? 1,
              // A2 ao LISTAR (D-20): a lista de quem anuncia é o que a porta dos concorrentes lê e mostra ao dono.
              JSON.stringify(
                task.content ??
                  (job.agent === 'A2' && job.competitorSelection === null
                    ? CANDIDATES_PACK
                    : { a: 1 }),
              ),
              'e'.repeat(64),
              taskId,
            ],
          );
        }
      }
      await client.query(
        `UPDATE agent_tasks
            SET status = $2, output = $3::jsonb, error = $4, cost_usd_micros = $5, finished_at = now()
          WHERE id = $1`,
        [
          taskId,
          status,
          status === 'succeeded' ? JSON.stringify(output) : null,
          task.error ?? (status === 'succeeded' ? null : 'falha simulada'),
          task.cost ?? 100_000,
        ],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return taskId;
}

/**
 * A porta dos concorrentes (D-20, ADR-044 §5): a política de verdade avalia o pedido, o dono decide o cartão e a execução acorda (no
 * sistema vivo, o evento `approval.decided` faz isso). `selection` são os números marcados; omitido = todos os listados.
 */
export async function decideCompetitors(
  rig: Rig,
  runId: string,
  decision: 'approve' | 'reject' | 'defer' = 'approve',
  selection?: readonly number[],
  note = '',
): Promise<{ proposalId: string; shortCode: number; outcome: string }> {
  const engine = new PolicyEngine({
    pool: rig.api,
    config: loadPolicyConfig(),
    videoProviders: loadVideoProviders(),
  });
  const found = await rig.admin.query<{ id: string; status: string }>(
    `SELECT id, status FROM proposals WHERE run_id = $1 AND action_type = 'research.approve_competitors'
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [runId],
  );
  const proposal = found.rows[0];
  if (!proposal) throw new Error('a execução não abriu o cartão dos concorrentes');
  if (proposal.status === 'pending_policy') await engine.evaluateProposal(proposal.id);
  const card = await rig.admin.query<{ short_code: number }>(
    'SELECT short_code FROM approvals WHERE proposal_id = $1',
    [proposal.id],
  );
  const shortCode = card.rows[0]?.short_code;
  if (shortCode === undefined)
    throw new Error('a política não abriu um cartão para os concorrentes');
  const decided = await engine.decide({
    shortCode,
    decision,
    note,
    via: 'jarvis',
    strong: true,
    selection,
  });
  await rig.orchestrator.advance(runId);
  return { proposalId: proposal.id, shortCode, outcome: decided.outcome };
}

/** Termina o passo em andamento com os agentes simulados e deixa o orquestrador andar (o que o evento faria). */
export async function finishStep(rig: Rig, runId: string, task: FakeTask = {}): Promise<string> {
  const taskId = await runAgent(rig, runId, task);
  await rig.orchestrator.advance(runId);
  return taskId;
}

/** Leva a execução até o passo `until` (exclusive), com tudo dando certo; `publish` passa pelo Auditor (PASS). */
export async function runUntil(
  rig: Rig,
  runId: string,
  until: 'competitors' | 'approve_competitors' | 'research' | 'copy' | 'page' | 'audit' | 'publish',
): Promise<void> {
  const order = [
    'intel',
    'competitors',
    'approve_competitors',
    'research',
    'copy',
    'page',
    'audit',
  ];
  const stop = until === 'publish' ? order.length : order.indexOf(until);
  for (const key of order.slice(0, stop)) {
    const step = await lastStep(rig, runId);
    if (step.key !== key)
      throw new Error(`esperava o passo ${key}, mas a execução está em ${step.key}`);
    // A porta dos concorrentes (D-20) é do dono: a bancada o faz marcar todos os listados.
    if (key === 'approve_competitors') await decideCompetitors(rig, runId);
    else await finishStep(rig, runId, { verdict: 'PASS' });
  }
}

export const playbookVariant = (mutate: (text: string) => string): PlaybookRegistry =>
  new PlaybookRegistry([compilePlaybook(mutate(PLAYBOOK_TEXT), 'variante.yaml')]);

export { EVENTS };
