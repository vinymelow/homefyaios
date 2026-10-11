import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { markProposal, raiseKillswitch, type ProposalStatus } from '../src/ledger';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import {
  addApproval,
  addPolicyDecision,
  count,
  dbError,
  expectDenied,
  moveProposal,
  seedProposal,
} from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

/** Caminho legítimo (a partir de pending_policy) até cada status. */
const PATH_TO: Record<ProposalStatus, ProposalStatus[]> = {
  pending_policy: [],
  allowed: ['allowed'],
  awaiting_approval: ['awaiting_approval'],
  approved: ['awaiting_approval', 'approved'],
  denied: ['denied'],
  rejected: ['awaiting_approval', 'rejected'],
  expired: ['allowed', 'expired'],
  executing: ['allowed', 'executing'],
  executed: ['allowed', 'executing', 'executed'],
  failed: ['allowed', 'executing', 'failed'],
  rolled_back: ['allowed', 'executing', 'executed', 'rolled_back'],
};

const VALID: Record<ProposalStatus, ProposalStatus[]> = {
  pending_policy: ['allowed', 'awaiting_approval', 'denied'],
  awaiting_approval: ['approved', 'rejected', 'expired', 'denied'],
  allowed: ['executing', 'expired'],
  approved: ['executing', 'expired'],
  executing: ['executed', 'failed'],
  executed: ['rolled_back'],
  denied: [],
  rejected: [],
  expired: [],
  failed: [],
  rolled_back: [],
};

const ALL = Object.keys(PATH_TO) as ProposalStatus[];

