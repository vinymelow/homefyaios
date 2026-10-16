/**
 * O passo `engine` do orquestrador (M5, T-508; ADR-041 ponto 2; IMPLEMENTATION.md §7.2), com Postgres de verdade e motores de
 * teste no lugar dos de criativos. O que se prova:
 *  - o motor faz o trabalho de entrada na MESMA transação que cria o passo (INV-009): uma recusa desfaz o que ele começou a gravar,
 *    um erro de infraestrutura desfaz o avanço inteiro;
 *  - `settle` é perguntado a cada avanço e o mundo é que decide: `waiting` segura a execução, `done` anda para o passo seguinte
 *    (inclusive no mesmo avanço, quando o motor termina na hora), `failed` leva a execução ao terminal de BLOCKED com a frase;
 *  - o motor que espera o dono não faz a execução estourar o SLA; o que espera o sistema, faz (um aviso só);
 *  - repetir um passo de motor bloqueado é uma tentativa nova (o motor precisa aguentar); o orquestrador não sobe sem um motor que
 *    algum playbook usa (INV-011: um fluxo de produção com defeito não sobra para o meio de uma execução).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { emit } from '../../src/ledger/emit';
import { loadEvent } from '../../src/ledger/event-job';
import {
  EngineRefusal,
  type EngineContext,
  type EngineSettled,
  type StepEngine,
} from '../../src/orchestrator/engines';
import { Orchestrator } from '../../src/orchestrator/engine';
import { PlaybookRegistry, compilePlaybook } from '../../src/orchestrator/playbook-loader';
import { PgBossQueue } from '../../src/lib/queue';
import {
  createRig,
  eventsOf,
  runOf,
  seedProduct,
  stageOf,
  startRun,
  stepsOf,
  submit,
  INTAKE,
  type Rig,
} from './rig';

const PLAYBOOK = `id: PLB-TEST-001
version: 1.0.0
subject: product
trigger: { event: product.submitted }
sla_minutes: 60
max_cost_usd: 3.00
steps:
  - key: produce
    kind: engine
    engine: creatives.produce
    stage: CREATIVES
  - key: review
    kind: engine
    engine: creatives.review
    stage: CREATIVE_REVIEW
    needs: [produce]
  - key: block
    kind: terminal
    stage: BLOCKED
    notify: operator
`;

const registry = (): PlaybookRegistry =>
  new PlaybookRegistry([compilePlaybook(PLAYBOOK, 'teste.yaml')]);

type Script = {
  start?: (ctx: EngineContext) => Promise<void>;
  settle: (ctx: EngineContext, call: number) => Promise<EngineSettled> | EngineSettled;
};

/** Um motor de teste: grava o que o roteiro mandar e guarda o que recebeu. */
class TestEngine implements StepEngine {
  readonly starts: EngineContext[] = [];
  readonly settles: EngineContext[] = [];
  script: Script;

  constructor(
    readonly id: 'creatives.produce' | 'creatives.review',
    readonly waitsFor: 'system' | 'owner',
    script: Script,
  ) {
    this.script = script;
  }

  async start(ctx: EngineContext): Promise<void> {
    this.starts.push(ctx);
    await this.script.start?.(ctx);
  }

  async settle(ctx: EngineContext): Promise<EngineSettled> {
    this.settles.push(ctx);
    return this.script.settle(ctx, this.settles.length);
  }
}

const waiting: Script = { settle: () => ({ state: 'waiting' }) };
const done = (message = 'ok'): Script => ({
  settle: () => ({ state: 'done', outcome: { message } }),
});

let rig: Rig | undefined;
afterEach(async () => {
  await rig?.close();
  rig = undefined;
});

async function open(
  produce: TestEngine,
  review: TestEngine,
  options: Parameters<typeof createRig>[0] = {},
): Promise<Rig> {
  rig = await createRig({ playbooks: registry(), engines: [produce, review], ...options });
  return rig;
}

