/**
 * O teto de IA do dia nas tarefas dos agentes (G-208; INV-011): com o gasto do dia no teto que o dono definiu, a tarefa termina
 * `budget_exceeded` sem chamar o modelo, o dono é avisado uma vez por dia (`limit.breached`) e nada entra no livro de custos.
 * Sem teto definido, ou com margem, a tarefa roda como antes. Postgres real; o modelo é o dos roteiros.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiDailyCapReached } from '../../src/agents/daily-cap';
import { createRig, type Rig } from '../orchestrator/rig';
import { NOW } from './helpers';
import { pipelineFor } from './support';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
});
afterAll(async () => {
  await rig.close();
});

const setCap = (cents: number) =>
  rig.admin.query(
    `INSERT INTO limits (key, value, updated_by) VALUES ('ai.daily_cap_cents', $1, 'operator')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [cents],
  );
const spend = (micros: number, ts: Date = NOW) =>
  rig.admin.query(
    `INSERT INTO cost_ledger (id, ts, provider, kind, units, cost_usd_micros) VALUES ($1, $2, 'anthropic', 'llm', 1, $3)`,
    [uuidv7(), ts, micros],
  );
const breaches = async () =>
  (
    await rig.admin.query<{ payload: unknown; actor: string }>(
      `SELECT payload, actor FROM events WHERE type = 'limit.breached' ORDER BY seq`,
    )
  ).rows;

describe('o teto de IA do dia nas tarefas dos agentes', () => {
  it('sem teto definido a tarefa roda (vale só o teto por tarefa)', async () => {
    await spend(900_000_000);
    expect(await aiDailyCapReached(rig.agents, NOW, 'Europe/Lisbon')).toBeNull();
    const { runId } = await p.submitRack();
    const result = await p.step(runId);
    expect(result).toMatchObject({ kind: 'finished', status: 'succeeded' });
  });

  it('com margem roda; o gasto de ontem não conta', async () => {
    await setCap(2_000_000);
    await spend(5_000_000_000_000, new Date(NOW.getTime() - 36 * 3_600_000));
    expect(await aiDailyCapReached(rig.agents, NOW, 'Europe/Lisbon')).toBeNull();
  });

  it('no teto: a tarefa não chama o modelo, termina budget_exceeded e o dono é avisado uma vez no dia', async () => {
    await setCap(4_000);
    const state = await aiDailyCapReached(rig.agents, NOW, 'Europe/Lisbon');
    expect(state).toMatchObject({ capCents: 4_000, day: '2026-10-11' });
    expect(state?.spentCents).toBeGreaterThanOrEqual(90_000);

    const ledgerBefore = await rig.admin.query('SELECT count(*)::int AS n FROM cost_ledger');
    const first = await p.submitRack();
    const a = await p.step(first.runId);
    expect(a).toMatchObject({ kind: 'finished', status: 'budget_exceeded', artifactId: null });
    const second = await p.submitRack();
    const b = await p.step(second.runId);
    expect(b).toMatchObject({ kind: 'finished', status: 'budget_exceeded' });

    const ledgerAfter = await rig.admin.query('SELECT count(*)::int AS n FROM cost_ledger');
    expect(ledgerAfter.rows[0]).toEqual(ledgerBefore.rows[0]);
    const events = await breaches();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor: 'agent:A1',
      payload: { limitKey: 'ai.daily_cap_cents', value: 4_000 },
    });
    const task = await rig.admin.query<{ error: string }>(
      `SELECT error FROM agent_tasks WHERE status = 'budget_exceeded' ORDER BY created_at DESC LIMIT 1`,
    );
    expect(task.rows[0]?.error).toContain('teto de IA do dia');
  });
});