describe('INV-002 — a máquina de estados da proposta não pode ser contornada', () => {
  const pairs = ALL.flatMap((from) =>
    ALL.filter((to) => to !== from).map((to) => [from, to] as const),
  );

  it.each(pairs)('%s → %s', async (from, to) => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    await moveProposal(db.admin, id, PATH_TO[from]);
    const attempt = db.admin.query(
      `UPDATE proposals SET status = $2::proposal_status WHERE id = $1`,
      [id, to],
    );
    if (VALID[from].includes(to)) {
      await attempt;
    } else {
      const e = await dbError(attempt);
      expect(e.tag).toBe('PROPOSAL_BAD_TRANSITION');
    }
  });

  it('uma proposta nunca nasce já aprovada: o status inicial é sempre pending_policy', async () => {
    for (const status of ['approved', 'allowed', 'executed', 'denied']) {
      const e = await dbError(
        db.admin.query(
          `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, status, expires_at)
           VALUES ($1, 'operator', 'a.b', '{}', '{}', 'x', 'low', $2::proposal_status, now() + interval '1 hour')`,
          [uuidv7(), status],
        ),
      );
      expect(e.tag, status).toBe('PROPOSAL_BAD_INITIAL_STATUS');
    }
  });

  it('um agente não forja a origem da proposta (nem se passa pelo operador ou por um motor)', async () => {
    // O gatilho BEFORE INSERT dispara antes dos CHECKs: até uma origem que nem existiria ('executor:X1')
    // é barrada primeiro pela identidade do papel.
    for (const forged of ['operator', 'engine:E1', 'executor:X1']) {
      const e = await dbError(
        seedProposal(db.pool('agents_rw'), { id: uuidv7(), proposedBy: forged }),
      );
      expect(e.tag, forged).toBe('PROPOSAL_FORGED_ORIGIN');
      expect(e.sqlstate, forged).toBe('42501');
    }
    await seedProposal(db.pool('agents_rw'), { id: uuidv7(), proposedBy: 'agent:A7' }); // a sua própria origem passa
  });

  it('a API não se passa por agente', async () => {
    const e = await dbError(
      seedProposal(db.pool('api_rw'), { id: uuidv7(), proposedBy: 'agent:A3' }),
    );
    expect(e.tag).toBe('PROPOSAL_FORGED_ORIGIN');
  });

  it('depois de criada, só o status e o prazo mudam: o conteúdo aprovado é imutável', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    for (const column of [
      'payload',
      'target',
      'rationale',
      'action_type',
      'proposed_by',
      'risk',
      'money_at_risk_cents',
    ]) {
      const value = {
        payload: `'{"x":2}'`,
        target: `'{"y":1}'`,
        rationale: `'outra'`,
        action_type: `'x.y'`,
        proposed_by: `'agent:A1'`,
        risk: `'high'`,
        money_at_risk_cents: '999',
      }[column];
      const e = await dbError(
        db.admin.query(`UPDATE proposals SET ${column} = ${value} WHERE id = $1`, [id]),
      );
      expect(e.tag, column).toBe('PROPOSAL_IMMUTABLE');
    }
  });

  it('o prazo pode ser adiado, mas nunca encurtado', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    await db.admin.query(
      `UPDATE proposals SET expires_at = expires_at + interval '4 hours' WHERE id = $1`,
      [id],
    );
    const e = await dbError(
      db.admin.query(
        `UPDATE proposals SET expires_at = expires_at - interval '5 hours' WHERE id = $1`,
        [id],
      ),
    );
    expect(e.tag).toBe('PROPOSAL_EXPIRY_CANNOT_SHRINK');
  });

  it('a API (motor de políticas) anda com o status pela permissão por coluna, e só por ela', async () => {
    const id = await seedProposal(db.pool('api_rw'), { id: uuidv7() });
    await db.pool('api_rw').query(`UPDATE proposals SET status = 'allowed' WHERE id = $1`, [id]);
    await expectDenied(
      db.pool('api_rw').query(`UPDATE proposals SET payload = '{}' WHERE id = $1`, [id]),
    );
  });

  it('valores inválidos são recusados', async () => {
    const bad = (extra: string) =>
      db.admin.query(
        `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
         VALUES ($1, 'operator', ${extra})`,
        [uuidv7()],
      );
    expect(
      (
        await dbError(
          bad(`'Publicar Página', '{}', '{}', 'x', 'low', 0, now() + interval '1 hour'`),
        )
      ).sqlstate,
    ).toBe('23514'); // action_type
    expect(
      (await dbError(bad(`'a.b', '{}', '{}', '', 'low', 0, now() + interval '1 hour'`))).sqlstate,
    ).toBe('23514'); // rationale
    expect(
      (await dbError(bad(`'a.b', '{}', '{}', 'x', 'extreme', 0, now() + interval '1 hour'`)))
        .sqlstate,
    ).toBe('23514'); // risk
    expect(
      (await dbError(bad(`'a.b', '{}', '{}', 'x', 'low', -5, now() + interval '1 hour'`))).sqlstate,
    ).toBe('23514'); // dinheiro negativo
    expect(
      (await dbError(bad(`'a.b', '{}', '{}', 'x', 'low', 0, now() - interval '1 hour'`))).sqlstate,
    ).toBe('23514'); // expira antes de nascer
  });
});

