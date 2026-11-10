/**
 * O que o banco impõe para o Research, A11 (M14; migração 0041; ADR-057; G-197):
 *   - `agent:A11` assina no Ledger pelo processo dos agentes (e só por ele); `agent:A12` continua não existindo;
 *   - o A11 roda tarefas, pode propor e ser alvo de lição; o Instrutor (A10) continua fora das revisões;
 *   - o candidato da descoberta guarda `research`, `research_score` (0 a 100) e `research_decision` (PROCEED, INVESTIGATE, STOP), anuláveis e
 *     consistentes entre si, e continua imutável;
 *   - a reversão recusa apagar o que o Research já gravou (INV-006, INV-009).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendEvent } from '../src/ledger';
import { dbError, newEvent } from './helpers';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const agents = () => db.pool('agents_rw');
const api = () => db.pool('api_rw');
const DOWN = readFileSync(
  join(import.meta.dirname, '..', 'migrations', '0041_research_agent.down.sql'),
  'utf8',
);

const EVIDENCE = JSON.stringify({ ad: {}, offer: {}, page: {} });
const RESEARCH = JSON.stringify({ decision: 'INVESTIGATE', score: 88 });

async function openBatch(): Promise<string> {
  const id = uuidv7();
  await agents().query(
    `INSERT INTO discovery_batches (id, source, trigger_kind, target, correlation_id)
     VALUES ($1, 'winninghunter', 'manual', 10, $2)`,
    [id, uuidv7()],
  );
  return id;
}

const addCandidate = (
  batchId: string,
  research: { json: string | null; score: number | null; decision: string | null },
) =>
  agents().query(
    `INSERT INTO discovery_candidates
       (id, batch_id, source, source_urls, retrieved_at, title, evidence, score, status, reason,
        research, research_score, research_decision)
     VALUES ($1, $2, 'winninghunter', ARRAY['https://competitor.example/x'], now(), 'Produto', $3::jsonb, NULL,
             'needs_data', 'motivo', $4::jsonb, $5, $6)`,
    [uuidv7(), batchId, EVIDENCE, research.json, research.score, research.decision],
  );

describe('0041 — o ator agent:A11', () => {
  it('o processo dos agentes emite `discovery.research.completed` como agent:A11; a API não', async () => {
    const event = {
      type: 'discovery.research.completed',
      subjectType: 'discovery_batch',
      actor: 'agent:A11',
      payload: {
        ran: true,
        pool: 5,
        scored: 4,
        proceed: 0,
        investigate: 3,
        stopped: 2,
        diverged: 0,
        reason: null,
      },
    };
    await appendEvent(agents(), newEvent({ ...event, subjectId: uuidv7() }));
    // A API não assina como agente: o papel recusa (42501) antes mesmo da checagem do ator.
    const denied = await dbError(appendEvent(api(), newEvent({ ...event, subjectId: uuidv7() })));
    expect(['42501', '23514']).toContain(denied.sqlstate);
  });

  it('agent:A12 continua fora do Ledger (o elenco vai até o A11)', async () => {
    const error = await dbError(
      appendEvent(agents(), newEvent({ actor: 'agent:A12', subjectId: uuidv7() })),
    );
    expect(['42501', '23514']).toContain(error.sqlstate);
  });

  it('o A11 roda tarefas; o A12 não existe', async () => {
    const insert = (agent: string) =>
      agents().query(
        `INSERT INTO agent_tasks (id, agent, model, prompt_version, input, status)
         VALUES ($1, $2, 'opus', 'sha256:x', '{}'::jsonb, 'running')`,
        [uuidv7(), agent],
      );
    await insert('A11');
    expect((await dbError(insert('A12'))).sqlstate).toBe('23514');
  });

  it('as checagens de quem propõe e de quem é alvo de lição aceitam o A11; a revisão segue recusando o A10', async () => {
    const { rows } = await db.admin.query<{ name: string; def: string }>(
      `SELECT c.conname AS name, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
        WHERE c.contype = 'c' AND c.conname IN (
          'proposals_proposed_by_check', 'owner_feedback_agent_check', 'agent_registry_agent_check', 'build_requests_agent_check',
          'delivery_adjustments_agent_check', 'agent_revisions_agent_check', 'agent_eval_cases_agent_check', 'agent_tasks_agent_check')`,
    );
    expect(rows).toHaveLength(8);
    for (const { name, def } of rows) {
      const pattern = /'(\^[^']+\$)'/.exec(def)?.[1];
      expect(pattern, name).toBeDefined();
      const re = new RegExp(pattern as string);
      const prefix = name === 'proposals_proposed_by_check' ? 'agent:' : '';
      expect(re.test(`${prefix}A11`), name).toBe(true);
      expect(re.test(`${prefix}A9`), name).toBe(true);
      expect(re.test(`${prefix}A12`), name).toBe(false);
      const revisable =
        name === 'agent_revisions_agent_check' || name === 'agent_eval_cases_agent_check';
      expect(re.test(`${prefix}A10`), name).toBe(!revisable);
    }
  });
});

describe('0041 — o que o Research concluiu sobre o candidato', () => {
  it('aceita sem nada (lote antigo ou Research que não rodou), com decisão e nota, e com corte da triagem (sem nota)', async () => {
    const batch = await openBatch();
    await addCandidate(batch, { json: null, score: null, decision: null });
    await addCandidate(batch, { json: RESEARCH, score: 88, decision: 'INVESTIGATE' });
    await addCandidate(batch, { json: RESEARCH, score: null, decision: 'STOP' });
    await addCandidate(batch, { json: RESEARCH, score: 0, decision: 'STOP' });
    await addCandidate(batch, { json: RESEARCH, score: 100, decision: 'PROCEED' });
  });

  it('recusa nota fora de 0 a 100, decisão fora da lista, resumo que não é objeto e campos desencontrados', async () => {
    const batch = await openBatch();
    const bad = [
      { json: RESEARCH, score: 101, decision: 'PROCEED' },
      { json: RESEARCH, score: -1, decision: 'STOP' },
      { json: RESEARCH, score: 80, decision: 'APPROVED' },
      { json: '[]', score: 80, decision: 'PROCEED' },
      { json: RESEARCH, score: 80, decision: null },
      { json: null, score: null, decision: 'STOP' },
      { json: null, score: 80, decision: null },
    ];
    for (const row of bad) {
      expect((await dbError(addCandidate(batch, row))).sqlstate, JSON.stringify(row)).toBe('23514');
    }
  });

  it('o candidato continua imutável: o resultado do Research não se edita depois (INV-006)', async () => {
    const batch = await openBatch();
    await addCandidate(batch, { json: RESEARCH, score: 88, decision: 'INVESTIGATE' });
    const error = await dbError(
      db.admin.query(
        `UPDATE discovery_candidates SET research_decision = 'PROCEED' WHERE batch_id = $1`,
        [batch],
      ),
    );
    expect(error.sqlstate).not.toBe('00000');
  });
});

describe('0041 — a reversão não apaga', () => {
  it('recusa desfazer enquanto houver evento, tarefa ou candidato do Research', async () => {
    // Este arquivo já gravou os três acima; a reversão, numa transação que se desfaz, tem de parar na primeira conferência.
    const client = await db.admin.connect();
    try {
      await client.query('BEGIN');
      const error = await dbError(client.query(DOWN));
      expect(error.message).toMatch(/LEDGER_HAS_RESEARCH_EVENTS/);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
