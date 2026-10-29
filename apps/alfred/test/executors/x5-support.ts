/**
 * A bancada do executor X5, vídeo (T-506): a bancada de vídeo (Postgres 17 real, política e semeador), o provedor FALSO de processo
 * (o mesmo estado da falsa de rede) e o armazenamento em memória, mais os leitores do que o laço deixa no banco. Nada aqui toca
 * provedor, armazenamento ou rede de verdade.
 */
import { expect } from 'vitest';
import { MediaStoreError } from '../../src/connectors/storage/errors';
import { InMemoryMediaStore } from '../../src/connectors/storage/memory';
import type { MediaWriter } from '../../src/connectors/storage/types';
import { VideoProviderCatalog } from '../../src/creatives/video-providers';
import {
  VideoProviderError,
  type VideoProviderErrorReason,
} from '../../src/connectors/video/errors';
import {
  FakeFrameInspector,
  FakeVideoProvider,
  type FakeVideoServer,
} from '../../src/connectors/video/fake';
import type { VideoProvider } from '../../src/connectors/video/types';
import { DEFAULT_X5_SETTINGS, type X5Settings } from '../../src/executors/config';
import { X5Executor, type X5Options, type X5Outcome } from '../../src/executors/x5';
import { captureLogger } from '../helpers';
import {
  createVideoRig,
  ESTIMATE_10S,
  GENEROUS,
  type Seeded,
  type VideoRig,
  type VideoSeed,
} from '../creatives/seed';

/** Os vídeos dos testes duram 10 s: US$ 0,084 por segundo, 84 centavos. */
export const LENGTH_S = 10;
export const COST_MICROS = ESTIMATE_10S;

/** Consulta de 1 em 1 segundo (o `waiting` devolve este número; os testes não esperam por ele). */
export const FAST: X5Settings = Object.freeze({ ...DEFAULT_X5_SETTINGS, pollSeconds: 1 });

export interface CreativeView {
  status: string;
  provider_state: string;
  provider_job_id: string | null;
  resumes: number;
  failure_code: string | null;
  failure_message: string | null;
  cost: number | null;
  media_uri: string | null;
  media_sha256: string | null;
  media_bytes: number | null;
  media_type: string | null;
  media: Record<string, unknown> | null;
  visual: Record<string, unknown> | null;
  submit_started_at: Date | null;
  submitted_at: Date | null;
  generated_at: Date | null;
}

export interface ActionView {
  id: string;
  executor: string;
  idempotency_key: string;
  status: string;
  error: string | null;
  request: Record<string, unknown>;
  response: Record<string, unknown> | null;
  rollback: Record<string, unknown> | null;
  external_ref: string | null;
}

export interface CostView {
  provider: string;
  kind: string;
  units: number;
  cost: number;
  product_id: string | null;
  ref_type: string | null;
  ref_id: string | null;
}

export interface EventView {
  actor: string;
  payload: Record<string, unknown>;
  subject_id: string;
}

export interface X5Bench {
  rig: VideoRig;
  provider: FakeVideoProvider;
  server: FakeVideoServer;
  media: InMemoryMediaStore;
  log: ReturnType<typeof captureLogger>;
  /** O executor padrão: provedor falso de processo, armazenamento em memória, a política de verdade. */
  x5: X5Executor;
  /** Outro executor sobre a mesma bancada, com as peças trocadas. */
  executor(overrides?: Partial<X5Options>): X5Executor;
  /** Um vídeo de 10 s com a proposta liberada pela política. */
  allowed(options?: VideoSeed): Promise<Seeded>;
  /** Um vídeo de 10 s com a proposta aprovada pelo dono. */
  approved(options?: VideoSeed): Promise<Seeded>;
  /** Passadas até o laço devolver algo que não seja `waiting` (no máximo 12). */
  finish(proposalId: string, executor?: X5Executor): Promise<X5Outcome>;
  creative(id: string): Promise<CreativeView>;
  action(proposalId: string): Promise<ActionView | undefined>;
  proposalStatus(proposalId: string): Promise<string>;
  costs(creativeId: string): Promise<CostView[]>;
  events(type: string, subjectId?: string): Promise<EventView[]>;
  /** O vídeo, a ação e a proposta terminaram `failed` com este motivo, e o Ledger contou a falha. */
  expectFailed(seeded: Seeded, outcome: X5Outcome, code: string): Promise<CreativeView>;
  /** Nada foi enviado ao provedor nem cobrado. */
  expectNothingSpent(seeded: Seeded): Promise<void>;
  close(): Promise<void>;
}

