import { uuidv7 } from '@homefy/core';
import { beforeEach, afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getKillswitch, lowerKillswitch, raiseKillswitch } from '../src/ledger';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';
import { dbError, expectDenied } from './helpers';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

/** Volta o kill switch para 0 pela via legítima, para cada teste partir do mesmo estado. */
beforeEach(async () => {
  await lowerKillswitch(db.pool('api_rw'), {
    level: 0,
    reason: 'reset do teste',
    actor: 'operator',
  });
});

const events = async () =>
  (
    await db.admin.query<{
      actor: string;
      payload: { from: number; to: number; reason: string };
      subject_id: string;
    }>(
      `SELECT actor, payload, subject_id FROM events WHERE type = 'killswitch.changed' ORDER BY seq`,
    )
  ).rows;

describe('INV-015 — subir o kill switch é livre para quem não usa LLM', () => {
  it('começa em 0 (normal), registrado como estado inicial do sistema', async () => {
    const fresh = await createTestDatabase();
    try {
      const k = await getKillswitch(fresh.admin);
      expect(k).toMatchObject({ level: 0, changedBy: 'system', reason: 'estado inicial' });
    } finally {
      await fresh.close();
    }
  });

  it.each([
    ['api_rw', 'operator'],
    ['executor_rw', 'executor:X2'],
    ['scheduler_rw', 'system'],
  ] as const)(
    '%s sobe o nível como %s e o evento killswitch.changed nasce na mesma transação',
    async (role, actor) => {
      const before = (await events()).length;
      const r = await raiseKillswitch(db.pool(role), {
        level: 2,
        reason: `subiu por ${role}`,
        actor,
      });
      expect(r).toEqual({ from: 0, to: 2, changed: true });
      expect(await getKillswitch(db.admin)).toMatchObject({
        level: 2,
        changedBy: actor,
        reason: `subiu por ${role}`,
      });

      const all = await events();
      expect(all).toHaveLength(before + 1);
      expect(all.at(-1)).toEqual({
        actor,
        subject_id: 'global',
        payload: { from: 0, to: 2, reason: `subiu por ${role}` },
      });
    },
  );

  it('o processo de agentes (LLM) NÃO pode subir nem descer', async () => {
    const call = (fn: 'raise_killswitch' | 'lower_killswitch') =>
      db
        .pool('agents_rw')
        .query(`SELECT * FROM ${fn}(1::smallint, 'x', 'agent:A1', $1::uuid, $2::uuid)`, [
          uuidv7(),
          uuidv7(),
        ]);
    await expectDenied(call('raise_killswitch'));
    await expectDenied(call('lower_killswitch'));
    expect((await getKillswitch(db.admin)).level).toBe(0);
  });

  it('subir para o nível igual ou menor é idempotente: não muda nada e não gera evento', async () => {
    await raiseKillswitch(db.pool('api_rw'), { level: 2, reason: 'primeiro', actor: 'operator' });
    const before = (await events()).length;
    expect(
      await raiseKillswitch(db.pool('api_rw'), { level: 2, reason: 'igual', actor: 'operator' }),
    ).toEqual({ from: 2, to: 2, changed: false });
    expect(
      await raiseKillswitch(db.pool('api_rw'), { level: 1, reason: 'menor', actor: 'operator' }),
    ).toEqual({ from: 2, to: 2, changed: false });
    expect(await events()).toHaveLength(before);
    expect((await getKillswitch(db.admin)).reason).toBe('primeiro');
  });

  it('níveis inválidos e motivo vazio são recusados', async () => {
    for (const level of [0, 4, -1]) {
      expect(
        (
          await dbError(
            raiseKillswitch(db.pool('api_rw'), { level, reason: 'x', actor: 'operator' }),
          )
        ).tag,
        String(level),
      ).toBe('KILLSWITCH_BAD_LEVEL');
    }
    for (const reason of ['', '   ']) {
      expect(
        (await dbError(raiseKillswitch(db.pool('api_rw'), { level: 1, reason, actor: 'operator' })))
          .tag,
      ).toBe('KILLSWITCH_REASON_REQUIRED');
    }
  });

  it('é atômico: se o evento não puder ser gravado, o nível NÃO muda', async () => {
    // o executor tentando subir "como operador": append_event recusa a identidade e a função inteira desfaz
    const e = await dbError(
      raiseKillswitch(db.pool('executor_rw'), { level: 3, reason: 'forjando', actor: 'operator' }),
    );
    expect(e.sqlstate).toBe('42501');
    expect((await getKillswitch(db.admin)).level).toBe(0);
    expect(await events()).toHaveLength(await countKillswitchEvents());
  });

  it('ninguém altera a tabela diretamente: só as funções', async () => {
    for (const role of ['api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      await expectDenied(db.pool(role).query(`UPDATE killswitch SET level = 0`));
      await expectDenied(db.pool(role).query(`DELETE FROM killswitch`));
      await expectDenied(
        db
          .pool(role)
          .query(`INSERT INTO killswitch (id, level, changed_by) VALUES (2, 0, 'system')`),
      );
    }
  });

  it('subidas simultâneas terminam no maior nível, e a cadeia de mudanças é contígua', async () => {
    const pools = ['api_rw', 'executor_rw', 'scheduler_rw'] as const;
    const actors = {
      api_rw: 'operator',
      executor_rw: 'executor:X2',
      scheduler_rw: 'system',
    } as const;
    const before = await countKillswitchEvents();

    await Promise.all(
      [1, 2, 3, 1, 2, 3, 3, 2, 1].map((level, i) => {
        const role = pools[i % 3] as (typeof pools)[number];
        return raiseKillswitch(db.pool(role), {
          level,
          reason: `corrida ${i}`,
          actor: actors[role],
        });
      }),
    );
    expect((await getKillswitch(db.admin)).level).toBe(3);

    // Subidas redundantes viram no-op (sem evento): o número de eventos varia com o intercalamento (1 a 3).
    // O que não varia: a linha trava a tabela, então cada mudança parte do ponto onde a anterior terminou.
    const mine = (await events()).slice(before);
    expect(mine.length).toBeGreaterThanOrEqual(1);
    expect(mine.length).toBeLessThanOrEqual(3);
    let level = 0; // o beforeEach deixou em 0
    for (const e of mine) {
      expect(e.payload.from).toBe(level);
      expect(e.payload.to).toBeGreaterThan(level);
      level = e.payload.to;
    }
    expect(level).toBe(3);
  });
});

const countKillswitchEvents = async (): Promise<number> =>
  (
    await db.admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM events WHERE type = 'killswitch.changed'`,
    )
  ).rows[0]?.n ?? 0;

describe('INV-015 — descer exige a API (e, na rota, passkey recente)', () => {
  beforeEach(async () => {
    await raiseKillswitch(db.pool('api_rw'), {
      level: 3,
      reason: 'congelado para o teste',
      actor: 'operator',
    });
  });

  it('só a api_rw desce; executor, scheduler e agentes são barrados no banco', async () => {
    for (const role of ['executor_rw', 'scheduler_rw', 'agents_rw'] as const) {
      const actor = { executor_rw: 'executor:X1', scheduler_rw: 'system', agents_rw: 'agent:A1' }[
        role
      ];
      await expectDenied(lowerKillswitch(db.pool(role), { level: 0, reason: 'tentando', actor }));
    }
    expect((await getKillswitch(db.admin)).level).toBe(3);
  });

  it('a api desce de 3 para 0 e registra o evento', async () => {
    const r = await lowerKillswitch(db.pool('api_rw'), {
      level: 0,
      reason: 'revisei o motivo e liberei',
      actor: 'operator',
    });
    expect(r).toEqual({ from: 3, to: 0, changed: true });
    expect((await events()).at(-1)?.payload).toEqual({
      from: 3,
      to: 0,
      reason: 'revisei o motivo e liberei',
    });
  });

  it('descer para nível igual ou maior que o atual não faz nada', async () => {
    expect(
      await lowerKillswitch(db.pool('api_rw'), { level: 2, reason: 'parcial', actor: 'operator' }),
    ).toMatchObject({ from: 3, to: 2, changed: true });
    expect(
      await lowerKillswitch(db.pool('api_rw'), { level: 2, reason: 'repetido', actor: 'operator' }),
    ).toEqual({ from: 2, to: 2, changed: false });
  });

  describe('INV-011 — só desce a partir do nível que o dono viu (expectedLevel)', () => {
    it('com o nível esperado igual ao atual, desce normalmente', async () => {
      expect(
        await lowerKillswitch(db.pool('api_rw'), {
          level: 0,
          reason: 'vi o nível 3 e liberei',
          actor: 'operator',
          expectedLevel: 3,
        }),
      ).toEqual({ from: 3, to: 0, changed: true });
    });

    it('com o nível esperado diferente do atual, recusa: nada muda e nenhum evento nasce', async () => {
      const before = await countKillswitchEvents();
      const e = await dbError(
        lowerKillswitch(db.pool('api_rw'), {
          level: 0,
          reason: 'achei que estava em 1',
          actor: 'operator',
          expectedLevel: 1, // o dono viu 1, mas um gatilho já subiu para 3
        }),
      );
      expect(e.tag).toBe('KILLSWITCH_LEVEL_CHANGED');
      expect(e.message).toContain('expected 1, current 3');
      expect(await getKillswitch(db.admin)).toMatchObject({ level: 3 });
      expect(await countKillswitchEvents()).toBe(before);
    });

    it('sem nível esperado o comportamento é o de sempre (chamadas internas)', async () => {
      expect(
        await lowerKillswitch(db.pool('api_rw'), {
          level: 1,
          reason: 'sem trava',
          actor: 'operator',
        }),
      ).toEqual({ from: 3, to: 1, changed: true });
    });

    it('a conferência acontece sob a trava da linha: de duas descidas a partir do mesmo nível visto, só uma vale', async () => {
      // Duas abas viram o nível 3 e pedem descidas diferentes ao mesmo tempo. A primeira a travar a linha desce; a
      // outra encontra o nível já mudado e é recusada, em toda ordem possível (sem isso, a segunda desceria de 2 a 0
      // sem que o dono tivesse visto o nível 2).
      const api = db.pool('api_rw');
      const results = await Promise.allSettled([
        lowerKillswitch(api, { level: 2, reason: 'aba A', actor: 'operator', expectedLevel: 3 }),
        lowerKillswitch(api, { level: 0, reason: 'aba B', actor: 'operator', expectedLevel: 3 }),
      ]);
      const ok = results.filter((r) => r.status === 'fulfilled' && r.value.changed);
      const refused = results.filter((r) => r.status === 'rejected');
      expect(ok).toHaveLength(1); // exatamente uma desce a partir de 3
      expect(refused).toHaveLength(1); // a outra vê o nível já mudado e é recusada
      expect(String((refused[0] as PromiseRejectedResult).reason)).toContain(
        'KILLSWITCH_LEVEL_CHANGED',
      );
    });
  });

  it('níveis inválidos e motivo vazio são recusados', async () => {
    for (const level of [3, 4, -1]) {
      expect(
        (
          await dbError(
            lowerKillswitch(db.pool('api_rw'), { level, reason: 'x', actor: 'operator' }),
          )
        ).tag,
        String(level),
      ).toBe('KILLSWITCH_BAD_LEVEL');
    }
    expect(
      (
        await dbError(
          lowerKillswitch(db.pool('api_rw'), { level: 0, reason: ' ', actor: 'operator' }),
        )
      ).tag,
    ).toBe('KILLSWITCH_REASON_REQUIRED');
  });
});
