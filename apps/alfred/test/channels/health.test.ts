/**
 * A saúde dos canais (ADR-039; G-85): o `alfred-api` olha a caixa de saída e levanta o que o X3 não pode levantar (os eventos de
 * saúde são do ator `system`). Postgres 17 real, papel `api_rw`; as linhas que o X3 deixaria são montadas pelo administrador.
 *   T-405   o envio que falha levanta `health.degraded` (componente `evolution`) e, quando volta, `health.recovered`;
 *   INV-009 o que aconteceu está no Ledger, uma vez por incidente (chave de idempotência).
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ChannelHealthSweeper } from '../../src/channels/health';
import { enqueueOwnerMessage } from '../../src/channels/outbox';
import { PgBossQueue } from '../../src/lib/queue';
import { createRig, type Rig } from '../orchestrator/rig';

let rig: Rig;
let queue: PgBossQueue;
let sweeper: ChannelHealthSweeper;

beforeAll(async () => {
  rig = await createRig();
  queue = new PgBossQueue({ pool: rig.api });
  await queue.start();
  sweeper = new ChannelHealthSweeper({ pool: rig.api, intervalMs: 60_000 });
});
afterAll(async () => {
  await sweeper.stop();
  await queue.stop();
  await rig.close();
});
beforeEach(async () => {
  await rig.admin.query(`DELETE FROM messages WHERE direction = 'out'`);
});

const rows = async <R extends object = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) => (await rig.admin.query<R>(sql, params)).rows;

async function outbox(): Promise<string> {
  const client = await rig.api.connect();
  try {
    await client.query('BEGIN');
    const { id } = await enqueueOwnerMessage(client, queue, {
      kind: 'reply',
      body: 'olá',
      dedupeKey: `health-test:${uuidv7()}`,
    });
    await client.query('COMMIT');
    return id;
  } finally {
    client.release();
  }
}

/** O que o X3 deixaria: a mensagem que falhou de vez, ou a que ainda tenta de novo com o erro gravado. */
async function failing(kind: 'failed' | 'retrying'): Promise<string> {
  const id = await outbox();
  await rig.admin.query(
    `UPDATE messages SET status = 'sending', attempts = 1, send_after = now() WHERE id = $1`,
    [id],
  );
  if (kind === 'failed') {
    await rig.admin.query(
      `UPDATE messages SET status = 'failed', last_error = 'evolution.unavailable (503)' WHERE id = $1`,
      [id],
    );
  } else {
    await rig.admin.query(
      `UPDATE messages SET status = 'queued', last_error = 'evolution.network', send_after = now() + interval '10 seconds' WHERE id = $1`,
      [id],
    );
  }
  return id;
}

async function sent(externalId?: string): Promise<string> {
  const id = await outbox();
  await rig.admin.query(
    `UPDATE messages SET status = 'sending', attempts = 1, send_after = now() WHERE id = $1`,
    [id],
  );
  await rig.admin.query(
    `UPDATE messages SET status = 'sent', external_id = $2, sent_at = now() WHERE id = $1`,
    [id, externalId ?? `WAMID-${id.slice(-8)}`],
  );
  return id;
}

const healthEvents = (component: string) =>
  rows<{ type: string; actor: string; payload: { component: string; detail: string } }>(
    `SELECT type, actor, payload FROM events
      WHERE type IN ('health.degraded', 'health.recovered') AND payload ->> 'component' = $1 ORDER BY seq`,
    [component],
  );

/** Deixa o componente `evolution` saudável (um envio depois de qualquer falha) e o Ledger no estado `recovered`. */
async function healthy(): Promise<void> {
  await sent();
  await sweeper.runOnce();
}