describe('o motor trabalha na transação do avanço', () => {
  it('o passo nasce `running`, o motor recebe a transação e o contexto, e o estágio do produto acompanha', async () => {
    const produce = new TestEngine('creatives.produce', 'system', waiting);
    const review = new TestEngine('creatives.review', 'owner', waiting);
    const r = await open(produce, review);
    const { productId, runId } = await startRun(r);

    expect(await stepsOf(r, runId)).toMatchObject([
      { key: 'produce', attempt: 1, status: 'running', outcome: null },
    ]);
    expect(await runOf(r, runId)).toMatchObject({ state: 'running', current_step: 'produce' });
    expect(await stageOf(r, productId)).toBe('CREATIVES');
    // `start` e o primeiro `settle` rodaram no mesmo avanço, com o passo e a execução no contexto.
    expect(produce.starts).toHaveLength(1);
    expect(produce.starts[0]).toMatchObject({ step: { key: 'produce', attempt: 1 }, inputs: [] });
    expect(produce.starts[0]?.run.id).toBe(runId);
    expect(produce.settles).toHaveLength(1);
    expect(review.starts).toHaveLength(0);
  });

  it('cada avanço pergunta ao motor outra vez, e quem manda é o mundo: waiting segura, done anda', async () => {
    const produce = new TestEngine('creatives.produce', 'system', waiting);
    const review = new TestEngine('creatives.review', 'owner', waiting);
    const r = await open(produce, review);
    const { productId, runId } = await startRun(r);

    expect(await r.orchestrator.advance(runId)).toMatchObject({
      outcome: 'waiting',
      state: 'running',
      stepKey: 'produce',
    });
    expect(produce.settles).toHaveLength(2);

    // O mundo mudou: o motor diz que terminou. O passo fecha, e o seguinte (que espera o dono) começa no mesmo avanço.
    produce.script = done('15 vídeos prontos');
    expect(await r.orchestrator.advance(runId)).toMatchObject({
      outcome: 'waiting',
      state: 'waiting',
      stepKey: 'review',
    });
    expect(await stepsOf(r, runId)).toMatchObject([
      { key: 'produce', status: 'succeeded', outcome: { message: '15 vídeos prontos' } },
      { key: 'review', status: 'waiting', outcome: null },
    ]);
    expect(await runOf(r, runId)).toMatchObject({ state: 'waiting', current_step: 'review' });
    expect(await stageOf(r, productId)).toBe('CREATIVE_REVIEW');
    expect(review.starts).toHaveLength(1);

    // O último passo termina: a execução está pronta, e o estágio é o que o motor mandou.
    review.script = {
      settle: () => ({
        state: 'done',
        outcome: { message: '4 aprovados' },
        stage: { to: 'AD_TEST_READY', reason: '4 vídeos aprovados: pronto para o teste' },
      }),
    };
    expect(await r.orchestrator.advance(runId)).toMatchObject({ outcome: 'completed' });
    expect(await runOf(r, runId)).toMatchObject({ state: 'done', current_step: 'review' });
    expect(await stageOf(r, productId)).toBe('AD_TEST_READY');
    const staged = await eventsOf(r, 'product.stage.changed');
    expect(staged.map((e) => e.payload.to)).toEqual([
      'INTAKE',
      'CREATIVES',
      'CREATIVE_REVIEW',
      'AD_TEST_READY',
    ]);
    expect(staged.at(-1)?.payload.reason).toBe('4 vídeos aprovados: pronto para o teste');
  });

  it('um motor que termina na hora leva ao seguinte no MESMO avanço (ninguém mais acordaria a execução)', async () => {
    const produce = new TestEngine('creatives.produce', 'system', done());
    const review = new TestEngine('creatives.review', 'owner', done());
    const r = await open(produce, review);
    const { runId } = await startRun(r);
    expect(await runOf(r, runId)).toMatchObject({ state: 'done', current_step: 'review' });
    expect(await stepsOf(r, runId)).toMatchObject([
      { key: 'produce', status: 'succeeded' },
      { key: 'review', status: 'succeeded' },
    ]);
  });

  it('o motor que diz `failed` leva a execução ao terminal de BLOCKED, com o motivo e a frase dele', async () => {
    const produce = new TestEngine('creatives.produce', 'system', waiting);
    const review = new TestEngine('creatives.review', 'owner', waiting);
    const r = await open(produce, review);
    const { productId, runId } = await startRun(r);
    produce.script = { settle: () => ({ state: 'failed', message: 'nenhum vídeo ficou pronto.' }) };

    expect(await r.orchestrator.advance(runId)).toMatchObject({
      outcome: 'blocked',
      reason: 'engine_failed',
      terminal: 'block',
    });
    expect(await stepsOf(r, runId)).toMatchObject([
      {
        key: 'produce',
        status: 'failed',
        outcome: { failure: 'engine_failed', message: 'nenhum vídeo ficou pronto.' },
      },
    ]);
    const run = await runOf(r, runId);
    expect(run).toMatchObject({ state: 'blocked', block_reason: 'engine_failed' });
    expect(run.context.blockMessage).toBe(
      'Um passo automático do fluxo não conseguiu terminar. nenhum vídeo ficou pronto.',
    );
    expect(await stageOf(r, productId)).toBe('BLOCKED');
    expect(review.starts).toHaveLength(0);
  });
});

