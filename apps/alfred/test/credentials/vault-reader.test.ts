/**
 * O cofre visto pelo processo que usa a credencial (ADR-045; T-706): lê só as linhas endereçadas a ele (RLS), decifra com a chave PRIVADA
 * que só ele tem e funde no ambiente. Postgres real, com as gravações feitas pelo MESMO código da API.
 *   INV-001  cada processo abre só o que é dele; a credencial de escrita só chega ao executor;
 *   INV-011  revogada, a variável de ambiente de reserva NÃO volta a valer; chave girada ou sem chave privada: sem credencial, nunca palpite;
 *   ADR-045 ponto 7  com a credencial no cofre, ela vence a variável de ambiente.
 */
import { randomBytes } from 'node:crypto';
import { findCredentialSlot, type CredentialReader } from '@homefy/contracts';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CredentialVault } from '../../src/credentials/vault-store';
import {
  mergeVaultEnv,
  vaultFingerprint,
  watchVault,
  VAULT_PRIVATE_KEY_ENV,
} from '../../src/credentials/vault-reader';
import { generateVaultKeyPair } from '../../src/security/vault';

const READERS: CredentialReader[] = ['executor', 'agents', 'scheduler'];
const KEYS = Object.fromEntries(READERS.map((r) => [r, generateVaultKeyPair()])) as Record<
  CredentialReader,
  ReturnType<typeof generateVaultKeyPair>
>;
const PUBLIC = Object.fromEntries(READERS.map((r) => [r, KEYS[r].publicKey])) as Record<
  CredentialReader,
  string
>;

// Valores sorteados a cada execução: nenhum segredo de verdade e nada fixo no arquivo (INV-008).
const fake = (tag: string): string => `${tag}_${randomBytes(24).toString('base64url')}`;

let db: TestDatabase;
let vault: CredentialVault;

beforeEach(async () => {
  db = await createTestDatabase();
  vault = new CredentialVault({ pool: db.pool('api_rw'), publicKeys: PUBLIC });
});
afterEach(async () => {
  await db.close();
});

const slot = (service: string, field: string) => {
  const found = findCredentialSlot(service, field);
  if (!found) throw new Error('fora do catálogo');
  return found;
};
const poolOf = (reader: CredentialReader) =>
  db.pool(`${reader}_rw` as 'executor_rw' | 'agents_rw' | 'scheduler_rw');
const envFor = (
  reader: CredentialReader,
  extra: Record<string, string> = {},
): Record<string, string> => ({
  DATABASE_URL: db.url(`${reader}_rw` as 'executor_rw'),
  [VAULT_PRIVATE_KEY_ENV(reader)]: KEYS[reader].privateKey,
  ...extra,
});
const merge = (
  reader: CredentialReader,
  extra: Record<string, string> = {},
  key = KEYS[reader].privateKey,
) =>
  mergeVaultEnv({
    reader,
    env: { ...envFor(reader, extra), [VAULT_PRIVATE_KEY_ENV(reader)]: key },
    pool: poolOf(reader),
  });

describe('o que cada processo abre', () => {
  it('o executor recebe as credenciais dele, inclusive as de escrita, na variável que o carregador de configuração já lê', async () => {
    const write = fake('w');
    const read = fake('r');
    await vault.put(slot('shopify', 'token_write'), write);
    await vault.put(slot('shopify', 'token_read'), read);
    const result = await merge('executor');
    expect(result.env.SHOPIFY_TOKEN_WRITE).toBe(write);
    expect(result.env.SHOPIFY_TOKEN_READ).toBe(read);
    expect(result.report.loaded).toEqual(['shopify.token_read', 'shopify.token_write']);
  });

  it('INV-001: o agendador abre só a de leitura; a de escrita nem chega a ele (segurança por linha)', async () => {
    await vault.put(slot('shopify', 'token_write'), fake('w'));
    const read = fake('r');
    await vault.put(slot('shopify', 'token_read'), read);
    const result = await merge('scheduler');
    expect(result.env.SHOPIFY_TOKEN_READ).toBe(read);
    expect(result.env.SHOPIFY_TOKEN_WRITE).toBeUndefined();
    expect(result.report.loaded).toEqual(['shopify.token_read']);
  });

  it('os agentes abrem só o que é deles (a chave dos agentes)', async () => {
    const key = fake('a');
    await vault.put(slot('anthropic', 'api_key'), key);
    await vault.put(slot('shopify', 'token_write'), fake('w'));
    const result = await merge('agents');
    expect(result.env.ANTHROPIC_API_KEY).toBe(key);
    expect(result.env.SHOPIFY_TOKEN_WRITE).toBeUndefined();
    expect(result.report.loaded).toEqual(['anthropic.api_key']);
  });

  it('a chave privada de OUTRO processo não abre nada, mesmo lendo o banco inteiro como administrador', async () => {
    const write = fake('w');
    await vault.put(slot('shopify', 'token_write'), write);
    // O agendador, com a chave privada DOS AGENTES, não vê a linha do executor (RLS) e nem a abriria (chave).
    const asScheduler = await merge('scheduler', {}, KEYS.agents.privateKey);
    expect(asScheduler.env.SHOPIFY_TOKEN_WRITE).toBeUndefined();
    // O executor com a chave privada errada: a linha existe, mas a chave não é a que a selou.
    const wrongKey = await merge('executor', {}, KEYS.agents.privateKey);
    expect(wrongKey.env.SHOPIFY_TOKEN_WRITE).toBeUndefined();
    expect(wrongKey.report.unreadable).toEqual(['shopify.token_write']);
    expect(JSON.stringify(wrongKey)).not.toContain(write);
  });
});

