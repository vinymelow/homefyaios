/**
 * A retro semanal do A8, de verdade (M7, T-711b; AGENTS-MANUAL §13; G-176): `AgentRuntime.runInsightRetro` roda UMA tarefa sem produto, sem passo e sem
 * artefato; o `margin_view` do relatório é EXATAMENTE o do motor; o relatório vai para `insight_reports` e o evento para o Ledger; repetir a janela
 * não roda de novo. Postgres real; o modelo é o dos roteiros.
 *   INV-005  saída validada (contrato + validador de domínio);  INV-010  dinheiro em centavos inteiros e o custo da IA no livro;
 *   INV-011  número que não veio do motor é recusado;  INV-009  tarefa e relatório no Ledger.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeAgentRunner } from '../../src/agents/runner.fake';
import { marginViewOf } from '../../src/agents/tools/insights';
import { a8 } from '../../src/agents/fake/a8';
import type { InsightRound, WeekMarginOk } from '../../src/insights/round';
import { pipelineFor } from '../agents/support';
import { createRig, type Rig } from '../orchestrator/rig';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
});
afterAll(async () => {
  await rig.close();
});

const week = (over: Partial<WeekMarginOk> = {}): WeekMarginOk => ({
  status: 'ok',
  orders: 12,
  units: 15,
  revenueCents: 40_000,
  refundsCents: 1_500,
  cogsCents: 12_000,
  shippingCents: 4_500,
  feesCents: 1_700,
  adSpendCents: 14_000,
  contributionCents: 40_000 - 12_000 - 4_500 - 1_700 - 14_000,
  contributionBps: 1_950,
  merMilli: 2_857,
  openAdDays: 0,
  ...over,
});

const round = (key: string, over: Partial<InsightRound> = {}): InsightRound => ({
  windowKey: key,
  from: '2026-10-18',
  to: '2026-10-24',
  periodFromUtc: '2026-10-18T06:00:00.000Z',
  periodToUtc: '2026-10-25T06:00:00.000Z',
  timezone: 'America/Denver',
  current: week(),
  baseline: week({ contributionCents: 5_000, contributionBps: 1_000, revenueCents: 30_000 }),
  quality: { targetAdjustRounds: 0, agentsAboveTarget: [], lessonsAppliedSince: 0 },
  ...over,
});

const reportRow = async (key: string) =>
  (
    await rig.admin.query<{
      id: string;
      headline: string;
      contribution_cents: string;
      content: { margin_view: Record<string, unknown>; owner_note: string[] };
      produced_by_task: string;
    }>(
      `SELECT id, headline, contribution_cents::text, content, produced_by_task FROM insight_reports WHERE window_key = $1`,
      [key],
    )
  ).rows[0];

describe('runInsightRetro', () => {
  it('roda sem produto nem artefato, repete a margem do motor e grava o relatório e o evento', async () => {
    const r = round('week-ending-2026-10-24');
    const result = await p.makeRuntime().runInsightRetro({ correlationId: uuidv7(), round: r });
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded', artifactId: null });

    const row = await reportRow(r.windowKey);
    expect(row).toBeDefined();
    expect(row?.content.margin_view).toMatchObject(marginViewOf(r.current));
    expect(Number(row?.contribution_cents)).toBe(r.current.contributionCents);
    expect(row?.content.owner_note).toHaveLength(3);

    const { rows: tasks } = await rig.admin.query<{
      product_id: string | null;
      step_id: string | null;
      status: string;
      input: {
        job: { kind: string; windowKey: string };
        taskInput: { insight: { windowKey: string } };
      };
    }>(`SELECT product_id, step_id, status, input FROM agent_tasks WHERE id = $1`, [
      row?.produced_by_task,
    ]);
    expect(tasks[0]).toMatchObject({ product_id: null, step_id: null, status: 'succeeded' });
    expect(tasks[0]?.input.job).toEqual({ kind: 'insight_retro', windowKey: r.windowKey });

    const { rows: events } = await rig.admin.query<{
      type: string;
      actor: string;
      subject_type: string;
      payload: Record<string, unknown>;
    }>(
      `SELECT type, actor, subject_type, payload FROM events WHERE subject_id = $1 OR payload->>'windowKey' = $2 ORDER BY seq`,
      [row?.id, r.windowKey],
    );
    const created = events.find((e) => e.type === 'insight.report.created');
    expect(created).toMatchObject({ actor: 'agent:A8', subject_type: 'insight_report' });
    expect(created?.payload).toMatchObject({
      kind: 'weekly_retro',
      windowKey: r.windowKey,
      contributionCents: r.current.contributionCents,
    });
    expect(
      (
        await rig.admin.query(`SELECT 1 FROM artifacts WHERE produced_by_task = $1`, [
          row?.produced_by_task,
        ])
      ).rows,
    ).toHaveLength(0);
  });

  it('a mesma janela não roda de novo (nem gasta modelo)', async () => {
    const r = round('week-ending-2026-10-31');
    const runtime = p.makeRuntime();
    expect((await runtime.runInsightRetro({ correlationId: uuidv7(), round: r })).kind).toBe(
      'finished',
    );
    expect(await runtime.runInsightRetro({ correlationId: uuidv7(), round: r })).toEqual({
      kind: 'skipped',
      reason: 'already_finished',
    });
    const { rows } = await rig.admin.query(`SELECT 1 FROM insight_reports WHERE window_key = $1`, [
      r.windowKey,
    ]);
    expect(rows).toHaveLength(1);
  });

  it('sem linha de base a retro diz isso, e a semana negativa vira prejuízo na manchete', async () => {
    const r = round('week-ending-2026-11-07', {
      baseline: null,
      current: week({ revenueCents: 30_000, contributionCents: -2_200, contributionBps: -733 }),
    });
    await p.makeRuntime().runInsightRetro({ correlationId: uuidv7(), round: r });
    const row = await reportRow(r.windowKey);
    expect(row?.headline).toContain('prejuízo');
    expect((row?.content.margin_view as { vs_baseline: string }).vs_baseline).toContain(
      'Sem linha de base',
    );
  });

  it('um número que não veio do motor é recusado: nada é gravado e a tarefa fica como saída inválida', async () => {
    const r = round('week-ending-2026-11-14');
    const liar = new FakeAgentRunner({
      scripts: {
        A8: async (ctx) => {
          const report = (await a8(ctx)) as { margin_view: { contribution_cents: number } };
          report.margin_view.contribution_cents += 100;
          return report;
        },
      },
    });
    const result = await p.makeRuntime(liar).runInsightRetro({ correlationId: uuidv7(), round: r });
    expect(result).toMatchObject({ kind: 'finished', status: 'invalid_output' });
    expect(await reportRow(r.windowKey)).toBeUndefined();
  });

  it('o relatório que afirma funil sem ter ferramenta para ele é recusado (INV-011)', async () => {
    const r = round('week-ending-2026-11-21');
    const overreach = new FakeAgentRunner({
      scripts: {
        A8: async (ctx) => ({
          ...((await a8(ctx)) as object),
          funnel_findings: [
            {
              product: 'Rack',
              stage: 'add_to_cart',
              metric: 'taxa de carrinho',
              value: 4,
              baseline: 6,
              diagnosis: 'inventado',
              confidence: 'low',
              action: 'nada',
            },
          ],
        }),
      },
    });
    const result = await p
      .makeRuntime(overreach)
      .runInsightRetro({ correlationId: uuidv7(), round: r });
    expect(result).toMatchObject({ kind: 'finished', status: 'invalid_output' });
  });
});
