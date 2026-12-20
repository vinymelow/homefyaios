/**
 * O "testar conexão" do cofre (T-707; ADR-045 ponto 8): o processo dono lê a versão vigente AGORA, faz uma chamada só de leitura, e grava
 * o resultado e o evento `credential.tested`. Postgres real; as gravações no cofre são do MESMO código da API.
 *   INV-001  quem testa é o processo dono, com a chave privada dele;
 *   INV-008  nem a linha de teste, nem o evento, nem o log levam o segredo;
 *   INV-011  revogada ou sem credencial, a chamada não acontece.
 */
import { randomBytes } from 'node:crypto';
import { CREDENTIAL_SLOTS, findCredentialSlot, type CredentialReader } from '@homefy/contracts';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCHEDULER_PROBES } from '../../src/credentials/probes';
import { CredentialTester, ledgerMessage, type Probe } from '../../src/credentials/tester';
import { VAULT_PRIVATE_KEY_ENV } from '../../src/credentials/vault-reader';
import { CredentialVault } from '../../src/credentials/vault-store';
import { generateVaultKeyPair } from '../../src/security/vault';
import { captureLogger } from '../helpers';

const READERS: CredentialReader[] = ['executor', 'agents', 'scheduler'];
const KEYS = Object.fromEntries(READERS.map((r) => [r, generateVaultKeyPair()])) as Record<
  CredentialReader,
  ReturnType<typeof generateVaultKeyPair>
>;
const PUBLIC = Object.fromEntries(READERS.map((r) => [r, KEYS[r].publicKey])) as Record<
  CredentialReader,
  string
>;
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
const READ = { service: 'shopify', field: 'token_read' } as const;

