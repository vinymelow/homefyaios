/**
 * O que o banco impõe para a Dreamina pelo Jarvis (M11; migração 0032; ADR-050 ponto 3; T-1111):
 *   INV-001  a API grava só o PEDIDO do dono (`id`, `action`), nunca o estado; só o executor anda com o estado; agentes e agendador não tocam;
 *   INV-008  o código só existe enquanto o login espera; terminado, a linha não guarda link nem código;
 *   INV-006  ninguém apaga; um pedido terminado não muda;
 *   `creatives.provider` aceita `dreamina`.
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

const api = () => db.pool('api_rw');
const executor = () => db.pool('executor_rw');

async function request(action = 'login'): Promise<string> {
  const id = uuidv7();
  await api().query('INSERT INTO dreamina_requests (id, action) VALUES ($1, $2)', [id, action]);
  return id;
}

describe('quem grava e quem lê', () => {
  it('a API grava o pedido (id e ação) e lê; o executor lê e anda com o estado; agentes e agendador não tocam', async () => {
    const id = await request();
    const { rows } = await api().query<{ status: string }>(
      'SELECT status FROM dreamina_requests WHERE id = $1',
      [id],
    );
    expect(rows[0]?.status).toBe('queued');
    await expectDenied(db.pool('agents_rw').query('SELECT 1 FROM dreamina_requests'));
    await expectDenied(db.pool('scheduler_rw').query('SELECT 1 FROM dreamina_requests'));
    // A API não declara um estado, um código nem uma conta (INV-001).
    await expectDenied(
      api().query(
        `INSERT INTO dreamina_requests (id, action, status) VALUES ($1, 'login', 'connected')`,
        [uuidv7()],
      ),
    );
    await expectDenied(
      api().query(`UPDATE dreamina_requests SET status = 'failed' WHERE id = $1`, [id]),
    );
    // O executor não cria pedido nem troca a ação.
    await expectDenied(
      executor().query(`INSERT INTO dreamina_requests (id, action) VALUES ($1, 'login')`, [
        uuidv7(),
      ]),
    );
    await expectDenied(
      executor().query(`UPDATE dreamina_requests SET action = 'logout' WHERE id = $1`, [id]),
    );
  });
});

describe('o estado do pedido', () => {
  it('o login mostra o código só enquanto espera; ao terminar, o código some e a conta fica', async () => {
    const id = await request();
    await executor().query(
      `UPDATE dreamina_requests SET status = 'awaiting_owner', verification_uri = 'https://dreamina.capcut.com/device',
              user_code = 'ABCD-1234', code_expires_at = now() + interval '10 minutes' WHERE id = $1`,
      [id],
    );
    // Terminar com o código ainda gravado é recusado (INV-008).
    expect(
      (
        await dbError(
          executor().query(
            `UPDATE dreamina_requests SET status = 'connected', ok = true, finished_at = now() WHERE id = $1`,
            [id],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
    await executor().query(
      `UPDATE dreamina_requests SET status = 'connected', ok = true, finished_at = now(), message = 'Conectada.',
              verification_uri = NULL, user_code = NULL, code_expires_at = NULL,
              account_name = 'Conta', account_credits = 4000, credits_expire_at = now() + interval '60 days', account_checked_at = now()
        WHERE id = $1`,
      [id],
    );
    // Terminado não muda (nem volta para a fila, nem troca a conta).
    const finished = await dbError(
      executor().query(`UPDATE dreamina_requests SET account_credits = 1 WHERE id = $1`, [id]),
    );
    expect(finished.message).toMatch(/DREAMINA_REQUEST_FINISHED/);
  });

  it('o resultado combina com a ação; falha tem frase e ok falso; esperando exige link e código', async () => {
    const test = await request('test');
    expect(
      (
        await dbError(
          executor().query(
            `UPDATE dreamina_requests SET status = 'connected', ok = true, finished_at = now() WHERE id = $1`,
            [test],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
    expect(
      (
        await dbError(
          executor().query(`UPDATE dreamina_requests SET status = 'awaiting_owner' WHERE id = $1`, [
            await request('login'),
          ]),
        )
      ).sqlstate,
    ).toBe('23514');
    expect(
      (
        await dbError(
          executor().query(
            `UPDATE dreamina_requests SET status = 'failed', ok = false, finished_at = now() WHERE id = $1`,
            [test],
          ),
        )
      ).sqlstate,
    ).toBe('23514');
    await executor().query(
      `UPDATE dreamina_requests SET status = 'tested', ok = false, message = 'A Dreamina não está conectada.', finished_at = now()
        WHERE id = $1`,
      [test],
    );
  });

  it('o login não volta para a fila e ninguém apaga', async () => {
    const id = await request();
    await executor().query(
      `UPDATE dreamina_requests SET status = 'awaiting_owner', verification_uri = 'https://dreamina.capcut.com/d', user_code = 'WXYZ-0000'
        WHERE id = $1`,
      [id],
    );
    expect(
      (
        await dbError(
          executor().query(
            `UPDATE dreamina_requests SET status = 'queued', verification_uri = NULL, user_code = NULL WHERE id = $1`,
            [id],
          ),
        )
      ).message,
    ).toMatch(/DREAMINA_REQUEST_BACKWARDS/);
    await expectDenied(api().query('DELETE FROM dreamina_requests WHERE id = $1', [id]));
    await expect(
      db.admin.query('DELETE FROM dreamina_requests WHERE id = $1', [id]),
    ).rejects.toThrow();
  });
});

describe('creatives.provider', () => {
  it('aceita dreamina e continua recusando um provedor desconhecido', async () => {
    const { rows } = await db.admin.query<{ def: string }>(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'creatives_provider_check'`,
    );
    expect(rows[0]?.def).toContain("'dreamina'");
    expect(rows[0]?.def).not.toContain("'runway'");
  });
});