export async function createX5Bench(
  options: { settings?: Partial<X5Settings>; queues?: boolean } = {},
): Promise<X5Bench> {
  const rig = await createVideoRig({
    ownerTimeZone: 'Europe/Lisbon',
    ...(options.queues ? { queues: true } : {}),
  });
  await rig.setLimits(GENEROUS);
  const provider = new FakeVideoProvider({ config: rig.catalog.get('fake') });
  const media = new InMemoryMediaStore();
  const log = captureLogger();
  const settings: X5Settings = { ...FAST, ...options.settings };

  const executor = (overrides: Partial<X5Options> = {}): X5Executor =>
    new X5Executor({
      pool: rig.executor(),
      provider,
      catalog: rig.catalog,
      media,
      inspector: new FakeFrameInspector(),
      policy: rig.policy,
      settings,
      logger: log,
      ownerTimeZone: 'Europe/Lisbon',
      ...overrides,
    });
  const x5 = executor();
  const admin = rig.db.admin;

  const bench: X5Bench = {
    rig,
    provider,
    server: provider.server,
    media,
    log,
    x5,
    executor,
    allowed: (seedOptions = {}) =>
      rig.allowed({ lengthS: LENGTH_S, estimate: COST_MICROS, ...seedOptions }),
    approved: (seedOptions = {}) =>
      rig.approved({ lengthS: LENGTH_S, estimate: COST_MICROS, ...seedOptions }),
    async finish(proposalId, runner = x5) {
      for (let pass = 0; pass < 12; pass += 1) {
        const outcome = await runner.run(proposalId);
        if (outcome.kind !== 'waiting') return outcome;
      }
      throw new Error('o vídeo não terminou em 12 passadas');
    },
    async creative(id) {
      const { rows } = await admin.query<CreativeView>(
        `SELECT status, provider_state, provider_job_id, resumes, failure_code, failure_message,
                cost_usd_micros::float8 AS cost, media_uri, media_sha256, media_bytes::float8 AS media_bytes, media_type, media, visual,
                submit_started_at, submitted_at, generated_at
           FROM creatives WHERE id = $1`,
        [id],
      );
      return rows[0] as CreativeView;
    },
    async action(proposalId) {
      const { rows } = await admin.query<ActionView>(
        `SELECT id, executor, idempotency_key, status, error, request, response, rollback, external_ref
           FROM actions WHERE proposal_id = $1`,
        [proposalId],
      );
      return rows[0];
    },
    async proposalStatus(proposalId) {
      const { rows } = await admin.query<{ status: string }>(
        'SELECT status FROM proposals WHERE id = $1',
        [proposalId],
      );
      return rows[0]?.status as string;
    },
    async costs(creativeId) {
      const { rows } = await admin.query<CostView>(
        `SELECT provider, kind, units::float8 AS units, cost_usd_micros::float8 AS cost, product_id, ref_type, ref_id
           FROM cost_ledger WHERE ref_type = 'creative' AND ref_id = $1`,
        [creativeId],
      );
      return rows;
    },
    async events(type, subjectId) {
      const { rows } = await admin.query<EventView>(
        `SELECT actor, payload, subject_id FROM events
          WHERE type = $1 AND ($2::text IS NULL OR subject_id = $2) ORDER BY seq`,
        [type, subjectId ?? null],
      );
      return rows;
    },
    async expectFailed(seeded, outcome, code) {
      expect(outcome).toMatchObject({ kind: 'failed', code });
      const creative = await bench.creative(seeded.creativeId);
      expect(creative).toMatchObject({ status: 'failed', failure_code: code });
      expect(creative.failure_message).toBeTruthy();
      expect(await bench.proposalStatus(seeded.proposalId)).toBe('failed');
      const action = await bench.action(seeded.proposalId);
      expect(action).toMatchObject({ status: 'failed', error: creative.failure_message });
      const failed = await bench.events('creative.failed', seeded.creativeId);
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatchObject({ actor: 'executor:X5', payload: { code } });
      expect(await bench.events('action.failed', action?.id)).toHaveLength(1);
      return creative;
    },
    async expectNothingSpent(seeded) {
      expect(bench.server.counts().accepted).toBe(0);
      expect(await bench.costs(seeded.creativeId)).toHaveLength(0);
      expect(media.putCount).toBe(0);
    },
    close: () => rig.close(),
  };
  return bench;
}

/** O mesmo provedor com partes trocadas (o que falha, o que responde diferente, o que se declara outro). */
export function wrapProvider(
  inner: VideoProvider,
  overrides: Partial<VideoProvider> = {},
): VideoProvider {
  return {
    id: inner.id,
    config: inner.config,
    canLookup: inner.canLookup,
    estimate: (seconds) => inner.estimate(seconds),
    submit: (job) => inner.submit(job),
    lookup: (job) => inner.lookup(job),
    poll: (providerJobId) => inner.poll(providerJobId),
    fetch: (providerJobId, limits) => inner.fetch(providerJobId, limits),
    ...overrides,
  };
}

/** O catálogo com a licença de uso comercial de um provedor confirmada (o dono a confirma em P3; os de verdade nascem sem). */
export function licensed(
  catalog: VideoProviderCatalog,
  id: 'kling' | 'veo' | 'dreamina' | 'fake',
): VideoProviderCatalog {
  return new VideoProviderCatalog({
    kling: catalog.get('kling'),
    veo: catalog.get('veo'),
    dreamina: catalog.get('dreamina'),
    fake: catalog.get('fake'),
    [id]: { ...catalog.get(id), commercial_use_ok: true },
  });
}

/** O armazenamento que se comporta como o de verdade, mas com partes trocadas (o `put` que falha, o `head` que mente). */
export function wrapMedia(inner: InMemoryMediaStore, overrides: Partial<MediaWriter>): MediaWriter {
  return {
    put: (key, bytes, contentType) => inner.put(key, bytes, contentType),
    head: (key) => inner.head(key),
    get: (key, range) => inner.get(key, range),
    ...overrides,
  };
}

export const mediaRefused = (reason: 'unauthorized' | 'rejected'): MediaStoreError =>
  new MediaStoreError(reason, 'o armazenamento recusou (teste)', {
    status: reason === 'unauthorized' ? 403 : 400,
  });

/** Um erro do provedor com o motivo que o teste quer (o texto é de teste: o X5 nunca o repete ao dono). */
export const providerError = (reason: VideoProviderErrorReason): VideoProviderError =>
  new VideoProviderError('fake', reason, 'falha de teste');
