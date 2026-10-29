/**
 * O A1 em modo descoberta, de verdade (M5a, T-522c2; ADR-044 §1, Q-19 opção B): `AgentRuntime.analyzeDiscoveryCandidate` roda UMA
 * tarefa por candidato, sem produto, sem passo, sem artefato e sem fatos; o dossiê entra como DADO; o `IntelBrief` fica na tarefa; e
 * o worker da fila `discovery.batch` roda o lote inteiro pelo processo dos agentes. Postgres e fila reais; o modelo é o dos roteiros.
 *   INV-001  só o papel `agents_rw` escreve (a matriz recusaria outro);  INV-004  o dossiê vai em `untrusted`;
 *   INV-009  tarefa e lote no Ledger;  INV-011  sem o custo que só o dono dá, o candidato espera (NEEDS_DATA).
 */
import { DiscoveryEvidence } from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { analysisOf } from '../../src/agents/runtime';
import type { FetchedPage, PageFetcher } from '../../src/agents/web/fetch';
import { FakeWinningHunter } from '../../src/connectors/winninghunter/fake/server';
import type { CandidateInput } from '../../src/discovery/analyzer';
import type { DiscoveryConfig } from '../../src/discovery/config';
import { DISCOVERY_QUEUES } from '../../src/discovery/queues';
import { registerDiscoveryWorker } from '../../src/discovery/worker';
import { captureLogger, waitFor } from '../helpers';
import { pipelineFor } from '../agents/support';
import { createRig, type Rig } from '../orchestrator/rig';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
const log = captureLogger();

const PAGE = `<html><head><title>Gadget</title></head><body><h1>Folds flat</h1><p>Over 2,140 happy customers. 30-day money-back guarantee.</p><p>Price $29.90</p></body></html>`;
const fetcher: PageFetcher = {
  async fetch(url): Promise<FetchedPage> {
    return {
      url,
      status: 200,
      contentType: 'text/html',
      html: PAGE,
      bytes: PAGE.length,
      fetchedAt: new Date(),
      contentHash: 'h',
    };
  },
};

const CONFIG: DiscoveryConfig = {
  weeklyTarget: 3,
  monthlyCap: 40,
  batchDay: 'sunday',
  batchAt: '07:00',
  maxSearchesPerBatch: 10,
  minCreditsToRun: 1,
  market: 'US',
  kinds: ['product'],
  terms: ['kitchen'],
  maxCandidatesPerBatch: 10,
  pageTimeoutMs: 5_000,
  competitorsTtlHours: 48,
  competitorLimits: { maxCompetitors: 8, minAdDays: 30 },
};

const evidence = DiscoveryEvidence.parse({
  ad: {
    platform: 'shopify',
    profile: null,
    creativeKind: 'unknown',
    summary: 'x',
    landingUrl: 'https://shop.example/p/gadget',
    daysRunning: 73,
  },
  offer: { text: 'Gadget', priceCents: 2990 },
  page: {
    hasVideo: false,
    imageCount: 0,
    structure: [],
    triggers: [],
    hasReviews: false,
    reviewCount: null,
    hasUpsell: false,
    hasCrossSell: false,
    copySnapshot: '',
  },
  confidence: 'low',
  limitations: [],
});
const candidate = (): CandidateInput => ({
  correlationId: uuidv7(),
  title: 'Kitchen Gadget',
  sourceUrls: ['https://shop.example/p/gadget'],
  retrievedAt: '2026-10-21T00:00:00.000Z',
  market: 'US',
  evidence,
});

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
});
afterAll(async () => {
  await rig.close();
});

describe('analyzeDiscoveryCandidate — o A1 sobre um candidato', () => {
  it('roda sem produto, sem artefato e sem fatos; sem custo posto, o candidato espera (NEEDS_DATA)', async () => {
    const runtime = p.makeRuntime(undefined, fetcher);
    const input = candidate();
    const analysis = await runtime.analyzeDiscoveryCandidate(input);
    expect(analysis.status).toBe('needs_data');
    expect(analysis.reason).toContain('custo unitário');

    const { rows } = await rig.admin.query<{
      id: string;
      product_id: string | null;
      step_id: string | null;
      status: string;
      input: { job: { kind: string }; taskInput: { dossier: { untrusted: { source: string } } } };
      output: { source_mode: string; decision: string };
    }>(
      `SELECT id, product_id, step_id, status, input, output FROM agent_tasks WHERE input #>> '{job,kind}' = 'discovery_candidate' ORDER BY created_at DESC LIMIT 1`,
    );
    const task = rows[0];
    expect(task).toMatchObject({ product_id: null, step_id: null, status: 'succeeded' });
    expect(task?.output).toMatchObject({
      source_mode: 'proactive_discovery',
      decision: 'NEEDS_DATA',
    });
    // O dossiê viaja como DADO não confiável (INV-004).
    expect(task?.input.taskInput.dossier.untrusted.source).toBe('discovery_dossier');

    // Nenhum artefato nem fato sem produto; a evidência da página lida fica sem produto.
    expect(
      (await rig.admin.query(`SELECT 1 FROM artifacts WHERE produced_by_task = $1`, [task?.id]))
        .rows,
    ).toHaveLength(0);
    const { rows: ev } = await rig.admin.query<{ product_id: string | null; kind: string }>(
      `SELECT product_id, kind FROM evidence WHERE url = 'https://shop.example/p/gadget'`,
    );
    expect(ev[0]).toEqual({ product_id: null, kind: 'competitor' });

    // O Ledger: a tarefa na mesma correlação do lote, e nenhum `artifact.created`.
    const events = await rig.admin.query<{ type: string }>(
      `SELECT type FROM events WHERE correlation_id = $1 ORDER BY seq`,
      [input.correlationId],
    );
    expect(events.rows.map((e) => e.type)).toEqual(['agent.task.started', 'agent.task.finished']);
  });
});