describe('recusa e defeito no começo do passo', () => {
  it('EngineRefusal no `start`: o passo falha com a frase e o que o motor começou a gravar é desfeito', async () => {
    const produce = new TestEngine('creatives.produce', 'system', {
      start: async (ctx) => {
        await ctx.tx.query(`UPDATE products SET category = 'gravado-e-desfeito' WHERE id = $1`, [
          ctx.run.subjectId,
        ]);
        throw new EngineRefusal('O brief auditado não existe.');
      },
      settle: () => {
        throw new Error('o settle não pode rodar depois da recusa');
      },
    });
    const review = new TestEngine('creatives.review', 'owner', waiting);
    const r = await open(produce, review);
    const { productId, runId } = await startRun(r);

    expect(await stepsOf(r, runId)).toMatchObject([
      {
        key: 'produce',
        status: 'failed',
        outcome: { failure: 'engine_failed', message: 'O brief auditado não existe.' },
      },
    ]);
    expect(await runOf(r, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'engine_failed',
    });
    expect(await stageOf(r, productId)).toBe('BLOCKED');
    const category = await r.admin.query<{ category: string | null }>(
      'SELECT category FROM products WHERE id = $1',
      [productId],
    );
    expect(category.rows[0]?.category).toBeNull(); // a gravação do motor foi desfeita (ponto de salvamento)
  });

  it('erro de infraestrutura no `start` desfaz o avanço inteiro: nenhuma execução, nenhum passo, nenhum evento', async () => {
    const produce = new TestEngine('creatives.produce', 'system', {
      start: () => Promise.reject(new Error('o banco piscou')),
      settle: () => ({ state: 'waiting' }),
    });
    const review = new TestEngine('creatives.review', 'owner', waiting);
    const r = await open(produce, review);
    const productId = await seedProduct(r);
    const event = await submit(r, productId, INTAKE);
    await expect(r.orchestrator.startFromEvent(event)).rejects.toThrow('o banco piscou');
    expect((await r.admin.query('SELECT 1 FROM workflow_runs')).rowCount).toBe(0);
    expect((await r.admin.query('SELECT 1 FROM workflow_steps')).rowCount).toBe(0);
    expect(await eventsOf(r, 'product.stage.changed')).toEqual([]);
    // O mesmo evento, depois que o banco volta, inicia a execução (o início é idempotente por evento).
    produce.script = waiting;
    expect(await r.orchestrator.startFromEvent(event)).toMatchObject({ started: true });
  });
});

