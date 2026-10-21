/**
 * M5 · T-508 · O fluxo de criativos de ponta a ponta no orquestrador de verdade (`PLB-CREATIVE-001`): o pedido do dono, o A6 e o
 * Auditor do roteiro (falsos), os motores `creatives.produce` e `creatives.review` (de verdade) e o Postgres 17 real. O que o X5 e o
 * motor de checagens farão depois é simulado pelo administrador do banco pelas MESMAS arestas que a tabela impõe a cada papel.
 *
 * O que se prova: só um produto que a página já pôs no ar abre uma rodada (e só uma por vez); o roteiro é auditado ANTES de qualquer
 * centavo de vídeo, e o laço do REWORK conserta; sem os três tetos do dono o motor recusa sem gravar nada e o dono repete sem gastar o
 * A6 de novo; cada vídeo vira uma linha e UMA proposta `video.generate`; a política que nega, o dono que rejeita e o prazo que vence
 * levam a linha ao estado certo; cancelar a rodada desfaz o que ainda não custou e devolve o produto ao estágio de antes; o produto só
 * chega a AD_TEST_READY com aprovados o bastante (INV-011). Cada vídeo planejado, cada falha e cada cancelamento deixam o evento no
 * Ledger (INV-009), e toda linha pedida tem UMA proposta que a política decide antes de o executor tocar nela (INV-002).
 */
import { readFileSync } from 'node:fs';
import { CreativeAuditJob } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createProposeTestEngine } from '../../src/ads/engines/propose-test';
import { a6 } from '../../src/agents/fake/a6';
import { FakeAgentRunner } from '../../src/agents/runner.fake';
import { loadCreativesConfig } from '../../src/creatives/config';
import { createCreativeEngines } from '../../src/creatives/engines';
import { createApproveCompetitorsEngine } from '../../src/research/approve-competitors';
import { loadPageAssetsConfig } from '../../src/page-assets/config';
import { createPageAssetEngines } from '../../src/page-assets/engines';
import { loadImageProviders } from '../../src/page-assets/image-providers';
import { CreativeJudge } from '../../src/creatives/judge';
import { loadVideoProviders, parseVideoProviders } from '../../src/creatives/video-providers';
import { knowledgePath } from '../../src/lib/resources';
import { emit } from '../../src/ledger/emit';
import { loadEvent } from '../../src/ledger/event-job';
import { getApprovalCard } from '../../src/policy/cards';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { Orchestrator } from '../../src/orchestrator/engine';
import { lockRun } from '../../src/orchestrator/store';
import { loadPlaybooks } from '../../src/orchestrator/playbook-loader';
import { pipelineFor } from '../agents/support';
import {
  agentJobs,
  createRig,
  eventsOf,
  lastStep,
  runOf,
  seedProduct,
  stageOf,
  stepsOf,
  submit,
  type Rig,
  STORE_TIME_ZONE,
} from './rig';
import {
  GENEROUS,
  approveRound,
  clearCaps,
  creativesOf,
  decideRound,
  driveAgents,
  generate,
  judge,
  openRoundCard,
  ownerApproves,
  publishedProduct,
  requestCreatives,
  setCaps,
} from '../creatives/run-support';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
});
afterAll(async () => {
  await rig.close();
});

const config = loadCreativesConfig();
const FULL_ROUND = config.round.concepts * config.round.hooks_per_concept; // 5 × 3

const stepSummary = async (runId: string): Promise<string[]> =>
  (await stepsOf(rig, runId)).map((s) => `${s.key}#${s.attempt}:${s.status}`);

/** A política de verdade avalia a proposta de cada vídeo (o motor da API); devolve a decisão. */
async function decideAll(runId: string): Promise<void> {
  const engine = new PolicyEngine({
    pool: rig.api,
    config: loadPolicyConfig(),
    videoProviders: loadVideoProviders(),
  });
  const { rows } = await rig.admin.query<{ id: string }>(
    `SELECT id FROM proposals WHERE run_id = $1 AND action_type = 'video.generate' AND status = 'pending_policy' ORDER BY created_at, id`,
    [runId],
  );
  for (const row of rows) await engine.evaluateProposal(row.id);
}

/**
 * Leva um produto novo até o passo `produce` já em andamento (brief e roteiro auditados, a rodada aprovada pelo dono, vídeos pedidos).
 * Com `approve: false` para na porta 4: o cartão da rodada aberto (ou a recusa do motor, se a rodada não é produzível).
 */
async function toProduce(
  options: {
    notes?: string;
    caps?: boolean;
    providers?: ('fake' | 'kling' | 'veo')[];
    approve?: boolean;
  } = {},
): Promise<{ productId: string; runId: string }> {
  const { productId } = await publishedProduct(rig, p, options.notes ?? '');
  if (options.caps ?? true) await setCaps(rig, GENEROUS);
  const { result } = await requestCreatives(rig, productId, {
    providers: options.providers ?? ['fake'],
  });
  if (!result.started) throw new Error(`a rodada não iniciou: ${result.reason}`);
  await driveAgents(rig, p, result.runId);
  await rig.orchestrator.advance(result.runId);
  if (options.approve ?? true) await approveRound(rig, result.runId);
  return { productId, runId: result.runId };
}

const pageAssetEngines = createPageAssetEngines({
  provider: null,
  catalog: loadImageProviders(),
  config: loadPageAssetsConfig(),
});

