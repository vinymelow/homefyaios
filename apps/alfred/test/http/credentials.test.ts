/**
 * `GET /api/credentials`, `PUT` e `POST …/revoke` em `/api/credentials/:service/:field` (IMPLEMENTATION.md §10.11 e §11.2; ADR-045; T-704).
 *
 *   INV-015 gravar e revogar exigem a passkey recente, conferida antes de olhar o corpo ou o catálogo;
 *   INV-001 a API só cifra, com a chave pública do processo leitor; só o dono abre, e uma credencial de escrita só vai ao executor;
 *   INV-008 o segredo NUNCA aparece em resposta, evento, linha de log, erro de validação nem no estado que a API lê do banco;
 *   INV-009 cada gravação é uma versão nova (só-acréscimo), revogar é uma linha nova, e cada ação vai ao Ledger.
 */
import { randomBytes } from 'node:crypto';
import { CredentialsResponse } from '@homefy/contracts';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CredentialVault } from '../../src/credentials/vault-store';
import { generateVaultKeyPair, openSecret, VaultError } from '../../src/security/vault';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, apiPut, get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

const KEYS = {
  executor: generateVaultKeyPair(),
  agents: generateVaultKeyPair(),
  scheduler: generateVaultKeyPair(),
  api: generateVaultKeyPair(),
};
const publicKeys = {
  executor: KEYS.executor.publicKey,
  agents: KEYS.agents.publicKey,
  scheduler: KEYS.scheduler.publicKey,
  api: KEYS.api.publicKey,
};

// Valores sorteados a cada execução: nenhum segredo de verdade, nada fixo no arquivo (INV-008), e o teste não depende de um texto conhecido.
const fakeSecret = (prefix: string): string => `${prefix}_${randomBytes(24).toString('base64url')}`;
const SECRET = fakeSecret('tokA');
const SECRET2 = fakeSecret('tokB');

let db: TestDatabase;
let t: TestApp;
let cookie: string;

async function start(keys: Partial<typeof publicKeys> = publicKeys): Promise<void> {
  db = await createTestDatabase();
  const vault = new CredentialVault({ pool: db.pool('api_rw'), publicKeys: keys });
  t = await createTestApp({ db, extra: { vault } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
}

beforeEach(async () => {
  await start();
});
afterEach(async () => {
  await t.close();
});

const url = (service: string, field: string): string => `/api/credentials/${service}/${field}`;
const put = (service: string, field: string, value: unknown, extra: Record<string, unknown> = {}) =>
  apiPut(t, url(service, field), { value, ...extra }, { cookie });
const del = (service: string, field: string) =>
  apiPost(t, `${url(service, field)}/revoke`, {}, { cookie });
const list = async () =>
  CredentialsResponse.parse((await get(t, '/api/credentials', cookie)).json());
const stateOf = async (service: string, field: string) => {
  const found = (await list()).items.find((i) => i.service === service && i.field === field);
  if (!found) throw new Error('campo fora do catálogo');
  return found;
};
const loseStrong = () =>
  t.db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
const events = async () =>
  (
    await t.db.admin.query<{
      type: string;
      actor: string;
      subject_id: string;
      payload: Record<string, unknown>;
    }>(
      `SELECT type, actor, subject_id, payload FROM events WHERE type LIKE 'credential.%' ORDER BY seq`,
    )
  ).rows;
const rows = async (service: string, field: string) =>
  (
    await t.db.admin.query<{
      reader: string;
      version: number;
      is_write: boolean;
      last4: string;
      ephemeral_pub: Buffer;
      nonce: Buffer;
      ciphertext: Buffer;
    }>(
      `SELECT reader, version, is_write, last4, ephemeral_pub, nonce, ciphertext
         FROM credential_versions WHERE service = $1 AND field = $2 ORDER BY version, reader`,
      [service, field],
    )
  ).rows;

describe('acesso', () => {
  it('sem sessão: 401 nas três rotas', async () => {
    expect((await t.app.inject({ method: 'GET', url: '/api/credentials' })).statusCode).toBe(401);
    expect((await apiPut(t, url('shopify', 'token_read'), { value: SECRET })).statusCode).toBe(401);
    expect((await apiPost(t, `${url('shopify', 'token_read')}/revoke`, {})).statusCode).toBe(401);
  });

  it('sem a passkey recente: 403 e nada é gravado, nem para um campo que não existe (o catálogo não vaza)', async () => {
    await loseStrong();
    for (const [service, field] of [
      ['shopify', 'token_read'],
      ['nao', 'existe'],
    ] as const) {
      const res = await put(service, field, SECRET);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ code: 'auth.recent_passkey_required' });
      expect((await del(service, field)).statusCode).toBe(403);
    }
    expect(await rows('shopify', 'token_read')).toEqual([]);
    expect(await events()).toEqual([]);
  });

  it('ler o estado não exige a passkey recente (só a sessão)', async () => {
    await loseStrong();
    expect((await get(t, '/api/credentials', cookie)).statusCode).toBe(200);
  });
});