describe('analysisOf — o IntelBrief vira a linha da tela', () => {
  const base = { total: 82, missing_data: [], compliance_flags: [] } as never;
  it('TEST recomenda com a nota; REJECT/KIT_ONLY/ASK_OWNER ficam de fora; NEEDS_DATA espera e diz o que falta', () => {
    const c = candidate();
    expect(analysisOf({ ...(base as object), decision: 'TEST' } as never, c)).toMatchObject({
      status: 'recommended',
      score: 82,
    });
    expect(analysisOf({ ...(base as object), decision: 'REJECT' } as never, c).status).toBe(
      'dismissed',
    );
    expect(analysisOf({ ...(base as object), decision: 'KIT_ONLY' } as never, c).status).toBe(
      'dismissed',
    );
    expect(analysisOf({ ...(base as object), decision: 'ASK_OWNER' } as never, c).status).toBe(
      'dismissed',
    );
    const nd = analysisOf(
      {
        total: 40,
        decision: 'NEEDS_DATA',
        compliance_flags: [],
        missing_data: [{ field: 'unit_cost', reason: 'x', who: 'owner_decision_required' }],
      } as never,
      c,
    );
    expect(nd).toMatchObject({
      status: 'needs_data',
      reason: 'Falta o custo unitário para decidir.',
    });
    expect(analysisOf({ ...(base as object), decision: 'TEST' } as never, c).reason).toContain(
      '73 dias',
    );
  });
});

describe('analysisOf — a conformidade vence tudo (T-523, INV-011)', () => {
  it('uma trava red tira o candidato mesmo que o custo também falte (NEEDS_DATA não a esconde)', () => {
    const out = analysisOf(
      {
        total: 55,
        decision: 'NEEDS_DATA',
        compliance_flags: [{ flag: 'covert_surveillance', severity: 'red', evidence: 'x' }],
        missing_data: [{ field: 'unit_cost', reason: 'x', who: 'owner_decision_required' }],
      } as never,
      candidate(),
    );
    expect(out.status).toBe('dismissed');
    expect(out.reason).toContain('covert_surveillance');
  });
});

describe('o worker da fila discovery.batch', () => {
  it('pega o pedido da fila e roda o lote inteiro no processo dos agentes: candidatos, eventos e fechamento', async () => {
    const reader = new FakeWinningHunter({
      seed: Array.from({ length: 3 }, (_, i) => ({
        kind: 'product' as const,
        terms: 'kitchen',
        id: `wh-${i}`,
        title: `Kitchen Gadget ${i}`,
        url: `https://shop${i}.example/p/gadget`,
        platform: 'shopify',
        firstSeen: '2026-08-01T00:00:00.000Z',
        daysRunning: 60 - i,
      })),
    });
    await registerDiscoveryWorker({
      jobs: rig.queue,
      db: rig.agents,
      logger: log,
      pollingIntervalSeconds: 0.5,
      deferSeconds: 1,
      deps: {
        pool: rig.agents,
        reader,
        fetcher,
        analyzer: {
          analyze: (i) => p.makeRuntime(undefined, fetcher).analyzeDiscoveryCandidate(i),
        },
        config: CONFIG,
        timeZone: 'America/Denver',
      },
    });
    await rig.queue.send(DISCOVERY_QUEUES.batch, { trigger: 'manual', requestId: uuidv7() });
    await waitFor(
      'o lote fechar',
      async () => {
        const { rows } = await rig.admin.query(
          `SELECT 1 FROM discovery_batches WHERE status <> 'open'`,
        );
        return rows.length === 1;
      },
      { timeoutMs: 30_000, everyMs: 200 },
    );

    const batch = (await rig.admin.query(`SELECT * FROM discovery_batches`)).rows[0];
    expect(batch).toMatchObject({
      status: 'closed',
      trigger_kind: 'manual',
      found: 3,
      recommended: 0,
    });
    // Sem o custo que só o dono dá, nenhum candidato é recomendado: todos esperam (INV-011), cada um com o dossiê.
    const { rows: cands } = await rig.admin.query<{ status: string; evidence: unknown }>(
      `SELECT status, evidence FROM discovery_candidates`,
    );
    expect(cands.map((c) => c.status)).toEqual(['needs_data', 'needs_data', 'needs_data']);
    expect(DiscoveryEvidence.parse(cands[0]?.evidence).offer.priceCents).toBe(2990);
    expect(batch?.short_reason).toContain('passaram na análise');
    const types = (
      await rig.admin.query<{ type: string }>(
        `SELECT type FROM events WHERE type LIKE 'discovery.%' ORDER BY seq`,
      )
    ).rows.map((r) => r.type);
    expect(types[0]).toBe('discovery.batch.opened');
    expect(types.at(-1)).toBe('discovery.batch.closed');
    expect(types.filter((t) => t === 'discovery.candidate.found')).toHaveLength(3);
  });
});