describe('o pedido de criativos abre uma rodada (e só quando faz sentido)', () => {
  it('um produto no ar abre PLB-CREATIVE-001 com a rodada no job do A6 e sem voltar o estágio a INTAKE', async () => {
    const { productId } = await publishedProduct(rig, p);
    const { result, event } = await requestCreatives(rig, productId, {
      providers: ['fake'],
      note: 'mais calor humano nas falas',
    });
    expect(result.started).toBe(true);
    const runId = (result as { runId: string }).runId;

    const run = await runOf(rig, runId);
    expect(run).toMatchObject({ state: 'running', current_step: 'brief' });
    expect(run.context).toMatchObject({
      startedByEvent: event.id,
      creative: {
        roundConcepts: config.round.concepts,
        providers: ['fake'],
        note: 'mais calor humano nas falas',
        source: 'owner',
        stageBefore: 'PUBLISHED',
      },
    });
    expect((run.context as { creative: { sprintId: string } }).creative.sprintId).toMatch(
      /^s\d{8}-[0-9a-f]{6}$/,
    );
    expect(await stageOf(rig, productId)).toBe('CREATIVE_BRIEF');
    // o produto nunca passou por INTAKE por causa de uma rodada de criativos
    const changes = await eventsOf(rig, 'product.stage.changed', productId);
    expect(changes.slice(-1)[0]?.payload).toMatchObject({
      from: 'PUBLISHED',
      to: 'CREATIVE_BRIEF',
    });

    // o job do A6 leva a rodada (e o intake do envio original)
    const step = await lastStep(rig, runId);
    const job = (await agentJobs(rig)).find((j) => j.singleton_key === step.id)?.data;
    expect(job).toMatchObject({
      agent: 'A6',
      stepKey: 'brief',
      creativeRound: {
        roundConcepts: config.round.concepts,
        providers: ['fake'],
        note: 'mais calor humano nas falas',
      },
    });
  });

  it('o mesmo evento entregue duas vezes não abre duas execuções; uma segunda rodada enquanto a primeira anda é recusada', async () => {
    const { productId } = await publishedProduct(rig, p);
    const first = await requestCreatives(rig, productId);
    expect(first.result.started).toBe(true);
    expect(await rig.orchestrator.startFromEvent(first.event)).toMatchObject({
      started: false,
      reason: 'already_started',
    });
    const second = await requestCreatives(rig, productId);
    expect(second.result).toMatchObject({ started: false, reason: 'active_run_exists' });
  });

  it('recusa sem custo: estágio que não é o de um produto no ar, produto sem o que o A6 lê e produto que não veio de um envio', async () => {
    const staged = await p.submitRack();
    await p.drive(staged.runId); // a página está auditada, mas ainda não foi publicada (STAGED)
    const early = await requestCreatives(rig, staged.productId);
    expect(early.result).toMatchObject({ started: false, reason: 'bad_stage' });
    expect((early.result as { detail: string }).detail).toMatch(
      /criativos só depois de a página estar no ar/,
    );

    // no ar e com envio, mas sem Intel Brief nem copy (a página nunca passou pelo Alfred)
    const bare = await seedProduct(rig, 'Importado da loja');
    await submit(rig, bare);
    await rig.admin.query(`UPDATE products SET stage = 'PUBLISHED' WHERE id = $1`, [bare]);
    const notReady = await requestCreatives(rig, bare);
    expect(notReady.result).toMatchObject({
      started: false,
      reason: 'not_ready',
      detail: 'O produto ainda não tem o Intel Brief do Analista de Produto.',
    });

    // no ar, mas sem nenhum envio na história dele
    const orphan = uuidv7();
    await rig.admin.query(
      `INSERT INTO products (id, title, stage) VALUES ($1, 'Sem envio', 'PUBLISHED')`,
      [orphan],
    );
    const noIntake = await requestCreatives(rig, orphan);
    expect(noIntake.result).toMatchObject({ started: false, reason: 'no_intake' });
    // nada foi aberto para nenhum dos três
    const runs = await rig.admin.query(
      `SELECT 1 FROM workflow_runs WHERE playbook_id = 'PLB-CREATIVE-001' AND subject_id = ANY($1::text[])`,
      [[staged.productId, bare, orphan]],
    );
    expect(runs.rows).toEqual([]);
  });
});

describe('o roteiro é auditado antes de gastar, e o laço conserta', () => {
  it('caminho feliz: A6 → Auditor PASS → o dono aprova a rodada → produce; o brief fica auditado', async () => {
    const { runId, productId } = await toProduce();
    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'approve_round#1:succeeded',
      'produce#1:running',
    ]);
    const [brief] = await p.rows<{ status: string }>(
      `SELECT status FROM artifacts WHERE product_id = $1 AND kind = 'creative_brief'`,
      [productId],
    );
    expect(brief?.status).toBe('audited');
    expect(await stageOf(rig, productId)).toBe('CREATIVES');
    const steps = await stepsOf(rig, runId);
    expect(steps[1]?.outcome).toMatchObject({ verdict: 'PASS', label: 'PASS' });
  });

  it('fake:rework:A6 → o Auditor pede reescrita, o A6 refaz com o veredicto e o segundo roteiro passa', async () => {
    const { runId, productId } = await toProduce({ notes: 'fake:rework:A6' });
    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'brief#2:succeeded',
      'script_audit#2:succeeded',
      'approve_round#1:succeeded',
      'produce#1:running',
    ]);
    const versions = await p.rows<{ version: number; status: string }>(
      `SELECT version, status FROM artifacts WHERE product_id = $1 AND kind = 'creative_brief' ORDER BY version`,
      [productId],
    );
    expect(versions).toEqual([
      { version: 1, status: 'rejected' },
      { version: 2, status: 'audited' },
    ]);
    // só o brief auditado vira vídeo
    const rows = await creativesOf(rig, runId);
    expect(rows).toHaveLength(FULL_ROUND);
    const [brief] = await p.rows<{ id: string }>(
      `SELECT id FROM artifacts WHERE product_id = $1 AND kind = 'creative_brief' AND version = 2`,
      [productId],
    );
    const origin = await rig.admin.query(
      `SELECT DISTINCT brief_artifact_id FROM creatives WHERE run_id = $1`,
      [runId],
    );
    expect(origin.rows).toEqual([{ brief_artifact_id: brief?.id }]);
  });

  it('fake:block:A6 → o Auditor bloqueia e nenhum vídeo é planejado: a execução para em BLOCKED', async () => {
    const { productId } = await publishedProduct(rig, p, 'fake:block:A6');
    await setCaps(rig, GENEROUS);
    const { result } = await requestCreatives(rig, productId);
    const runId = (result as { runId: string }).runId;
    await driveAgents(rig, p, runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'audit_block',
    });
    expect(await stageOf(rig, productId)).toBe('BLOCKED');
    expect(await creativesOf(rig, runId)).toEqual([]);
  });
});