describe('o estado', () => {
  it('lista todo o catálogo, nada conectado, e diz que o cofre está pronto', async () => {
    const state = await list();
    expect(state.vaultReady).toBe(true);
    expect(state.items.length).toBeGreaterThan(10);
    for (const item of state.items) {
      expect(item).toMatchObject({
        connected: false,
        writable: true,
        version: null,
        last4: null,
        lastTest: null,
      });
    }
    expect(
      state.items.find((i) => i.service === 'shopify' && i.field === 'token_write'),
    ).toMatchObject({
      write: true,
      readers: ['executor'],
    });
  });

  it('sem a chave pública de um leitor, o campo dele não é gravável e a gravação diz por quê (409)', async () => {
    await t.close();
    await start({ scheduler: KEYS.scheduler.publicKey }); // sem a do executor
    expect((await stateOf('shopify', 'token_write')).writable).toBe(false);
    expect((await stateOf('shopify', 'token_read')).writable).toBe(false); // tem o executor entre os leitores
    expect((await stateOf('meta', 'token_read')).writable).toBe(true); // só o agendador lê
    const res = await put('shopify', 'token_write', SECRET);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'credential.vault_not_ready' });
    expect(await rows('shopify', 'token_write')).toEqual([]);
    expect((await put('meta', 'token_read', SECRET)).statusCode).toBe(200);
  });

  it('sem nenhuma chave pública o cofre inteiro está desligado', async () => {
    await t.close();
    await start({});
    expect((await list()).vaultReady).toBe(false);
  });
});

describe('gravar, girar e revogar', () => {
  it('a primeira gravação conecta: versão 1, últimos 4, um evento `credential.connected` sem o valor', async () => {
    const res = await put('shopify', 'token_write', SECRET);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      service: 'shopify',
      field: 'token_write',
      version: 1,
      last4: SECRET.slice(-4),
      rotated: false,
    });
    expect(await events()).toEqual([
      {
        type: 'credential.connected',
        actor: 'operator',
        subject_id: 'shopify.token_write',
        payload: { service: 'shopify', field: 'token_write', version: 1, last4: SECRET.slice(-4) },
      },
    ]);
    const state = await stateOf('shopify', 'token_write');
    expect(state).toMatchObject({
      connected: true,
      version: 1,
      last4: SECRET.slice(-4),
      revokedAt: null,
    });
  });

  it('INV-001: grava uma linha cifrada por leitor, e SÓ o dono abre; a credencial de escrita vai só ao executor', async () => {
    await put('shopify', 'token_read', SECRET); // leitores: agendador e executor
    await put('shopify', 'token_write', SECRET2); // leitor: só o executor
    const read = await rows('shopify', 'token_read');
    expect(read.map((r) => r.reader)).toEqual(['executor', 'scheduler']);
    const write = await rows('shopify', 'token_write');
    expect(write.map((r) => [r.reader, r.is_write])).toEqual([['executor', true]]);

    for (const row of read) {
      const reader = row.reader as 'executor' | 'scheduler';
      const sealed = {
        keyId: '',
        ephemeralPub: row.ephemeral_pub,
        nonce: row.nonce,
        ciphertext: row.ciphertext,
      };
      const slot = { service: 'shopify', field: 'token_read', version: row.version };
      expect(openSecret({ privateKey: KEYS[reader].privateKey, slot, sealed })).toBe(SECRET);
      const other = reader === 'executor' ? 'agents' : 'executor';
      expect(() => openSecret({ privateKey: KEYS[other].privateKey, slot, sealed })).toThrow(
        VaultError,
      );
    }
    const w = write[0];
    if (!w) throw new Error('sem linha');
    const sealedWrite = {
      keyId: '',
      ephemeralPub: w.ephemeral_pub,
      nonce: w.nonce,
      ciphertext: w.ciphertext,
    };
    expect(
      openSecret({
        privateKey: KEYS.executor.privateKey,
        slot: { service: 'shopify', field: 'token_write', version: 1 },
        sealed: sealedWrite,
      }),
    ).toBe(SECRET2);
    // os agentes e o agendador não abrem a credencial de escrita
    for (const stranger of ['agents', 'scheduler'] as const) {
      expect(() =>
        openSecret({
          privateKey: KEYS[stranger].privateKey,
          slot: { service: 'shopify', field: 'token_write', version: 1 },
          sealed: sealedWrite,
        }),
      ).toThrow(VaultError);
    }
  });

  it('gravar de novo gira: versão 2, `rotated`, evento `credential.rotated` com a versão de antes', async () => {
    await put('meta', 'token_read', SECRET);
    const res = await put('meta', 'token_read', SECRET2);
    expect(res.json()).toMatchObject({ version: 2, rotated: true, last4: SECRET2.slice(-4) });
    expect((await events()).map((e) => e.type)).toEqual([
      'credential.connected',
      'credential.rotated',
    ]);
    expect((await events())[1]?.payload).toEqual({
      service: 'meta',
      field: 'token_read',
      fromVersion: 1,
      toVersion: 2,
      last4: SECRET2.slice(-4),
    });
    expect((await rows('meta', 'token_read')).map((r) => r.version)).toEqual([1, 2]); // a versão antiga continua (só-acréscimo)
  });

  it('revogar derruba a credencial na hora, grava `credential.revoked` e uma linha nova; revogar de novo não faz nada', async () => {
    await put('evolution', 'api_key', SECRET);
    const res = await del('evolution', 'api_key');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ service: 'evolution', field: 'api_key', revokedVersion: 1 });
    const state = await stateOf('evolution', 'api_key');
    expect(state).toMatchObject({ connected: false, version: null, last4: null });
    expect(state.revokedAt).not.toBeNull();
    expect((await events()).map((e) => e.type)).toEqual([
      'credential.connected',
      'credential.revoked',
    ]);
    expect((await rows('evolution', 'api_key')).length).toBe(1); // nada foi apagado

    const again = await del('evolution', 'api_key');
    expect(again.json()).toMatchObject({ revokedVersion: null });
    expect((await events()).length).toBe(2);
  });

  it('depois de revogar, gravar conecta de novo na versão seguinte (a numeração não volta)', async () => {
    await put('veo', 'api_key', SECRET);
    await del('veo', 'api_key');
    const res = await put('veo', 'api_key', SECRET2);
    expect(res.json()).toMatchObject({ version: 2, rotated: false });
    expect((await events()).map((e) => e.type)).toEqual([
      'credential.connected',
      'credential.revoked',
      'credential.connected',
    ]);
    expect(await stateOf('veo', 'api_key')).toMatchObject({ connected: true, version: 2 });
  });

  it('duas gravações ao mesmo tempo viram duas versões, sem duplicar nem perder', async () => {
    const [a, b] = await Promise.all([
      put('r2', 'access_key', SECRET),
      put('r2', 'access_key', SECRET2),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    expect((await rows('r2', 'access_key')).map((r) => r.version)).toEqual([1, 2]);
  });
});

