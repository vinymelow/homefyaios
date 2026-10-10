import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

interface Col {
  table_name: string;
  column_name: string;
  data_type: string;
}

const columns = async (): Promise<Col[]> =>
  (
    await db.admin.query<Col>(
      `SELECT table_name, column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
    )
  ).rows;

const name = (c: Col): string => `${c.table_name}.${c.column_name}`;

describe('INV-010 — dinheiro é inteiro no esquema', () => {
  it('toda coluna terminada em _cents é bigint', async () => {
    const cents = (await columns()).filter((c) => c.column_name.endsWith('_cents'));
    expect(cents.length).toBeGreaterThan(0); // proposals.money_at_risk_cents
    expect(cents.filter((c) => c.data_type !== 'bigint').map(name)).toEqual([]);
  });

  it('toda coluna terminada em _micros é bigint (custo de IA em micro-dólares)', async () => {
    const micros = (await columns()).filter((c) => c.column_name.endsWith('_micros'));
    expect(micros.filter((c) => c.data_type !== 'bigint').map(name)).toEqual([]);
  });

  it('nenhuma coluna com nome de dinheiro usa float, real, numeric ou money', async () => {
    const MONEY = /(price|cost|spend|revenue|amount|budget|margin|fee|cents|micros|usd)/i;
    const FLOATY = new Set(['real', 'double precision', 'numeric', 'money', 'decimal']);
    const offenders = (await columns()).filter(
      (c) => MONEY.test(c.column_name) && FLOATY.has(c.data_type),
    );
    expect(offenders.map(name)).toEqual([]);
  });

  it('nenhuma coluna do esquema é float ou money, ponto', async () => {
    const offenders = (await columns()).filter((c) =>
      ['real', 'double precision', 'money'].includes(c.data_type),
    );
    expect(offenders.map(name)).toEqual([]);
  });
});

describe('INV-010 — todo instante é timestamptz (UTC), nunca relógio local', () => {
  it('não existe timestamp sem fuso, nem date ou time soltos', async () => {
    const offenders = (await columns()).filter((c) =>
      [
        'timestamp without time zone',
        'date',
        'time without time zone',
        'time with time zone',
      ].includes(c.data_type),
    );
    expect(offenders.map(name)).toEqual([]);
  });

  it('toda coluna terminada em _at é timestamptz', async () => {
    const at = (await columns()).filter((c) => c.column_name.endsWith('_at'));
    expect(at.length).toBeGreaterThan(10);
    expect(at.filter((c) => c.data_type !== 'timestamp with time zone').map(name)).toEqual([]);
  });

  it('um instante gravado sob um fuso de sessão é lido idêntico sob outro: a aplicação nunca depende do fuso da sessão', async () => {
    const client = await db.admin.connect();
    try {
      await client.query('CREATE TEMP TABLE instante (ts timestamptz)');
      await client.query(`SET TIME ZONE 'America/Denver'`);
      await client.query(`INSERT INTO instante VALUES ('2026-10-10 02:30:00-06')`); // 02:30 em Denver
      await client.query(`SET TIME ZONE 'Europe/Lisbon'`);
      const { rows } = await client.query<{ iso: string }>(
        `SELECT to_char(ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS iso FROM instante`,
      );
      expect(rows[0]?.iso).toBe('2026-10-10T08:30:00Z');
    } finally {
      client.release();
    }
  });
});