describe('creatives.produce · uma linha e uma proposta por vídeo', () => {
  it('grava as 15 linhas e as 15 propostas video.generate na transação do passo, com nome, estimativa e eventos', async () => {
    const { runId, productId } = await toProduce();
    const rows = await creativesOf(rig, runId);
    expect(rows).toHaveLength(FULL_ROUND);
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(['requested']));
    expect(new Set(rows.map((r) => r.concept_id)).size).toBe(config.round.concepts);
    expect(rows.every((r) => r.variant === 1 && r.provider === 'fake')).toBe(true);
    expect(rows.every((r) => /^[a-z0-9-]+_c\d_h\d_v1$/.test(r.name))).toBe(true);
    expect(new Set(rows.map((r) => r.name)).size).toBe(FULL_ROUND);
    // 10 s a US$ 0,084 o segundo (a falsa): 840000 micro-dólares, em inteiro (INV-010)
    expect(new Set(rows.map((r) => r.estimate_usd_micros))).toEqual(new Set(['840000']));

    const proposals = await rig.admin.query<{
      id: string;
      status: string;
      proposed_by: string;
      risk: string;
      money_at_risk_cents: number;
      target: { type: string; creativeId: string; productId: string };
      payload: { provider: string; lengthSeconds: number; estimateUsdMicros: number };
    }>(
      `SELECT id, status, proposed_by, risk, money_at_risk_cents, target, payload
         FROM proposals WHERE run_id = $1 AND action_type = 'video.generate'`,
      [runId],
    );
    expect(proposals.rows).toHaveLength(FULL_ROUND);
    for (const proposal of proposals.rows) {
      expect(proposal).toMatchObject({
        status: 'pending_policy',
        proposed_by: 'system',
        risk: 'low',
        money_at_risk_cents: 84,
        payload: { provider: 'fake', lengthSeconds: 10, estimateUsdMicros: 840_000 },
      });
      expect(proposal.target.productId).toBe(productId);
    }
    // cada linha aponta a SUA proposta (e só ela)
    const linked = new Set(rows.map((r) => r.proposal_id));
    expect(linked.size).toBe(FULL_ROUND);
    expect(proposals.rows.every((r) => linked.has(r.id))).toBe(true);

    const planned = await rig.admin.query(
      `SELECT payload FROM events WHERE type = 'creative.planned' AND subject_id = ANY($1::text[])`,
      [rows.map((r) => r.id)],
    );
    expect(planned.rows).toHaveLength(FULL_ROUND);
    const created = await rig.admin.query(
      `SELECT 1 FROM events WHERE type = 'proposal.created' AND subject_id = ANY($1::text[])`,
      [proposals.rows.map((r) => r.id)],
    );
    expect(created.rows).toHaveLength(FULL_ROUND); // a política vai avaliar cada uma (INV-002)
    expect((await runOf(rig, runId)).state).toBe('running'); // quem espera é o sistema: o SLA conta
  });

  it('um conceito de criador de verdade não é gerado: a linha nasce cancelada com o motivo, sem proposta (G-127)', async () => {
    const { productId } = await publishedProduct(rig, p);
    await setCaps(rig, GENEROUS);
    const { result } = await requestCreatives(rig, productId);
    const runId = (result as { runId: string }).runId;
    // o A6 devolve um conceito REAL_UGC: o roteiro do primeiro conceito é para um criador de verdade
    const realUgc = p.makeRuntime(
      new FakeAgentRunner({
        clock: () => new Date('2026-10-11T18:00:00Z'),
        scripts: {
          A6: async (ctx) => {
            const brief = (await a6(ctx)) as { concepts: Array<Record<string, unknown>> };
            const first = brief.concepts[0] as Record<string, unknown>;
            first.production_mode = 'REAL_UGC';
            first.ai_disclosure = false;
            return brief;
          },
        },
      }),
    );
    await p.step(runId, realUgc); // brief
    await p.step(runId); // script_audit
    await rig.orchestrator.advance(runId);
    await approveRound(rig, runId);
    const rows = await creativesOf(rig, runId);
    expect(rows).toHaveLength(FULL_ROUND);
    const real = rows.filter((r) => r.production_mode === 'REAL_UGC');
    expect(real).toHaveLength(3); // os três ganchos do conceito
    for (const row of real) {
      expect(row).toMatchObject({
        status: 'cancelled',
        failure_code: 'needs_real_creator',
        proposal_id: null,
      });
      expect(row.failure_message).toMatch(/criador de verdade/);
    }
    expect(rows.filter((r) => r.status === 'requested')).toHaveLength(FULL_ROUND - 3);
    const failed = await eventsOf(rig, 'creative.failed', real[0]?.id);
    expect(failed[0]).toMatchObject({ actor: 'system', payload: { code: 'needs_real_creator' } });
  });

  it('bake-off: dois provedores geram o MESMO roteiro, cada um uma tomada (v1, v2), cada uma com a sua proposta', async () => {
    // o Kling nasce sem a licença comercial confirmada (P3): para provar o bake-off, esta bancada a confirma
    const text = readFileSync(knowledgePath('ops', 'video-providers.yaml'), 'utf8').replace(
      /(\n {2}kling:\n {4}commercial_use_ok:) false/,
      '$1 true',
    );
    expect(text).not.toBe(readFileSync(knowledgePath('ops', 'video-providers.yaml'), 'utf8'));
    const local = await createRig({
      engines: [
        createApproveCompetitorsEngine({ proposalTtlHours: 48 }),
        ...pageAssetEngines,
        ...createCreativeEngines({ providers: parseVideoProviders(text), config }),
        createProposeTestEngine({ proposalTtlHours: 48, storeTimeZone: STORE_TIME_ZONE }),
      ],
    });
    const lp = pipelineFor(local);
    try {
      const { productId } = await publishedProduct(local, lp);
      await setCaps(local, GENEROUS);
      const { result } = await requestCreatives(local, productId, { providers: ['fake', 'kling'] });
      const runId = (result as { runId: string }).runId;
      await driveAgents(local, lp, runId);
      await approveRound(local, runId);
      const rows = await creativesOf(local, runId);
      expect(rows).toHaveLength(2 * FULL_ROUND);
      const byTake = (variant: number) => rows.filter((r) => r.variant === variant);
      expect(new Set(byTake(1).map((r) => r.provider))).toEqual(new Set(['fake']));
      expect(new Set(byTake(2).map((r) => r.provider))).toEqual(new Set(['kling']));
      expect(byTake(1).map((r) => `${r.concept_id}${r.hook_id}`)).toEqual(
        byTake(2).map((r) => `${r.concept_id}${r.hook_id}`),
      );
      expect(rows.every((r) => /_v[12]$/.test(r.name))).toBe(true);
      expect(new Set(rows.map((r) => r.proposal_id)).size).toBe(2 * FULL_ROUND);
    } finally {
      await local.close();
    }
  });
});

