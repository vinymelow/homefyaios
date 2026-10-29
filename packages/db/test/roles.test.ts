import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyGrants } from '../src/roles/apply';
import { EPHEMERAL_TABLES, ROLE_NAMES, TABLE_GRANTS, type RoleName } from '../src/roles/matrix';
import { verifyGrants } from '../src/roles/verify';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { dbError, expectDenied, seedProposal } from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const col = async <T>(sql: string, params: unknown[] = []): Promise<T[]> => {
  const { rows } = await db.admin.query(sql, params);
  return rows.map((r) => Object.values(r)[0] as T);
};

describe('INV-021 — toda tabela, sequência e função tem decisão explícita por papel', () => {
  it('o banco bate com a matriz: tabelas, sequências, funções, privilégios e colunas', async () => {
    expect(await verifyGrants(db.admin)).toEqual([]);
  });

  describe('o verificador sabe falhar (teste de mutação)', () => {
    let mutant: TestDatabase;
    beforeAll(async () => {
      mutant = await createTestDatabase();
    });
    afterAll(async () => {
      await mutant.close();
    });
    const drift = () => verifyGrants(mutant.admin);

    it('denuncia privilégio a mais concedido a um papel', async () => {
      await mutant.admin.query('GRANT DELETE ON proposals TO api_rw');
      expect(await drift()).toContain('api_rw TEM DELETE em proposals, mas a matriz não concede');
      await mutant.admin.query('REVOKE DELETE ON proposals FROM api_rw');
      expect(await drift()).toEqual([]);
    });

    it('denuncia privilégio a menos', async () => {
      await mutant.admin.query('REVOKE SELECT ON limits FROM executor_rw');
      expect(await drift()).toContain('executor_rw NÃO TEM SELECT em limits, mas a matriz concede');
      await mutant.admin.query('GRANT SELECT ON limits TO executor_rw');
      expect(await drift()).toEqual([]);
    });

    it('denuncia privilégio de coluna que vazou além do declarado', async () => {
      await mutant.admin.query('GRANT UPDATE (payload) ON proposals TO api_rw');
      expect(await drift()).toContain(
        'api_rw TEM UPDATE na coluna proposals.payload, mas a matriz não concede',
      );
      await mutant.admin.query('REVOKE UPDATE (payload) ON proposals FROM api_rw');
    });

    it('denuncia EXECUTE herdado do PUBLIC', async () => {
      await mutant.admin.query('GRANT EXECUTE ON FUNCTION forbid_mutation() TO PUBLIC');
      const found = await drift();
      expect(found).toContain('PUBLIC tem EXECUTE em forbid_mutation()');
      await mutant.admin.query('REVOKE EXECUTE ON FUNCTION forbid_mutation() FROM PUBLIC');
    });

    it('denuncia tabela criada sem decisão na matriz', async () => {
      await mutant.admin.query('CREATE TABLE esquecida (id int)');
      expect(await drift()).toContain('tabela "esquecida" existe sem decisão na matriz');
      await mutant.admin.query('DROP TABLE esquecida');
      expect(await drift()).toEqual([]);
    });

    it('denuncia função criada sem decisão na matriz', async () => {
      await mutant.admin.query(
        'CREATE FUNCTION esquecida() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$',
      );
      expect(await drift()).toContain('função "esquecida" existe sem decisão na matriz');
      await mutant.admin.query('DROP FUNCTION esquecida()');
    });

    it('denuncia sequência criada sem decisão na matriz', async () => {
      await mutant.admin.query('CREATE SEQUENCE esquecida_seq');
      expect(await drift()).toContain('sequência "esquecida_seq" existe sem decisão na matriz');
      await mutant.admin.query('DROP SEQUENCE esquecida_seq');
    });

    it('applyGrants repara uma deriva (idempotente)', async () => {
      await mutant.admin.query('GRANT DELETE ON events TO scheduler_rw');
      expect((await drift()).length).toBeGreaterThan(0);
      await applyGrants(mutant.admin);
      expect(await drift()).toEqual([]);
      await applyGrants(mutant.admin); // segunda vez: nada muda
      expect(await drift()).toEqual([]);
    });
  });
});

describe('INV-021 — os papéis são minimamente poderosos', () => {
  it('nenhum papel é superusuário, cria banco ou papel, ignora RLS ou herda de outro', async () => {
    const { rows } = await db.admin.query(
      `SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolinherit, rolcanlogin
         FROM pg_roles WHERE rolname = ANY($1) ORDER BY rolname`,
      [[...ROLE_NAMES]],
    );
    expect(rows).toHaveLength(ROLE_NAMES.length);
    for (const r of rows) {
      expect(r, r.rolname).toMatchObject({
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolreplication: false,
        rolbypassrls: false,
        rolinherit: false,
        rolcanlogin: true, // provisionRoles habilitou o login
      });
    }
    const members = await col<string>(
      `SELECT r.rolname FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member WHERE r.rolname = ANY($1)`,
      [[...ROLE_NAMES]],
    );
    expect(members).toEqual([]);
  });

  it('nenhum papel cria objetos no esquema public', async () => {
    for (const role of ROLE_NAMES) {
      await expectDenied(db.pool(role).query(`CREATE TABLE public.intruso (id int)`));
    }
  });
});

