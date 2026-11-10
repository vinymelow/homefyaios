/**
 * O que o banco impõe para o aprendizado e o estúdio de agentes (M11; migração 0029; ADR-049; T-1102):
 *   INV-009  só-acréscimo: queixa, revisão, decisão, caso, registro e pedido de construção não se alteram, não se apagam, não se esvaziam;
 *   INV-001  o Instrutor (processo dos agentes) só PROPÕE: grava revisões e pedidos de construção; aplicar é do dono (a API); o executor não toca;
 *   ADR-049  uma decisão por revisão; escopo com referência certa; criar só agente da tela (`U..`), uma vez; desativar sem apagar, uma vez;
 *            o Instrutor (`agent:A10`) assina eventos, mas não é alvo de revisão.
 */
import { createHash } from 'node:crypto';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendEvent } from '../src/ledger';
import { expectDenied, newEvent } from './helpers';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const api = () => db.pool('api_rw');
const agents = () => db.pool('agents_rw');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

async function feedback(): Promise<string> {
  const id = uuidv7();
  await api().query(
    `INSERT INTO owner_feedback (id, target_kind, target_id, agent, text, channel)
     VALUES ($1, 'artifact', $2, 'A3', 'A página promete prazo errado.', 'jarvis')`,
    [id, uuidv7()],
  );
  return id;
}

interface RevisionRow {
  agent?: string;
  kind?: string;
  scope?: string;
  scope_ref?: string | null;
  paths?: string[];
  reverts?: string | null;
}

async function revision(over: RevisionRow = {}, pool = agents()): Promise<string> {
  const id = uuidv7();
  const row = {
    agent: 'A3',
    kind: 'lesson',
    scope: 'agent',
    scope_ref: null,
    paths: ['knowledge/brand/voice.md'],
    reverts: null,
    ...over,
  };
  await pool.query(
    `INSERT INTO agent_revisions (id, agent, kind, scope, scope_ref, paths, content, content_hash, reverts_revision_id)
     VALUES ($1, $2, $3, $4, $5, $6, '{"ok":true}'::jsonb, $7, $8)`,
    [id, row.agent, row.kind, row.scope, row.scope_ref, row.paths, hash(id), row.reverts],
  );
  return id;
}

async function decide(revisionId: string, decision = 'applied', reason = 'owner', pool = api()) {
  await pool.query(
    `INSERT INTO agent_revision_decisions (id, revision_id, decision, reason, channel) VALUES ($1, $2, $3, $4, 'jarvis')`,
    [uuidv7(), revisionId, decision, reason],
  );
}

describe('quem grava e quem lê', () => {
  it('a queixa é do dono: a API grava; agentes e agendador leem; o executor não toca', async () => {
    const id = await feedback();
    for (const role of ['agents_rw', 'scheduler_rw'] as const) {
      const { rows } = await db
        .pool(role)
        .query('SELECT id FROM owner_feedback WHERE id = $1', [id]);
      expect(rows).toHaveLength(1);
      await expectDenied(
        db
          .pool(role)
          .query(
            `INSERT INTO owner_feedback (id, target_kind, target_id, text, channel) VALUES ($1, 'artifact', $2, 'xxx', 'jarvis')`,
            [uuidv7(), uuidv7()],
          ),
      );
    }
    await expectDenied(db.pool('executor_rw').query('SELECT 1 FROM owner_feedback'));
  });

  it('o Instrutor propõe revisões e pedidos de construção; aplicar é só da API (o dono)', async () => {
    const rev = await revision();
    await expectDenied(
      agents().query(
        `INSERT INTO agent_revision_decisions (id, revision_id, decision, reason) VALUES ($1, $2, 'applied', 'owner')`,
        [uuidv7(), rev],
      ),
    );
    await decide(rev);
    await agents().query(
      `INSERT INTO build_requests (id, agent, origin, title, content, content_hash) VALUES ($1, NULL, 'change_request', 'Ferramenta GA4', '{}'::jsonb, $2)`,
      [uuidv7(), hash('b')],
    );
    await expectDenied(
      api().query(
        `INSERT INTO build_requests (id, origin, title, content, content_hash) VALUES ($1, 'feedback', 'x', '{}'::jsonb, $2)`,
        [uuidv7(), hash('c')],
      ),
    );
  });

  it('caso de regressão e registro de agentes são gravados pela API; os agentes só leem; o executor não vê nada', async () => {
    const rev = await revision();
    await api().query(
      `INSERT INTO agent_eval_cases (id, agent, revision_id, input, must_not, expected) VALUES ($1, 'A3', $2, 'in', 'erro', 'certo')`,
      [uuidv7(), rev],
    );
    await expectDenied(
      agents().query(
        `INSERT INTO agent_eval_cases (id, agent, revision_id, input, must_not, expected) VALUES ($1, 'A3', $2, 'in', 'erro', 'certo')`,
        [uuidv7(), await revision()],
      ),
    );
    await expectDenied(
      agents().query(
        `INSERT INTO agent_registry (id, agent, action, revision_id) VALUES ($1, 'A4', 'disabled', $2)`,
        [uuidv7(), await revision({ agent: 'A4', kind: 'disable', paths: [] })],
      ),
    );
    for (const table of [
      'agent_revisions',
      'agent_revision_decisions',
      'agent_eval_cases',
      'agent_registry',
      'build_requests',
    ]) {
      await expectDenied(db.pool('executor_rw').query(`SELECT 1 FROM ${table}`));
    }
  });
});