describe('o SLA e o dono', () => {
  const PAST_SLA = () => new Date(Date.now() + 2 * 3_600_000);

  it('o motor que espera o SISTEMA deixa a execução estourar o SLA: um aviso só', async () => {
    const produce = new TestEngine('creatives.produce', 'system', waiting);
    const review = new TestEngine('creatives.review', 'owner', waiting);
    const r = await open(produce, review, { clock: PAST_SLA });
    const { runId } = await startRun(r);
    await r.orchestrator.advance(runId);
    await r.orchestrator.advance(runId);
    const alerts = (await eventsOf(r, 'health.degraded')).filter((e) =>
      String(e.payload.component).startsWith('workflow:'),
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.payload.component).toBe('workflow:PLB-TEST-001');
  });

  it('o motor que espera o DONO não estoura SLA: a revisão leva o tempo que ele levar', async () => {
    const produce = new TestEngine('creatives.produce', 'system', done());
    const review = new TestEngine('creatives.review', 'owner', waiting);
    const r = await open(produce, review, { clock: PAST_SLA });
    const { runId } = await startRun(r);
    expect(await runOf(r, runId)).toMatchObject({ state: 'waiting', current_step: 'review' });
    await r.orchestrator.advance(runId);
    expect(await eventsOf(r, 'health.degraded')).toEqual([]);
  });
});

describe('repetir e cancelar', () => {
  async function control(r: Rig, productId: string, runId: string, command: 'cancel' | 'retry') {
    const sent = await emit(r.api, {
      type: 'run.control_requested',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: { runId, command, note: 'de novo' },
    });
    return r.orchestrator.control(await loadEvent(r.pool, sent.id));
  }

  it('o dono repete o passo de motor bloqueado: tentativa 2, e o motor roda de novo', async () => {
    const produce = new TestEngine('creatives.produce', 'system', {
      settle: () => ({ state: 'failed', message: 'faltou o provedor.' }),
    });
    const review = new TestEngine('creatives.review', 'owner', waiting);
    const r = await open(produce, review);
    const { productId, runId } = await startRun(r);
    expect((await runOf(r, runId)).state).toBe('blocked');

    produce.script = waiting;
    expect(await control(r, productId, runId, 'retry')).toEqual({
      applied: true,
      command: 'retry',
    });
    expect(produce.starts).toHaveLength(2);
    expect(produce.starts[1]?.step).toMatchObject({ key: 'produce', attempt: 2 });
    expect(await stepsOf(r, runId)).toMatchObject([
      { key: 'produce', attempt: 1, status: 'failed' },
      { key: 'produce', attempt: 2, status: 'running' },
    ]);
    expect(await runOf(r, runId)).toMatchObject({ state: 'running', block_reason: null });
  });

  it('cancelar uma execução com um passo de motor aberto: o passo falha e a execução vira definitiva', async () => {
    const produce = new TestEngine('creatives.produce', 'system', waiting);
    const review = new TestEngine('creatives.review', 'owner', waiting);
    const r = await open(produce, review);
    const { productId, runId } = await startRun(r);
    expect(await control(r, productId, runId, 'cancel')).toEqual({
      applied: true,
      command: 'cancel',
    });
    expect(await runOf(r, runId)).toMatchObject({ state: 'cancelled' });
    expect((await stepsOf(r, runId))[0]).toMatchObject({ status: 'failed' });
  });
});

describe('o orquestrador não sobe com um playbook que usa um motor que não existe (INV-011)', () => {
  it('lista cada passo e motor que faltam, de uma vez', async () => {
    const r = await createRig();
    rig = r;
    const queue = new PgBossQueue({ pool: r.pool });
    expect(
      () =>
        new Orchestrator({
          pool: r.pool,
          jobs: queue,
          playbooks: registry(),
          engines: [new TestEngine('creatives.produce', 'system', waiting)],
        }),
    ).toThrow(/PLB-TEST-001\/review usa o motor creatives\.review, que não está registrado/);
    expect(() => new Orchestrator({ pool: r.pool, jobs: queue, playbooks: registry() })).toThrow(
      /PLB-TEST-001\/produce usa o motor creatives\.produce[\s\S]*PLB-TEST-001\/review/,
    );
  });

  it('o mesmo motor registrado duas vezes é erro', async () => {
    const r = await createRig();
    rig = r;
    const queue = new PgBossQueue({ pool: r.pool });
    const twice = [
      new TestEngine('creatives.produce', 'system', waiting),
      new TestEngine('creatives.produce', 'system', waiting),
    ];
    expect(
      () => new Orchestrator({ pool: r.pool, jobs: queue, playbooks: registry(), engines: twice }),
    ).toThrow(/foi registrado duas vezes/);
  });
});
