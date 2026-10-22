/**
 * O que o banco impõe para o cofre de credenciais (M7; migração 0026; ADR-045; T-702):
 *   INV-001  credencial de ESCRITA só é endereçada ao executor; cada processo lê só as linhas endereçadas a ele (RLS);
 *            a API não lê o texto cifrado (privilégio por coluna);
 *   INV-009  versões, revogações e testes são só-acréscimo: ninguém altera nem apaga;
 *   INV-008  o que a API lê (estado) não traz o segredo, só a máscara dos 4 últimos caracteres.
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
const agents = () => db.pool('agents_rw');
const scheduler = () => db.pool('scheduler_rw');

interface Version {
  service: string;
  field: string;
  reader: 'executor' | 'agents' | 'scheduler';
  isWrite: boolean;
  version: number;
}

async function putVersion(v: Version): Promise<string> {
  const id = uuidv7();
  await api().query(
    `INSERT INTO credential_versions
       (id, service, field, reader, is_write, version, key_id, ephemeral_pub, nonce, ciphertext, last4, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, '0123456789abcdef', $7, $8, $9, 'a1b2', 'operator')`,
    [
      id,
      v.service,
      v.field,
      v.reader,
      v.isWrite,
      v.version,
      Buffer.alloc(32, 1),
      Buffer.alloc(12, 2),
      Buffer.alloc(40, 3),
    ],
  );
  return id;
}

describe('quem lê o quê', () => {
  it('a API grava a versão e lê só o estado: o texto cifrado é negado por coluna', async () => {
    await putVersion({
      service: 'shopify',
      field: 'token_write',
      reader: 'executor',
      isWrite: true,
      version: 1,
    });
    const state = await api().query(
      'SELECT service, field, reader, version, last4 FROM credential_versions WHERE service = $1',
      ['shopify'],
    );
    expect(state.rows.length).toBeGreaterThan(0);
    for (const column of ['ciphertext', 'nonce', 'ephemeral_pub']) {
      await expectDenied(api().query(`SELECT ${column} FROM credential_versions`));
    }
    await expectDenied(api().query('SELECT * FROM credential_versions'));
  });

  it('cada processo lê o texto cifrado só das linhas endereçadas a ele (RLS)', async () => {
    await putVersion({
      service: 'rls',
      field: 'campo_exec',
      reader: 'executor',
      isWrite: true,
      version: 1,
    });
    await putVersion({
      service: 'rls',
      field: 'campo_ag',
      reader: 'agents',
      isWrite: false,
      version: 1,
    });
    await putVersion({
      service: 'rls',
      field: 'campo_sch',
      reader: 'scheduler',
      isWrite: false,
      version: 1,
    });

    const fields = async (pool: () => ReturnType<typeof api>) =>
      (
        await pool().query<{ field: string }>(
          "SELECT field, ciphertext FROM credential_versions WHERE service = 'rls' ORDER BY field",
        )
      ).rows.map((r) => r.field);

    expect(await fields(executor)).toEqual(['campo_exec']);
    expect(await fields(agents)).toEqual(['campo_ag']);
    expect(await fields(scheduler)).toEqual(['campo_sch']);
  });

  it('o processo que não é dono não escreve versão nenhuma', async () => {
    for (const pool of [executor, agents, scheduler]) {
      await expectDenied(
        pool().query(
          `INSERT INTO credential_versions
             (id, service, field, reader, is_write, version, key_id, ephemeral_pub, nonce, ciphertext, last4, created_by)
           VALUES ($1, 'serv', 'campo', 'executor', true, 1, '0123456789abcdef', $2, $3, $4, 'abcd', 'operator')`,
          [uuidv7(), Buffer.alloc(32), Buffer.alloc(12), Buffer.alloc(40)],
        ),
      );
    }
  });
});

describe('INV-001: credencial de escrita só para o executor', () => {
  it.each(['agents', 'scheduler'] as const)(
    'recusa credencial de escrita endereçada a %s',
    async (reader) => {
      const error = await dbError(
        putVersion({
          service: 'escr',
          field: `escrita_${reader}`,
          reader,
          isWrite: true,
          version: 1,
        }),
      );
      expect(error?.message).toMatch(/credential_write_only_executor/);
    },
  );

  it('aceita credencial de leitura para o agendador e para os agentes', async () => {
    await putVersion({
      service: 'leit',
      field: 'leitura_ag',
      reader: 'agents',
      isWrite: false,
      version: 1,
    });
    await putVersion({
      service: 'leit',
      field: 'leitura_sch',
      reader: 'scheduler',
      isWrite: false,
      version: 1,
    });
  });

  it('a mesma versão do mesmo campo e destinatário não entra duas vezes', async () => {
    await putVersion({
      service: 'dup',
      field: 'campo',
      reader: 'executor',
      isWrite: false,
      version: 1,
    });
    await expect(
      putVersion({
        service: 'dup',
        field: 'campo',
        reader: 'executor',
        isWrite: false,
        version: 1,
      }),
    ).rejects.toThrow();
    await putVersion({
      service: 'dup',
      field: 'campo',
      reader: 'executor',
      isWrite: false,
      version: 2,
    });
  });
});

describe('INV-009: só-acréscimo', () => {
  it('ninguém altera nem apaga uma versão, uma revogação ou um teste', async () => {
    const id = await putVersion({
      service: 'ao',
      field: 'campo',
      reader: 'executor',
      isWrite: false,
      version: 1,
    });
    // O papel da API nem tem UPDATE/DELETE; o migrador (dono) é barrado pelo gatilho.
    await expectDenied(
      api().query('UPDATE credential_versions SET last4 = $2 WHERE id = $1', [id, 'zzzz']),
    );
    await expectDenied(api().query('DELETE FROM credential_versions WHERE id = $1', [id]));
    await expect(
      db.admin.query('UPDATE credential_versions SET last4 = $2 WHERE id = $1', [id, 'zzzz']),
    ).rejects.toThrow();
    await expect(
      db.admin.query('DELETE FROM credential_versions WHERE id = $1', [id]),
    ).rejects.toThrow();
    await expect(db.admin.query('TRUNCATE credential_versions')).rejects.toThrow();

    const rev = uuidv7();
    await api().query(
      "INSERT INTO credential_revocations (id, service, field, revoked_by) VALUES ($1, 'ao', 'campo', 'operator')",
      [rev],
    );
    await expectDenied(
      api().query("UPDATE credential_revocations SET field = 'outro' WHERE id = $1", [rev]),
    );
    await expect(
      db.admin.query('DELETE FROM credential_revocations WHERE id = $1', [rev]),
    ).rejects.toThrow();

    const test = uuidv7();
    await executor().query(
      "INSERT INTO credential_tests (id, service, field, version, ok, message) VALUES ($1, 'ao', 'campo', 1, true, 'A conta respondeu.')",
      [test],
    );
    await expectDenied(
      executor().query('UPDATE credential_tests SET ok = false WHERE id = $1', [test]),
    );
    await expect(
      db.admin.query('DELETE FROM credential_tests WHERE id = $1', [test]),
    ).rejects.toThrow();
  });

  it('a revogação e o teste são gravados pelos papéis certos (a API revoga; o dono da credencial testa)', async () => {
    await expectDenied(
      executor().query(
        "INSERT INTO credential_revocations (id, service, field, revoked_by) VALUES ($1, 'serv', 'campo', 'operator')",
        [uuidv7()],
      ),
    );
    await expectDenied(
      api().query(
        "INSERT INTO credential_tests (id, service, field, version, ok, message) VALUES ($1, 'serv', 'campo', 1, true, 'ok')",
        [uuidv7()],
      ),
    );
    for (const pool of [executor, agents, scheduler]) {
      await pool().query(
        "INSERT INTO credential_tests (id, service, field, version, ok, message) VALUES ($1, 'serv', 'campo', 1, true, 'A conta respondeu.')",
        [uuidv7()],
      );
    }
  });
});

describe('formato do que se guarda', () => {
  it('recusa chave pública, nonce e texto cifrado com tamanho errado, e o criador que não é o dono', async () => {
    const insert = (pub: number, nonce: number, cipher: number, by = 'operator') =>
      api().query(
        `INSERT INTO credential_versions
           (id, service, field, reader, is_write, version, key_id, ephemeral_pub, nonce, ciphertext, last4, created_by)
         VALUES ($1, 'fmt', 'campo', 'executor', false, 1, '0123456789abcdef', $2, $3, $4, 'abcd', $5)`,
        [uuidv7(), Buffer.alloc(pub), Buffer.alloc(nonce), Buffer.alloc(cipher), by],
      );
    await expect(insert(31, 12, 40)).rejects.toThrow();
    await expect(insert(32, 11, 40)).rejects.toThrow();
    await expect(insert(32, 12, 16)).rejects.toThrow();
    await expect(insert(32, 12, 40, 'agent:A1')).rejects.toThrow();
  });
});