function testerWith(probes: Record<string, Probe>, timeoutMs?: number) {
  const logger = captureLogger();
  const tester = new CredentialTester({
    reader: 'scheduler',
    pool: db.pool('scheduler_rw'),
    env: {
      DATABASE_URL: db.url('scheduler_rw'),
      [VAULT_PRIVATE_KEY_ENV('scheduler')]: KEYS.scheduler.privateKey,
      SHOPIFY_TOKEN_READ: 'valor-de-reserva-do-ambiente',
    },
    probes,
    logger,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return { tester, logger };
}

const testRows = async () =>
  (
    await db.admin.query<{ version: number; ok: boolean; message: string }>(
      'SELECT version, ok, message FROM credential_tests ORDER BY tested_at',
    )
  ).rows;
const testedEvents = async () =>
  (
    await db.admin.query<{ actor: string; subject_id: string; payload: Record<string, unknown> }>(
      "SELECT actor, subject_id, payload FROM events WHERE type = 'credential.tested' ORDER BY seq",
    )
  ).rows;

describe('o teste de conexão', () => {
  it('lê a versão vigente do cofre na hora (vence o ambiente), chama a sonda e grava a linha e o evento', async () => {
    const secret = fake('tok');
    await vault.put(slot(READ.service, READ.field), secret);
    let seen: string | undefined;
    const { tester } = testerWith({
      'shopify.token_read': async (env) => {
        seen = env.SHOPIFY_TOKEN_READ;
        return { ok: true, message: 'A loja respondeu.' };
      },
    });
    expect(await tester.run(READ)).toEqual({ ok: true, message: 'A loja respondeu.' });
    expect(seen).toBe(secret);
    expect(await testRows()).toEqual([{ version: 1, ok: true, message: 'A loja respondeu.' }]);
    expect(await testedEvents()).toEqual([
      {
        actor: 'system',
        subject_id: 'shopify.token_read',
        payload: {
          service: 'shopify',
          field: 'token_read',
          version: 1,
          ok: true,
          message: 'A loja respondeu.',
        },
      },
    ]);
  });

  it('depois de girar, o teste usa a versão nova sem reiniciar o processo', async () => {
    await vault.put(slot(READ.service, READ.field), fake('um'));
    const second = fake('dois');
    await vault.put(slot(READ.service, READ.field), second);
    const seen: string[] = [];
    const { tester } = testerWith({
      'shopify.token_read': async (env) => {
        seen.push(env.SHOPIFY_TOKEN_READ ?? '');
        return { ok: true, message: 'ok' };
      },
    });
    await tester.run(READ);
    expect(seen).toEqual([second]);
    expect((await testRows())[0]?.version).toBe(2);
  });

  it('uma sonda que lança vira "falhou" com frase fixa: nem o segredo nem o erro vão para a linha, o evento ou o log', async () => {
    const secret = fake('tok');
    await vault.put(slot(READ.service, READ.field), secret);
    const { tester, logger } = testerWith({
      'shopify.token_read': async (env) => {
        throw new Error(`token ${env.SHOPIFY_TOKEN_READ} recusado pela plataforma`);
      },
    });
    expect(await tester.run(READ)).toEqual({ ok: false, message: 'A chamada de teste falhou.' });
    const everything = JSON.stringify([await testRows(), await testedEvents(), logger.entries]);
    expect(everything).not.toContain(secret);
    expect((await testRows())[0]).toMatchObject({ ok: false });
  });

  it('uma sonda lenta é cortada no prazo e o teste registra a falha', async () => {
    await vault.put(slot(READ.service, READ.field), fake('tok'));
    const { tester } = testerWith(
      { 'shopify.token_read': () => new Promise(() => undefined) },
      200,
    );
    expect(await tester.run(READ)).toEqual({
      ok: false,
      message: 'O serviço não respondeu a tempo.',
    });
  });

  it('credencial revogada: a sonda NÃO roda e o resultado diz que está revogada (INV-011)', async () => {
    await vault.put(slot(READ.service, READ.field), fake('tok'));
    await vault.revoke(slot(READ.service, READ.field));
    let called = false;
    const { tester } = testerWith({
      'shopify.token_read': async () => {
        called = true;
        return { ok: true, message: 'ok' };
      },
    });
    expect(await tester.run(READ)).toEqual({ ok: false, message: 'A credencial está revogada.' });
    expect(called).toBe(false);
  });

  it('sem credencial nunca conectada, ou com campo que este processo não testa: nada é chamado nem registrado', async () => {
    let called = 0;
    const probe: Probe = async () => {
      called += 1;
      return { ok: true, message: 'ok' };
    };
    const { tester } = testerWith({ 'shopify.token_read': probe, 'kling.api_key': probe });
    expect(await tester.run(READ)).toBeNull();
    await vault.put(slot('kling', 'api_key'), fake('tok'));
    expect(await tester.run({ service: 'kling', field: 'api_key' })).toBeNull(); // sem `testReader` no catálogo
    expect(await tester.run({ service: 'inexistente', field: 'campo' })).toBeNull();
    expect(called).toBe(0);
    expect(await testRows()).toEqual([]);
    expect(await testedEvents()).toEqual([]);
  });

  it('sem a chave privada do cofre neste processo, não testa nem registra', async () => {
    await vault.put(slot(READ.service, READ.field), fake('tok'));
    const logger = captureLogger();
    const tester = new CredentialTester({
      reader: 'scheduler',
      pool: db.pool('scheduler_rw'),
      env: { DATABASE_URL: db.url('scheduler_rw') },
      probes: { 'shopify.token_read': async () => ({ ok: true, message: 'ok' }) },
      logger,
    });
    expect(await tester.run(READ)).toBeNull();
    expect(await testRows()).toEqual([]);
  });
});

describe('as sondas do agendador (Shopify e Meta falsas)', () => {
  const fakeEnv = (extra: Record<string, string> = {}): Record<string, string> => ({
    DATABASE_URL: db.url('scheduler_rw'),
    ALFRED_ENV: 'local',
    NODE_ENV: 'development',
    CONNECTORS_MODE: 'fake',
    ...extra,
  });

  it('G-211 · o Ledger não leva o endereço da loja; a tela leva', () => {
    expect(
      ledgerMessage('Conectada: homefy-fixture.myshopify.com, escopos de leitura conferidos.'),
    ).toBe('Conectada: a loja, escopos de leitura conferidos.');
    expect(ledgerMessage('A Meta respondeu: 1 conta legível.')).toBe(
      'A Meta respondeu: 1 conta legível.',
    );
  });

  it('Shopify em modo falso: a loja responde, o token não escreve', async () => {
    const result = await SCHEDULER_PROBES['shopify.token_read']?.(fakeEnv());
    expect(result).toEqual({
      ok: true,
      message: 'Conectada: homefy-fixture.myshopify.com, escopos de leitura conferidos.',
    });
  });

  it('Meta em modo falso: conta legível', async () => {
    const result = await SCHEDULER_PROBES['meta.token_read']?.(fakeEnv());
    expect(result?.ok).toBe(true);
    expect(result?.message).toMatch(/^A Meta respondeu: \d+ contas? (legível|legíveis)\.$/);
  });

  it('só testa o que o catálogo marca como testável', () => {
    const testable = Object.keys(SCHEDULER_PROBES).sort();
    expect(testable).toEqual([
      'meta.ad_account_id',
      'meta.token_read',
      // ADR-074: o token de LEITURA da Página lista os posts publicados.
      'meta_social.page_token_read',
      // ADR-058: o par do app de leitura testa pela mesma leitura de loja e escopos (depois de trocar o par por um token).
      'shopify.client_id',
      'shopify.client_secret',
      'shopify.shop_domain',
      'shopify.token_read',
    ]);
    for (const name of testable) {
      const [service, field] = name.split('.') as [string, string];
      expect(findCredentialSlot(service, field)?.testReader).toBe('scheduler');
    }
    // E o inverso: campo que o catálogo manda o agendador testar tem sonda (senão o botão apareceria e o teste nunca rodaria).
    const promised = CREDENTIAL_SLOTS.filter(
      (s) => 'testReader' in s && s.testReader === 'scheduler',
    ).map((s) => `${s.service}.${s.field}`);
    expect(promised.sort()).toEqual(testable);
  });
});