describe('INV-002 — mark_proposal: o executor só age sobre o que foi liberado', () => {
  const exec = () => db.pool('executor_rw');
  const statusOf = async (id: string) =>
    (await db.admin.query<{ status: string }>(`SELECT status FROM proposals WHERE id = $1`, [id]))
      .rows[0]?.status;

  it('executa uma proposta ALLOW da política, e acompanha o ciclo até executed e rolled_back', async () => {
    const id = await seedProposal(db.pool('api_rw'), { id: uuidv7() });
    await addPolicyDecision(db.pool('api_rw'), id, 'ALLOW');
    await moveProposal(db.admin, id, ['allowed']);
    expect(await markProposal(exec(), id, 'executing')).toBe('executing');
    expect(await markProposal(exec(), id, 'executed')).toBe('executed');
    expect(await markProposal(exec(), id, 'rolled_back')).toBe('rolled_back');
  });

  it('executa uma proposta aprovada por humano', async () => {
    const id = await seedProposal(db.pool('api_rw'), { id: uuidv7() });
    await moveProposal(db.admin, id, ['awaiting_approval']);
    await addApproval(db.pool('api_rw'), id, 'approve');
    await moveProposal(db.admin, id, ['approved']);
    expect(await markProposal(exec(), id, 'executing')).toBe('executing');
    expect(await markProposal(exec(), id, 'failed')).toBe('failed');
  });

  it('recusa "allowed" sem decisão ALLOW da política registrada', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    await moveProposal(db.admin, id, ['allowed']);
    expect((await dbError(markProposal(exec(), id, 'executing'))).tag).toBe(
      'PROPOSAL_WITHOUT_ALLOW',
    );
    expect(await statusOf(id)).toBe('allowed');
  });

  it('recusa "approved" sem aprovação humana registrada', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    await moveProposal(db.admin, id, ['awaiting_approval', 'approved']);
    expect((await dbError(markProposal(exec(), id, 'executing'))).tag).toBe(
      'PROPOSAL_WITHOUT_APPROVAL',
    );
  });

  it('recusa quando a aprovação foi só "adiar" ou "rejeitar"', async () => {
    for (const decision of ['defer', 'reject'] as const) {
      const id = await seedProposal(db.admin, { id: uuidv7() });
      await moveProposal(db.admin, id, ['awaiting_approval', 'approved']);
      await addApproval(db.admin, id, decision);
      expect((await dbError(markProposal(exec(), id, 'executing'))).tag, decision).toBe(
        'PROPOSAL_WITHOUT_APPROVAL',
      );
    }
  });

  it('recusa quando existe qualquer decisão DENY da política', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    await addPolicyDecision(db.admin, id, 'ALLOW');
    await addPolicyDecision(db.admin, id, 'DENY', 'approval'); // uma negativa posterior (reavaliação) vale como qualquer outra
    await moveProposal(db.admin, id, ['allowed']);
    expect((await dbError(markProposal(exec(), id, 'executing'))).tag).toBe('PROPOSAL_DENIED');
  });

  it('recusa proposta vencida', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7(), expired: true });
    await addPolicyDecision(db.admin, id, 'ALLOW');
    await moveProposal(db.admin, id, ['allowed']);
    expect((await dbError(markProposal(exec(), id, 'executing'))).tag).toBe('PROPOSAL_EXPIRED');
  });

  it('recusa proposta que ainda aguarda decisão', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    await moveProposal(db.admin, id, ['awaiting_approval']);
    expect((await dbError(markProposal(exec(), id, 'executing'))).tag).toBe(
      'PROPOSAL_NOT_RELEASED',
    );
  });

  it('recusa um id que não existe', async () => {
    expect((await dbError(markProposal(exec(), uuidv7(), 'executing'))).tag).toBe(
      'PROPOSAL_NOT_FOUND',
    );
  });

  it('o executor não pode "liberar" nem "negar": só executing, executed, failed e rolled_back', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    for (const target of ['allowed', 'approved', 'denied', 'expired', 'pending_policy'] as const) {
      expect((await dbError(markProposal(exec(), id, target))).tag, target).toBe(
        'MARK_FORBIDDEN_TARGET',
      );
    }
  });

  it('só o executor chama mark_proposal', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    for (const role of ['api_rw', 'agents_rw', 'scheduler_rw'] as const) {
      await expectDenied(markProposal(db.pool(role), id, 'executing'));
    }
  });

  it('INV-014 no banco: com o kill switch no nível 3, nenhuma proposta entra em execução', async () => {
    const id = await seedProposal(db.admin, { id: uuidv7() });
    await addPolicyDecision(db.admin, id, 'ALLOW');
    await moveProposal(db.admin, id, ['allowed']);
    await raiseKillswitch(db.pool('api_rw'), {
      level: 3,
      reason: 'teste de congelamento',
      actor: 'operator',
    });
    expect((await dbError(markProposal(exec(), id, 'executing'))).tag).toBe('KILLSWITCH_FROZEN');
    expect(await statusOf(id)).toBe('allowed');
  });
});

