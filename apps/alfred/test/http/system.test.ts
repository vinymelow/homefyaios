/**
 * Ajustes → Atualizar e Saúde pela API (M11; ADR-051; T-1114), com Postgres de verdade:
 *   - GET /api/system: versão no ar e publicada, saúde e avisos, só com sessão;
 *   - POST /api/system/updates: passkey recente; só a versão publicada que o updater viu; o updater precisa estar no ar (INV-011);
 *     grava o pedido e `system.update_requested` (operator); um por vez.
 */
import { SystemStatus, SystemUpdateAccepted } from '@homefy/contracts/system';
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, TEST_ORIGIN, type TestApp } from './app';

let t: TestApp;
let cookie: string;
beforeAll(async () => {
  t = await createTestApp();
  const phone = new SoftwareAuthenticator({ rpId: t.config.webauthn.rpId, origin: TEST_ORIGIN });
  ({ cookie } = await registerFirstPasskey(t, phone));
});
afterAll(async () => {
  await t.close();
});

async function sample(
  over: Partial<{ current: string; available: string | null; cpu: number; at: string }> = {},
) {
  await t.db.pool('updater_rw').query(
    `INSERT INTO system_health_samples (id, sampled_at, current_version, available_version, cpu_pct, mem_used_bytes, mem_total_bytes,
       disk_used_bytes, disk_total_bytes, processes, last_backup_ref, last_backup_at, last_backup_bytes)
     VALUES ($1, COALESCE($2::timestamptz, now()), $3, $4, $5, 3000000000, 8000000000, 20000000000, 100000000000,
       '[{"name":"alfred-api","state":"healthy"},{"name":"jarvis","state":"healthy"}]', '20261029T030000Z-diaria.dump', now(), 1234)`,
    [
      uuidv7(),
      over.at ?? null,
      over.current ?? '2026.10.28.1',
      over.available === undefined ? '2026.10.29.2' : over.available,
      over.cpu ?? 12.5,
    ],
  );
}