describe('creatives.approve_round · recusar de saída o que a política negaria sempre (antes de perguntar ao dono)', () => {
  const roundProposals = (runId: string) =>
    rig.admin.query(
      `SELECT 1 FROM proposals WHERE run_id = $1 AND action_type = 'creatives.approve_round'`,
      [runId],
    );

  it('sem os três tetos do dono nenhum cartão abre nem se grava vídeo, e o dono repete o passo sem gastar o A6 de novo', async () => {
    await clearCaps(rig);
    const { runId, productId } = await toProduce({ caps: false, approve: false });
    expect(await creativesOf(rig, runId)).toEqual([]);
    expect((await roundProposals(runId)).rows).toEqual([]); // perguntar o que o sistema já sabe que vai recusar gasta a atenção do dono
    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'approve_round#1:failed',
    ]);
    const run = await runOf(rig, runId);
    expect(run).toMatchObject({ state: 'blocked', block_reason: 'engine_failed' });
    expect(JSON.stringify(run.context)).toMatch(
      /Defina o teto por vídeo, o teto de IA do dia, o teto de IA por produto/,
    );
    expect(await stageOf(rig, productId)).toBe('BLOCKED');

    // o dono define os tetos e manda repetir: só o `approve_round` roda de novo; o brief e o Auditor não custam outra vez
    await setCaps(rig, GENEROUS);
    const tasksBefore = await p.rows('SELECT 1 FROM agent_tasks WHERE product_id = $1', [
      productId,
    ]);
    const sent = await emit(rig.api, {
      type: 'run.control_requested',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: { runId, command: 'retry', note: 'tetos definidos' },
    });
    expect(await rig.orchestrator.control(await loadEvent(rig.pool, sent.id))).toEqual({
      applied: true,
      command: 'retry',
    });
    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'approve_round#1:failed',
      'approve_round#2:waiting',
    ]);
    expect((await roundProposals(runId)).rows).toHaveLength(1); // agora o cartão abre
    expect(await creativesOf(rig, runId)).toEqual([]); // e nenhum vídeo antes da resposta do dono

    await approveRound(rig, runId);
    expect(await creativesOf(rig, runId)).toHaveLength(FULL_ROUND);
    const tasksAfter = await p.rows('SELECT 1 FROM agent_tasks WHERE product_id = $1', [productId]);
    expect(tasksAfter).toHaveLength(tasksBefore.length);
    expect(await stageOf(rig, productId)).toBe('CREATIVES');
  });

  it('provedor sem a licença comercial confirmada (P3): recusa antes do cartão e antes de gravar qualquer coisa', async () => {
    const { runId } = await toProduce({ providers: ['kling'], approve: false });
    expect(await creativesOf(rig, runId)).toEqual([]);
    expect((await roundProposals(runId)).rows).toEqual([]);
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'approve_round', status: 'failed' });
    expect(JSON.stringify((await runOf(rig, runId)).context)).toMatch(
      /O provedor kling ainda não tem o uso comercial confirmado por você \(pendência P3\): nada foi gerado\./,
    );
  });

  it('teto por vídeo menor que o custo de um vídeo: recusa dizendo os dois valores, sem cartão', async () => {
    await setCaps(rig, { ...GENEROUS, video: 50 }); // US$ 0,50 contra US$ 0,84
    const { runId } = await toProduce({ caps: false, approve: false });
    expect(await creativesOf(rig, runId)).toEqual([]);
    expect((await roundProposals(runId)).rows).toEqual([]);
    expect(JSON.stringify((await runOf(rig, runId)).context)).toMatch(
      /custa cerca de US\$ 0,84 e o seu teto por vídeo é US\$ 0,50/,
    );
    await setCaps(rig, GENEROUS);
  });
});

describe('creatives.produce · o que acontece com cada vídeo acorda a execução', () => {
  it('a política libera, o X5 gera, as checagens e o Auditor julgam: a produção termina e a revisão espera o dono', async () => {
    const { runId, productId } = await toProduce();
    await decideAll(runId);
    const decided = await rig.admin.query(
      `SELECT status FROM proposals WHERE run_id = $1 AND action_type = 'video.generate'`,
      [runId],
    );
    expect(new Set(decided.rows.map((r) => r.status))).toEqual(new Set(['allowed'])); // sem cartão: os tetos são a autorização

    const rows = await creativesOf(rig, runId);
    // metade das linhas é gerada e vai à revisão do dono; as outras ficam em andamento
    for (const row of rows.slice(0, 6)) await generate(rig, row.id);
    await rig.orchestrator.advance(runId);
    expect(await stepSummary(runId)).toContain('produce#1:running'); // ainda há vídeo em andamento
    for (const row of rows.slice(6)) await generate(rig, row.id);
    // checagens e Auditor: 1 reprovado pelas checagens, 1 pelo Auditor, 4 aprovados sozinhos, 9 esperam o dono
    await judge(rig, (rows[0] as { id: string }).id, 'rejected_by_checks');
    await judge(rig, (rows[1] as { id: string }).id, 'rejected_by_auditor');
    for (const row of rows.slice(2, 6)) await judge(rig, row.id, 'approved');
    for (const row of rows.slice(6)) await judge(rig, row.id, 'in_review');

    // o evento que o motor de checagens emite acorda a execução (aqui, direto no orquestrador)
    const sent = await emit(rig.api, {
      type: 'creative.audited',
      subject: { type: 'creative', id: (rows[6] as { id: string }).id },
      actor: 'system',
      payload: { verdict: 'PASS', issueCount: 0, taskId: uuidv7() },
    });
    await rig.orchestrator.handleEvent(await loadEvent(rig.pool, sent.id));

    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'approve_round#1:succeeded',
      'produce#1:succeeded',
      'review#1:waiting',
    ]);
    const steps = await stepsOf(rig, runId);
    expect(steps[3]?.outcome?.message).toBe(
      '15 de 15 vídeos foram gerados; 2 reprovados nas checagens ou pelo Auditor.',
    );
    expect(await runOf(rig, runId)).toMatchObject({ state: 'waiting', current_step: 'review' });
    expect(await stageOf(rig, productId)).toBe('CREATIVE_REVIEW');
  });

  it('a revisão espera o dono: cada aprovação acorda a execução, e com o mínimo de aprovados o produto fica AD_TEST_READY', async () => {
    const { runId, productId } = await toProduce();
    await decideAll(runId);
    const rows = await creativesOf(rig, runId);
    for (const row of rows) await generate(rig, row.id);
    // 2 aprovados sozinhos (abaixo do mínimo de 3) e 13 esperando o dono
    for (const row of rows.slice(0, 2)) await judge(rig, row.id, 'approved');
    for (const row of rows.slice(2)) await judge(rig, row.id, 'in_review');
    await rig.orchestrator.advance(runId);
    expect((await runOf(rig, runId)).state).toBe('waiting');

    // o dono aprova um a um; o último que faltava para a revisão desta execução fecha o passo
    for (const [i, row] of rows.slice(2).entries()) {
      await ownerApproves(rig, row.id);
      const sent = await emit(rig.api, {
        type: 'creative.reviewed',
        subject: { type: 'creative', id: row.id },
        actor: 'operator',
        payload: { decision: 'approved', via: 'owner', reasons: [], requiredReason: 'sampled' },
      });
      await rig.orchestrator.handleEvent(await loadEvent(rig.pool, sent.id));
      const state = (await runOf(rig, runId)).state;
      expect(state, `depois da aprovação ${i + 1}`).toBe(
        i === rows.length - 3 ? 'done' : 'waiting',
      );
    }
    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'approve_round#1:succeeded',
      'produce#1:succeeded',
      'review#1:succeeded',
    ]);
    expect(await stageOf(rig, productId)).toBe('AD_TEST_READY');
    const changes = await eventsOf(rig, 'product.stage.changed', productId);
    expect(changes.slice(-1)[0]?.payload).toMatchObject({
      to: 'AD_TEST_READY',
      reason: '15 vídeos aprovados (o mínimo para o teste é 3)',
    });
  });

  it('com menos aprovados do que o mínimo o produto FICA em CREATIVE_REVIEW e a frase diz quanto falta (G-108, INV-011)', async () => {
    const { runId, productId } = await toProduce();
    await decideAll(runId);
    const rows = await creativesOf(rig, runId);
    for (const row of rows) await generate(rig, row.id);
    await judge(rig, (rows[0] as { id: string }).id, 'approved');
    for (const row of rows.slice(1)) await judge(rig, row.id, 'rejected_by_checks');
    await rig.orchestrator.advance(runId);

    const run = await runOf(rig, runId);
    expect(run.state).toBe('done');
    expect(await stageOf(rig, productId)).toBe('CREATIVE_REVIEW');
    const steps = await stepsOf(rig, runId);
    expect(steps.slice(-1)[0]?.outcome?.message).toBe(
      '1 vídeo aprovado; o teste de anúncios pede 3. Faltam 2: o produto fica em revisão de criativos e você pode pedir outra rodada.',
    );
  });

  it('se a política nega TODOS os vídeos o passo falha com o motivo (a linha negada não volta: a rodada precisa de novo pedido)', async () => {
    const { runId } = await toProduce();
    await clearCaps(rig); // os tetos somem entre o pedido e a avaliação: a política nega (INV-011)
    await decideAll(runId);
    await setCaps(rig, GENEROUS);
    await rig.orchestrator.advance(runId);
    const rows = await creativesOf(rig, runId);
    expect(new Set(rows.map((r) => r.status))).toEqual(new Set(['denied']));
    expect(rows[0]?.failure_message).toMatch(/teto/i);
    const run = await runOf(rig, runId);
    expect(run).toMatchObject({ state: 'blocked', block_reason: 'engine_failed' });
    expect(JSON.stringify(run.context)).toMatch(/Nenhum dos 15 vídeos foi gerado/);
  });

  it('o dono rejeita o cartão ou o pedido vence: a linha é cancelada com a frase certa, sem custo', async () => {
    const { runId } = await toProduce();
    const rows = await creativesOf(rig, runId);
    // pela máquina de estados da proposta: a primeira pediu o cartão e o dono a rejeitou; a segunda foi liberada e o prazo venceu
    const moveTo = (id: string | null | undefined, ...path: string[]) =>
      path.reduce(
        (done, status) =>
          done.then(() =>
            rig.admin.query(`UPDATE proposals SET status = $2::proposal_status WHERE id = $1`, [
              id,
              status,
            ]),
          ),
        Promise.resolve<unknown>(undefined),
      );
    await moveTo(rows[0]?.proposal_id, 'awaiting_approval', 'rejected');
    await moveTo(rows[1]?.proposal_id, 'allowed', 'expired');
    await rig.orchestrator.advance(runId);
    const after = await creativesOf(rig, runId);
    expect(after[0]).toMatchObject({ status: 'cancelled' });
    expect(after[0]?.failure_message).toBe('Você rejeitou o pedido deste vídeo: nada foi gerado.');
    expect(after[1]).toMatchObject({ status: 'cancelled' });
    expect(after[1]?.failure_message).toBe(
      'O pedido deste vídeo venceu sem ser executado: nada foi gerado.',
    );
    expect(after.slice(2).every((r) => r.status === 'requested')).toBe(true);
  });
});