describe('quem decide: o cofre ou o ambiente', () => {
  it('ADR-045 ponto 7: com a credencial no cofre, ela vence a variável de ambiente', async () => {
    const fromVault = fake('cofre');
    await vault.put(slot('shopify', 'token_read'), fromVault);
    const result = await merge('scheduler', { SHOPIFY_TOKEN_READ: fake('ambiente') });
    expect(result.env.SHOPIFY_TOKEN_READ).toBe(fromVault);
  });

  it('sem nada no cofre, a variável de ambiente segue valendo (reserva e bootstrap)', async () => {
    const fromEnv = fake('ambiente');
    const result = await merge('scheduler', { SHOPIFY_TOKEN_READ: fromEnv });
    expect(result.env.SHOPIFY_TOKEN_READ).toBe(fromEnv);
    expect(result.report).toEqual({ loaded: [], revoked: [], unreadable: [], versions: {} });
  });

  it('INV-011: revogada no cofre, a variável de ambiente NÃO volta a valer', async () => {
    await vault.put(slot('shopify', 'token_read'), fake('cofre'));
    await vault.revoke(slot('shopify', 'token_read'));
    const result = await merge('scheduler', { SHOPIFY_TOKEN_READ: fake('ambiente-antigo') });
    expect(result.env.SHOPIFY_TOKEN_READ).toBeUndefined();
    expect(result.report.revoked).toEqual(['shopify.token_read']);
  });

  it('girar vale a versão nova; conectar de novo depois de revogar também', async () => {
    await vault.put(slot('shopify', 'token_read'), fake('v1'));
    const v2 = fake('v2');
    await vault.put(slot('shopify', 'token_read'), v2);
    expect((await merge('scheduler')).env.SHOPIFY_TOKEN_READ).toBe(v2);
    await vault.revoke(slot('shopify', 'token_read'));
    const v3 = fake('v3');
    await vault.put(slot('shopify', 'token_read'), v3);
    expect((await merge('scheduler')).env.SHOPIFY_TOKEN_READ).toBe(v3);
  });

  it('sem a chave privada no ambiente, o processo nem consulta o cofre e o ambiente fica como está', async () => {
    await vault.put(slot('shopify', 'token_read'), fake('cofre'));
    const fromEnv = fake('ambiente');
    const result = await mergeVaultEnv({
      reader: 'scheduler',
      env: { DATABASE_URL: db.url('scheduler_rw'), SHOPIFY_TOKEN_READ: fromEnv },
      pool: poolOf('scheduler'),
    });
    expect(result.env.SHOPIFY_TOKEN_READ).toBe(fromEnv);
    expect(result.report.loaded).toEqual([]);
  });
});

