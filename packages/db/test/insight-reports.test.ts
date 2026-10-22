/**
 * O que o banco impõe para os relatórios do A8 (M7; migração 0027; G-176; T-710):
 *   INV-009  só-acréscimo: ninguém altera, apaga nem esvazia a tabela;
 *   INV-001  só o processo dos agentes grava; a API e o agendador só leem; o executor não toca;
 *   um relatório por tipo e janela (repetir a tarefa da semana não duplica); o período não volta no tempo.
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

const agents = () => db.pool('agents_rw');

async function insert(over: Record<string, unknown> = {}): Promise<string> {
  const id = uuidv7();
  const row = {
    kind: 'weekly_retro',
    window_key: '2026-W43',
    period_from: '2026-10-19T06:00:00Z',
    period_to: '2026-10-26T05:59:59Z',
    headline: 'Margem positiva',
    contribution_cents: 23_500,
    content: { ok: true },
    ...over,
  };
  await agents().query(
    `INSERT INTO insight_reports (id, kind, window_key, period_from, period_to, headline, contribution_cents, content, content_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'h')`,
    [
      id,
      row.kind,
      row.window_key,
      row.period_from,
      row.period_to,
      row.headline,
      row.contribution_cents,
      JSON.stringify(row.content),
    ],
  );
  return id;
}

describe('quem grava e quem lê', () => {
  it('o processo dos agentes grava; a API e o agendador leem', async () => {
    await insert({ window_key: '2026-W40' });
    for (const role of ['api_rw', 'scheduler_rw', 'agents_rw'] as const) {
      const { rows } = await db
        .pool(role)
        .query('SELECT headline, contribution_cents FROM insight_reports WHERE window_key = $1', [
          '2026-W40',
        ]);
      expect(rows).toHaveLength(1);
    }
  });

  it('a API, o agendador e o executor não gravam nem leem o que não lhes cabe', async () => {
    for (const role of ['api_rw', 'scheduler_rw', 'executor_rw'] as const) {
      await expectDenied(
        db.pool(role).query(
          `INSERT INTO insight_reports (id, kind, window_key, period_from, period_to, headline, contribution_cents, content, content_hash)
             VALUES ($1, 'weekly_retro', 'x', '2026-10-19T06:00:00Z', '2026-10-26T05:59:59Z', 'h', 0, '{}', 'h')`,
          [uuidv7()],
        ),
      );
    }
    await expectDenied(db.pool('executor_rw').query('SELECT 1 FROM insight_reports'));
  });
});

describe('só-acréscimo (INV-009)', () => {
  it('ninguém altera nem apaga, e a tabela não se esvazia', async () => {
    const id = await insert({ window_key: '2026-W41' });
    await expectDenied(
      agents().query('UPDATE insight_reports SET headline = $2 WHERE id = $1', [id, 'x']),
    );
    await expectDenied(agents().query('DELETE FROM insight_reports WHERE id = $1', [id]));
    await expectDenied(agents().query('TRUNCATE insight_reports'));
    // o administrador (dono da tabela) é barrado pelo gatilho
    await expect(
      db.admin.query('UPDATE insight_reports SET headline = $2 WHERE id = $1', [id, 'x']),
    ).rejects.toThrow();
    await expect(db.admin.query('TRUNCATE insight_reports')).rejects.toThrow();
  });
});

describe('forma', () => {
  it('um relatório por tipo e janela; o mesmo tipo em outra janela, ou outro tipo na mesma, vale', async () => {
    await insert({ window_key: '2026-W42' });
    expect((await dbError(insert({ window_key: '2026-W42' }))).sqlstate).toBe('23505');
    await insert({ window_key: '2026-W42', kind: 'diagnosis' });
    await insert({ window_key: '2026-W44' });
  });

  it('o período não volta no tempo, o tipo é fechado e o conteúdo é um objeto', async () => {
    const check = async (over: Record<string, unknown>) =>
      expect((await dbError(insert(over))).sqlstate).toBe('23514');
    await check({
      window_key: 'p1',
      period_from: '2026-10-26T06:00:00Z',
      period_to: '2026-10-19T06:00:00Z',
    });
    await check({ window_key: 'p2', kind: 'palpite' });
    await check({ window_key: 'p3', content: [1, 2] });
    await check({ window_key: 'p4', headline: '' });
  });

  it('o tipo de evento `insight.report.created` está registrado', async () => {
    const { rows } = await db.admin.query(
      "SELECT type FROM event_types WHERE type = 'insight.report.created'",
    );
    expect(rows).toHaveLength(1);
  });
});
