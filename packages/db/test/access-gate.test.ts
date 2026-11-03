/**
 * O que o banco impõe para o Jarvis no domínio (M13; migração 0040; ADR-056; T-1302):
 *   - `passkeys.rp_id`: cada credencial nova guarda o RP ID da origem em que nasceu; `NULL` = de antes da migração;
 *   - `access_allowed_emails`: só a API toca; remover é marcar (nada se apaga); no máximo 5 ativos; e-mail em minúsculas;
 *   - o Ledger tem os três tipos de evento do portão, que a API (e só ela) emite como `operator` ou `system`.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appendEvent } from '../src/ledger';
import { dbError, expectDenied, newEvent } from './helpers';
import { createTestDatabase, type TestDatabase } from '../src/testing/harness';

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

const api = () => db.pool('api_rw');

describe('passkeys.rp_id', () => {
  const insert = (rpId: string | null) =>
    api().query(
      `INSERT INTO passkeys (id, operator_id, credential_id, public_key, counter, transports, device_type, backed_up, rp_id)
       VALUES ($1, 1, $2, $3, 0, '{}', 'multiDevice', true, $4)`,
      [uuidv7(), Buffer.from(uuidv7()), Buffer.alloc(32, 7), rpId],
    );

  it('aceita o RP ID de uma origem, aceita nulo (credencial de antes) e recusa texto fora do formato', async () => {
    await api().query(
      `INSERT INTO operator (id, display_name) VALUES (1, 'Operador') ON CONFLICT DO NOTHING`,
    );
    await insert('jarvis.homefyshop.online');
    await insert('homefy.tailc1f529.ts.net');
    await insert(null);
    for (const bad of ['', 'Jarvis.Exemplo.com', 'https://jarvis.exemplo.com', 'a b', '-x.com']) {
      expect((await dbError(insert(bad))).sqlstate, bad).toBe('23514');
    }
    const { rows } = await api().query<{ rp_id: string | null }>(
      'SELECT rp_id FROM passkeys ORDER BY rp_id NULLS LAST',
    );
    expect(rows.map((r) => r.rp_id)).toEqual([
      'homefy.tailc1f529.ts.net',
      'jarvis.homefyshop.online',
      null,
    ]);
  });
});

describe('access_allowed_emails', () => {
  const add = (email: string) =>
    api().query('INSERT INTO access_allowed_emails (email) VALUES ($1)', [email]);
  const active = async (): Promise<string[]> =>
    (
      await api().query<{ email: string }>(
        'SELECT email FROM access_allowed_emails WHERE removed_at IS NULL ORDER BY email COLLATE "C"',
      )
    ).rows.map((r) => r.email);

  it('nasce vazia: ninguém entra (INV-011)', async () => {
    expect(await active()).toEqual([]);
  });

  it('só a API toca; nenhum outro papel lê; ninguém apaga', async () => {
    await add('dono@gmail.com');
    for (const role of ['agents_rw', 'executor_rw', 'scheduler_rw', 'updater_rw'] as const) {
      await expectDenied(db.pool(role).query('SELECT 1 FROM access_allowed_emails'));
    }
    await expectDenied(api().query('DELETE FROM access_allowed_emails'));
    await expectDenied(api().query(`UPDATE access_allowed_emails SET email = 'x@y.com'`));
  });

  it('e-mail em minúsculas e no formato; remover é marcar e dá para readicionar', async () => {
    expect((await dbError(add('Dono@Gmail.com'))).sqlstate).toBe('23514');
    expect((await dbError(add('sem-arroba'))).sqlstate).toBe('23514');
    await api().query(
      `UPDATE access_allowed_emails SET removed_at = now() WHERE email = 'dono@gmail.com'`,
    );
    expect(await active()).toEqual([]);
    await api().query(
      `UPDATE access_allowed_emails SET removed_at = NULL WHERE email = 'dono@gmail.com'`,
    );
    expect(await active()).toEqual(['dono@gmail.com']);
  });

  it('no máximo 5 ativos (o portão é para uma pessoa); os removidos não contam', async () => {
    for (const n of [2, 3, 4, 5]) await add(`dono${n}@gmail.com`);
    expect(await active()).toHaveLength(5);
    const over = await dbError(add('sexto@gmail.com'));
    expect(over.sqlstate).toBe('23514');
    expect(over.message).toContain('ACCESS_ALLOWLIST_FULL');
    await api().query(
      `UPDATE access_allowed_emails SET removed_at = now() WHERE email = 'dono5@gmail.com'`,
    );
    await add('sexto@gmail.com');
    // Reativar um removido com a lista cheia também é recusado.
    const again = await dbError(
      api().query(
        `UPDATE access_allowed_emails SET removed_at = NULL WHERE email = 'dono5@gmail.com'`,
      ),
    );
    expect(again.sqlstate).toBe('23514');
  });
});

describe('eventos do portão no Ledger', () => {
  it('a API grava os três tipos como `operator` ou `system`; o assunto é `access_gate`', async () => {
    const base = { subjectType: 'access_gate', subjectId: 'google' };
    await appendEvent(
      api(),
      newEvent({
        ...base,
        type: 'access.gate.allowed',
        actor: 'operator',
        payload: {
          emailMasked: 'd***@gmail.com',
          emailHash: '0123456789abcdef',
          sessionMinutes: 480,
        },
      }),
    );
    await appendEvent(
      api(),
      newEvent({
        ...base,
        type: 'access.gate.denied',
        actor: 'system',
        payload: { reason: 'email_not_allowed', emailMasked: null, emailHash: null },
      }),
    );
    await appendEvent(
      api(),
      newEvent({
        ...base,
        type: 'access.allowlist_changed',
        actor: 'operator',
        payload: { count: 1, added: 1, removed: 0, emailsMasked: ['d***@gmail.com'] },
      }),
    );
    const { rows } = await api().query<{ n: number }>(
      `SELECT count(*)::int AS n FROM events WHERE type LIKE 'access.%'`,
    );
    expect(rows[0]?.n).toBe(3);
    // Um agente não assina como o dono nem como o sistema do portão.
    const forged = await dbError(
      appendEvent(
        db.pool('agents_rw'),
        newEvent({
          ...base,
          type: 'access.gate.allowed',
          actor: 'operator',
          payload: {
            emailMasked: 'd***@gmail.com',
            emailHash: '0123456789abcdef',
            sessionMinutes: 480,
          },
        }),
      ),
    );
    expect(forged.sqlstate).not.toBe('00000');
  });
});
