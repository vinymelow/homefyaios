/**
 * O banco do Product Engine (M2, migração 0008; ADR-033). O que o código promete, o banco impõe:
 *   INV-020  frase de copy sem fato não existe: cardinalidade, fato existente do mesmo produto, e ao menos um
 *            fato que sustenta texto de venda (FACT ou INFERENCE);
 *   INV-021  privilégio mínimo: os agentes produzem e não decidem, o orquestrador anda com a execução e o estágio;
 *   INV-006  nada é apagado; INV-010  dinheiro (custo de IA) em micro-dólares inteiros;
 *   INV-009  o que prova o que um agente fez (tarefa, evidência, custo) não se reescreve.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installQueueSchema } from '../src/queue-schema';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { count, dbError, expectDenied } from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const HASH = 'a'.repeat(64);
const scheduler = () => db.pool('scheduler_rw');
const agents = () => db.pool('agents_rw');
const api = () => db.pool('api_rw');
const executor = () => db.pool('executor_rw');

async function product(): Promise<string> {
  const id = uuidv7();
  await db.admin.query(
    `INSERT INTO products (id, title, stage) VALUES ($1, 'Produto de teste', 'SUBMITTED')`,
    [id],
  );
  return id;
}

async function playbook(hash = HASH): Promise<void> {
  await db.admin.query(
    `INSERT INTO playbook_versions (playbook_id, hash, version, definition)
     VALUES ('PLB-SALES-001', $1, '1.0.0', '{"steps":[]}') ON CONFLICT DO NOTHING`,
    [hash],
  );
}

async function run(productId: string, state = 'running'): Promise<string> {
  await playbook();
  const id = uuidv7();
  await scheduler().query(
    `INSERT INTO workflow_runs (id, playbook_id, playbook_version, playbook_hash, subject_type, subject_id, state, correlation_id)
     VALUES ($1, 'PLB-SALES-001', '1.0.0', $2, 'product', $3, $4, $5)`,
    [id, HASH, productId, state, uuidv7()],
  );
  return id;
}

async function step(runId: string, key = 'intel', attempt = 1, seq = 1): Promise<string> {
  const id = uuidv7();
  await scheduler().query(
    `INSERT INTO workflow_steps (id, run_id, step_key, attempt, seq, status) VALUES ($1, $2, $3, $4, $5, 'queued')`,
    [id, runId, key, attempt, seq],
  );
  return id;
}

async function task(productId: string, stepId: string | null = null): Promise<string> {
  const id = uuidv7();
  await agents().query(
    `INSERT INTO agent_tasks (id, step_id, product_id, agent, model, prompt_version, input, status)
     VALUES ($1, $2, $3, 'A1', 'sonnet', $4, '{"productId":"x"}', 'running')`,
    [id, stepId, productId, HASH],
  );
  return id;
}

async function artifact(productId: string, kind = 'copy', version = 1): Promise<string> {
  const id = uuidv7();
  await agents().query(
    `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
     VALUES ($1, $2, $3, $4, 'draft', '{"a":1}', $5)`,
    [id, productId, kind, version, HASH],
  );
  return id;
}

async function evidenceRow(productId: string): Promise<string> {
  const id = uuidv7();
  await agents().query(
    `INSERT INTO evidence (id, product_id, kind, url, fetched_at, content_hash, extracted)
     VALUES ($1, $2, 'supplier_page', 'https://s.example/p', now(), $3, '{"title":"x"}')`,
    [id, productId, HASH],
  );
  return id;
}

async function fact(
  productId: string,
  cls: 'FACT' | 'INFERENCE' | 'CLAIM' | 'UNVERIFIED',
  key = 'material',
): Promise<string> {
  const id = uuidv7();
  const evidenceId = cls === 'FACT' ? await evidenceRow(productId) : null;
  await agents().query(
    `INSERT INTO product_facts (id, product_id, key, value, class, evidence_id) VALUES ($1, $2, $3, 'silicone', $4, $5)`,
    [id, productId, key, cls, evidenceId],
  );
  return id;
}

describe('execução do playbook (§5.3, §7)', () => {
  it('no máximo uma execução ativa por playbook e produto (índice parcial único)', async () => {
    const p = await product();
    await run(p);
    expect((await dbError(run(p, 'waiting'))).sqlstate).toBe('23505');
    // Concluída a anterior, outra execução do mesmo produto pode nascer.
    await db.admin.query(
      `UPDATE workflow_runs SET state = 'done', ended_at = now() WHERE subject_id = $1`,
      [p],
    );
    await run(p);
  });

  it('a execução guarda a versão exata do playbook: a referência precisa existir', async () => {
    const p = await product();
    await playbook();
    await expect(
      scheduler().query(
        `INSERT INTO workflow_runs (id, playbook_id, playbook_version, playbook_hash, subject_type, subject_id, state, correlation_id)
         VALUES ($1, 'PLB-SALES-001', '9.9.9', $2, 'product', $3, 'running', $4)`,
        [uuidv7(), 'b'.repeat(64), p, uuidv7()],
      ),
    ).rejects.toThrow(/foreign key|violates/i);
  });

  it('o playbook carregado nunca muda (a versão é imutável, e ninguém apaga)', async () => {
    await playbook();
    expect(
      (await dbError(db.admin.query(`UPDATE playbook_versions SET version = '2.0.0'`))).message,
    ).toMatch(/append-only/);
    expect((await dbError(db.admin.query(`DELETE FROM playbook_versions`))).message).toMatch(
      /append-only/,
    );
    // A chave estrangeira das execuções já impede o TRUNCATE; o gatilho cobre o caso sem execuções.
    expect((await dbError(db.admin.query(`TRUNCATE playbook_versions`))).message).toMatch(
      /append-only|cannot truncate/,
    );
  });

  it('execução concluída é definitiva; ended_at acompanha o estado', async () => {
    const p = await product();
    const r = await run(p);
    expect(
      (
        await dbError(
          scheduler().query(`UPDATE workflow_runs SET state = 'done' WHERE id = $1`, [r]),
        )
      ).sqlstate,
    ).toBe('23514');
    await scheduler().query(
      `UPDATE workflow_runs SET state = 'done', ended_at = now() WHERE id = $1`,
      [r],
    );
    const again = await dbError(
      scheduler().query(
        `UPDATE workflow_runs SET state = 'running', ended_at = NULL WHERE id = $1`,
        [r],
      ),
    );
    expect(again.message).toMatch(/RUN_FINAL/);
  });

  it('a identidade da execução não muda (playbook, produto, correlação)', async () => {
    const p = await product();
    const r = await run(p);
    await expectDenied(
      scheduler().query(`UPDATE workflow_runs SET subject_id = 'outro' WHERE id = $1`, [r]),
    );
    await expectDenied(
      scheduler().query(`UPDATE workflow_runs SET playbook_hash = $2 WHERE id = $1`, [
        r,
        'c'.repeat(64),
      ]),
    );
  });

  it('o mesmo passo não se repete (T-202): (execução, chave, tentativa) e (execução, seq) são únicos', async () => {
    const r = await run(await product());
    await step(r, 'intel', 1, 1);
    expect((await dbError(step(r, 'intel', 1, 2))).sqlstate).toBe('23505');
    expect((await dbError(step(r, 'research', 1, 1))).sqlstate).toBe('23505');
    await step(r, 'intel', 2, 2); // a segunda tentativa é outro passo
  });

  it('o passo só anda pelas transições da máquina de estados, e a identidade dele não muda', async () => {
    const r = await run(await product());
    const s = await step(r);
    await scheduler().query(
      `UPDATE workflow_steps SET status = 'running', started_at = now() WHERE id = $1`,
      [s],
    );
    await scheduler().query(
      `UPDATE workflow_steps SET status = 'succeeded', ended_at = now(), outcome = '{"ok":true}' WHERE id = $1`,
      [s],
    );
    const back = await dbError(
      scheduler().query(
        `UPDATE workflow_steps SET status = 'running', ended_at = NULL WHERE id = $1`,
        [s],
      ),
    );
    expect(back.message).toMatch(/STEP_BAD_TRANSITION/);
    const rename = await dbError(
      scheduler().query(`UPDATE workflow_steps SET step_key = 'outro' WHERE id = $1`, [s]),
    );
    expect(rename.message).toMatch(/column|permission|STEP_IMMUTABLE/i);
  });
});

describe('tarefas de agente, artefatos e evidências (§5.2, §5.3)', () => {
  it('a tarefa nasce running e termina uma vez; a entrada nunca muda (§7.5)', async () => {
    const t = await task(await product());
    expect(
      (
        await dbError(
          agents().query(`UPDATE agent_tasks SET status = 'succeeded' WHERE id = $1`, [t]),
        )
      ).sqlstate,
    ).toBe('23514');
    await agents().query(
      `UPDATE agent_tasks SET status = 'succeeded', output = '{"ok":1}', cost_usd_micros = 84500, finished_at = now() WHERE id = $1`,
      [t],
    );
    const again = await dbError(
      agents().query(
        `UPDATE agent_tasks SET status = 'error', error = 'x', finished_at = now() WHERE id = $1`,
        [t],
      ),
    );
    expect(again.message).toMatch(/TASK_FINAL/);
    await expectDenied(agents().query(`UPDATE agent_tasks SET input = '{}' WHERE id = $1`, [t]));
  });

  it('custo é inteiro e não negativo (INV-010)', async () => {
    const t = await task(await product());
    expect(
      (
        await dbError(
          agents().query(
            `UPDATE agent_tasks SET status = 'succeeded', cost_usd_micros = -1, finished_at = now() WHERE id = $1`,
            [t],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
  });

  it('versão de artefato é única por produto e tipo; o conteúdo nunca muda; o status anda só para a frente', async () => {
    const p = await product();
    const a = await artifact(p);
    expect((await dbError(artifact(p, 'copy', 1))).sqlstate).toBe('23505');
    await artifact(p, 'copy', 2);
    await expectDenied(agents().query(`UPDATE artifacts SET content = '{}' WHERE id = $1`, [a]));
    await expectDenied(
      agents().query(`UPDATE artifacts SET status = 'audited' WHERE id = $1`, [a]),
    ); // o orquestrador é quem anda
    await scheduler().query(`UPDATE artifacts SET status = 'audited' WHERE id = $1`, [a]);
    const back = await dbError(
      scheduler().query(`UPDATE artifacts SET status = 'draft' WHERE id = $1`, [a]),
    );
    expect(back.message).toMatch(/ARTIFACT_BAD_TRANSITION/);
    await expectDenied(scheduler().query(`UPDATE artifacts SET content = '{}' WHERE id = $1`, [a]));
  });

  it('um artefato precisa de conteúdo ou de endereço', async () => {
    const p = await product();
    expect(
      (
        await dbError(
          agents().query(
            `INSERT INTO artifacts (id, product_id, kind, version, status, content_hash) VALUES ($1, $2, 'html', 1, 'draft', $3)`,
            [uuidv7(), p, HASH],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
  });

  it('evidência é somente-inserção (INV-009)', async () => {
    const e = await evidenceRow(await product());
    expect(
      (await dbError(db.admin.query(`UPDATE evidence SET url = 'x' WHERE id = $1`, [e]))).message,
    ).toMatch(/append-only/);
    expect(
      (await dbError(db.admin.query(`DELETE FROM evidence WHERE id = $1`, [e]))).message,
    ).toMatch(/append-only/);
  });
});

describe('fatos: nada ganha confiança sozinho (INV-020)', () => {
  it('FACT exige evidência ou a confirmação do dono', async () => {
    const p = await product();
    const bare = await dbError(
      agents().query(
        `INSERT INTO product_facts (id, product_id, key, value, class) VALUES ($1, $2, 'material', 'silicone', 'FACT')`,
        [uuidv7(), p],
      ),
    );
    expect(bare.sqlstate).toBe('23514');
    await fact(p, 'FACT'); // com evidência
    await fact(p, 'CLAIM', 'heat.resistant');
    await fact(p, 'UNVERIFIED', 'origin');
  });

  it('só o dono (api_rw) declara verified_by = operator: um agente não falsifica a confirmação', async () => {
    const p = await product();
    const forged = await dbError(
      agents().query(
        `INSERT INTO product_facts (id, product_id, key, value, class, verified_by, verified_at)
         VALUES ($1, $2, 'material', 'silicone', 'FACT', 'operator', now())`,
        [uuidv7(), p],
      ),
    );
    expect(forged.sqlstate).toBe('42501');
    await api().query(
      `INSERT INTO product_facts (id, product_id, key, value, class, verified_by, verified_at)
       VALUES ($1, $2, 'material', 'silicone', 'FACT', 'operator', now())`,
      [uuidv7(), p],
    );
  });

  it('um fato não se edita: é substituído, uma única vez', async () => {
    const p = await product();
    const old = await fact(p, 'INFERENCE');
    const next = await fact(p, 'FACT');
    await expectDenied(
      agents().query(`UPDATE product_facts SET value = 'ouro' WHERE id = $1`, [old]),
    );
    await expectDenied(
      agents().query(`UPDATE product_facts SET class = 'FACT' WHERE id = $1`, [old]),
    );
    await agents().query(`UPDATE product_facts SET superseded_by = $2 WHERE id = $1`, [old, next]);
    const twice = await dbError(
      agents().query(`UPDATE product_facts SET superseded_by = $2 WHERE id = $1`, [old, old]),
    );
    expect(twice.message).toMatch(/FACT_ALREADY_SUPERSEDED/);
    const born = await dbError(
      agents().query(
        `INSERT INTO product_facts (id, product_id, key, value, class, superseded_by) VALUES ($1, $2, 'k', 'v', 'CLAIM', $3)`,
        [uuidv7(), p, old],
      ),
    );
    expect(born.message).toMatch(/FACT_BORN_SUPERSEDED/);
  });
});

describe('INV-020 · frase de copy sem fato não existe (copy_claims)', () => {
  const claim = (
    agent: ReturnType<typeof agents>,
    artifactId: string,
    claimId: string,
    factIds: string[],
  ) =>
    agent.query(
      `INSERT INTO copy_claims (artifact_id, claim_id, text, fact_ids) VALUES ($1, $2, 'Folds flat', $3::uuid[])`,
      [artifactId, claimId, factIds],
    );

  it('aceita a frase que cita ao menos um FACT ou INFERENCE do próprio produto', async () => {
    const p = await product();
    const a = await artifact(p);
    await claim(agents(), a, 'c01', [await fact(p, 'FACT', 'a.b')]);
    await claim(agents(), a, 'c02', [await fact(p, 'INFERENCE', 'c.d')]);
    // Misturar com um CLAIM é permitido enquanto um fato sustenta a frase.
    await claim(agents(), a, 'c03', [await fact(p, 'CLAIM', 'e.f'), await fact(p, 'FACT', 'g.h')]);
    expect(await count(db.admin, 'copy_claims', `artifact_id = '${a}'`)).toBe(3);
  });

  it('recusa a frase sem nenhum fato (cardinalidade)', async () => {
    const p = await product();
    const a = await artifact(p);
    expect((await dbError(claim(agents(), a, 'c01', []))).sqlstate).toBe('23514');
  });

  it('recusa a frase que cita fato inexistente ou de outro produto', async () => {
    const p = await product();
    const other = await product();
    const a = await artifact(p);
    const ghost = await dbError(claim(agents(), a, 'c01', [uuidv7()]));
    expect(ghost.message).toMatch(/CLAIM_UNKNOWN_FACT/);
    const foreign = await dbError(claim(agents(), a, 'c02', [await fact(other, 'FACT')]));
    expect(foreign.message).toMatch(/CLAIM_UNKNOWN_FACT/);
  });

  it('recusa a frase que só cita CLAIM ou UNVERIFIED (marketing do fornecedor não vira texto de venda)', async () => {
    const p = await product();
    const a = await artifact(p);
    const weak = await dbError(
      claim(agents(), a, 'c01', [
        await fact(p, 'CLAIM', 'x.y'),
        await fact(p, 'UNVERIFIED', 'z.w'),
      ]),
    );
    expect(weak.message).toMatch(/CLAIM_UNSUPPORTED/);
  });

  it('a rastreabilidade não se reescreve', async () => {
    const p = await product();
    const a = await artifact(p);
    await claim(agents(), a, 'c01', [await fact(p, 'FACT')]);
    expect((await dbError(db.admin.query(`UPDATE copy_claims SET text = 'x'`))).message).toMatch(
      /append-only/,
    );
    expect((await dbError(db.admin.query(`DELETE FROM copy_claims`))).message).toMatch(
      /append-only/,
    );
  });
});

describe('custo de IA (cost_ledger, INV-010)', () => {
  it('o processo de agentes só insere: não lê o que já foi gasto', async () => {
    const p = await product();
    await agents().query(
      `INSERT INTO cost_ledger (id, provider, kind, units, cost_usd_micros, product_id, ref_type, ref_id)
       VALUES ($1, 'anthropic', 'llm', 1200, 84500, $2, 'agent_task', 'x')`,
      [uuidv7(), p],
    );
    await expectDenied(agents().query('SELECT * FROM cost_ledger'));
    expect(await count(api(), 'cost_ledger')).toBeGreaterThan(0);
    expect(await count(scheduler(), 'cost_ledger')).toBeGreaterThan(0);
  });

  it('é somente-inserção e não aceita custo negativo', async () => {
    const ok = uuidv7();
    await db.admin.query(
      `INSERT INTO cost_ledger (id, provider, kind, cost_usd_micros) VALUES ($1, 'anthropic', 'llm', 10)`,
      [ok],
    );
    expect(
      (
        await dbError(
          db.admin.query(`UPDATE cost_ledger SET cost_usd_micros = 0 WHERE id = $1`, [ok]),
        )
      ).message,
    ).toMatch(/append-only/);
    expect(
      (
        await dbError(
          db.admin.query(
            `INSERT INTO cost_ledger (id, provider, kind, cost_usd_micros) VALUES ($1, 'x', 'y', -5)`,
            [uuidv7()],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
  });
});

describe('propostas do orquestrador (ADR-033)', () => {
  const propose = (
    pool: ReturnType<typeof scheduler>,
    by: string,
    extra: { runId?: string; taskId?: string } = {},
  ) =>
    pool.query(
      `INSERT INTO proposals (id, run_id, agent_task_id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
       VALUES ($1, $2, $3, $4, 'shopify.publish_page', '{}', '{}', 'auditoria PASS', 'low', now() + interval '1 day')`,
      [uuidv7(), extra.runId ?? null, extra.taskId ?? null, by],
    );

  it('o scheduler_rw propõe como system, com a execução que pediu', async () => {
    const r = await run(await product());
    await propose(scheduler(), 'system', { runId: r });
    expect(await count(db.admin, 'proposals', `proposed_by = 'system'`)).toBeGreaterThan(0);
  });

  it('ninguém mais declara system: nem a API, nem os agentes, nem o executor', async () => {
    for (const pool of [api(), agents()]) {
      expect((await dbError(propose(pool, 'system'))).sqlstate).toBe('42501');
    }
    await expectDenied(propose(executor(), 'system'));
  });

  it('o scheduler_rw não se passa por agente, motor nem dono', async () => {
    for (const by of ['agent:A4', 'engine:E3', 'operator']) {
      expect((await dbError(propose(scheduler(), by))).sqlstate).toBe('42501');
    }
  });

  it('a execução e a tarefa citadas precisam existir', async () => {
    await expect(propose(scheduler(), 'system', { runId: uuidv7() })).rejects.toThrow(
      /foreign key|violates/i,
    );
    const t = await task(await product());
    await propose(agents(), 'agent:A4', { taskId: t });
  });

  it('o scheduler_rw não avalia nem aprova: não escreve em policy_decisions, approvals nem muda status', async () => {
    const r = await run(await product());
    await propose(scheduler(), 'system', { runId: r });
    await expectDenied(scheduler().query(`UPDATE proposals SET status = 'allowed'`));
    await expectDenied(
      scheduler().query(
        `INSERT INTO policy_decisions (id, proposal_id, decision, rule_ids, policy_version, facts) SELECT $1, id, 'ALLOW', ARRAY['x'], '1', '{}' FROM proposals LIMIT 1`,
        [uuidv7()],
      ),
    );
    await expectDenied(
      scheduler().query(
        `INSERT INTO approvals (id, proposal_id, expires_at) SELECT $1, id, now() + interval '1 hour' FROM proposals LIMIT 1`,
        [uuidv7()],
      ),
    );
  });
});

describe('o envio de produto (api_rw, G-26, G-27)', () => {
  it('o produto enviado nasce em SUBMITTED, sem GID, com as notas do dono', async () => {
    const id = uuidv7();
    await api().query(
      `INSERT INTO products (id, title, stage, source_url, unit_cost_cents, notes) VALUES ($1, 'Novo', 'SUBMITTED', 'https://s.example/1', 620, 'herói do Q4')`,
      [id],
    );
    const { rows } = await db.admin.query(
      'SELECT stage, notes, unit_cost_cents FROM products WHERE id = $1',
      [id],
    );
    expect(rows[0]).toEqual({ stage: 'SUBMITTED', notes: 'herói do Q4', unit_cost_cents: 620 });
  });

  it('o gatilho recusa o envio que nasce em outro estágio ou que traz GID', async () => {
    expect(
      (
        await dbError(
          api().query(`INSERT INTO products (id, title, stage) VALUES ($1, 'x', 'PUBLISHED')`, [
            uuidv7(),
          ]),
        )
      ).message,
    ).toMatch(/PRODUCT_BAD_SUBMISSION/);
    expect(
      (
        await dbError(
          api().query(
            `INSERT INTO products (id, title, stage, shopify_gid) VALUES ($1, 'x', 'SUBMITTED', 'gid://shopify/Product/1')`,
            [uuidv7()],
          ),
        )
      ).sqlstate,
    ).toBe('42501'); // shopify_gid não está nas colunas liberadas
  });

  it('a API acha ou cria o fornecedor, e nada mais em products além dos campos do dono', async () => {
    await api().query(`INSERT INTO suppliers (id, name, channel) VALUES ($1, 'CJ', 'cj')`, [
      uuidv7(),
    ]);
    await expectDenied(
      agents().query(`INSERT INTO suppliers (id, name) VALUES ($1, 'x')`, [uuidv7()]),
    );
    const p = await product();
    await api().query(
      `UPDATE products SET unit_cost_cents = 700, notes = 'n', updated_at = now() WHERE id = $1`,
      [p],
    );
    await expectDenied(api().query(`UPDATE products SET removed_at = now() WHERE id = $1`, [p]));
  });
});

describe('INV-021 · quem pode o quê no Product Engine', () => {
  const TABLES = [
    'playbook_versions',
    'workflow_runs',
    'workflow_steps',
    'agent_tasks',
    'artifacts',
    'evidence',
    'product_facts',
    'copy_claims',
    'cost_ledger',
  ];

  it('ninguém apaga nada (INV-006)', async () => {
    for (const role of ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      for (const table of TABLES) {
        await expectDenied(db.pool(role).query(`DELETE FROM ${table}`));
      }
    }
  });

  it('os agentes não tocam a execução do playbook, a política, as aprovações, os limites nem o dinheiro já gasto', async () => {
    const a = agents();
    for (const table of ['workflow_runs', 'workflow_steps', 'playbook_versions']) {
      await expectDenied(a.query(`INSERT INTO ${table} DEFAULT VALUES`));
    }
    await expectDenied(a.query('SELECT * FROM limits'));
    await expectDenied(a.query('SELECT * FROM approvals'));
    await expectDenied(a.query('SELECT * FROM policy_decisions'));
    await expectDenied(a.query('SELECT * FROM cost_ledger'));
    await expectDenied(a.query(`UPDATE proposals SET status = 'allowed'`));
  });

  it('a API só lê o que os agentes produzem; o orquestrador só anda com a execução', async () => {
    for (const table of ['agent_tasks', 'artifacts', 'evidence', 'copy_claims']) {
      await expectDenied(api().query(`INSERT INTO ${table} DEFAULT VALUES`));
      await expectDenied(scheduler().query(`INSERT INTO ${table} DEFAULT VALUES`));
      await expectDenied(executor().query(`INSERT INTO ${table} DEFAULT VALUES`));
    }
    await expectDenied(api().query(`INSERT INTO workflow_runs DEFAULT VALUES`));
    await expectDenied(executor().query(`INSERT INTO workflow_runs DEFAULT VALUES`));
    for (const role of ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      for (const table of TABLES.filter((t) => t !== 'cost_ledger')) {
        await db.pool(role).query(`SELECT count(*) FROM ${table}`);
      }
    }
  });
});

describe('fila (pg-boss) para quem consome (ADR-033)', () => {
  it('o scheduler, a API e os agentes entram no esquema da fila; o executor ainda não', async () => {
    await installQueueSchema(db.admin, { queues: ['m2.teste'] });
    for (const role of ['scheduler_rw', 'api_rw', 'agents_rw'] as const) {
      await db.pool(role).query('SELECT count(*) FROM pgboss.job');
    }
    await expectDenied(executor().query('SELECT count(*) FROM pgboss.job'));
  });
});
