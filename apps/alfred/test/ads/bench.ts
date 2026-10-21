/**
 * A bancada dos testes dos anúncios (M6; ADR-047): Postgres 17 real, a Meta FALSA em processo (o MESMO cliente MCP, sem rede) e um relógio
 * que o teste move. Um banco NOVO por bancada. Nada aqui toca a Meta de verdade.
 */
import { uuidv7 } from '@homefy/core';
import type { Pool } from '@homefy/db';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { createMetaReaderFor } from '../../src/connectors/meta';
import { FakeMeta, inProcessMetaFetch } from '../../src/connectors/meta/fake/server';
import type { AdsConfig } from '../../src/ads/config';
import { AdsIngest } from '../../src/ads/ingest';
import { allQueueSpecs } from '../../src/queues';
import { captureLogger } from '../helpers';

export const ACCOUNT = 'act_1000000000001';
export const EUR_ACCOUNT = 'act_2000000000002';

export const INGEST_CONFIG: AdsConfig['ingest'] = {
  at: ['00:20', '03:20', '06:20', '09:20', '12:20', '15:20', '18:20', '21:20'],
  lookback_days: 3,
  stale_after_minutes: 240,
};

export interface AdsBench {
  db: TestDatabase;
  scheduler: Pool;
  fake: FakeMeta;
  log: ReturnType<typeof captureLogger>;
  /** O relógio da ingestão; o teste o move. */
  now: Date;
  ingest(accountIds?: readonly string[]): AdsIngest;
  /** Define (ou troca) um limite do dono, como `operator`. */
  setLimit(key: string, value: number): Promise<void>;
  /** Uma campanha, um conjunto e um anúncio na Meta falsa, como se o dono os tivesse criado à mão. Devolve os ids. */
  seedTree(account?: string, prefix?: string): { campaign: string; adset: string; ad: string };
  rows(entityExternalId: string): Promise<MetricRow[]>;
  count(table: string): Promise<number>;
  events(type: string): Promise<{ subject_id: string; payload: Record<string, unknown> }[]>;
  close(): Promise<void>;
}

export interface MetricRow {
  day_label: string;
  revision: number;
  day_closed: boolean;
  spend_cents: number;
  impressions: number;
  clicks: number;
  add_to_carts: number;
  checkouts: number;
  purchases: number;
  revenue_cents: number;
  frequency_milli: number;
}

export async function createAdsBench(
  options: { now?: Date; queues?: boolean } = {},
): Promise<AdsBench> {
  const db = await createTestDatabase();
  if (options.queues) await installQueueSchema(db.admin, { queues: allQueueSpecs() });
  const fake = new FakeMeta();
  const log = captureLogger();
  const scheduler = db.pool('scheduler_rw');
  const bench: AdsBench = {
    db,
    scheduler,
    fake,
    log,
    now: options.now ?? new Date('2026-10-21T15:00:00Z'),
    ingest(accountIds = []) {
      const reader = createMetaReaderFor(
        { mode: 'fake', accountIds },
        { fake, fetch: inProcessMetaFetch(fake) as never },
      );
      if (reader === null) throw new Error('leitor da Meta ausente');
      return new AdsIngest({
        pool: scheduler,
        reader,
        accountIds,
        config: INGEST_CONFIG,
        logger: log,
        clock: () => bench.now,
      });
    },
    async setLimit(key, value) {
      await db.admin.query(
        `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, value],
      );
    },
    seedTree(account = ACCOUNT, prefix = '') {
      const ids = { campaign: `${prefix}c1`, adset: `${prefix}s1`, ad: `${prefix}a1` };
      fake.seedEntity({
        id: ids.campaign,
        accountId: account,
        level: 'campaign',
        parentId: null,
        name: 'TEST',
        status: 'PAUSED',
        dailyBudget: null,
      });
      fake.seedEntity({
        id: ids.adset,
        accountId: account,
        level: 'adset',
        parentId: ids.campaign,
        name: 'conceito 1',
        status: 'PAUSED',
        dailyBudget: '15.00',
      });
      fake.seedEntity({
        id: ids.ad,
        accountId: account,
        level: 'ad',
        parentId: ids.adset,
        name: 'conceito 1 · gancho 1',
        status: 'PAUSED',
        dailyBudget: null,
      });
      return ids;
    },
    async rows(entityExternalId) {
      const { rows } = await db.admin.query<MetricRow>(
        `SELECT m.day_label, m.revision, m.day_closed, m.spend_cents::int, m.impressions::int, m.clicks::int, m.add_to_carts::int,
                m.checkouts::int, m.purchases::int, m.revenue_cents::int, m.frequency_milli
           FROM metrics_daily m JOIN ad_entities e ON e.id = m.entity_id
          WHERE e.external_id = $1 ORDER BY m.day_label, m.revision`,
        [entityExternalId],
      );
      return rows;
    },
    async count(table) {
      const { rows } = await db.admin.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${table}`,
      );
      return Number(rows[0]?.n ?? 0);
    },
    async events(type) {
      const { rows } = await db.admin.query<{
        subject_id: string;
        payload: Record<string, unknown>;
      }>(`SELECT subject_id, payload FROM events WHERE type = $1 ORDER BY seq`, [type]);
      return rows;
    },
    close: () => db.close(),
  };
  return bench;
}

export const newId = uuidv7;

/** Uma linha de insights como a Meta a devolve (texto decimal), com padrões que o teste sobrescreve. */
export const metric = (over: Partial<Parameters<FakeMeta['setMetric']>[2]> = {}) => ({
  spend: '27.65',
  impressions: 41_200,
  clicks: 480,
  addToCart: 31,
  checkout: 12,
  purchases: 3,
  purchaseValue: '89.70',
  frequency: '1.42',
  ...over,
});
