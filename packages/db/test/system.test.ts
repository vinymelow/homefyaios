/**
 * O que o banco impõe para a operação pela interface (M11; migrações 0033, 0034 e 0035; ADR-051, ADR-052; T-1114 a T-1116):
 *   - o `updater_rw` só anda com o pedido de atualização e grava a saúde; não lê o Ledger, o cofre nem a loja; assina só como `system`;
 *   - a API grava só o PEDIDO do dono (id, versões), nunca o estado; um pedido aberto por vez; terminado não muda; ninguém apaga;
 *   - a ordem do dono é conferida no Ledger por função (só `operator`, a mesma versão);
 *   - a API lê do cofre só as linhas dela (a lista fechada da ADR-053: Ultravox, conferência dos webhooks, leitura do R2), e o banco recusa a
 *     API como leitora de qualquer outro campo ou de credencial de escrita;
 *   - cada processo grava só o estado das integrações DELE (0036, ADR-053); a API só lê;
 *   - `bootstrap_codes.kind` diz se é código ou convite.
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
const updater = () => db.pool('updater_rw');

async function order(target = '2026.10.29.57'): Promise<string> {
  const id = uuidv7();
  await api().query(
    'INSERT INTO system_update_requests (id, from_version, target_version) VALUES ($1, $2, $3)',
    [id, '2026.10.28.41', target],
  );
  return id;
}

const finish = (id: string, status = 'updated') =>
  updater().query(
    `UPDATE system_update_requests SET status = $2, phase = NULL, started_at = now(), finished_at = now(),
            backup_ref = 'b.dump', message = 'pronto' WHERE id = $1`,
    [id, status],
  );

describe('pedido de atualização', () => {
  it('a API grava só o pedido; o updater anda com o estado e não cria pedido', async () => {
    const id = await order();
    await expectDenied(
      api().query(`UPDATE system_update_requests SET status = 'running' WHERE id = $1`, [id]),
    );
    await expectDenied(
      api().query(
        `INSERT INTO system_update_requests (id, from_version, target_version, status) VALUES ($1, 'a', '2026.10.29.1', 'updated')`,
        [uuidv7()],
      ),
    );
    await expectDenied(
      updater().query(
        `INSERT INTO system_update_requests (id, from_version, target_version) VALUES ($1, 'a', '2026.10.29.1')`,
        [uuidv7()],
      ),
    );
    await expectDenied(
      updater().query(
        `UPDATE system_update_requests SET target_version = '2026.10.29.99' WHERE id = $1`,
        [id],
      ),
    );
    for (const role of ['agents_rw', 'executor_rw', 'scheduler_rw'] as const) {
      await expectDenied(db.pool(role).query('SELECT 1 FROM system_update_requests'));
      await expectDenied(db.pool(role).query('SELECT 1 FROM system_health_samples'));
    }
    await updater().query(
      `UPDATE system_update_requests SET status = 'running', phase = 'backup', started_at = now() WHERE id = $1`,
      [id],
    );
    await finish(id);
  });

  it('só uma versão do CI pode ser pedida', async () => {
    for (const bad of ['latest', '2026.10.29', 'abc;rm -rf /']) {
      const e = await dbError(
        api().query(
          'INSERT INTO system_update_requests (id, from_version, target_version) VALUES ($1, $2, $3)',
          [uuidv7(), 'local', bad],
        ),
      );
      expect(e.sqlstate).toBe('23514');
    }
  });

  it('um pedido aberto por vez; terminado não muda; não volta para a fila; ninguém apaga', async () => {
    const id = await order();
    const second = await dbError(order());
    expect(second.sqlstate).toBe('23505');
    await updater().query(
      `UPDATE system_update_requests SET status = 'running', phase = 'pull', started_at = now() WHERE id = $1`,
      [id],
    );
    const back = await dbError(
      updater().query(`UPDATE system_update_requests SET status = 'queued' WHERE id = $1`, [id]),
    );
    expect(back.message).toContain('SYSTEM_UPDATE_BACKWARDS');
    await updater().query(
      `UPDATE system_update_requests SET status = 'rolled_back', phase = 'health', finished_at = now(),
              message = 'voltou para a anterior' WHERE id = $1`,
      [id],
    );
    const again = await dbError(
      updater().query(`UPDATE system_update_requests SET message = 'outra' WHERE id = $1`, [id]),
    );
    expect(again.message).toContain('SYSTEM_UPDATE_FINISHED');
    await expectDenied(api().query('DELETE FROM system_update_requests WHERE id = $1', [id]));
    const admin = await dbError(
      db.admin.query('DELETE FROM system_update_requests WHERE id = $1', [id]),
    );
    expect(admin.sqlstate).not.toBe('00000');
    // Depois de terminado, um pedido novo entra.
    await finish(await order('2026.10.29.58'));
  });

  it('terminar mal exige a frase; "atualizado" exige a cópia do banco', async () => {
    const id = await order('2026.10.29.60');
    await updater().query(
      `UPDATE system_update_requests SET status = 'running', phase = 'backup', started_at = now() WHERE id = $1`,
      [id],
    );
    const noBackup = await dbError(
      updater().query(
        `UPDATE system_update_requests SET status = 'updated', phase = NULL, finished_at = now() WHERE id = $1`,
        [id],
      ),
    );
    expect(noBackup.sqlstate).toBe('23514');
    const noMessage = await dbError(
      updater().query(
        `UPDATE system_update_requests SET status = 'failed', finished_at = now() WHERE id = $1`,
        [id],
      ),
    );
    expect(noMessage.sqlstate).toBe('23514');
    await finish(id);
  });

  it('a ordem do dono é conferida no Ledger: só operator, a mesma versão', async () => {
    const id = await order('2026.10.29.61');
    const recorded = async (version: string) =>
      (
        await updater().query<{ ok: boolean }>(
          'SELECT system_update_order_recorded($1, $2) AS ok',
          [id, version],
        )
      ).rows[0]?.ok;
    expect(await recorded('2026.10.29.61')).toBe(false);
    await appendEvent(
      api(),
      newEvent({
        type: 'system.update_requested',
        subjectType: 'system_update',
        subjectId: id,
        actor: 'operator',
        payload: { updateId: id, fromVersion: '2026.10.28.41', targetVersion: '2026.10.29.61' },
      }),
    );
    expect(await recorded('2026.10.29.61')).toBe(true);
    expect(await recorded('2026.10.29.62')).toBe(false);
    // O updater não lê o Ledger, o cofre nem a loja.
    await expectDenied(updater().query('SELECT 1 FROM events'));
    await expectDenied(updater().query('SELECT 1 FROM credential_versions'));
    await expectDenied(updater().query('SELECT 1 FROM products'));
    await finish(id);
  });

  it('o updater assina só como system', async () => {
    await appendEvent(updater(), newEvent({ actor: 'system' }));
    for (const actor of ['operator', 'executor:X1', 'agent:A1']) {
      const e = await dbError(appendEvent(updater(), newEvent({ actor })));
      expect(e.sqlstate).not.toBe('00000');
    }
  });
});

describe('saúde da VPS', () => {
  it('o updater grava; a API lê; ninguém altera', async () => {
    const id = uuidv7();
    await updater().query(
      `INSERT INTO system_health_samples (id, current_version, cpu_pct, mem_used_bytes, mem_total_bytes, disk_used_bytes, disk_total_bytes, processes)
       VALUES ($1, 'local', 12.5, 1, 8, 2, 100, '[{"name":"alfred-api","state":"healthy"}]')`,
      [id],
    );
    const { rows } = await api().query<{ cpu_pct: string }>(
      'SELECT cpu_pct FROM system_health_samples WHERE id = $1',
      [id],
    );
    expect(Number(rows[0]?.cpu_pct)).toBe(12.5);
    await expectDenied(
      api().query(
        `INSERT INTO system_health_samples (id, current_version, cpu_pct, mem_used_bytes, mem_total_bytes, disk_used_bytes, disk_total_bytes, processes)
         VALUES ($1, 'local', 1, 1, 8, 2, 100, '[]')`,
        [uuidv7()],
      ),
    );
    const update = await dbError(
      updater().query('UPDATE system_health_samples SET cpu_pct = 1 WHERE id = $1', [id]),
    );
    expect(update.sqlstate).not.toBe('00000');
    const over = await dbError(
      updater().query(
        `INSERT INTO system_health_samples (id, current_version, cpu_pct, mem_used_bytes, mem_total_bytes, disk_used_bytes, disk_total_bytes, processes)
         VALUES ($1, 'local', 101, 1, 8, 2, 100, '[]')`,
        [uuidv7()],
      ),
    );
    expect(over.sqlstate).toBe('23514');
  });
});

describe('cofre: a API lê só a lista fechada (ADR-052, ADR-053)', () => {
  const insert = (reader: string, service: string, field: string, isWrite = false) =>
    api().query(
      `INSERT INTO credential_versions (id, service, field, reader, is_write, version, key_id, ephemeral_pub, nonce, ciphertext, last4, created_by)
       VALUES ($1, $2, $3, $4, $5, 1, '0123456789abcdef', $6, $7, $8, 'abcd', 'operator')`,
      [
        uuidv7(),
        service,
        field,
        reader,
        isWrite,
        Buffer.alloc(32, 1),
        Buffer.alloc(12, 2),
        Buffer.alloc(40, 3),
      ],
    );

  it('o banco recusa a API como leitora de outro campo ou de credencial de escrita', async () => {
    expect((await dbError(insert('api', 'shopify', 'token_read'))).sqlstate).toBe('23514');
    expect((await dbError(insert('api', 'shopify', 'token_write', true))).sqlstate).toBe('23514');
    expect((await dbError(insert('api', 'r2', 'access_key', true))).sqlstate).toBe('23514');
    expect((await dbError(insert('api', 'ultravox', 'api_key', true))).sqlstate).toBe('23514');
    expect((await dbError(insert('api', 'r2', 'access_key_read', true))).sqlstate).toBe('23514');
    expect((await dbError(insert('api', 'google_login', 'client_secret', true))).sqlstate).toBe(
      '23514',
    );
    expect((await dbError(insert('api', 'google_login', 'refresh_token'))).sqlstate).toBe('23514');
    await insert('api', 'ultravox', 'api_key');
    // ADR-053: o que a API usa para conferir o que chega e para ler o vídeo.
    for (const [service, field] of [
      ['shopify', 'shop_domain'],
      ['shopify', 'client_secret'],
      ['evolution', 'owner_number'],
      ['r2', 'endpoint'],
      ['r2', 'bucket'],
      ['r2', 'access_key_read'],
      ['r2', 'secret_key_read'],
      // ADR-056 (0040): o login Google do domínio do Jarvis.
      ['google_login', 'client_id'],
      ['google_login', 'client_secret'],
    ] as const) {
      await insert('api', service, field);
    }
  });

  it('a API não lê o texto cifrado da tabela, só as linhas dela pela função', async () => {
    await insert('scheduler', 'meta', 'token_read');
    await expectDenied(api().query('SELECT ciphertext FROM credential_versions'));
    const { rows } = await api().query<{ service: string; field: string }>(
      'SELECT service, field FROM vault_sealed_for_api()',
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(`${row.service}.${row.field}`).not.toBe('meta.token_read');
    for (const role of ['agents_rw', 'executor_rw', 'scheduler_rw', 'updater_rw'] as const) {
      await expectDenied(db.pool(role).query('SELECT * FROM vault_sealed_for_api()'));
    }
  });
});

describe('estado das integrações (ADR-053)', () => {
  const report = (
    role: 'api_rw' | 'scheduler_rw' | 'agents_rw' | 'executor_rw' | 'updater_rw',
    rows: unknown[],
    reloads = 0,
  ) =>
    db
      .pool(role)
      .query('SELECT report_process_integrations($1, $2, $3)', [
        new Date('2026-10-29T10:00:00Z'),
        reloads,
        JSON.stringify(rows),
      ]);

  it('cada processo grava só as linhas dele, o processo vem do papel da conexão', async () => {
    await report('executor_rw', [
      {
        integration: 'shopify',
        state: 'off',
        simulated: false,
        missing: ['shopify.token_write'],
        detail: 'Falta o token.',
      },
      { integration: 'evolution', state: 'on', simulated: true, missing: [] },
    ]);
    await report('scheduler_rw', [
      { integration: 'shopify', state: 'on', simulated: false, missing: [] },
    ]);
    const { rows } = await api().query<{
      process: string;
      integration: string;
      state: string;
      missing: string[];
    }>(
      'SELECT process, integration, state, missing FROM process_integrations ORDER BY process, integration',
    );
    expect(rows).toEqual([
      { process: 'alfred-executor', integration: 'evolution', state: 'on', missing: [] },
      {
        process: 'alfred-executor',
        integration: 'shopify',
        state: 'off',
        missing: ['shopify.token_write'],
      },
      { process: 'alfred-scheduler', integration: 'shopify', state: 'on', missing: [] },
    ]);
    // A recarga troca o estado e tira o que o processo não relata mais; as linhas do outro processo ficam.
    await report(
      'executor_rw',
      [{ integration: 'shopify', state: 'on', simulated: false, missing: [] }],
      1,
    );
    const after = await api().query<{
      process: string;
      integration: string;
      state: string;
      reloads: number;
    }>(
      'SELECT process, integration, state, reloads FROM process_integrations ORDER BY process, integration',
    );
    expect(after.rows).toEqual([
      { process: 'alfred-executor', integration: 'shopify', state: 'on', reloads: 1 },
      { process: 'alfred-scheduler', integration: 'shopify', state: 'on', reloads: 0 },
    ]);
  });

  it('ninguém escreve direto na tabela; o updater nem relata; o formato é conferido', async () => {
    for (const role of [
      'api_rw',
      'scheduler_rw',
      'agents_rw',
      'executor_rw',
      'updater_rw',
    ] as const) {
      await expectDenied(
        db
          .pool(role)
          .query(
            `INSERT INTO process_integrations (process, integration, state, simulated, started_at) VALUES ('alfred-api', 'x_y', 'on', false, now())`,
          ),
      );
    }
    await expectDenied(api().query('DELETE FROM process_integrations'));
    expect((await dbError(report('updater_rw', []))).sqlstate).toBe('42501');
    expect(
      (
        await dbError(
          report('agents_rw', [{ integration: 'anthropic', state: 'talvez', simulated: false }]),
        )
      ).sqlstate,
    ).toBe('23514');
    expect(
      (
        await dbError(
          report('agents_rw', [
            { integration: 'anthropic', state: 'off', simulated: false, missing: ['ANTHROPIC'] },
          ]),
        )
      ).sqlstate,
    ).toBe('23514');
  });
});

describe('convite de primeiro acesso', () => {
  it('bootstrap_codes diz se é código ou convite', async () => {
    await api().query(
      `INSERT INTO bootstrap_codes (id, code_hash, expires_at, kind) VALUES ($1, '\\x00', now() + interval '1 hour', 'invite')`,
      [uuidv7()],
    );
    const e = await dbError(
      api().query(
        `INSERT INTO bootstrap_codes (id, code_hash, expires_at, kind) VALUES ($1, '\\x00', now() + interval '1 hour', 'magic')`,
        [uuidv7()],
      ),
    );
    expect(e.sqlstate).toBe('23514');
  });
});
