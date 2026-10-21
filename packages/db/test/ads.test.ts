/**
 * O que o banco impõe para os anúncios em modo sombra (M6; migração 0023; ADR-047; T-604):
 *   INV-001  só o X2 (executor) CRIA entidade, e só pausada; o scheduler espelha, grava as métricas e o que o E1 teria feito; a API só responde;
 *   INV-006  nada se apaga e a entidade nasce pausada;
 *   INV-009  as métricas são só-acréscimo: recoleta com números novos é a próxima revisão, igual não entra;
 *   INV-010  dinheiro em centavos inteiros, o dia como instante UTC;
 *   INV-011  o registro de sombra não executa nada e a resposta concordo/não concordo é definitiva.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dbError, expectDenied } from './helpers';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const scheduler = () => db.pool('scheduler_rw');
const executor = () => db.pool('executor_rw');
const api = () => db.pool('api_rw');
const agents = () => db.pool('agents_rw');

async function newAccount(): Promise<string> {
  const id = uuidv7();
  await scheduler().query(
    `INSERT INTO ad_accounts (id, platform, external_id, name, currency, time_zone, state, ingestible)
     VALUES ($1, 'meta', $2, 'Conta de teste', 'USD', 'America/Denver', 'active', true)`,
    [id, `act_${id}`],
  );
  return id;
}

async function newEntity(
  accountId: string,
  over: {
    level?: string;
    parent?: string | null;
    status?: string;
    as?: 'scheduler' | 'executor';
  } = {},
): Promise<string> {
  const id = uuidv7();
  const client = over.as === 'executor' ? executor() : scheduler();
  const level = over.level ?? 'campaign';
  await client.query(
    `INSERT INTO ad_entities (id, account_id, platform, level, external_id, parent_id, name, status, daily_budget_cents)
     VALUES ($1, $2, 'meta', $3, $4, $5, 'c1', $6, $7)`,
    [
      id,
      accountId,
      level,
      `ext_${id}`,
      over.parent ?? null,
      over.status ?? 'paused',
      level === 'ad' ? null : 1500,
    ],
  );
  return id;
}

const DAY = '2026-10-20T06:00:00Z';
const metric = (entity: string, revision: number, spend: number, as = scheduler()) =>
  as.query(
    `INSERT INTO metrics_daily (entity_id, day_start, day_label, revision, day_closed, spend_cents, impressions, clicks, add_to_carts,
                                checkouts, purchases, revenue_cents, frequency_milli, collected_at)
     VALUES ($1, $2, '2026-10-20', $3, true, $4, 1000, 20, 3, 2, 1, 2990, 1200, now())`,
    [entity, DAY, revision, spend],
  );

describe('contas e entidades: quem escreve o quê', () => {
  it('o scheduler espelha contas; API, agentes e executor são negados', async () => {
    const account = await newAccount();
    for (const who of [api(), agents(), executor()]) {
      await expectDenied(
        who.query(
          `INSERT INTO ad_accounts (id, platform, external_id, name, currency, time_zone, state, ingestible)
           VALUES ($1, 'meta', 'act_x', 'x', 'USD', 'America/Denver', 'active', true)`,
          [uuidv7()],
        ),
      );
    }
    await scheduler().query(`UPDATE ad_accounts SET ingestible = false WHERE id = $1`, [account]);
    await expect(
      scheduler().query(`UPDATE ad_accounts SET external_id = 'outro' WHERE id = $1`, [account]),
    ).rejects.toThrow();
  });

  it('o X2 cria entidade só PAUSADA (INV-006); o scheduler pode espelhar uma ativa', async () => {
    const account = await newAccount();
    const campaign = await newEntity(account, { as: 'executor', status: 'paused' });
    expect(campaign).toBeTruthy();
    const err = await dbError(newEntity(account, { as: 'executor', status: 'active' }));
    expect(err.message).toContain('AD_ENTITY_MUST_START_PAUSED');
    await newEntity(account, { as: 'scheduler', status: 'active' });
  });

  it('API e agentes não criam entidade; o estado do E1 é do scheduler', async () => {
    const account = await newAccount();
    for (const who of [api(), agents()]) {
      await expectDenied(
        who.query(
          `INSERT INTO ad_entities (id, account_id, platform, level, external_id, name, status)
           VALUES ($1, $2, 'meta', 'campaign', 'x', 'x', 'paused')`,
          [uuidv7(), account],
        ),
      );
    }
    const id = await newEntity(account);
    await expectDenied(
      executor().query(
        `UPDATE ad_entities SET e1_state = 'TEST', e1_state_at = now() WHERE id = $1`,
        [id],
      ),
    );
    await scheduler().query(
      `UPDATE ad_entities SET e1_state = 'TEST', e1_state_at = now() WHERE id = $1`,
      [id],
    );
  });

  it('o executor muda só estado e orçamento; conta, nível, id externo e pai não mudam', async () => {
    const account = await newAccount();
    const id = await newEntity(account, { as: 'executor' });
    await executor().query(
      `UPDATE ad_entities SET status = 'active', daily_budget_cents = 1800 WHERE id = $1`,
      [id],
    );
    await expectDenied(
      executor().query(`UPDATE ad_entities SET name = 'outro' WHERE id = $1`, [id]),
    );
    await expect(
      db.admin.query(`UPDATE ad_entities SET external_id = 'outro' WHERE id = $1`, [id]),
    ).rejects.toThrow(/AD_ENTITY_IMMUTABLE/);
  });

  it('a forma da árvore: campanha sem pai, conjunto e anúncio com pai; anúncio sem orçamento', async () => {
    const account = await newAccount();
    const campaign = await newEntity(account);
    await expect(newEntity(account, { level: 'adset', parent: null })).rejects.toThrow();
    await expect(newEntity(account, { level: 'campaign', parent: campaign })).rejects.toThrow();
    const adset = await newEntity(account, { level: 'adset', parent: campaign });
    await newEntity(account, { level: 'ad', parent: adset });
    await expect(
      scheduler().query(
        `INSERT INTO ad_entities (id, account_id, platform, level, external_id, parent_id, name, status, daily_budget_cents)
         VALUES ($1, $2, 'meta', 'ad', 'e', $3, 'n', 'paused', 100)`,
        [uuidv7(), account, adset],
      ),
    ).rejects.toThrow();
  });

  it('nada se apaga (INV-006), nem pelo dono do esquema', async () => {
    const account = await newAccount();
    const id = await newEntity(account);
    await expect(db.admin.query(`DELETE FROM ad_entities WHERE id = $1`, [id])).rejects.toThrow(
      /append-only/,
    );
    await expect(
      db.admin.query(`DELETE FROM ad_accounts WHERE id = $1`, [account]),
    ).rejects.toThrow(/append-only/);
    await expect(db.admin.query(`TRUNCATE ad_entities CASCADE`)).rejects.toThrow();
  });
});

describe('metrics_daily: só-acréscimo com revisões', () => {
  it('a primeira revisão é 1; a próxima só entra se os números mudarem', async () => {
    const entity = await newEntity(await newAccount());
    await metric(entity, 1, 2765);
    expect((await dbError(metric(entity, 1, 2900))).message).toContain('METRICS_BAD_REVISION'); // não se reescreve a revisão 1
    expect((await dbError(metric(entity, 2, 2765))).message).toContain('METRICS_UNCHANGED');
    expect((await dbError(metric(entity, 3, 2900))).message).toContain('METRICS_BAD_REVISION');
    await metric(entity, 2, 2900);
    const { rows } = await db.admin.query<{ revision: number }>(
      `SELECT revision FROM metrics_daily WHERE entity_id = $1 ORDER BY revision`,
      [entity],
    );
    expect(rows.map((r) => r.revision)).toEqual([1, 2]);
  });

  it('a primeira revisão de um dia que não existe não pode ser 2', async () => {
    const entity = await newEntity(await newAccount());
    expect((await dbError(metric(entity, 2, 100))).message).toContain('METRICS_BAD_REVISION');
  });

  it('não se altera nem se apaga uma linha, e só o scheduler grava', async () => {
    const entity = await newEntity(await newAccount());
    await metric(entity, 1, 500);
    await expect(
      db.admin.query(`UPDATE metrics_daily SET spend_cents = 1 WHERE entity_id = $1`, [entity]),
    ).rejects.toThrow(/append-only/);
    await expect(
      db.admin.query(`DELETE FROM metrics_daily WHERE entity_id = $1`, [entity]),
    ).rejects.toThrow(/append-only/);
    await expectDenied(metric(entity, 2, 600, api()));
    await expectDenied(metric(entity, 2, 600, executor()));
    await expectDenied(metric(entity, 2, 600, agents()));
  });

  it('dinheiro é inteiro e não negativo (INV-010)', async () => {
    const entity = await newEntity(await newAccount());
    await expect(metric(entity, 1, -1)).rejects.toThrow();
    await expect(metric(entity, 1, 27.65)).rejects.toThrow();
  });
});

describe('ad_shadow_proposals: o que o E1 teria feito', () => {
  async function shadow(entity: string, window = 'w1', rule = 'kill.no_purchase'): Promise<string> {
    const id = uuidv7();
    await scheduler().query(
      `INSERT INTO ad_shadow_proposals (id, rule, action, entity_id, from_state, to_state, facts, summary, window_key)
       VALUES ($1, $2, 'pause', $3, 'TEST', 'KILL', '{"spendCents":2765,"purchases":0}', 'Pausaria o conjunto.', $4)`,
      [id, rule, entity, window],
    );
    return id;
  }

  it('só o scheduler registra; a mesma regra na mesma janela não dispara duas vezes', async () => {
    const entity = await newEntity(await newAccount());
    await shadow(entity);
    expect((await dbError(shadow(entity))).sqlstate).toBe('23505');
    await shadow(entity, 'w2');
    await expectDenied(
      api().query(
        `INSERT INTO ad_shadow_proposals (id, rule, action, entity_id, from_state, to_state, facts, summary, window_key)
         VALUES ($1, 'kill.no_purchase', 'pause', $2, 'TEST', 'KILL', '{}', 's', 'w9')`,
        [uuidv7(), entity],
      ),
    );
  });

  it('nasce sem resposta', async () => {
    const entity = await newEntity(await newAccount());
    await expect(
      scheduler().query(
        `INSERT INTO ad_shadow_proposals (id, rule, action, entity_id, from_state, to_state, facts, summary, window_key, answer, answered_at)
         VALUES ($1, 'kill.no_purchase', 'pause', $2, 'TEST', 'KILL', '{}', 's', 'w', 'agree', now())`,
        [uuidv7(), entity],
      ),
    ).rejects.toThrow(/AD_SHADOW_BAD_INITIAL_STATE/);
  });

  it('a API só responde; adiar pode virar concordo ou não concordo, e estas são definitivas', async () => {
    const entity = await newEntity(await newAccount());
    const id = await shadow(entity);
    await api().query(
      `UPDATE ad_shadow_proposals SET answer = 'defer', answered_at = now() WHERE id = $1`,
      [id],
    );
    await api().query(
      `UPDATE ad_shadow_proposals SET answer = 'agree', answered_at = now() WHERE id = $1`,
      [id],
    );
    await expect(
      api().query(`UPDATE ad_shadow_proposals SET answer = 'disagree' WHERE id = $1`, [id]),
    ).rejects.toThrow(/AD_SHADOW_ANSWER_FINAL|ad_shadow_answer_shape/);
    await expectDenied(
      api().query(`UPDATE ad_shadow_proposals SET summary = 'outra' WHERE id = $1`, [id]),
    );
    await expectDenied(
      executor().query(
        `UPDATE ad_shadow_proposals SET answer = 'agree', answered_at = now() WHERE id = $1`,
        [id],
      ),
    );
    await expect(
      db.admin.query(`UPDATE ad_shadow_proposals SET summary = 'outra' WHERE id = $1`, [id]),
    ).rejects.toThrow(/AD_SHADOW_IMMUTABLE/);
    await expect(
      db.admin.query(`DELETE FROM ad_shadow_proposals WHERE id = $1`, [id]),
    ).rejects.toThrow(/append-only/);
  });

  it('a resposta sem instante, ou o instante sem resposta, é recusada', async () => {
    const entity = await newEntity(await newAccount());
    const id = await shadow(entity);
    await expect(
      api().query(`UPDATE ad_shadow_proposals SET answer = 'agree' WHERE id = $1`, [id]),
    ).rejects.toThrow();
  });
});

describe('tipos do esquema', () => {
  it('as colunas de dinheiro dos anúncios são bigint e o dia é um instante', async () => {
    const { rows } = await db.admin.query<{
      table_name: string;
      column_name: string;
      data_type: string;
    }>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name IN ('ad_accounts', 'ad_entities', 'metrics_daily')`,
    );
    for (const c of rows.filter((r) => r.column_name.endsWith('_cents'))) {
      expect(c.data_type, `${c.table_name}.${c.column_name}`).toBe('bigint');
    }
    expect(
      rows.find((r) => r.table_name === 'metrics_daily' && r.column_name === 'day_start')
        ?.data_type,
    ).toBe('timestamp with time zone');
  });
});
