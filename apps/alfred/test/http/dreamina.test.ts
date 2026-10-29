/**
 * A Dreamina na tela Conexões, da rota ao executor (M11, T-1111; ADR-050 ponto 3; IMPLEMENTATION.md §8.8 e §11.2), com Postgres de verdade, o
 * pg-boss de verdade e a CLI FALSA no worker do executor:
 *
 *   INV-001  a API grava o pedido e enfileira; quem fala com a CLI (a sessão) é o worker do executor, como `executor_rw`;
 *   INV-008  o link e o código aparecem só enquanto o login espera; nenhum evento leva código, token ou conta;
 *   INV-015  conectar, trocar de conta e desconectar pedem a passkey recente; testar não;
 *   INV-011  um pedido que o executor não pegou a tempo, ou um código vencido, aparece vencido; um login por vez;
 *   INV-009  conectar, testar e sair vão ao Ledger (`credential.connected|tested|revoked`, assunto `credential:dreamina`).
 *   Conectar não gera nada: nenhum comando de geração passa pela CLI.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DreaminaAccepted, DreaminaRequestView, DreaminaState } from '@homefy/contracts/dreamina';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  fakeDreamina,
  fakeTransport,
  readFakeJournal,
} from '../../src/connectors/video/dreamina/fake/cli';
import { DreaminaCli } from '../../src/connectors/video/dreamina/writer-cli';
import { DreaminaSession } from '../../src/connectors/video/dreamina/writer-session';
import {
  DREAMINA_QUEUE,
  DREAMINA_QUEUE_SPECS,
  DreaminaJob,
} from '../../src/credentials/dreamina-queue';
import { DreaminaSessionWorker } from '../../src/executors/dreamina-session';
import { PgBossQueue } from '../../src/lib/queue';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

let db: TestDatabase;
let queue: PgBossQueue;
let t: TestApp;
let cookie: string;
let stateDir: string;
let worker: DreaminaSessionWorker;

beforeAll(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: [...DREAMINA_QUEUE_SPECS] });
  queue = new PgBossQueue({ pool: db.pool('api_rw') });
  await queue.start();
  t = await createTestApp({ db, extra: { jobs: queue } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
  const home = mkdtempSync(join(tmpdir(), 'dreamina-http-'));
  stateDir = join(home, 'state');
  // O "dono" só autoriza quando o teste mandar (`__fake approve`): dá para ver o código na tela antes.
  const cli = new DreaminaCli(
    { mode: 'fake', command: '/fake/main.fake-dreamina.js', home, stateDir, timeoutMs: 10_000 },
    {
      transport: fakeTransport({
        DREAMINA_CANVAS_STATE_DIR: stateDir,
        DREAMINA_FAKE_APPROVE_MS: '-1',
      }),
    },
  );
  worker = new DreaminaSessionWorker({
    pool: db.pool('executor_rw'),
    session: new DreaminaSession(cli),
    loginWaitSeconds: 20,
  });
});
afterAll(async () => {
  await t.close();
  await queue.stop();
  await db.close();
});

const loseStrong = () =>
  db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
const regainStrong = () => db.admin.query(`UPDATE sessions SET last_strong_at = now()`);

const state = async (): Promise<DreaminaState> => {
  const res = await get(t, '/api/credentials/dreamina', cookie);
  expect(res.statusCode).toBe(200);
  return DreaminaState.parse(res.json());
};
const view = async (id: string): Promise<DreaminaRequestView> => {
  const res = await get(t, `/api/credentials/dreamina/login/${id}`, cookie);
  expect(res.statusCode).toBe(200);
  return DreaminaRequestView.parse(res.json());
};
const queued = async (): Promise<DreaminaJob[]> =>
  (
    await db.admin.query<{ data: unknown }>(
      `SELECT data FROM pgboss.job WHERE name = $1 ORDER BY created_on`,
      [DREAMINA_QUEUE],
    )
  ).rows.map((r) => DreaminaJob.parse(r.data));
const events = async () =>
  (
    await db.admin.query<{
      type: string;
      actor: string;
      subject_type: string;
      subject_id: string;
      payload: Record<string, unknown>;
    }>(
      `SELECT type, actor, subject_type, subject_id, payload FROM events WHERE type LIKE 'credential.%' ORDER BY seq`,
    )
  ).rows;

/** O executor pega o pedido; no login, o teste espera o código aparecer na tela e autoriza como o dono faria no site. */
async function runJob(job: DreaminaJob, approve = true): Promise<string | null> {
  const handling = worker.handle(job);
  let code: string | null = null;
  if (approve && (job.action === 'login' || job.action === 'switch')) {
    for (let i = 0; i < 100 && code === null; i += 1) {
      const current = await view(job.requestId);
      code = current.status === 'awaiting_owner' ? current.userCode : null;
      if (code === null) await new Promise((r) => setTimeout(r, 50));
    }
    if (code === null) throw new Error('o código não apareceu');
    await fakeDreamina(['__fake', 'approve', code], { DREAMINA_CANVAS_STATE_DIR: stateDir });
  }
  await handling;
  return code;
}