describe('INV-001 — o processo de agentes não toca dinheiro, execução nem identidade', () => {
  const agents = () => db.pool('agents_rw');

  it.each([
    [
      'actions',
      `INSERT INTO actions (id, proposal_id, executor, idempotency_key, status, request) VALUES (gen_random_uuid(), gen_random_uuid(), 'X1', 'k', 'started', '{}')`,
    ],
    ['actions', `SELECT * FROM actions`],
    ['approvals', `SELECT * FROM approvals`],
    ['limits', `SELECT * FROM limits`],
    ['autonomy_levels', `SELECT * FROM autonomy_levels`],
    [
      'policy_decisions',
      `INSERT INTO policy_decisions (id, proposal_id, decision, rule_ids, policy_version, facts) VALUES (gen_random_uuid(), gen_random_uuid(), 'ALLOW', ARRAY['X'], '1', '{}')`,
    ],
    ['event_dispatch', `INSERT INTO event_dispatch (event_seq) VALUES (1)`],
    ['passkeys', `SELECT * FROM passkeys`],
    ['sessions', `SELECT * FROM sessions`],
    ['killswitch', `UPDATE killswitch SET level = 0`],
  ])('agents_rw é barrado em %s', async (_t, sql) => {
    await expectDenied(agents().query(sql));
  });

  it('agents_rw lê eventos e o kill switch, e insere propostas', async () => {
    await agents().query('SELECT * FROM events LIMIT 1');
    await agents().query('SELECT level FROM killswitch');
    await seedProposal(agents(), { id: uuidv7(), proposedBy: 'agent:A7' });
  });

  it('agents_rw não chama as funções de execução nem do kill switch', async () => {
    await expectDenied(agents().query(`SELECT mark_proposal(gen_random_uuid(), 'executing')`));
    await expectDenied(
      agents().query(
        `SELECT * FROM raise_killswitch(1::smallint, 'x', 'agent:A1', gen_random_uuid(), gen_random_uuid())`,
      ),
    );
    await expectDenied(
      agents().query(
        `SELECT * FROM lower_killswitch(0::smallint, 'x', 'agent:A1', gen_random_uuid(), gen_random_uuid())`,
      ),
    );
  });
});

describe('INV-021 — cada processo só faz o que a Especificação §5.6 diz', () => {
  const attempts: [RoleName, string, string][] = [
    [
      'api_rw',
      'inserir ou alterar actions',
      `INSERT INTO actions (id, proposal_id, executor, idempotency_key, status, request) VALUES (gen_random_uuid(), gen_random_uuid(), 'X1', 'k', 'started', '{}')`,
    ],
    ['api_rw', 'mexer no conteúdo de uma proposta', `UPDATE proposals SET payload = '{}'`],
    [
      'executor_rw',
      'inserir propostas',
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, expires_at) VALUES (gen_random_uuid(), 'operator', 'a.b', '{}', '{}', 'x', 'low', now() + interval '1 day')`,
    ],
    ['executor_rw', 'mudar limites', `UPDATE limits SET value = 0`],
    ['executor_rw', 'ler passkeys', `SELECT * FROM passkeys`],
    [
      'executor_rw',
      'mudar o status de uma proposta direto (só por mark_proposal)',
      `UPDATE proposals SET status = 'executing'`,
    ],
    [
      'scheduler_rw',
      'inserir propostas',
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, expires_at) VALUES (gen_random_uuid(), 'operator', 'a.b', '{}', '{}', 'x', 'low', now() + interval '1 day')`,
    ],
    ['scheduler_rw', 'ler sessões', `SELECT * FROM sessions`],
    [
      'scheduler_rw',
      'inserir aprovações',
      `INSERT INTO approvals (id, proposal_id, expires_at) VALUES (gen_random_uuid(), gen_random_uuid(), now() + interval '1 day')`,
    ],
  ];

  it.each(attempts)('%s não pode %s', async (role, _what, sql) => {
    await expectDenied(db.pool(role).query(sql));
  });

  it('scheduler_rw pode registrar o roteamento do despachante (lacuna G-02)', async () => {
    // sem evento correspondente a FK recusa; o que importa aqui é que NÃO é negado por privilégio
    const e = await dbError(
      db.pool('scheduler_rw').query(`INSERT INTO event_dispatch (event_seq) VALUES (999999)`),
    );
    expect(e.sqlstate).toBe('23503');
  });
});

describe('INV-006 — nenhum papel apaga dados de domínio', () => {
  it('DELETE e TRUNCATE só existem em tabelas efêmeras', async () => {
    const ephemeral = new Set<string>(EPHEMERAL_TABLES);
    for (const table of Object.keys(TABLE_GRANTS)) {
      for (const role of ROLE_NAMES) {
        for (const kind of ['DELETE', 'TRUNCATE'] as const) {
          const { rows } = await db.admin.query<{ ok: boolean }>(
            `SELECT has_table_privilege($1, $2, $3) AS ok`,
            [role, `public.${table}`, kind],
          );
          if (kind === 'TRUNCATE' || !ephemeral.has(table)) {
            expect(rows[0]?.ok, `${role} ${kind} em ${table}`).toBe(false);
          }
        }
      }
    }
  });

  it('as tabelas efêmeras listadas são só as de identidade e deduplicação', () => {
    expect([...EPHEMERAL_TABLES].sort()).toEqual([
      'api_idempotency',
      'bootstrap_codes',
      'sessions',
      'webauthn_challenges',
    ]);
  });

  it('a API não consegue apagar uma proposta nem um evento', async () => {
    await expectDenied(db.pool('api_rw').query(`DELETE FROM proposals`));
    await expectDenied(db.pool('api_rw').query(`DELETE FROM events`));
    await expectDenied(db.pool('api_rw').query(`DELETE FROM policy_decisions`));
  });
});