describe('cancelar a rodada', () => {
  it('desfaz o que ainda não custou, deixa o vídeo em geração terminar e devolve o produto ao estágio de antes (a página continua no ar)', async () => {
    const { runId, productId } = await toProduce();
    await decideAll(runId);
    const rows = await creativesOf(rig, runId);
    // um vídeo já foi aceito pelo provedor (em geração): o dinheiro saiu, não se desfaz
    await rig.admin.query(
      `UPDATE creatives SET status = 'generating', provider_state = 'submitted', provider_job_id = 'job-x',
              submit_started_at = now(), submitted_at = now() WHERE id = $1`,
      [rows[0]?.id],
    );

    const sent = await emit(rig.api, {
      type: 'run.control_requested',
      subject: { type: 'product', id: productId },
      actor: 'operator',
      payload: { runId, command: 'cancel', note: 'vou refazer o brief' },
    });
    expect(await rig.orchestrator.control(await loadEvent(rig.pool, sent.id))).toEqual({
      applied: true,
      command: 'cancel',
    });

    const after = await creativesOf(rig, runId);
    expect(after[0]?.status).toBe('generating');
    const cancelled = after.slice(1);
    expect(
      cancelled.every((r) => r.status === 'cancelled' && r.failure_code === 'run_cancelled'),
    ).toBe(true);
    expect(cancelled[0]?.failure_message).toBe(
      'Você cancelou a rodada antes de este vídeo ser gerado: nada foi gasto.',
    );
    expect(await stageOf(rig, productId)).toBe('PUBLISHED'); // não BLOCKED: a página segue no ar
    expect((await runOf(rig, runId)).state).toBe('cancelled');
    const failed = await eventsOf(rig, 'creative.failed', cancelled[0]?.id);
    expect(failed[0]).toMatchObject({ payload: { code: 'run_cancelled' } });
    // o X5 ignora as propostas das linhas canceladas: só o vídeo em geração segue
    const work = await rig.admin.query(
      `SELECT p.id FROM proposals p JOIN creatives c ON c.proposal_id = p.id
        WHERE c.run_id = $1 AND p.status = 'allowed' AND c.status = 'requested'`,
      [runId],
    );
    expect(work.rows).toEqual([]);
  });
});