describe('acesso', () => {
  it('sem sessão: 401; sem a passkey recente, conectar e desconectar dão 403 e nada é gravado', async () => {
    expect(
      (await t.app.inject({ method: 'GET', url: '/api/credentials/dreamina' })).statusCode,
    ).toBe(401);
    await loseStrong();
    const res = await apiPost(t, '/api/credentials/dreamina/login', {}, { cookie });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'auth.recent_passkey_required' });
    expect((await apiPost(t, '/api/credentials/dreamina/logout', {}, { cookie })).statusCode).toBe(
      403,
    );
    expect(await queued()).toEqual([]);
    await regainStrong();
  });

  it('desconectada: a ficha diz, e testar ou sair recusam com a frase', async () => {
    expect(await state()).toEqual({
      connected: false,
      account: null,
      connectedAt: null,
      lastTest: null,
      pending: null,
      cliVersion: '1.2.0',
    });
    const test = await apiPost(t, '/api/credentials/dreamina/test', {}, { cookie });
    expect(test.statusCode).toBe(409);
    expect(test.json()).toMatchObject({ code: 'dreamina.not_connected' });
    await regainStrong();
    expect(
      (await apiPost(t, '/api/credentials/dreamina/logout', {}, { cookie })).json(),
    ).toMatchObject({
      code: 'dreamina.not_connected',
    });
  });
});

