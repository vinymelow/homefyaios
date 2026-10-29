/**
 * O webhook da Evolution sem terminal (T-1118; ADR-053 ponto 5): o executor registra o webhook na instância do dono só quando ela não tem um
 * ou já aponta para a Alfred; um webhook para outro endereço é do dono e NÃO é trocado (INV-006). O registro vai ao Ledger, sem o segredo
 * (INV-008, INV-009). Contra a Evolution falsa em processo e o Postgres de verdade.
 */
import { randomBytes } from 'node:crypto';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEvolutionServer } from '../../src/connectors/evolution/fake';
import { createEvolutionWriter } from '../../src/connectors/evolution/writer';
import { ensureEvolutionWebhook } from '../../src/executors/evolution-webhook';
import { noopLogger } from '../../src/lib/logger';

const URL_OURS = 'https://alfred.homefyshop.online/webhooks/evolution';
/** O segredo de instalação desta execução, sorteado (nada fixo no arquivo, INV-008). */
const SECRET = randomBytes(24).toString('base64url');

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
});
afterAll(async () => {
  await db.close();
});

function rig() {
  const fake = new FakeEvolutionServer();
  const writer = createEvolutionWriter({
    baseUrl: 'https://evolution.exemplo.com',
    instance: fake.instance,
    apiKey: fake.apiKey,
    mode: 'fake',
    fetch: (url, init = {}) => fake.fetch(url, init),
  });
  return { fake, writer };
}

const events = async () =>
  (
    await db.admin.query<{ actor: string; subject_id: string; payload: Record<string, unknown> }>(
      `SELECT actor, subject_id, payload FROM events WHERE type = 'channel.webhook_registered' ORDER BY seq`,
    )
  ).rows;

describe('ensureEvolutionWebhook (ADR-053 ponto 5)', () => {
  it('sem webhook: registra o nosso, com o segredo no cabeçalho, e grava o evento SEM o segredo; de novo: nada a fazer', async () => {
    const { fake, writer } = rig();
    const run = () =>
      ensureEvolutionWebhook({
        pool: db.pool('executor_rw'),
        writer,
        instance: fake.instance,
        registration: { url: URL_OURS, secret: SECRET },
        logger: noopLogger,
      });
    expect(await run()).toEqual({ kind: 'registered' });
    expect(fake.webhook).toMatchObject({
      enabled: true,
      url: URL_OURS,
      headers: { 'X-Evolution-Secret': SECRET },
      byEvents: true,
      events: ['MESSAGES_UPSERT'],
    });
    const recorded = await events();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      actor: 'executor:X3',
      subject_id: 'evolution-webhook',
      payload: { instance: fake.instance, url: URL_OURS },
    });
    expect(JSON.stringify(recorded)).not.toContain(SECRET);
    expect(await run()).toEqual({ kind: 'already' });
    expect(await events()).toHaveLength(1);
  });

  it('um webhook do dono para outro endereço não é trocado (INV-006), e nada vai ao Ledger', async () => {
    const { fake, writer } = rig();
    fake.webhook = {
      enabled: true,
      url: 'https://outra-automacao.exemplo.com/hook',
      headers: {},
      byEvents: false,
      events: ['MESSAGES_UPSERT'],
    };
    const before = (await events()).length;
    expect(
      await ensureEvolutionWebhook({
        pool: db.pool('executor_rw'),
        writer,
        instance: fake.instance,
        registration: { url: URL_OURS, secret: SECRET },
        logger: noopLogger,
      }),
    ).toEqual({ kind: 'other_destination' });
    expect(fake.webhook?.url).toBe('https://outra-automacao.exemplo.com/hook');
    expect(await events()).toHaveLength(before);
  });

  it('a Evolution fora do ar: falha sem derrubar nada (o processo segue)', async () => {
    const writer = createEvolutionWriter({
      baseUrl: 'https://evolution.exemplo.com',
      instance: 'homefy',
      apiKey: 'k'.repeat(20),
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    expect(
      await ensureEvolutionWebhook({
        pool: db.pool('executor_rw'),
        writer,
        instance: 'homefy',
        registration: { url: URL_OURS, secret: SECRET },
        logger: noopLogger,
      }),
    ).toEqual({ kind: 'failed' });
  });
});