describe('recusas', () => {
  it('campo fora do catálogo: 404, em PUT e ao revogar', async () => {
    expect((await put('tiktok', 'token_write', SECRET)).statusCode).toBe(404);
    expect((await put('shopify', 'nao_existe', SECRET)).json()).toMatchObject({
      code: 'credential.unknown',
    });
    expect((await del('tiktok', 'token_write')).statusCode).toBe(404);
  });

  it('valor curto, ausente ou com campo a mais: 400 com frase fixa, e nada é gravado', async () => {
    for (const body of [{ value: 'curto' }, {}, { value: SECRET, extra: 'x' }, { value: 42 }]) {
      const res = await apiPut(t, url('shopify', 'token_read'), body, { cookie });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ code: 'credential.invalid_value' });
    }
    expect(await rows('shopify', 'token_read')).toEqual([]);
  });
});

describe('INV-008: o segredo não aparece em lugar nenhum', () => {
  it('nem na resposta, nem no estado, nem no Ledger, nem no log, nem no que a API consegue ler do banco', async () => {
    const bodies: string[] = [];
    const record = async (res: Promise<{ body: string }>): Promise<void> => {
      bodies.push((await res).body);
    };
    await record(put('shopify', 'token_write', SECRET));
    await record(put('shopify', 'token_write', SECRET2));
    await record(
      apiPut(t, url('shopify', 'token_write'), { value: 'curto', escondido: SECRET }, { cookie }),
    ); // erro de validação
    await record(get(t, '/api/credentials', cookie));
    await record(del('shopify', 'token_write'));
    await record(put('nao', 'existe', SECRET));

    const everything = [
      ...bodies,
      JSON.stringify(await events()),
      t.log.text(),
      // o que a API lê da tabela (as colunas liberadas a ela), sem o texto cifrado
      JSON.stringify(
        (
          await db
            .pool('api_rw')
            .query(
              'SELECT id, service, field, reader, is_write, version, key_id, last4, created_at, created_by FROM credential_versions',
            )
        ).rows,
      ),
    ].join('\n');
    for (const secret of [SECRET, SECRET2]) {
      expect(everything).not.toContain(secret);
      expect(everything).not.toContain(secret.slice(0, 20));
    }
    // o texto cifrado no banco também não contém o valor
    const raw = JSON.stringify(
      (await rows('shopify', 'token_write')).map((r) => [
        r.ciphertext.toString('hex'),
        r.ciphertext.toString('base64'),
      ]),
    );
    expect(raw).not.toContain(Buffer.from(SECRET).toString('hex').slice(0, 20));
  });

  it('o log registra a ação (serviço, campo, versão), nunca o valor', async () => {
    await put('anthropic', 'api_key', SECRET);
    const line = t.log.entries().find((e) => e.msg === 'credencial gravada pelo dono');
    expect(line).toMatchObject({ service: 'anthropic', field: 'api_key', version: 1 });
    expect(JSON.stringify(line)).not.toContain(SECRET);
  });
});
