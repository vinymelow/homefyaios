/**
 * O agendamento e o worker da ingestão (M6; ADR-047 ponto 8; INV-014), com a fila de verdade (pg-boss) e o Postgres de verdade:
 * oito passadas por dia, no fuso da loja; o worker ingere e acorda o E1; com o kill switch no nível 3 nada é lido.
 */
import { raiseKillswitch } from '@homefy/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAdsConfig, loadAdsConfig, AdsConfigError } from '../../src/ads/config';
import { ADS_QUEUES } from '../../src/ads/queues';
import { adsSchedules, registerAdsWorkers } from '../../src/ads/workers';
import { dueOf } from '../../src/jobs/daily';
import { PgBossQueue } from '../../src/lib/queue';
import { waitFor } from '../helpers';
import { createAdsBench, metric, type AdsBench } from './bench';

describe('knowledge/ops/ads.yaml', () => {
  it('é válido: oito passadas por dia (a cada 3 h), janela de 7 dias e prazo de dado velho de 4 h', () => {
    const config = loadAdsConfig();
    expect(config.ingest.at).toHaveLength(8);
    expect(config.ingest.lookback_days).toBe(7);
    expect(config.ingest.stale_after_minutes).toBe(240);
    // oito passadas a cada 3 horas: a diferença entre duas vizinhas é sempre de 180 minutos
    const minutes = config.ingest.at.map((hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3)));
    minutes.forEach((m, i) => expect((minutes[(i + 1) % 8]! - m + 1440) % 1440).toBe(180));
  });

  it.each([
    [
      'horário fora do formato',
      'ingest:\n  at: ["25:00"]\n  lookback_days: 7\n  stale_after_minutes: 240\n',
    ],
    [
      'horário repetido',
      'ingest:\n  at: ["03:20", "03:20"]\n  lookback_days: 7\n  stale_after_minutes: 240\n',
    ],
    ['janela zero', 'ingest:\n  at: ["03:20"]\n  lookback_days: 0\n  stale_after_minutes: 240\n'],
    [
      'campo desconhecido',
      'ingest:\n  at: ["03:20"]\n  lookback_days: 7\n  stale_after_minutes: 240\n  extra: 1\n',
    ],
  ])('recusa %s, com a lista dos problemas', (_name, body) => {
    expect(() => parseAdsConfig(`version: 1\n${body}`)).toThrow(AdsConfigError);
  });

  it('YAML quebrado e versão errada também', () => {
    expect(() => parseAdsConfig('a: [')).toThrow(AdsConfigError);
    expect(() => parseAdsConfig('version: 2\ningest: {}')).toThrow(AdsConfigError);
  });
});

describe('adsSchedules', () => {
  it('uma ocorrência por horário, com nome estável e a fila da ingestão, no fuso da loja', () => {
    const schedules = adsSchedules(loadAdsConfig(), 'America/Denver');
    expect(schedules.map((s) => s.name)).toEqual([
      'ads.ingest.0020',
      'ads.ingest.0320',
      'ads.ingest.0620',
      'ads.ingest.0920',
      'ads.ingest.1220',
      'ads.ingest.1520',
      'ads.ingest.1820',
      'ads.ingest.2120',
    ]);
    expect(new Set(schedules.map((s) => s.name)).size).toBe(8);
    expect(
      schedules.every((s) => s.queue === ADS_QUEUES.ingest && s.timeZone === 'America/Denver'),
    ).toBe(true);
  });

  it('a ocorrência mais recente de 15:20 em Denver, às 21:00 UTC de outubro, é às 21:20 UTC (15:20 MDT)', () => {
    const at1520 = adsSchedules(loadAdsConfig(), 'America/Denver').find((s) => s.at === '15:20')!;
    expect(dueOf(at1520, new Date('2026-10-21T22:00:00Z')).toISOString()).toBe(
      '2026-10-21T21:20:00.000Z',
    );
  });
});

describe('o worker', () => {
  let t: AdsBench;
  let queue: PgBossQueue;
  beforeEach(async () => {
    t = await createAdsBench({ queues: true });
    queue = new PgBossQueue({ pool: t.scheduler });
    await queue.start();
  });
  afterEach(async () => {
    await queue.stop();
    await t.close();
  });

  it('ingere o que a fila pede e acorda o E1 com o resumo da passada', async () => {
    t.seedTree();
    t.fake.setMetric('s1', '2026-10-20', metric());
    const woke: number[] = [];
    await registerAdsWorkers({
      jobs: queue,
      db: t.scheduler,
      ingest: t.ingest(),
      afterIngest: async (summary) => {
        woke.push(summary.accounts[0]?.revisions ?? -1);
      },
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    expect(await queue.send(ADS_QUEUES.ingest, { trigger: 'manual' })).not.toBeNull();
    await waitFor('a ingestão rodar', async () => (await t.count('metrics_daily')) === 1, {
      timeoutMs: 40_000,
      everyMs: 200,
    });
    await waitFor('o E1 acordar', async () => woke.length === 1, {
      timeoutMs: 10_000,
      everyMs: 100,
    });
    expect(woke).toEqual([1]);
  });

  it('a fila `short` recusa um segundo pedido enquanto o primeiro espera (não acumula passadas)', async () => {
    const first = await queue.send(ADS_QUEUES.ingest, { trigger: 'schedule' });
    const second = await queue.send(ADS_QUEUES.ingest, { trigger: 'schedule' });
    expect(first).not.toBeNull();
    expect(second).toBeNull();
  });

  it('com o kill switch no nível 3 nada é lido da Meta e o job fica adiado (INV-014)', async () => {
    t.seedTree();
    t.fake.setMetric('s1', '2026-10-20', metric());
    await raiseKillswitch(t.db.pool('api_rw'), {
      level: 3,
      reason: 'teste da ingestão',
      actor: 'operator',
    });
    await registerAdsWorkers({
      jobs: queue,
      db: t.scheduler,
      ingest: t.ingest(),
      logger: t.log,
      pollingIntervalSeconds: 0.5,
    });
    await queue.send(ADS_QUEUES.ingest, { trigger: 'manual' });
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(await t.count('metrics_daily')).toBe(0);
    expect(t.fake.calls).toHaveLength(0);
    // o job foi adiado, não perdido: ao baixar o kill switch, a ingestão acontece
    await t.db.admin.query(
      `SELECT lower_killswitch(0::smallint, 'teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
    );
    await waitFor('a ingestão adiada rodar', async () => (await t.count('metrics_daily')) === 1, {
      timeoutMs: 60_000,
      everyMs: 500,
    });
  });
});