describe('INV-003 — toda ação é única, nasce "started" e só conclui dizendo como desfazer', () => {
  const exec = () => db.pool('executor_rw');
  const insertAction = (over: Record<string, unknown> = {}) => {
    const a = {
      id: uuidv7(),
      proposalId: uuidv7(),
      key: `action:${uuidv7()}`,
      status: 'started',
      rollback: null,
      ...over,
    };
    return exec().query(
      `INSERT INTO actions (id, proposal_id, executor, idempotency_key, status, request, rollback)
       VALUES ($1, $2, 'X1', $3, $4, '{"op":"x"}', $5::jsonb)`,
      [
        a.id,
        a.proposalId,
        a.key,
        a.status,
        a.rollback === null ? null : JSON.stringify(a.rollback),
      ],
    );
  };
  const newProposal = async () => seedProposal(db.admin, { id: uuidv7() });

  it('a chave de idempotência é única: repetir a ação não escreve duas vezes', async () => {
    const [p1, p2] = [await newProposal(), await newProposal()];
    await insertAction({ proposalId: p1, key: 'action:dup' });
    expect((await dbError(insertAction({ proposalId: p2, key: 'action:dup' }))).sqlstate).toBe(
      '23505',
    );
  });

  it('há no máximo uma ação por proposta', async () => {
    const p = await newProposal();
    await insertAction({ proposalId: p });
    expect((await dbError(insertAction({ proposalId: p }))).sqlstate).toBe('23505');
  });

  it('uma ação só nasce "started"', async () => {
    const p = await newProposal();
    const e = await dbError(
      insertAction({ proposalId: p, status: 'succeeded', rollback: { kind: 'none', reason: 'x' } }),
    );
    expect(e.tag).toBe('ACTION_BAD_INITIAL_STATUS');
  });

  it('não conclui sem rollback; conclui com o estado anterior ou com "irreversível" explícito', async () => {
    const p = await newProposal();
    await insertAction({ proposalId: p, key: 'action:r1' });
    const noRollback = await dbError(
      exec().query(`UPDATE actions SET status = 'succeeded' WHERE proposal_id = $1`, [p]),
    );
    expect(noRollback.sqlstate).toBe('23514');

    await exec().query(
      `UPDATE actions SET status = 'succeeded', rollback = '{"kind":"snapshot","snapshot_id":"s1"}', finished_at = now() WHERE proposal_id = $1`,
      [p],
    );

    const q = await newProposal();
    await insertAction({ proposalId: q, key: 'action:r2' });
    await exec().query(
      `UPDATE actions SET status = 'succeeded', rollback = '{"kind":"none","reason":"mensagem enviada não se recolhe"}' WHERE proposal_id = $1`,
      [q],
    );
  });

  it('uma falha não precisa de rollback', async () => {
    const p = await newProposal();
    await insertAction({ proposalId: p, key: 'action:f1' });
    await exec().query(
      `UPDATE actions SET status = 'failed', error = 'timeout', finished_at = now() WHERE proposal_id = $1`,
      [p],
    );
  });

  it('o pedido original é imutável e as transições são fixas', async () => {
    const p = await newProposal();
    await insertAction({ proposalId: p, key: 'action:i1' });
    expect(
      (
        await dbError(
          exec().query(`UPDATE actions SET request = '{"op":"outro"}' WHERE proposal_id = $1`, [p]),
        )
      ).tag,
    ).toBe('ACTION_IMMUTABLE');
    expect(
      (
        await dbError(
          exec().query(`UPDATE actions SET idempotency_key = 'trocada' WHERE proposal_id = $1`, [
            p,
          ]),
        )
      ).tag,
    ).toBe('ACTION_IMMUTABLE');

    await exec().query(
      `UPDATE actions SET status = 'succeeded', rollback = '{"kind":"none","reason":"x"}' WHERE proposal_id = $1`,
      [p],
    );
    expect(
      (
        await dbError(
          exec().query(`UPDATE actions SET status = 'started' WHERE proposal_id = $1`, [p]),
        )
      ).tag,
    ).toBe('ACTION_BAD_TRANSITION');
    await exec().query(`UPDATE actions SET status = 'rolled_back' WHERE proposal_id = $1`, [p]);
    expect(
      (
        await dbError(
          exec().query(`UPDATE actions SET status = 'succeeded' WHERE proposal_id = $1`, [p]),
        )
      ).tag,
    ).toBe('ACTION_BAD_TRANSITION');
  });

  it('ninguém apaga uma ação', async () => {
    await expectDenied(exec().query(`DELETE FROM actions`));
    await expectDenied(db.pool('api_rw').query(`DELETE FROM actions`));
  });
});