describe('integridade', () => {
  it('uma decisão por revisão: a primeira vale', async () => {
    const rev = await revision();
    await decide(rev, 'rejected');
    await expect(decide(rev, 'applied')).rejects.toThrow(/duplicate key/);
  });

  it('só o dono aplica: o avaliador só rejeita (regressão)', async () => {
    await decide(await revision(), 'rejected', 'regression');
    await expect(decide(await revision(), 'applied', 'regression')).rejects.toThrow(
      /check constraint/,
    );
  });

  it('o escopo pede referência só em produto e categoria', async () => {
    await revision({ scope: 'product', scope_ref: uuidv7() });
    await revision({ scope: 'category', scope_ref: 'kitchen' });
    await expect(revision({ scope: 'product', scope_ref: null })).rejects.toThrow(
      /check constraint/,
    );
    await expect(revision({ scope: 'agent', scope_ref: 'kitchen' })).rejects.toThrow(
      /check constraint/,
    );
  });

  it('desativar não muda arquivo; as outras revisões mudam ao menos um', async () => {
    await revision({ kind: 'disable', agent: 'A6', paths: [] });
    await expect(revision({ kind: 'disable', agent: 'A6' })).rejects.toThrow(/check constraint/);
    await expect(revision({ kind: 'edit', paths: [] })).rejects.toThrow(/check constraint/);
  });

  it('o Instrutor (A10) não é alvo de revisão; agente desconhecido também não', async () => {
    await expect(revision({ agent: 'A10' })).rejects.toThrow(/check constraint/);
    await expect(revision({ agent: 'U00' })).rejects.toThrow(/check constraint/);
    await expect(revision({ agent: 'B1' })).rejects.toThrow(/check constraint/);
  });

  it('desfazer é uma revisão nova (edit) que aponta a desfeita; nada é apagado', async () => {
    const original = await revision();
    await decide(original);
    const inverse = await revision({ kind: 'edit', reverts: original }, api());
    await decide(inverse);
    const { rows } = await api().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM agent_revision_decisions WHERE revision_id IN ($1, $2) AND decision = 'applied'`,
      [original, inverse],
    );
    expect(rows[0]?.n).toBe(2);
    await expect(revision({ kind: 'lesson', reverts: original })).rejects.toThrow(
      /check constraint/,
    );
  });

  it('criar: só agente da tela (U..), com nome e contrato, uma vez; um create por agente', async () => {
    const create = await revision({
      agent: 'U01',
      kind: 'create',
      paths: ['.claude/agents/watcher.md'],
    });
    await expect(
      revision({ agent: 'U01', kind: 'create', paths: ['.claude/agents/watcher-2.md'] }),
    ).rejects.toThrow(/duplicate key/);
    await api().query(
      `INSERT INTO agent_registry (id, agent, action, slug, output_contract, revision_id) VALUES ($1, 'U01', 'created', 'watcher', 'AgentNote', $2)`,
      [uuidv7(), create],
    );
    await expect(
      api().query(
        `INSERT INTO agent_registry (id, agent, action, slug, output_contract, revision_id) VALUES ($1, 'A3', 'created', 'fake', 'AgentNote', $2)`,
        [uuidv7(), await revision()],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      api().query(
        `INSERT INTO agent_registry (id, agent, action, slug, output_contract, revision_id) VALUES ($1, 'U02', 'created', 'watcher', 'AgentProposal', $2)`,
        [
          uuidv7(),
          await revision({ agent: 'U02', kind: 'create', paths: ['.claude/agents/w.md'] }),
        ],
      ),
    ).rejects.toThrow(/duplicate key/); // o mesmo nome de arquivo
  });

  it('desativar e reativar: cada vez uma linha nova (0031); o agente continua com a ficha e o histórico', async () => {
    const off = await revision({ agent: 'A7', kind: 'disable', paths: [] });
    await api().query(
      `INSERT INTO agent_registry (id, agent, action, revision_id) VALUES ($1, 'A7', 'disabled', $2)`,
      [uuidv7(), off],
    );
    // Reativar é a revisão `enable`, inversa da `disable` (sem texto), gravada pela API.
    const on = await revision({ agent: 'A7', kind: 'enable', paths: [], reverts: off }, api());
    await api().query(
      `INSERT INTO agent_registry (id, agent, action, revision_id) VALUES ($1, 'A7', 'enabled', $2)`,
      [uuidv7(), on],
    );
    const again = await revision({ agent: 'A7', kind: 'disable', paths: [] });
    await api().query(
      `INSERT INTO agent_registry (id, agent, action, revision_id) VALUES ($1, 'A7', 'disabled', $2)`,
      [uuidv7(), again],
    );
    // A mesma revisão não serve duas linhas; `enable` não muda texto nem nasce de outra coisa que não uma desfeita.
    await expect(
      api().query(
        `INSERT INTO agent_registry (id, agent, action, revision_id) VALUES ($1, 'A7', 'enabled', $2)`,
        [uuidv7(), on],
      ),
    ).rejects.toThrow(/duplicate key/);
    await expect(revision({ agent: 'A7', kind: 'enable' })).rejects.toThrow(/check constraint/);
    await expect(
      api().query(
        `INSERT INTO agent_registry (id, agent, action, slug, revision_id) VALUES ($1, 'A7', 'enabled', 'x-y-z', $2)`,
        [uuidv7(), await revision({ agent: 'A7', kind: 'enable', paths: [] }, api())],
      ),
    ).rejects.toThrow(/check constraint/);
  });

  it('a queixa recusa canal, alvo e texto inválidos', async () => {
    const bad = (target: string, channel: string, text: string) =>
      api().query(
        `INSERT INTO owner_feedback (id, target_kind, target_id, text, channel) VALUES ($1, $2, $3, $4, $5)`,
        [uuidv7(), target, uuidv7(), text, channel],
      );
    await expect(bad('policy', 'jarvis', 'texto ok')).rejects.toThrow(/check constraint/);
    await expect(bad('artifact', 'email', 'texto ok')).rejects.toThrow(/check constraint/);
    await expect(bad('artifact', 'jarvis', '  ')).rejects.toThrow(/check constraint/);
  });
});

describe('o Instrutor no Ledger', () => {
  it('agent:A10 assina eventos pelo processo dos agentes; nenhum outro papel o imita', async () => {
    const event = newEvent({
      type: 'build.requested',
      subjectType: 'build_request',
      subjectId: uuidv7(),
      actor: 'agent:A10',
      payload: { buildRequestId: uuidv7(), agent: null, origin: 'change_request', title: 'x' },
    });
    await appendEvent(agents(), event);
    await expectDenied(appendEvent(api(), { ...event, id: uuidv7() }));
    await expect(
      appendEvent(agents(), { ...event, id: uuidv7(), actor: 'agent:A12' }),
    ).rejects.toThrow();
  });

  it('o Instrutor não propõe ação externa: só o cartão da lição (0030)', async () => {
    await expect(
      agents().query(
        `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
         VALUES ($1, 'agent:A10', 'shopify.publish_page', '{}', '{}', 'x', 'low', 0, now() + interval '1 hour')`,
        [uuidv7()],
      ),
    ).rejects.toThrow(/proposals_instructor_only_learns/);
  });
});

describe('só-acréscimo (INV-009)', () => {
  it('nenhuma das tabelas do aprendizado se altera, se apaga ou se esvazia', async () => {
    const fb = await feedback();
    const rev = await revision();
    await decide(rev);
    const tables: [string, string][] = [
      ['owner_feedback', fb],
      ['agent_revisions', rev],
    ];
    for (const [table, id] of tables) {
      await expect(
        db.admin.query(`UPDATE ${table} SET created_at = now() WHERE id = $1`, [id]),
      ).rejects.toThrow();
      await expect(db.admin.query(`DELETE FROM ${table} WHERE id = $1`, [id])).rejects.toThrow();
    }
    await expect(
      db.admin.query(
        `UPDATE agent_revision_decisions SET decision = 'rejected' WHERE revision_id = $1`,
        [rev],
      ),
    ).rejects.toThrow();
    for (const table of [
      'owner_feedback',
      'agent_revisions',
      'agent_revision_decisions',
      'agent_eval_cases',
      'agent_registry',
      'build_requests',
    ]) {
      await expect(db.admin.query(`TRUNCATE ${table} CASCADE`)).rejects.toThrow();
      await expect(db.admin.query(`DELETE FROM ${table}`)).rejects.toThrow();
    }
  });
});

describe('o Instrutor (A10) roda tarefa e propõe o cartão (0030; T-1104)', () => {
  it('o processo dos agentes grava a tarefa do A10 e a proposta assinada por ele; A12 não existe (o A11 é o Research, 0041)', async () => {
    const task = uuidv7();
    await agents().query(
      `INSERT INTO agent_tasks (id, agent, model, prompt_version, input, status)
       VALUES ($1, 'A10', 'sonnet', 'h', '{}'::jsonb, 'running')`,
      [task],
    );
    await agents().query(
      `INSERT INTO proposals (id, agent_task_id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
       VALUES ($1, $2, 'agent:A10', 'agent.apply_revision', '{}'::jsonb, '{}'::jsonb, 'Aprender isto?', 'low', now() + interval '1 day')`,
      [uuidv7(), task],
    );
    await expect(
      agents().query(
        `INSERT INTO agent_tasks (id, agent, model, prompt_version, input, status)
         VALUES ($1, 'A12', 'sonnet', 'h', '{}'::jsonb, 'running')`,
        [uuidv7()],
      ),
    ).rejects.toThrow(/check constraint/);
    // A API não se passa pelo Instrutor numa proposta (o papel confere o ator, ADR-033).
    await expect(
      api().query(
        `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
         VALUES ($1, 'agent:A10', 'agent.apply_revision', '{}'::jsonb, '{}'::jsonb, 'x', 'low', now() + interval '1 day')`,
        [uuidv7()],
      ),
    ).rejects.toThrow(/PROPOSAL_FORGED_ORIGIN/);
  });
});

describe('os agentes criados pela tela rodam e só pedem decisão (0031; T-1109)', () => {
  it('o processo dos agentes grava a tarefa do U01, assina eventos como agent:U01 e propõe só a decisão do dono', async () => {
    const task = uuidv7();
    await agents().query(
      `INSERT INTO agent_tasks (id, agent, model, prompt_version, input, status)
       VALUES ($1, 'U01', 'sonnet', 'h', '{}'::jsonb, 'running')`,
      [task],
    );
    await agents().query(
      `INSERT INTO proposals (id, agent_task_id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
       VALUES ($1, $2, 'agent:U01', 'agent.owner_decision', '{}'::jsonb, '{}'::jsonb, 'Decidir?', 'low', now() + interval '1 day')`,
      [uuidv7(), task],
    );
    await expect(
      agents().query(
        `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
         VALUES ($1, 'agent:U01', 'shopify.publish_page', '{}'::jsonb, '{}'::jsonb, 'x', 'low', now() + interval '1 day')`,
        [uuidv7()],
      ),
    ).rejects.toThrow(/proposals_custom_agent_only_asks/);
    await expect(
      agents().query(
        `INSERT INTO agent_tasks (id, agent, model, prompt_version, input, status)
         VALUES ($1, 'U00', 'sonnet', 'h', '{}'::jsonb, 'running')`,
        [uuidv7()],
      ),
    ).rejects.toThrow(/check constraint/);
    const event = newEvent({
      type: 'agent.task.started',
      subjectType: 'agent_task',
      subjectId: task,
      actor: 'agent:U01',
      payload: { taskId: task, agent: 'U01', model: 'sonnet' },
    });
    await appendEvent(agents(), event);
    // Nenhum outro papel assina como um agente da tela.
    await expectDenied(appendEvent(api(), { ...event, id: uuidv7() }));
  });
});
