/**
 * O worker do "testar conexão" (T-707): o pedido que a API enfileira chega ao processo dono, que testa e grava. Fila (pg-boss) e Postgres reais.
 */
import { randomBytes } from 'node:crypto';
import { findCredentialSlot } from '@homefy/contracts';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { CREDENTIAL_QUEUE_SPECS, credentialTestQueue } from '../../src/credentials/queues';
import { CredentialTester } from '../../src/credentials/tester';
import { VAULT_PRIVATE_KEY_ENV } from '../../src/credentials/vault-reader';
import { CredentialVault } from '../../src/credentials/vault-store';
import { registerCredentialTestWorker } from '../../src/credentials/worker';
import { PgBossQueue } from '../../src/lib/queue';
import { generateVaultKeyPair } from '../../src/security/vault';
import { captureLogger, waitFor } from '../helpers';

const KEYS = {
  executor: generateVaultKeyPair(),
  agents: generateVaultKeyPair(),
  scheduler: generateVaultKeyPair(),
};

let db: TestDatabase;
let queue: PgBossQueue;

beforeEach(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, { queues: [...CREDENTIAL_QUEUE_SPECS] });
  queue = new PgBossQueue({ pool: db.pool('scheduler_rw') });
  await queue.start();
});
afterEach(async () => {
  await queue.stop();
  await db.close();
});

it('consome o pedido da fila, testa com a credencial vigente e registra o resultado; pedido malformado é descartado', async () => {
  const vault = new CredentialVault({
    pool: db.pool('api_rw'),
    publicKeys: {
      executor: KEYS.executor.publicKey,
      agents: KEYS.agents.publicKey,
      scheduler: KEYS.scheduler.publicKey,
    },
  });
  const slot = findCredentialSlot('shopify', 'token_read');
  if (!slot) throw new Error('fora do catálogo');
  await vault.put(slot, `tok_${randomBytes(24).toString('base64url')}`);

  const logger = captureLogger();
  await registerCredentialTestWorker({
    reader: 'scheduler',
    jobs: queue,
    db: db.pool('scheduler_rw'),
    logger,
    pollingIntervalSeconds: 0.5,
    tester: new CredentialTester({
      reader: 'scheduler',
      pool: db.pool('scheduler_rw'),
      env: {
        DATABASE_URL: db.url('scheduler_rw'),
        [VAULT_PRIVATE_KEY_ENV('scheduler')]: KEYS.scheduler.privateKey,
      },
      probes: { 'shopify.token_read': async () => ({ ok: true, message: 'A loja respondeu.' }) },
      logger,
    }),
  });

  await queue.send(credentialTestQueue('scheduler'), { lixo: true });
  // Fila `short`: só um pedido espera por vez, então o válido entra depois que o malformado saiu.
  await waitFor('o descarte do malformado', async () =>
    logger.entries.some((e) => e.msg === 'pedido de teste de credencial malformado descartado'),
  );
  await queue.send(credentialTestQueue('scheduler'), {
    service: 'shopify',
    field: 'token_read',
    requestId: '0199d8c0-0000-7000-8000-000000000001',
  });

  const rows = await waitFor('o resultado do teste', async () => {
    const { rows } = await db.admin.query<{ ok: boolean; version: number }>(
      'SELECT ok, version FROM credential_tests',
    );
    return rows.length > 0 ? rows : undefined;
  });
  expect(rows).toEqual([{ ok: true, version: 1 }]);
}, 30_000);