describe('GET /api/system', () => {
  it('pede sessão', async () => {
    expect((await get(t, '/api/system')).statusCode).toBe(401);
  });

  it('sem leitura do updater: tudo nulo e o botão desligado', async () => {
    const res = await get(t, '/api/system', cookie);
    expect(res.statusCode).toBe(200);
    expect(SystemStatus.parse(res.json())).toMatchObject({
      current: null,
      updaterOnline: false,
      updateAvailable: false,
      health: null,
      thresholds: { cpuPct: 80, diskPct: 80, minutes: 60 },
    });
  });

  it('ADR-053: cada processo diz as integrações dele (só o próprio papel grava as suas linhas)', async () => {
    const report = (role: 'scheduler_rw' | 'executor_rw', rows: unknown[], reloads: number) =>
      t.db
        .pool(role)
        .query('SELECT report_process_integrations($1, $2, $3)', [
          new Date('2026-10-29T10:00:00Z'),
          reloads,
          JSON.stringify(rows),
        ]);
    await report(
      'executor_rw',
      [
        {
          integration: 'shopify',
          state: 'off',
          simulated: false,
          missing: ['shopify.token_write'],
          detail: 'Falta conectar em Conexões.',
        },
        { integration: 'whatsapp', state: 'on', simulated: false, missing: [] },
      ],
      2,
    );
    await report(
      'scheduler_rw',
      [{ integration: 'shopify', state: 'on', simulated: true, missing: [] }],
      0,
    );
    const body = SystemStatus.parse((await get(t, '/api/system', cookie)).json());
    expect(body.integrations.map((p) => p.process)).toEqual([
      'alfred-scheduler',
      'alfred-executor',
    ]);
    expect(body.integrations[1]).toMatchObject({
      process: 'alfred-executor',
      startedAt: '2026-10-29T10:00:00.000Z',
      reloads: 2,
      integrations: [
        { integration: 'shopify', state: 'off', missing: ['shopify.token_write'] },
        { integration: 'whatsapp', state: 'on' },
      ],
    });
    // O /readyz diz o mesmo, em texto, sem tirar a API do ar por isso.
    const ready = await t.app.inject({ method: 'GET', url: '/readyz' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().integrations['alfred-executor']).toEqual({
      shopify: 'não conectado (falta shopify.token_write)',
      whatsapp: 'conectado',
    });
  });

  it('com leitura: versão, publicada, saúde e último backup', async () => {
    await sample();
    const body = SystemStatus.parse((await get(t, '/api/system', cookie)).json());
    expect(body).toMatchObject({
      current: '2026.10.28.1',
      available: '2026.10.29.2',
      updateAvailable: true,
      updaterOnline: true,
      health: {
        cpuPct: 12.5,
        diskUsedBytes: 20000000000,
        lastBackup: { ref: '20261029T030000Z-diaria.dump', bytes: 1234 },
      },
    });
    expect(body.health?.processes).toEqual([
      { name: 'alfred-api', state: 'healthy' },
      { name: 'jarvis', state: 'healthy' },
    ]);
  });
});

describe('POST /api/system/updates', () => {
  it('versão que não é a publicada: 409, nada gravado', async () => {
    const res = await apiPost(
      t,
      '/api/system/updates',
      { targetVersion: '2026.10.30.1' },
      { cookie },
    );
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'system.version_not_available' });
    expect((await t.db.admin.query('SELECT 1 FROM system_update_requests')).rowCount).toBe(0);
  });

  it('corpo inválido: 400', async () => {
    const res = await apiPost(t, '/api/system/updates', { targetVersion: 'latest' }, { cookie });
    expect(res.statusCode).toBe(400);
  });

  it('pede passkey recente', async () => {
    await t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
    const res = await apiPost(
      t,
      '/api/system/updates',
      { targetVersion: '2026.10.29.2' },
      { cookie },
    );
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'auth.recent_passkey_required' });
    await t.db.admin.query(`UPDATE sessions SET last_strong_at = now()`);
  });

  it('grava o pedido e a ordem no Ledger; o segundo espera o primeiro', async () => {
    const res = await apiPost(
      t,
      '/api/system/updates',
      { targetVersion: '2026.10.29.2' },
      { cookie },
    );
    expect(res.statusCode).toBe(202);
    const { update } = SystemUpdateAccepted.parse(res.json());
    expect(update).toMatchObject({
      fromVersion: '2026.10.28.1',
      targetVersion: '2026.10.29.2',
      status: 'queued',
    });
    const ev = await t.db.admin.query<{ actor: string; payload: unknown }>(
      `SELECT actor, payload FROM events WHERE type = 'system.update_requested'`,
    );
    expect(ev.rows).toEqual([
      {
        actor: 'operator',
        payload: {
          updateId: update.id,
          fromVersion: '2026.10.28.1',
          targetVersion: '2026.10.29.2',
        },
      },
    ]);
    const again = await apiPost(
      t,
      '/api/system/updates',
      { targetVersion: '2026.10.29.2' },
      { cookie },
    );
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'system.update_in_progress' });
    const status = SystemStatus.parse((await get(t, '/api/system', cookie)).json());
    expect(status.update).toMatchObject({ id: update.id, status: 'queued' });
  });

  it('updater fora do ar (sem leitura recente): 409 (INV-011)', async () => {
    await t.db
      .pool('updater_rw')
      .query(
        `UPDATE system_update_requests SET status = 'expired', message = 'teste', finished_at = now() WHERE status = 'queued'`,
      );
    const stale = await createTestApp({
      config: { system: { ...t.config.system, updaterStaleSeconds: 30 } },
      db: t.db,
    });
    try {
      await t.db.admin.query(
        `ALTER TABLE system_health_samples DISABLE TRIGGER system_health_samples_append_only`,
      );
      await t.db.admin.query(
        `UPDATE system_health_samples SET sampled_at = now() - interval '10 minutes'`,
      );
      await t.db.admin.query(
        `ALTER TABLE system_health_samples ENABLE TRIGGER system_health_samples_append_only`,
      );
      const res = await apiPost(
        stale,
        '/api/system/updates',
        { targetVersion: '2026.10.29.2' },
        { cookie },
      );
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ code: 'system.updater_offline' });
    } finally {
      await stale.close();
    }
  });
});