describe('o início automático depois de publicar (G-107) e os eventos que acordam a execução', () => {
  const published = async (productId: string) => {
    const sent = await emit(rig.db.pool('executor_rw'), {
      type: 'page.published',
      subject: { type: 'product', id: productId },
      actor: 'executor:X1',
      payload: { productId, artifactId: uuidv7(), snapshotId: 'snap-1' },
    });
    return loadEvent(rig.pool, sent.id);
  };
  const withAutostart = (on: boolean): Orchestrator =>
    new Orchestrator({
      pool: rig.pool,
      jobs: rig.queue,
      playbooks: loadPlaybooks(),
      creatives: { ...config, autostart_after_publish: on },
      storeTimeZone: STORE_TIME_ZONE,
      engines: [
        createApproveCompetitorsEngine({ proposalTtlHours: 48 }),
        ...pageAssetEngines,
        ...createCreativeEngines({
          providers: loadVideoProviders(),
          config: { ...config, autostart_after_publish: on },
        }),
        createProposeTestEngine({ proposalTtlHours: 48, storeTimeZone: STORE_TIME_ZONE }),
      ],
    });

  it('desligado (o padrão), page.published não pede rodada nenhuma', async () => {
    const { productId } = await publishedProduct(rig, p);
    await withAutostart(false).handleEvent(await published(productId));
    expect(await eventsOf(rig, 'creatives.requested', productId)).toEqual([]);
  });

  it('ligado, pede UMA rodada pelo dono (source auto, o provedor padrão) e a entrega repetida não pede outra', async () => {
    const { productId } = await publishedProduct(rig, p);
    const event = await published(productId);
    const orchestrator = withAutostart(true);
    await orchestrator.handleEvent(event);
    await orchestrator.handleEvent(event);
    const asked = await eventsOf(rig, 'creatives.requested', productId);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      actor: 'system',
      payload: { source: 'auto', providers: [config.default_provider], note: null },
    });
  });

  it('ligado, mas o produto ainda não está em PUBLISHED: o erro faz o job tentar de novo em vez de perder o início', async () => {
    const staged = await p.submitRack();
    await p.drive(staged.runId); // STAGED
    await expect(
      withAutostart(true).handleEvent(await published(staged.productId)),
    ).rejects.toThrow(/ainda não está em PUBLISHED/);
    expect(await eventsOf(rig, 'creatives.requested', staged.productId)).toEqual([]);
  });

  it('um evento de vídeo de uma execução acorda o orquestrador, que relê as linhas dela', async () => {
    const { runId } = await toProduce();
    const rows = await creativesOf(rig, runId);
    for (const status of ['awaiting_approval', 'rejected']) {
      await rig.admin.query(`UPDATE proposals SET status = $2::proposal_status WHERE id = $1`, [
        rows[0]?.proposal_id,
        status,
      ]);
    }
    // nenhum `advance` explícito: só o evento do vídeo anda a execução e a linha acompanha a proposta
    const sent = await emit(rig.api, {
      type: 'creative.failed',
      subject: { type: 'creative', id: (rows[3] as { id: string }).id },
      actor: 'system',
      payload: { code: 'generation_failed', message: 'O provedor não conseguiu gerar este vídeo.' },
    });
    await rig.orchestrator.handleEvent(await loadEvent(rig.pool, sent.id));
    expect((await creativesOf(rig, runId))[0]?.status).toBe('cancelled');
  });
});

describe('com o motor de criativos de verdade (M5-g): da geração à revisão do dono', () => {
  it('o X5 guarda, o motor checa, o Auditor julga e a amostragem decide: os 13 bons chegam ao dono, os 2 com defeito caem nas checagens, e o dono fecha o produto em AD_TEST_READY', async () => {
    const { runId, productId } = await toProduce();
    await decideAll(runId);
    const rows = await creativesOf(rig, runId);
    // A bancada é compartilhada: os vídeos aprovados pelos testes anteriores já contam na categoria. Aqui o assunto é o fluxo, então
    // TODOS os que o Auditor passa vão ao dono (a regra dos 20 primeiros vale para a categoria inteira; a conta está em review.test.ts).
    const judger = new CreativeJudge({
      pool: rig.pool,
      jobs: rig.queue,
      config: { ...config, sampling: { ...config.sampling, first_per_category: 1000 } },
      providers: loadVideoProviders(),
    });

    // O que o X5 guardaria: dois vídeos com defeito (um deitado, um com o produto errado) e treze bons.
    await generate(rig, (rows[0] as { id: string }).id, { media: { width: 1920, height: 1080 } });
    await generate(rig, (rows[1] as { id: string }).id, {
      visual: { inspector: 'fake-manifest', product: 'mismatch', text: 'legible', brands: 'none' },
    });
    for (const row of rows.slice(2)) await generate(rig, row.id);

    // As checagens: dois rejeitados (sem gastar o Auditor), treze seguem.
    for (const row of rows) await judger.advance(row.id);
    expect((await creativesOf(rig, runId)).map((r) => r.status)).toEqual([
      'rejected',
      'rejected',
      ...Array.from({ length: 13 }, () => 'checked'),
    ]);

    // O Auditor (A5 em modo falso, no runtime de verdade) julga os treze; o motor aplica cada veredicto.
    const correlationId = (await runOf(rig, runId)).correlation_id;
    for (const row of rows.slice(2)) {
      await p.runtime.auditCreative(
        CreativeAuditJob.parse({ creativeId: row.id, productId, correlationId }),
      );
      await judger.advance(row.id);
    }
    const after = await creativesOf(rig, runId);
    // Todos os que o Auditor passa vão ao dono.
    expect(after.slice(2).every((r) => r.status === 'in_review')).toBe(true);
    expect(await eventsOf(rig, 'creative.audited', after[2]?.id)).toHaveLength(1);

    // O que o motor de verdade emite acorda a execução: a produção termina e a revisão passa a esperar o dono.
    await rig.orchestrator.advance(runId);
    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'approve_round#1:succeeded',
      'produce#1:succeeded',
      'review#1:waiting',
    ]);
    expect((await stepsOf(rig, runId))[3]?.outcome?.message).toBe(
      '15 de 15 vídeos foram gerados; 2 reprovados nas checagens ou pelo Auditor.',
    );
    expect(await stageOf(rig, productId)).toBe('CREATIVE_REVIEW');

    // O dono aprova os treze (a tela do T-510 fará isto); o último fecha o passo e o produto vai a AD_TEST_READY.
    for (const row of after.slice(2)) {
      await ownerApproves(rig, row.id);
      const sent = await emit(rig.api, {
        type: 'creative.reviewed',
        subject: { type: 'creative', id: row.id },
        actor: 'operator',
        payload: {
          decision: 'approved',
          via: 'owner',
          reasons: [],
          requiredReason: 'first_in_category',
        },
      });
      await rig.orchestrator.handleEvent(await loadEvent(rig.pool, sent.id));
    }
    expect((await runOf(rig, runId)).state).toBe('done');
    expect(await stageOf(rig, productId)).toBe('AD_TEST_READY');
  });
});

