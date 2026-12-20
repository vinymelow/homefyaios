/**
 * `POST /api/credentials/:service/:field/test` (T-707; ADR-045 ponto 8; IMPLEMENTATION.md §11.2): o dono pede o "testar conexão". A API só
 * ENFILEIRA no processo dono (não tem chave privada, INV-001); a rota exige sessão, não pede a passkey (só leitura), recusa campo sem teste
 * ou sem credencial conectada, e só um pedido espera por campo (INV-011).
 */
import { randomBytes } from 'node:crypto';
import { CredentialTestResponse, CREDENTIAL_READERS, CredentialsResponse } from '@homefy/contracts';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CREDENTIAL_QUEUE_SPECS,
  CredentialTestJob,
  credentialTestQueue,
} from '../../src/credentials/queues';
import { CredentialVault } from '../../src/credentials/vault-store';
import { PgBossQueue } from '../../src/lib/queue';
import { generateVaultKeyPair } from '../../src/security/vault';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, apiPut, get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

const publicKeys = Object.fromEntries(
  CREDENTIAL_READERS.map((r) => [r, generateVaultKeyPair().publicKey]),
) as Record<(typeof CREDENTIAL_READERS)[number], string>;
const SECRET = `tok_${randomBytes(24).toString('base64url')}`;

let db: TestDatabase;
let queue: PgBossQueue;
let t: TestApp;
let cookie: string;

const pending = async (): Promise<{ data: unknown }[]> =>
  (
    await db.admin.query(`SELECT data FROM pgboss.job WHERE name = $1 ORDER BY created_on`, [
      credentialTestQueue('scheduler'),
    ])
  ).rows;

beforeAll(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: [...CREDENTIAL_QUEUE_SPECS] });
  queue = new PgBossQueue({ pool: db.pool('api_rw') });
  await queue.start();
  const vault = new CredentialVault({ pool: db.pool('api_rw'), publicKeys });
  t = await createTestApp({ db, extra: { vault, jobs: queue } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterAll(async () => {
  await t.close();
  await queue.stop();
  await db.close();
});

const test = (service: string, field: string, signedIn = true) =>
  apiPost(t, `/api/credentials/${service}/${field}/test`, {}, signedIn ? { cookie } : {});

describe('POST /api/credentials/:service/:field/test', () => {
  it('exige sessão', async () => {
    expect((await test('shopify', 'token_read', false)).statusCode).toBe(401);
  });

  it('campo fora do catálogo: 404; campo sem teste: 409; sem credencial conectada: 409', async () => {
    expect((await test('nao', 'existe')).statusCode).toBe(404);
    // A chave secreta da Kling testa junto com a chave de acesso: sozinha não tem teste. (O client secret da Shopify passou a ter: ADR-058.)
    expect((await test('kling', 'api_secret')).json().code).toBe('credential.not_testable');
    const notConnected = await test('shopify', 'token_read');
    expect(notConnected.statusCode).toBe(409);
    expect(notConnected.json().code).toBe('credential.not_connected');
    expect(await pending()).toHaveLength(0);
  });

  it('conectada: 202, entra UM job na fila do processo dono, e um segundo pedido espera (INV-011)', async () => {
    const connect = await apiPut(
      t,
      '/api/credentials/shopify/token_read',
      { value: SECRET },
      { cookie },
    );
    expect(connect.statusCode).toBe(200);

    const first = await test('shopify', 'token_read');
    expect(first.statusCode).toBe(202);
    expect(CredentialTestResponse.parse(first.json())).toMatchObject({
      service: 'shopify',
      field: 'token_read',
      reader: 'scheduler',
    });
    const jobs = await pending();
    expect(jobs).toHaveLength(1);
    expect(CredentialTestJob.parse(jobs[0]?.data)).toMatchObject({
      service: 'shopify',
      field: 'token_read',
    });
    // O pedido nunca leva o segredo.
    expect(JSON.stringify(jobs)).not.toContain(SECRET);

    const second = await test('shopify', 'token_read');
    expect(second.statusCode).toBe(409);
    expect(second.json().code).toBe('credential.test_pending');
    expect(await pending()).toHaveLength(1);
  });

  it('a lista mostra quais campos são testáveis', async () => {
    const { items } = CredentialsResponse.parse((await get(t, '/api/credentials', cookie)).json());
    const testable = items
      .filter((i) => i.testable)
      .map((i) => `${i.service}.${i.field}`)
      .sort();
    // ADR-053: cada serviço tem um teste só de leitura (os campos de configuração testam pelo serviço deles).
    expect(testable).toEqual([
      'anthropic.api_key',
      'apify.token_read',
      'evolution.api_key',
      'evolution.url',
      // M13 (ADR-056): o login Google testa a descoberta, as chaves públicas e o ID e a chave do cliente (só leitura).
      'google_login.client_id',
      'google_login.client_secret',
      'klaviyo.api_key',
      'kling.api_key',
      'meta.ad_account_id',
      'meta.token_read',
      'meta.token_write',
      // M15 (ADR-073): o token da Página do comentário → direct lê a Página (nada é enviado).
      'meta_social.page_token_read',
      'meta_social.page_token_write',
      'r2.access_key',
      'r2.access_key_read',
      'r2.endpoint',
      // ADR-058: os dois apps da Shopify por Client ID + Client secret.
      'shopify.client_id',
      'shopify.client_secret',
      'shopify.shop_domain',
      'shopify.token_read',
      'shopify.token_write',
      'shopify.write_client_id',
      'shopify.write_client_secret',
      'ultravox.api_key',
      'veo.api_key',
      'winninghunter.api_key',
    ]);
  });
});