describe('conectar, testar, trocar de conta e desconectar', () => {
  it('conectar: o pedido vai à fila do executor; o código aparece; o dono autoriza; a ficha mostra conta, créditos e vencimento', async () => {
    await regainStrong();
    const res = await apiPost(t, '/api/credentials/dreamina/login', {}, { cookie });
    expect(res.statusCode).toBe(202);
    const accepted = DreaminaAccepted.parse(res.json());
    expect(accepted.request).toMatchObject({ action: 'login', status: 'queued', userCode: null });
    const [job] = await queued();
    expect(job).toEqual({ requestId: accepted.request.id, action: 'login' });

    // Um login por vez.
    const again = await apiPost(t, '/api/credentials/dreamina/login', {}, { cookie });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'dreamina.login_pending' });

    const code = await runJob(job as DreaminaJob);
    expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const done = await view(accepted.request.id);
    expect(done).toMatchObject({ status: 'connected', userCode: null, verificationUri: null });
    expect(done.message).toBe('Conectada: Conta de teste 1 · 20.000 créditos.');

    const s = await state();
    expect(s).toMatchObject({
      connected: true,
      account: {
        name: 'Conta de teste 1',
        credits: 20_000,
        creditsExpireAt: '2026-12-27T23:59:59.000Z',
      },
      pending: null,
    });
    // Ledger: conectado pelo executor, com o pedido e sem código, token ou conta (INV-008).
    const connected = (await events()).filter((e) => e.type === 'credential.connected');
    expect(connected).toEqual([
      {
        type: 'credential.connected',
        actor: 'executor:X5',
        subject_type: 'credential',
        subject_id: 'dreamina',
        payload: { service: 'dreamina', field: 'session', requestId: accepted.request.id },
      },
    ]);
    expect(JSON.stringify(await events())).not.toContain(code as string);
    // Conectar não gerou nada.
    const commands = readFakeJournal(stateDir).map((c) => c.command);
    expect(
      commands.filter(
        (c) => c.startsWith('node ') || c.startsWith('canvas ') || c.startsWith('resource '),
      ),
    ).toEqual([]);
  });

  it('testar conexão: só leitura, sem passkey; o resultado volta na ficha e no Ledger', async () => {
    await loseStrong();
    const res = await apiPost(t, '/api/credentials/dreamina/test', {}, { cookie });
    expect(res.statusCode).toBe(202);
    const { request } = DreaminaAccepted.parse(res.json());
    await runJob({ requestId: request.id, action: 'test' });
    expect((await state()).lastTest).toMatchObject({
      ok: true,
      message: 'Conectada: Conta de teste 1 · 20.000 créditos.',
    });
    expect((await events()).filter((e) => e.type === 'credential.tested').at(-1)).toMatchObject({
      actor: 'executor:X5',
      payload: { service: 'dreamina', field: 'session', requestId: request.id, ok: true },
    });
  });

  it('trocar de conta: sai da atual (revogada, motivo troca), mostra um código novo e entra na outra', async () => {
    await regainStrong();
    const res = await apiPost(t, '/api/credentials/dreamina/login', { switch: true }, { cookie });
    expect(res.statusCode).toBe(202);
    const { request } = DreaminaAccepted.parse(res.json());
    expect(request.action).toBe('switch');
    await runJob({ requestId: request.id, action: 'switch' });
    expect((await state()).account?.name).toBe('Conta de teste 2');
    expect((await events()).filter((e) => e.type === 'credential.revoked')).toEqual([
      expect.objectContaining({
        payload: { service: 'dreamina', field: 'session', requestId: request.id, reason: 'switch' },
      }),
    ]);
  });

  it('desconectar: passkey, sessão encerrada, ficha desconectada, revogada no Ledger', async () => {
    await regainStrong();
    const res = await apiPost(t, '/api/credentials/dreamina/logout', {}, { cookie });
    expect(res.statusCode).toBe(202);
    const { request } = DreaminaAccepted.parse(res.json());
    await runJob({ requestId: request.id, action: 'logout' });
    expect(await view(request.id)).toMatchObject({ status: 'disconnected' });
    expect(await state()).toMatchObject({ connected: false, account: null });
    expect((await events()).filter((e) => e.type === 'credential.revoked').at(-1)?.payload).toEqual(
      {
        service: 'dreamina',
        field: 'session',
        requestId: request.id,
        reason: 'logout',
      },
    );
  });
});