describe('creatives.approve_round · a porta 4 (D-10, ADR-043): o dono vê a rodada antes de qualquer vídeo', () => {
  const roundsOf = async (runId: string) =>
    (
      await rig.admin.query<{
        id: string;
        status: string;
        proposed_by: string;
        risk: string;
        money_at_risk_cents: number;
        target: Record<string, unknown>;
        payload: Record<string, unknown>;
      }>(
        `SELECT id, status, proposed_by, risk, money_at_risk_cents, target, payload
           FROM proposals WHERE run_id = $1 AND action_type = 'creatives.approve_round' ORDER BY created_at, id`,
        [runId],
      )
    ).rows;
  const videoProposals = async (runId: string) =>
    (
      await rig.admin.query(
        `SELECT 1 FROM proposals WHERE run_id = $1 AND action_type = 'video.generate'`,
        [runId],
      )
    ).rows;
  const latestBrief = async (productId: string): Promise<string> =>
    (
      await p.rows<{ id: string }>(
        `SELECT id FROM artifacts WHERE product_id = $1 AND kind = 'creative_brief' ORDER BY version DESC LIMIT 1`,
        [productId],
      )
    )[0]?.id as string;

  it('depois do Auditor o cartão abre e o dono é quem decide: nenhum vídeo é planejado nem pedido antes da resposta', async () => {
    const { runId, productId } = await toProduce({ approve: false });
    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'approve_round#1:waiting',
    ]);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'waiting',
      current_step: 'approve_round',
    });
    expect(await stageOf(rig, productId)).toBe('CREATIVE_BRIEF');
    expect(await creativesOf(rig, runId)).toEqual([]);
    expect(await videoProposals(runId)).toEqual([]);

    const [round, ...others] = await roundsOf(runId);
    expect(others).toEqual([]);
    // 15 vídeos de 10 s a US$ 0,084 o segundo (a falsa) no pior caso: 12.600.000 micro-dólares = 1260 centavos, em inteiro (INV-010)
    expect(round).toMatchObject({
      status: 'pending_policy',
      proposed_by: 'system',
      risk: 'low',
      money_at_risk_cents: 1260,
      target: { type: 'product', productId },
      payload: {
        briefArtifactId: await latestBrief(productId),
        concepts: config.round.concepts,
        hooksPerConcept: config.round.hooks_per_concept,
        videos: FULL_ROUND,
        providers: ['fake'],
        worstCaseUsdMicros: 12_600_000,
        worstCaseCents: 1260,
      },
    });
    const created = await rig.admin.query(
      `SELECT 1 FROM events WHERE type = 'proposal.created' AND subject_id = $1`,
      [round?.id],
    );
    expect(created.rows).toHaveLength(1);
  });

  it('a política pede o dono SEMPRE (nunca sozinha), a aprovação é o efeito e libera a produção na mesma execução', async () => {
    const { runId } = await toProduce({ approve: false });
    const decided = await decideRound(rig, runId, 'approve');
    expect(decided.outcome).toBe('approved');

    const request = await rig.admin.query(
      `SELECT decision, rule_ids FROM policy_decisions WHERE proposal_id = $1 AND moment = 'request'`,
      [decided.proposalId],
    );
    expect(request.rows).toEqual([{ decision: 'REQUIRE_APPROVAL', rule_ids: ['POL-ROUND-001'] }]);
    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'approve_round#1:succeeded',
      'produce#1:running',
    ]);
    expect((await stepsOf(rig, runId))[2]?.outcome?.message).toBe(
      'Você aprovou a rodada: os vídeos começam agora.',
    );
    expect(await creativesOf(rig, runId)).toHaveLength(FULL_ROUND);
    // ninguém executa a rodada: a proposta fica aprovada, e o Ledger guarda a decisão do dono (INV-009)
    expect((await roundsOf(runId))[0]?.status).toBe('approved');
    const ledger = await rig.admin.query<{ type: string }>(
      `SELECT type FROM events WHERE payload ->> 'proposalId' = $1 ORDER BY seq`,
      [decided.proposalId],
    );
    expect(ledger.rows.map((r) => r.type)).toEqual(
      expect.arrayContaining([
        'proposal.created',
        'policy.decided',
        'approval.requested',
        'approval.decided',
      ]),
    );
    const actions = await rig.admin.query('SELECT 1 FROM actions WHERE proposal_id = $1', [
      decided.proposalId,
    ]);
    expect(actions.rows).toEqual([]);
  });

  it('rejeitar: a execução termina BLOCKED como proposta rejeitada, com o que o dono escreveu, e nenhum vídeo é gerado', async () => {
    const { runId, productId } = await toProduce({ approve: false });
    const decided = await decideRound(rig, runId, 'reject', 'o conceito 3 promete demais');
    expect(decided.outcome).toBe('rejected');
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_rejected',
    });
    expect(JSON.stringify((await runOf(rig, runId)).context)).toMatch(
      /A rodada foi rejeitada: nenhum vídeo foi gerado\. Motivo: o conceito 3 promete demais/,
    );
    expect(await stepSummary(runId)).toEqual([
      'brief#1:succeeded',
      'script_audit#1:succeeded',
      'approve_round#1:failed',
    ]);
    expect(await creativesOf(rig, runId)).toEqual([]);
    expect(await videoProposals(runId)).toEqual([]);
    expect(await stageOf(rig, productId)).toBe('BLOCKED');
  });

  it('sem resposta no prazo: a proposta vence e nada é gerado (INV-011)', async () => {
    const { runId } = await toProduce({ approve: false });
    const { proposalId } = await openRoundCard(rig, runId);
    await rig.admin.query(`UPDATE proposals SET status = 'expired' WHERE id = $1`, [proposalId]);
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_expired',
    });
    expect(JSON.stringify((await runOf(rig, runId)).context)).toMatch(
      /A rodada venceu sem resposta: nenhum vídeo foi gerado\./,
    );
    expect(await creativesOf(rig, runId)).toEqual([]);
  });

  it('o Auditor mudou de ideia entre o cartão e a aprovação: a aprovação é anulada pela política e nada é gerado', async () => {
    const { runId, productId } = await toProduce({ approve: false });
    await openRoundCard(rig, runId); // o cartão abre com a condição valendo (o Auditor aprovou)
    // um veredicto BLOCK mais novo sobre o MESMO brief: a condição `creative.audit_passed` deixa de valer
    await rig.admin.query(
      `INSERT INTO agent_tasks (id, product_id, agent, model, prompt_version, input, status, output, finished_at)
       VALUES ($1, $2, 'A5', 'sonnet', $3, '{}', 'succeeded', $4::jsonb, clock_timestamp())`,
      [
        uuidv7(),
        productId,
        'f'.repeat(64),
        JSON.stringify({
          target: { type: 'script', ref: await latestBrief(productId) },
          verdict: 'BLOCK',
          issues: [
            {
              rule_id: 'R3',
              check: 'C3',
              severity: 'block',
              location: 'beat 3',
              quote: 'q',
              evidence: 'e',
              fix: 'f',
            },
          ],
          legal_review_suggested: false,
          checked_at: new Date().toISOString(),
          inputs_hash: 'h',
        }),
      ],
    );
    const decided = await decideRound(rig, runId, 'approve');
    expect(decided.outcome).toBe('voided');
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_denied',
    });
    expect(JSON.stringify((await runOf(rig, runId)).context)).toMatch(/POL-ROUND-001/);
    expect(await creativesOf(rig, runId)).toEqual([]);
  });

  it('o passo repetido com o cartão ainda aberto não abre outro; depois de uma rejeição, repetir abre um cartão novo', async () => {
    const { runId, productId } = await toProduce({ approve: false });
    const retry = async (): Promise<void> => {
      const sent = await emit(rig.api, {
        type: 'run.control_requested',
        subject: { type: 'product', id: productId },
        actor: 'operator',
        payload: { runId, command: 'retry', note: 'de novo' },
      });
      await rig.orchestrator.control(await loadEvent(rig.pool, sent.id));
    };
    // o cartão está aberto e o dono ainda não respondeu: repetir o passo continua no mesmo cartão
    await retry();
    expect(await roundsOf(runId)).toHaveLength(1);

    await decideRound(rig, runId, 'reject', 'quero outro conceito');
    expect((await roundsOf(runId))[0]?.status).toBe('rejected');
    await retry();
    const after = await roundsOf(runId);
    expect(after).toHaveLength(2);
    expect(after[1]?.status).toBe('pending_policy'); // um cartão novo para a rodada nova
    expect(await creativesOf(rig, runId)).toEqual([]);
  });

  it('o cartão da API traz a rodada inteira: os conceitos com os ganchos, o pior caso, os três tetos e o veredicto do Auditor', async () => {
    await setCaps(rig, GENEROUS);
    const { runId, productId } = await toProduce({ approve: false });
    const { shortCode } = await openRoundCard(rig, runId);
    const engine = new PolicyEngine({
      pool: rig.api,
      config: loadPolicyConfig(),
      videoProviders: loadVideoProviders(),
    });
    const card = await getApprovalCard(rig.api, shortCode, engine);
    expect(card).toMatchObject({
      actionType: 'creatives.approve_round',
      status: 'awaiting_approval',
      moneyAtRiskCents: 1260,
      strongRequired: false, // abaixo do valor que pede a passkey
      product: { id: productId },
      runId,
    });
    expect(card?.rationale).toMatch(/nenhum vídeo é gerado antes da sua resposta/);
    const summary = card?.summary;
    if (summary?.kind !== 'creative_round') throw new Error(`resumo inesperado: ${summary?.kind}`);
    expect(summary).toMatchObject({
      briefArtifactId: await latestBrief(productId),
      videos: FULL_ROUND,
      totalSeconds: FULL_ROUND * 10,
      providers: ['fake'],
      worstCaseCents: 1260,
      verdict: 'PASS',
      issueCount: 0,
      caps: {
        perVideoCents: GENEROUS.video,
        dailyCents: GENEROUS.daily,
        perProductMicros: GENEROUS.product,
      },
    });
    expect(summary.caps.spentTodayCents).toBeGreaterThanOrEqual(0);
    expect(summary.concepts).toHaveLength(config.round.concepts);
    for (const concept of summary.concepts ?? []) {
      expect(concept.hooks).toHaveLength(config.round.hooks_per_concept);
      expect(concept.angle).not.toBe('');
      expect(concept.lengthSeconds).toBe(10);
    }
    // a política mostrou o que valia: o Auditor aprovou os roteiros deste brief
    expect(card?.policy[0]).toMatchObject({
      ruleIds: ['POL-ROUND-001'],
      facts: { 'creative.audit_passed': true },
    });
  });

  it('se os tetos somem depois de o cartão abrir, o cartão mostra `null` onde falta: o dono vê o que falta antes de aprovar (INV-011)', async () => {
    await setCaps(rig, GENEROUS);
    const { runId } = await toProduce({ approve: false });
    const { shortCode } = await openRoundCard(rig, runId);
    await clearCaps(rig);
    try {
      const engine = new PolicyEngine({
        pool: rig.api,
        config: loadPolicyConfig(),
        videoProviders: loadVideoProviders(),
      });
      const summary = (await getApprovalCard(rig.api, shortCode, engine))?.summary;
      if (summary?.kind !== 'creative_round')
        throw new Error(`resumo inesperado: ${summary?.kind}`);
      expect(summary.caps).toMatchObject({
        perVideoCents: null,
        dailyCents: null,
        perProductMicros: null,
      });
    } finally {
      await setCaps(rig, GENEROUS);
    }
  });

  it('o varredor de prazos NÃO vence a rodada aprovada: o cartão decidido não vira "venceu sem resposta" (a aprovação é o efeito)', async () => {
    const { runId } = await toProduce({ approve: false });
    const { proposalId } = await decideRound(rig, runId, 'approve');
    await rig.admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_guard');
    try {
      await rig.admin.query(
        `UPDATE proposals SET created_at = now() - interval '10 days', expires_at = now() - interval '1 second' WHERE id = $1`,
        [proposalId],
      );
    } finally {
      await rig.admin.query('ALTER TABLE proposals ENABLE TRIGGER proposals_guard');
    }
    const engine = new PolicyEngine({
      pool: rig.api,
      config: loadPolicyConfig(),
      videoProviders: loadVideoProviders(),
    });
    await engine.expireDue(); // a bancada é compartilhada: o que importa é o estado DESTA proposta
    expect((await roundsOf(runId))[0]?.status).toBe('approved');
    const expired = await rig.admin.query(
      `SELECT 1 FROM events WHERE type = 'approval.expired' AND payload ->> 'proposalId' = $1`,
      [proposalId],
    );
    expect(expired.rows).toEqual([]);
  });

  it('creatives.produce só começa com a aprovação da rodada DESTA execução e DESTE brief (a de outro brief não vale)', async () => {
    const { runId, productId } = await toProduce({ approve: false });
    const briefId = await latestBrief(productId);
    const produce = createCreativeEngines({ providers: loadVideoProviders(), config }).find(
      (e) => e.id === 'creatives.produce',
    );
    if (!produce) throw new Error('o motor de produção não está registrado');
    const contextFor = async (artifactId: string) => ({
      tx: rig.admin,
      run: (await lockRun(rig.admin, runId)) as NonNullable<Awaited<ReturnType<typeof lockRun>>>,
      step: { id: uuidv7(), key: 'produce', attempt: 1 },
      inputs: [{ stepKey: 'brief', kind: 'creative_brief' as const, artifactId, version: 1 }],
      now: new Date(),
      cause: undefined,
    });

    // 1. o cartão está aberto e ninguém aprovou: recusa, sem gravar nada
    await expect(produce.start(await contextFor(briefId))).rejects.toThrow(
      /Você ainda não aprovou a rodada deste brief: nenhum vídeo é gerado antes disso\./,
    );
    expect(await creativesOf(rig, runId)).toEqual([]);

    // 2. o dono aprova a rodada do brief v1; um brief NOVO (auditado) de outra rodada não herda a aprovação
    const decided = await decideRound(rig, runId, 'approve');
    expect(decided.outcome).toBe('approved');
    const otherBrief = uuidv7();
    await rig.admin.query(
      `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
       SELECT $1, product_id, kind, version + 10, 'audited', content, 'outro-brief'
         FROM artifacts WHERE id = $2`,
      [otherBrief, briefId],
    );
    await expect(produce.start(await contextFor(otherBrief))).rejects.toThrow(
      /Você ainda não aprovou a rodada deste brief/,
    );
  });
});