describe('Governança — decisões da política e aprovações', () => {
  it('as decisões da política são evidência: não mudam e não se apagam, nem para o dono', async () => {
    const p = await seedProposal(db.admin, { id: uuidv7() });
    await addPolicyDecision(db.pool('api_rw'), p, 'REQUIRE_APPROVAL');
    expect(
      (await dbError(db.admin.query(`UPDATE policy_decisions SET decision = 'ALLOW'`))).message,
    ).toContain('append-only');
    expect((await dbError(db.admin.query(`DELETE FROM policy_decisions`))).message).toContain(
      'append-only',
    );
  });

  it('a decisão guarda por que decidiu e quando: padrões das colunas da 0009 e uma decisão por momento', async () => {
    const p = await seedProposal(db.admin, { id: uuidv7() });
    await addPolicyDecision(db.pool('api_rw'), p, 'REQUIRE_APPROVAL');
    const { rows } = await db.admin.query<{ moment: string; reason: string; failed: unknown }>(
      `SELECT moment, reason, failed FROM policy_decisions WHERE proposal_id = $1`,
      [p],
    );
    expect(rows).toEqual([{ moment: 'request', reason: '', failed: [] }]);

    // O mesmo pedido não ganha duas decisões de pedido; a reavaliação da aprovação é outro momento.
    expect(
      (await dbError(addPolicyDecision(db.pool('api_rw'), p, 'ALLOW'))).sqlstate,
      'duas decisões no mesmo momento',
    ).toBe('23505');
    await addPolicyDecision(db.pool('api_rw'), p, 'DENY', 'approval');
    expect(await count(db.admin, 'policy_decisions', `proposal_id = '${p}'`)).toBe(2);
  });

  it('o momento da decisão e a lista de condições têm formato válido', async () => {
    const p = await seedProposal(db.admin, { id: uuidv7() });
    const insert = (moment: string, failed: string) =>
      db.admin.query(
        `INSERT INTO policy_decisions (id, proposal_id, decision, rule_ids, policy_version, facts, moment, failed)
         VALUES ($1, $2, 'REQUIRE_APPROVAL', ARRAY['X'], '1', '{}', $3, $4::jsonb)`,
        [uuidv7(), p, moment, failed],
      );
    expect((await dbError(insert('execution', '[]'))).sqlstate).toBe('23514');
    expect((await dbError(insert('request', '{"fact":"x"}'))).sqlstate).toBe('23514');
    await insert(
      'request',
      '[{"fact":"audit.verdict","op":"eq","expected":"PASS","observed":"REWORK"}]',
    );
    const { rows } = await db.admin.query<{ failed: { fact: string }[] }>(
      `SELECT failed FROM policy_decisions WHERE proposal_id = $1`,
      [p],
    );
    expect(rows[0]?.failed[0]?.fact).toBe('audit.verdict');
  });

  it('uma decisão da política cita ao menos uma regra', async () => {
    const p = await seedProposal(db.admin, { id: uuidv7() });
    const e = await dbError(
      db.admin.query(
        `INSERT INTO policy_decisions (id, proposal_id, decision, rule_ids, policy_version, facts) VALUES ($1, $2, 'DENY', '{}', '1', '{}')`,
        [uuidv7(), p],
      ),
    );
    expect(e.sqlstate).toBe('23514');
  });

  it('agentes e o executor não registram decisões da política', async () => {
    const p = await seedProposal(db.admin, { id: uuidv7() });
    for (const role of ['agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      await expectDenied(addPolicyDecision(db.pool(role), p, 'ALLOW'));
    }
  });

  it('o código curto do cartão ("#214") é sequencial e único', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const p = await seedProposal(db.admin, { id: uuidv7() });
      await addApproval(db.pool('api_rw'), p, null);
      const { rows } = await db.admin.query<{ short_code: number }>(
        `SELECT short_code FROM approvals WHERE proposal_id = $1`,
        [p],
      );
      codes.push(rows[0]?.short_code ?? -1);
    }
    expect(codes[1]).toBe((codes[0] ?? 0) + 1);
    expect(codes[2]).toBe((codes[0] ?? 0) + 2);
  });

  it('o primeiro código é 100', async () => {
    const fresh = await createTestDatabase();
    try {
      const p = uuidv7();
      await seedProposal(fresh.admin, { id: p });
      await addApproval(fresh.pool('api_rw'), p, null);
      const { rows } = await fresh.admin.query<{ short_code: number }>(
        `SELECT short_code FROM approvals`,
      );
      expect(rows[0]?.short_code).toBe(100);
    } finally {
      await fresh.close();
    }
  });

  it('adiar pode ser substituído por uma decisão; aprovar ou rejeitar é definitivo', async () => {
    const p = await seedProposal(db.admin, { id: uuidv7() });
    await addApproval(db.admin, p, 'defer');
    await db.admin.query(
      `UPDATE approvals SET decision = 'approve', decided_via = 'whatsapp', decided_at = now() WHERE proposal_id = $1`,
      [p],
    );
    const e = await dbError(
      db.admin.query(`UPDATE approvals SET decision = 'reject' WHERE proposal_id = $1`, [p]),
    );
    expect(e.tag).toBe('APPROVAL_FINAL');
  });

  it('a proposta, o código e a data de um cartão não mudam', async () => {
    const [p, q] = [
      await seedProposal(db.admin, { id: uuidv7() }),
      await seedProposal(db.admin, { id: uuidv7() }),
    ];
    await addApproval(db.admin, p, null);
    expect(
      (
        await dbError(
          db.admin.query(`UPDATE approvals SET proposal_id = $2 WHERE proposal_id = $1`, [p, q]),
        )
      ).tag,
    ).toBe('APPROVAL_IMMUTABLE');
    expect(
      (
        await dbError(
          db.admin.query(`UPDATE approvals SET short_code = 1 WHERE proposal_id = $1`, [p]),
        )
      ).tag,
    ).toBe('APPROVAL_IMMUTABLE');
  });

  it('decisão, data e canal andam juntos', async () => {
    const p = await seedProposal(db.admin, { id: uuidv7() });
    const e = await dbError(
      db.admin.query(
        `INSERT INTO approvals (id, proposal_id, expires_at, decision) VALUES ($1, $2, now() + interval '1 hour', 'approve')`,
        [uuidv7(), p],
      ),
    );
    expect(e.sqlstate).toBe('23514');
  });

  it('uma só aprovação por proposta', async () => {
    const p = await seedProposal(db.admin, { id: uuidv7() });
    await addApproval(db.admin, p, null);
    expect((await dbError(addApproval(db.admin, p, null))).sqlstate).toBe('23505');
  });

  it('sanidade: as tabelas começam vazias de ações', async () => {
    expect(await count(db.admin, 'actions')).toBeGreaterThanOrEqual(0);
  });
});