describe('o envio ao WhatsApp (`evolution`)', () => {
  it('sem falha nenhuma, nada acontece', async () => {
    await healthy();
    const before = (await healthEvents('evolution')).length;
    await sent();
    expect(await sweeper.runOnce()).toEqual([]);
    expect(await healthEvents('evolution')).toHaveLength(before);
  });

  it('uma mensagem que falhou de vez levanta `health.degraded` como `system`, uma vez só, mesmo varrendo de novo', async () => {
    await healthy();
    const before = (await healthEvents('evolution')).length;
    const id = await failing('failed');
    expect(await sweeper.runOnce()).toEqual(['evolution:degraded']);
    expect(await sweeper.runOnce()).toEqual([]);
    expect(await sweeper.runOnce()).toEqual([]);

    const events = await healthEvents('evolution');
    expect(events).toHaveLength(before + 1);
    expect(events.at(-1)).toMatchObject({
      type: 'health.degraded',
      actor: 'system',
      payload: {
        component: 'evolution',
        detail: 'o envio ao WhatsApp está falhando (evolution.unavailable (503))',
      },
    });
    // o incidente é identificado pela mensagem que falhou
    const key = await rows<{ idempotency_key: string }>(
      `SELECT idempotency_key FROM events WHERE type = 'health.degraded' AND payload ->> 'component' = 'evolution' ORDER BY seq DESC LIMIT 1`,
    );
    expect(key[0]?.idempotency_key).toBe(`health:evolution:degraded:${id}`);
  });

  it('a mensagem que ainda tenta de novo (com o erro gravado) também conta como problema', async () => {
    await healthy();
    await failing('retrying');
    expect(await sweeper.runOnce()).toEqual(['evolution:degraded']);
  });

  it('quando uma mensagem sai depois da falha, levanta `health.recovered` — uma vez por incidente', async () => {
    await healthy();
    await failing('failed');
    await sweeper.runOnce();
    await sent();
    expect(await sweeper.runOnce()).toEqual(['evolution:recovered']);
    expect(await sweeper.runOnce()).toEqual([]);

    const events = await healthEvents('evolution');
    expect(events.at(-2)?.type).toBe('health.degraded');
    expect(events.at(-1)).toMatchObject({
      type: 'health.recovered',
      payload: { detail: 'o envio ao WhatsApp voltou ao normal' },
    });
  });

  it('um novo incidente depois da recuperação levanta um novo `degraded`', async () => {
    await healthy();
    const before = (await healthEvents('evolution')).length;
    await failing('failed');
    expect(await sweeper.runOnce()).toEqual(['evolution:degraded']);
    expect(await healthEvents('evolution')).toHaveLength(before + 1);
  });

  it('falha mais antiga que o último envio bem-sucedido não conta (um sucesso depois apaga o problema)', async () => {
    await failing('failed');
    await sent(); // o sucesso é mais novo que a falha
    const changes = await sweeper.runOnce();
    expect(changes).not.toContain('evolution:degraded');
  });
});

describe('a Evolution fora do contrato (`evolution-contract`)', () => {
  it('um envio aceito sem o id da mensagem levanta o aviso (só no Jarvis) e o apaga quando passa de 24 h', async () => {
    const id = await sent('x3-unknown:abc');
    expect(await sweeper.runOnce()).toContain('evolution-contract:degraded');
    expect((await healthEvents('evolution-contract')).at(-1)).toMatchObject({
      type: 'health.degraded',
      payload: { detail: 'a Evolution aceitou o envio mas respondeu fora do contrato da v2.3' },
    });

    await rig.admin.query(
      `UPDATE messages SET sent_at = now() - interval '25 hours' WHERE id = $1`,
      [id],
    );
    expect(await sweeper.runOnce()).toContain('evolution-contract:recovered');
    expect((await healthEvents('evolution-contract')).map((e) => e.type)).toEqual([
      'health.degraded',
      'health.recovered',
    ]);
  });
});

describe('o temporizador', () => {
  it('só roda uma varredura por vez (chamadas simultâneas se fundem) e para limpo', async () => {
    await failing('failed');
    const [a, b] = await Promise.all([sweeper.runOnce(), sweeper.runOnce()]);
    expect(a).toBe(b); // a mesma promessa
    sweeper.start();
    sweeper.start(); // idempotente
    await sweeper.stop();
  });

  it('uma falha na varredura vai para o log e não derruba o processo', async () => {
    const broken = new ChannelHealthSweeper({
      pool: { connect: () => Promise.reject(new Error('banco fora')) } as never,
      intervalMs: 60_000,
    });
    await expect(broken.runOnce()).resolves.toEqual([]);
  });
});