describe('o vigia', () => {
  it('a impressão muda quando o dono conecta, gira ou revoga, e o vigia avisa UMA vez', async () => {
    const pool = poolOf('scheduler');
    const empty = await vaultFingerprint(pool, 'scheduler');
    await vault.put(slot('shopify', 'token_read'), fake('v1'));
    const first = await vaultFingerprint(pool, 'scheduler');
    expect(first).not.toBe(empty);
    await vault.put(slot('shopify', 'token_read'), fake('v2'));
    const second = await vaultFingerprint(pool, 'scheduler');
    expect(second).not.toBe(first);
    await vault.revoke(slot('shopify', 'token_read'));
    expect(await vaultFingerprint(pool, 'scheduler')).not.toBe(second);

    let calls = 0;
    const watcher = watchVault({
      pool,
      reader: 'scheduler',
      baseline: first,
      intervalSeconds: 0.05,
      onChange: () => (calls += 1),
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    watcher.stop();
    expect(calls).toBe(1);
  });

  it('sem mudança, o vigia não avisa; a impressão de um processo não muda com credencial de outro', async () => {
    const pool = poolOf('agents');
    const base = await vaultFingerprint(pool, 'agents');
    await vault.put(slot('shopify', 'token_write'), fake('w')); // do executor
    expect(await vaultFingerprint(pool, 'agents')).toBe(base);
    let calls = 0;
    const watcher = watchVault({
      pool,
      reader: 'agents',
      baseline: base,
      intervalSeconds: 0.05,
      onChange: () => (calls += 1),
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    watcher.stop();
    expect(calls).toBe(0);
  });
});

describe('ADR-058: os campos da Shopify por Client ID + Client secret, processo a processo', () => {
  const api = generateVaultKeyPair();
  const withApi = () =>
    new CredentialVault({
      pool: db.pool('api_rw'),
      publicKeys: { ...PUBLIC, api: api.publicKey },
    });

  it('o Client secret do app de leitura chega ao agendador e ao executor; o do app de escrita, só ao executor; aos agentes, nada', async () => {
    const v = withApi();
    const values = {
      client_id: fake('id'),
      client_secret: fake('cs'),
      write_client_id: fake('wid'),
      write_client_secret: fake('wcs'),
    };
    for (const [field, value] of Object.entries(values)) await v.put(slot('shopify', field), value);

    const scheduler = await merge('scheduler');
    expect(scheduler.env.SHOPIFY_CLIENT_ID).toBe(values.client_id);
    expect(scheduler.env.SHOPIFY_CLIENT_SECRET).toBe(values.client_secret);
    expect(scheduler.env.SHOPIFY_WRITE_CLIENT_ID).toBeUndefined();
    expect(scheduler.env.SHOPIFY_CLIENT_SECRET_WRITE).toBeUndefined();
    expect(scheduler.report.loaded).toEqual(['shopify.client_id', 'shopify.client_secret']);

    const executor = await merge('executor');
    expect(executor.env).toMatchObject({
      SHOPIFY_CLIENT_ID: values.client_id,
      SHOPIFY_CLIENT_SECRET: values.client_secret,
      SHOPIFY_WRITE_CLIENT_ID: values.write_client_id,
      SHOPIFY_CLIENT_SECRET_WRITE: values.write_client_secret,
    });

    const agents = await merge('agents');
    expect(agents.report.loaded).toEqual([]);
    expect(Object.keys(agents.env).filter((k) => k.startsWith('SHOPIFY_'))).toEqual([]);

    // No banco: nenhuma linha da Shopify endereçada aos agentes, e o secret de escrita só para o executor.
    const { rows } = await db.pool('api_rw').query<{ field: string; readers: string[] }>(
      `SELECT field, array_agg(reader ORDER BY reader) AS readers FROM credential_versions
          WHERE service = 'shopify' GROUP BY field ORDER BY field`,
    );
    expect(rows).toEqual([
      { field: 'client_id', readers: ['executor', 'scheduler'] },
      { field: 'client_secret', readers: ['api', 'executor', 'scheduler'] },
      { field: 'write_client_id', readers: ['executor'] },
      { field: 'write_client_secret', readers: ['executor'] },
    ]);
  });

  it('um Client secret salvo ANTES (só para a API) não chega ao agendador: é preciso salvar de novo', async () => {
    // A versão anterior do catálogo cifrava `shopify.client_secret` só para a API.
    const old = { ...slot('shopify', 'client_secret'), readers: ['api'] as const };
    const v = withApi();
    await v.put(old, fake('cs'));
    expect((await merge('scheduler')).env.SHOPIFY_CLIENT_SECRET).toBeUndefined();
    const again = fake('cs');
    await v.put(slot('shopify', 'client_secret'), again);
    expect((await merge('scheduler')).env.SHOPIFY_CLIENT_SECRET).toBe(again);
  });
});
