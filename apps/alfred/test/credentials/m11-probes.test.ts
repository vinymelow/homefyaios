/**
 * O "testar conexão" dos campos do M11 (T-1116; ADR-052): a chave da Ultravox, que SÓ a API abre (pela função `vault_sealed_for_api()`), e o
 * token de leitura da Apify, que só o processo dos agentes abre. Postgres real; a Ultravox falsa de rede; a Apify falsa de processo.
 *   INV-001  quem testa é o processo dono, com a chave privada dele; a API não lê o cofre dos outros;
 *   INV-008  nem a linha de teste, nem o evento levam o segredo.
 */
import { randomBytes } from 'node:crypto';
import {
  CREDENTIAL_READERS,
  findCredentialSlot,
  validateCredentialValue,
  type CredentialReader,
} from '@homefy/contracts';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  startFakeUltravoxService,
  type FakeUltravoxService,
} from '../../src/connectors/ultravox/fake/service';
import { AGENTS_PROBES } from '../../src/credentials/probes-agents';
import { API_PROBES } from '../../src/credentials/probes-api';
import { CredentialTester } from '../../src/credentials/tester';
import { mergeVaultEnv, VAULT_PRIVATE_KEY_ENV } from '../../src/credentials/vault-reader';
import { CredentialVault } from '../../src/credentials/vault-store';
import { noopLogger } from '../../src/lib/logger';
import { generateVaultKeyPair } from '../../src/security/vault';

const KEYS = Object.fromEntries(
  CREDENTIAL_READERS.map((r) => [r, generateVaultKeyPair()]),
) as Record<CredentialReader, ReturnType<typeof generateVaultKeyPair>>;
const PUBLIC = Object.fromEntries(CREDENTIAL_READERS.map((r) => [r, KEYS[r].publicKey])) as Record<
  CredentialReader,
  string
>;

let db: TestDatabase;
let vault: CredentialVault;
let ultravox: FakeUltravoxService;
beforeAll(async () => {
  db = await createTestDatabase();
  vault = new CredentialVault({ pool: db.pool('api_rw'), publicKeys: PUBLIC });
  ultravox = await startFakeUltravoxService({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  await ultravox.close();
  await db.close();
});

const slot = (service: string, field: string) => {
  const found = findCredentialSlot(service, field);
  if (!found) throw new Error('fora do catálogo');
  return found;
};
const lastTest = async (service: string) =>
  (
    await db.admin.query<{ ok: boolean; message: string }>(
      'SELECT ok, message FROM credential_tests WHERE service = $1 ORDER BY tested_at DESC LIMIT 1',
      [service],
    )
  ).rows[0];

const apiEnv = () => ({
  NODE_ENV: 'test',
  ALFRED_ENV: 'local',
  CONNECTORS_MODE: 'fake',
  DATABASE_URL: db.url('api_rw'),
  ULTRAVOX_FAKE_URL: ultravox.url,
  [VAULT_PRIVATE_KEY_ENV('api')]: KEYS.api.privateKey,
});

describe('Ultravox (a API abre só esta chave)', () => {
  it('a API lê a chave dela pela função, e o teste passa na Ultravox falsa de rede', async () => {
    const secret = `uv_${randomBytes(20).toString('base64url')}`;
    await vault.put(slot('ultravox', 'api_key'), secret);
    await vault.put(slot('shopify', 'token_read'), `tok_${randomBytes(20).toString('base64url')}`);
    const merged = await mergeVaultEnv({ reader: 'api', env: apiEnv(), pool: db.pool('api_rw') });
    expect(merged.report.loaded).toEqual(['ultravox.api_key']);
    expect(merged.env.ULTRAVOX_API_KEY).toBe(secret);
    expect(merged.env.SHOPIFY_TOKEN_READ).toBeUndefined();

    const tester = new CredentialTester({
      reader: 'api',
      pool: db.pool('api_rw'),
      env: apiEnv(),
      probes: API_PROBES,
      logger: noopLogger,
    });
    expect(await tester.run({ service: 'ultravox', field: 'api_key' })).toEqual({
      ok: true,
      message: 'A Ultravox respondeu: a conta existe e a chave vale.',
    });
    const event = (
      await db.admin.query<{ payload: Record<string, unknown> }>(
        `SELECT payload FROM events WHERE type = 'credential.tested' AND subject_id = 'ultravox.api_key'`,
      )
    ).rows[0];
    expect(event?.payload).toMatchObject({ service: 'ultravox', field: 'api_key', ok: true });
    expect(JSON.stringify(event)).not.toContain(secret);
  });

  it('chave recusada pela Ultravox: o teste grava a falha, sem a chave', async () => {
    await vault.put(slot('ultravox', 'api_key'), `invalid_${randomBytes(12).toString('hex')}`);
    const tester = new CredentialTester({
      reader: 'api',
      pool: db.pool('api_rw'),
      env: apiEnv(),
      probes: API_PROBES,
      logger: noopLogger,
    });
    await tester.run({ service: 'ultravox', field: 'api_key' });
    expect(await lastTest('ultravox')).toEqual({
      ok: false,
      message: 'A Ultravox recusou a chave.',
    });
  });

  it('a API não abre outro campo, mesmo com a chave dela', async () => {
    const tester = new CredentialTester({
      reader: 'api',
      pool: db.pool('api_rw'),
      env: apiEnv(),
      probes: API_PROBES,
      logger: noopLogger,
    });
    expect(await tester.run({ service: 'shopify', field: 'token_read' })).toBeNull();
  });
});

describe('Apify (só o processo dos agentes abre)', () => {
  const agentsEnv = () => ({
    NODE_ENV: 'test',
    ALFRED_ENV: 'local',
    CONNECTORS_MODE: 'fake',
    DATABASE_URL: db.url('agents_rw'),
    [VAULT_PRIVATE_KEY_ENV('agents')]: KEYS.agents.privateKey,
  });

  it('o token chega ao processo dos agentes e o teste passa na Apify falsa; recusado também é gravado', async () => {
    const secret = `apify_api_${randomBytes(16).toString('hex')}`;
    await vault.put(slot('apify', 'token_read'), secret);
    const tester = new CredentialTester({
      reader: 'agents',
      pool: db.pool('agents_rw'),
      env: agentsEnv(),
      probes: AGENTS_PROBES,
      logger: noopLogger,
      actor: 'agent:A2',
    });
    expect((await tester.run({ service: 'apify', field: 'token_read' }))?.ok).toBe(true);
    await vault.put(slot('apify', 'token_read'), `invalid_${randomBytes(12).toString('hex')}`);
    await tester.run({ service: 'apify', field: 'token_read' });
    expect(await lastTest('apify')).toEqual({ ok: false, message: 'A Apify recusou o token.' });
  });
});

describe('G-214 · a voz do Jarvis escolhida na tela', () => {
  it('o campo salvo em Conexões chega à API como ULTRAVOX_VOICE; nome fora do formato é recusado na gravação', async () => {
    await vault.put(slot('ultravox', 'voice'), 'Voz-Calma_01');
    const merged = await mergeVaultEnv({ reader: 'api', env: apiEnv(), pool: db.pool('api_rw') });
    expect(merged.report.loaded).toContain('ultravox.voice');
    expect(merged.env.ULTRAVOX_VOICE).toBe('Voz-Calma_01');
    // O formato é conferido antes de cifrar, na tela e na rota (a mesma função do contrato).
    expect(validateCredentialValue(slot('ultravox', 'voice'), 'Voz-Calma_01')).toBeNull();
    expect(validateCredentialValue(slot('ultravox', 'voice'), 'voz com espaço')).toMatch(/formato/);
  });
});
