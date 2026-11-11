/**
 * O `alfred-updater` com Postgres de verdade e o Docker FALSO (M11; ADR-051 ponto 2; T-1114):
 *   - só atende a ordem do dono que está no Ledger, para a versão publicada que ele viu, dentro do prazo (INV-011);
 *   - cópia do banco → baixar → migrar → subir → saúde, cada etapa na linha do pedido; o fim no Ledger;
 *   - saúde que falha VOLTA sozinha para a versão anterior (`system.update_rolled_back`, `restored: true`);
 *   - a volta que também falha termina `failed` com a frase do update.sh;
 *   - a leitura de saúde grava CPU, memória, disco, processos, versões e a cópia do banco.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuidv7 } from '@homefy/core';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SYSTEM_OPS } from '../../src/config';
import { noopLogger } from '../../src/lib/logger';
import { FakeUpdaterOps } from '../../src/system/fake-ops';
import { requestChannelCheck, requestSystemUpdate, systemStatus } from '../../src/system/status';
import { Updater } from '../../src/system/updater';

const FROM = '2026.10.28.1';
const NEXT = '2026.10.29.2';

let db: TestDatabase;
let dir: string;
const control = (value: object) =>
  writeFileSync(join(dir, 'control.json'), JSON.stringify(value), 'utf8');

beforeAll(async () => {
  db = await createTestDatabase();
  dir = mkdtempSync(join(tmpdir(), 'updater-'));
});
afterAll(async () => {
  await db.close();
});

let ops: FakeUpdaterOps;
let updater: Updater;
beforeEach(async () => {
  // Cada caso parte de uma fila limpa: os pedidos anteriores terminaram (um aberto por vez).
  ops = new FakeUpdaterOps({ current: FROM, controlFile: join(dir, 'control.json'), stepMs: 0 });
  updater = new Updater({
    pool: db.pool('updater_rw'),
    ops,
    logger: noopLogger,
    settings: {
      requestTtlMinutes: 15,
      healthTimeoutSeconds: 5,
      channelCheckMinutes: 360,
      backupEveryHours: 0,
      diskPath: tmpdir(),
    },
  });
});

const api = () => db.pool('api_rw');
const row = async (id: string) =>
  (
    await db.admin.query<{
      status: string;
      phase: string | null;
      message: string | null;
      backup_ref: string | null;
    }>('SELECT status, phase, message, backup_ref FROM system_update_requests WHERE id = $1', [id])
  ).rows[0];
const eventsOf = async (id: string) =>
  (
    await db.admin.query<{ type: string; actor: string; payload: Record<string, unknown> }>(
      `SELECT type, actor, payload FROM events WHERE subject_type = 'system_update' AND subject_id = $1 ORDER BY seq`,
      [id],
    )
  ).rows;

async function order(target = NEXT): Promise<string> {
  await updater.sample(); // o updater diz a versão no ar e a publicada (a API só aceita a que ele viu)
  return (await requestSystemUpdate(api(), DEFAULT_SYSTEM_OPS, target)).id;
}

describe('atualizar', () => {
  it('a versão nova sobe com cópia do banco e fica no Ledger; a tela passa a mostrar a nova', async () => {
    control({ available: NEXT });
    const id = await order();
    expect(await updater.runOnce()).toBe(true);
    expect(await row(id)).toMatchObject({ status: 'updated', phase: null });
    expect((await row(id))?.backup_ref).toMatch(/^\d{8}T\d{6}Z-antes-de-2026\.10\.29\.2\.dump$/);
    const events = await eventsOf(id);
    expect(events.map((e) => [e.type, e.actor])).toEqual([
      ['system.update_requested', 'operator'],
      ['system.updated', 'system'],
    ]);
    expect(events[1]?.payload).toMatchObject({ fromVersion: FROM, toVersion: NEXT });
    expect(await ops.currentVersion()).toBe(NEXT);
    expect(ops.previous).toBe(FROM);

    await updater.sample();
    const status = await systemStatus(api(), DEFAULT_SYSTEM_OPS);
    expect(status).toMatchObject({ current: NEXT, available: NEXT, updateAvailable: false });
    expect(status.health?.lastBackup?.ref).toBe((await row(id))?.backup_ref);
  });

  it('saúde que falha: volta sozinho para a anterior (rolled_back, restored)', async () => {
    const bad = '2026.10.29.3';
    control({ available: bad, unhealthy: [bad] });
    const id = await order(bad);
    await updater.runOnce();
    const after = await row(id);
    expect(after).toMatchObject({ status: 'rolled_back', phase: 'rollback' });
    expect(after?.message).toContain(`segue na versão ${FROM}`);
    const rolled = (await eventsOf(id)).at(-1);
    expect(rolled).toMatchObject({
      type: 'system.update_rolled_back',
      actor: 'system',
      payload: { failedPhase: 'health', restored: true, fromVersion: FROM, targetVersion: bad },
    });
    expect(await ops.currentVersion()).toBe(FROM);
  });

  it('falha antes de mexer na pilha (baixar): nada para desfazer', async () => {
    const v = '2026.10.29.4';
    control({ available: v, failPhase: { [v]: 'pull' } });
    const id = await order(v);
    await updater.runOnce();
    expect(await row(id)).toMatchObject({ status: 'rolled_back', phase: 'pull' });
    expect((await eventsOf(id)).at(-1)?.payload).toMatchObject({
      failedPhase: 'pull',
      restored: true,
    });
  });

  it('a volta também falha: termina failed e manda usar o update.sh', async () => {
    const v = '2026.10.29.5';
    control({ available: v, failPhase: { [v]: 'migrate', [FROM]: 'up' } });
    const id = await order(v);
    await updater.runOnce();
    const after = await row(id);
    expect(after?.status).toBe('failed');
    expect(after?.message).toContain('update.sh');
    expect((await eventsOf(id)).at(-1)?.payload).toMatchObject({
      failedPhase: 'migrate',
      restored: false,
    });
  });
});

describe('o que o updater recusa (nada é feito)', () => {
  const insertWithoutOrder = async (target: string): Promise<string> => {
    const id = uuidv7();
    await api().query(
      'INSERT INTO system_update_requests (id, from_version, target_version) VALUES ($1, $2, $3)',
      [id, FROM, target],
    );
    return id;
  };

  it('pedido sem a ordem do dono no Ledger', async () => {
    control({ available: NEXT });
    await updater.sample();
    const id = await insertWithoutOrder(NEXT);
    await updater.runOnce();
    expect(await row(id)).toMatchObject({ status: 'expired' });
    expect((await row(id))?.message).toContain('ordem do dono');
    expect(await ops.currentVersion()).toBe(FROM);
  });

  it('pedido que venceu na fila (INV-011)', async () => {
    control({ available: NEXT });
    const id = await order();
    await db.admin.query(
      `ALTER TABLE system_update_requests DISABLE TRIGGER system_update_requests_guard`,
    );
    await db.admin.query(
      `UPDATE system_update_requests SET requested_at = now() - interval '1 hour' WHERE id = $1`,
      [id],
    );
    await db.admin.query(
      `ALTER TABLE system_update_requests ENABLE TRIGGER system_update_requests_guard`,
    );
    await updater.runOnce();
    expect(await row(id)).toMatchObject({ status: 'expired' });
    expect((await eventsOf(id)).at(-1)?.payload).toMatchObject({
      failedPhase: 'expired',
      restored: true,
      backupRef: null,
    });
  });

  it('versão que não é a publicada que ele viu', async () => {
    control({ available: NEXT });
    const id = await order();
    control({ available: '2026.10.30.9' }); // publicaram outra no meio: o pedido do dono era para a anterior
    await updater.runOnce();
    expect(await row(id)).toMatchObject({ status: 'expired' });
    expect((await row(id))?.message).toContain('não é a publicada');
  });
});

describe('saúde da VPS', () => {
  it('grava CPU, memória, disco, processos e as versões', async () => {
    control({ available: NEXT });
    await updater.sample();
    const status = await systemStatus(api(), DEFAULT_SYSTEM_OPS);
    expect(status.updaterOnline).toBe(true);
    expect(status.health?.cpuPct).toBeGreaterThanOrEqual(0);
    expect(status.health?.memTotalBytes).toBeGreaterThan(0);
    expect(status.health?.diskTotalBytes).toBeGreaterThan(0);
    expect(status.health?.processes.map((p) => p.name)).toContain('alfred-api');
  });

  it('a cópia diária do banco sai quando a última passou do prazo', async () => {
    const daily = new Updater({
      pool: db.pool('updater_rw'),
      ops,
      logger: noopLogger,
      settings: {
        requestTtlMinutes: 15,
        healthTimeoutSeconds: 5,
        channelCheckMinutes: 360,
        backupEveryHours: 24,
        diskPath: tmpdir(),
      },
    });
    await daily.sample();
    const first = await ops.lastBackup();
    expect(first?.ref).toMatch(/-diaria\.dump$/);
    await daily.sample();
    expect((await ops.lastBackup())?.ref).toBe(first?.ref); // dentro do prazo, não repete
  });
});

// "Verificar agora" (G-203): o painel dizia "versão mais nova" por horas depois de uma publicação (o canal só era relido de tempos em tempos).
describe('verificar agora', () => {
  it('sem pedido o updater não relê o canal; com o pedido do dono, relê na hora e a tela passa a ver a versão', async () => {
    control({ available: FROM });
    await updater.sample(); // a primeira leitura guarda a versão vista
    control({ available: NEXT }); // saiu uma publicação
    await updater.sample();
    expect((await systemStatus(api(), DEFAULT_SYSTEM_OPS)).available).toBe(FROM); // ainda a antiga: o prazo não venceu
    expect(await updater.checkRequested()).toBe(false);

    const asked = await requestChannelCheck(api());
    expect(asked.doneAt).toBeNull();
    // O segundo toque no botão não abre outro pedido.
    expect((await requestChannelCheck(api())).requestedAt).toBe(asked.requestedAt);

    expect(await updater.checkRequested()).toBe(true);
    const status = await systemStatus(api(), DEFAULT_SYSTEM_OPS);
    expect(status.available).toBe(NEXT);
    expect(status.updateAvailable).toBe(true);
    expect(status.channelCheck).toMatchObject({ ok: true });
    expect(status.channelCheck?.doneAt).not.toBeNull();
    expect(await updater.checkRequested()).toBe(false); // atendido: não repete
  });

  it('canal fora do ar: a conferência termina dizendo que não conseguiu, e a última versão conhecida FICA', async () => {
    control({ available: NEXT });
    await updater.sample();
    control({ available: null }); // o canal não respondeu
    await requestChannelCheck(api());
    expect(await updater.checkRequested()).toBe(true);
    const status = await systemStatus(api(), DEFAULT_SYSTEM_OPS);
    expect(status.channelCheck).toMatchObject({ ok: false });
    expect(status.available).toBe(NEXT); // antes virava "sem versão nova" pelo prazo inteiro
  });

  it('sem nenhuma leitura boa ainda, a leitura de saúde seguinte tenta de novo (a tela não fica sem versão depois do boot)', async () => {
    control({ available: null }); // o canal ainda não respondeu
    await updater.sample();
    expect((await systemStatus(api(), DEFAULT_SYSTEM_OPS)).available).toBeNull();
    control({ available: NEXT });
    await updater.sample(); // sem pedido do dono e sem esperar os 5 min
    expect((await systemStatus(api(), DEFAULT_SYSTEM_OPS)).available).toBe(NEXT);
  });

  it('a API grava só o pedido: não consegue marcar a conferência como feita', async () => {
    await requestChannelCheck(api());
    await expect(api().query(`UPDATE system_channel_checks SET done_at = now()`)).rejects.toThrow(
      /permission denied/,
    );
  });
});