describe('o padrão seguro é parar (INV-011)', () => {
  it('o pedido que o executor não pegou a tempo aparece vencido e não segura um novo login; o executor o encerra sem tocar a CLI', async () => {
    await regainStrong();
    const { request } = DreaminaAccepted.parse(
      (await apiPost(t, '/api/credentials/dreamina/login', {}, { cookie })).json(),
    );
    // O relógio anda 10 minutos (só o administrador, sem o gatilho, consegue mexer no instante do pedido).
    const admin = await db.admin.connect();
    try {
      await admin.query('BEGIN');
      await admin.query('SET LOCAL session_replication_role = replica');
      await admin.query(
        `UPDATE dreamina_requests SET requested_at = now() - interval '10 minutes' WHERE id = $1`,
        [request.id],
      );
      await admin.query('COMMIT');
    } finally {
      admin.release();
    }
    expect(await view(request.id)).toMatchObject({ status: 'expired', userCode: null });
    expect((await state()).pending).toBeNull();
    const before = readFakeJournal(stateDir).length;
    await worker.handle({ requestId: request.id, action: 'login' });
    expect((await view(request.id)).status).toBe('failed');
    expect(readFakeJournal(stateDir)).toHaveLength(before);
  });

  it('o executor reiniciou no meio do login: o pedido que esperava o dono termina, e o dono pede outro código', async () => {
    await regainStrong();
    const { request } = DreaminaAccepted.parse(
      (await apiPost(t, '/api/credentials/dreamina/login', {}, { cookie })).json(),
    );
    await db.admin.query(
      `UPDATE dreamina_requests SET status = 'awaiting_owner', verification_uri = 'https://dreamina.capcut.com/d', user_code = 'AAAA-BBBB'
        WHERE id = $1`,
      [request.id],
    );
    expect(await worker.recoverOrphans()).toBe(1);
    expect(await view(request.id)).toMatchObject({
      status: 'failed',
      message: 'O executor reiniciou durante o login. Peça um novo código.',
      userCode: null,
    });
  });

  it('o código vence sem o dono autorizar: o login termina `failed` com a frase, sem conectar', async () => {
    await regainStrong();
    const { request } = DreaminaAccepted.parse(
      (await apiPost(t, '/api/credentials/dreamina/login', {}, { cookie })).json(),
    );
    const short = new DreaminaSessionWorker({
      pool: db.pool('executor_rw'),
      session: new DreaminaSession(
        new DreaminaCli(
          {
            mode: 'fake',
            command: '/fake/main.fake-dreamina.js',
            home: stateDir,
            stateDir,
            timeoutMs: 10_000,
          },
          {
            transport: fakeTransport({
              DREAMINA_CANVAS_STATE_DIR: stateDir,
              DREAMINA_FAKE_APPROVE_MS: '-1',
            }),
          },
        ),
      ),
      loginWaitSeconds: 1,
    });
    await short.handle({ requestId: request.id, action: 'login' });
    expect(await view(request.id)).toMatchObject({
      status: 'failed',
      message: 'O código venceu antes da autorização. Peça um novo.',
    });
    expect((await state()).connected).toBe(false);
  });
});

describe('a troca de conta que falha no meio', () => {
  it('saiu da conta antiga e não entrou na nova: a ficha diz "não conectada" (na dúvida, o dono entra de novo)', async () => {
    await regainStrong();
    const login = DreaminaAccepted.parse(
      (await apiPost(t, '/api/credentials/dreamina/login', {}, { cookie })).json(),
    );
    await runJob({ requestId: login.request.id, action: 'login' });
    expect((await state()).connected).toBe(true);

    await regainStrong();
    const swap = DreaminaAccepted.parse(
      (await apiPost(t, '/api/credentials/dreamina/login', { switch: true }, { cookie })).json(),
    );
    expect(swap.request.action).toBe('switch');
    // Ninguém autoriza o código novo: a espera curta vence.
    const impatient = new DreaminaSessionWorker({
      pool: db.pool('executor_rw'),
      session: new DreaminaSession(
        new DreaminaCli(
          {
            mode: 'fake',
            command: '/fake/main.fake-dreamina.js',
            home: stateDir,
            stateDir,
            timeoutMs: 10_000,
          },
          {
            transport: fakeTransport({
              DREAMINA_CANVAS_STATE_DIR: stateDir,
              DREAMINA_FAKE_APPROVE_MS: '-1',
            }),
          },
        ),
      ),
      loginWaitSeconds: 1,
    });
    await impatient.handle({ requestId: swap.request.id, action: 'switch' });
    expect(await view(swap.request.id)).toMatchObject({ status: 'failed' });
    expect(await state()).toMatchObject({ connected: false, account: null });
  });
});
