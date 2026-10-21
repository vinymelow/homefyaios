/**
 * A bancada dos testes dos ativos da página (M5b; ADR-046): Postgres 17 real, a política de verdade, o provedor de imagem FALSO de processo e o
 * armazenamento em memória. Um ativo `requested` com a proposta `image.generate` na forma em que o motor do scheduler a cria, e os leitores do
 * que o laço deixa no banco. Nada aqui toca provedor, armazenamento ou rede de verdade.
 *
 * Um banco NOVO por bancada: o livro de custos é só-acréscimo e o que um teste deixa em voo contaria no seguinte.
 */
import { uuidv7 } from '@homefy/core';
import type { Pool } from '@homefy/db';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import type { PolicyConfig } from '@homefy/policy';
import { expect } from 'vitest';
import { FakeImageProvider } from '../../src/connectors/image/fake';
import type { ImageProvider } from '../../src/connectors/image/types';
import { InMemoryMediaStore } from '../../src/connectors/storage/memory';
import type { MediaWriter } from '../../src/connectors/storage/types';
import { DEFAULT_X5_SETTINGS, type X5Settings } from '../../src/executors/config';
import {
  X5ImageExecutor,
  type ImageOutcome,
  type X5ImageOptions,
} from '../../src/executors/x5-images';
import {
  loadImageProviders,
  type ImageProviderCatalog,
} from '../../src/page-assets/image-providers';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { allQueueSpecs } from '../../src/queues';
import { captureLogger } from '../helpers';

export const PRICE_MICROS = 40_000; // US$ 0,04 por imagem (a falsa)
export const REFERENCE_URL = 'https://supplier.example/img/rack-1.jpg';
export const FACT = '0197a5c0-0000-7000-8000-0000000000f1';

/** Os tetos da página e os gerais, folgados: a imagem passa sem cartão. */
export const GENEROUS_SITE = {
  siteImage: 10,
  siteDaily: 500,
  siteProduct: 500,
  daily: 4_000,
  product: 50_000_000,
};

export type SiteLimits = Partial<typeof GENEROUS_SITE>;

const LIMIT_KEYS: Record<keyof typeof GENEROUS_SITE, string> = {
  siteImage: 'ai.site.image_max_cents',
  siteDaily: 'ai.site.daily_cap_cents',
  siteProduct: 'ai.site.per_product_cap_cents',
  daily: 'ai.daily_cap_cents',
  product: 'ai.cost_per_product_cap_micros',
};

export const blueprintItem = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  slot: 'v1',
  kind: 'image',
  section: 'visual_proof',
  purpose: 'Mostra o produto em uso.',
  width: 1024,
  height: 768,
  alt: 'Rack on a fridge shelf',
  variant: null,
  fact_ids: [FACT],
  reference: { url: REFERENCE_URL, role: 'in_scale' },
  text_on_image: null,
  ...over,
});

/** Uma cópia (CopyDoc) mínima e válida, com o roteiro visual dado. */
export const copyDoc = (items: Record<string, unknown>[]): Record<string, unknown> => ({
  status: 'THIN_FACTS', // o recipiente mínimo que o contrato aceita; o roteiro visual é o que o teste usa
  strategy: {
    awareness: 'problem_aware',
    angle: 'a',
    backup_angle: 'b',
    offer: { offer_id: null, bundle: null, guarantee: null },
    season_frame: null,
    rationale: 'r',
    evidence_refs: [],
  },
  page: {
    headline: '',
    subheadline: '',
    benefits: [],
    how_it_works: [],
    use_cases: [],
    objections: [],
    faq: [],
    shipping_line: '',
    guarantee_line: null,
    cta: '',
  },
  ad_blocks: {
    headlines_by_awareness: { problem_aware: [], solution_aware: [], product_aware: [] },
    primary_texts: { short: '', medium: '', long: '' },
  },
  seo: { title_tag: '', meta_description: '' },
  dropped_claims: [],
  facts_needed: ['x'],
  visual_blueprint: items,
});

export interface AssetSeed {
  productId?: string;
  /** O item do roteiro que o ativo cumpre (padrão: 1024×768, com referência). */
  item?: Record<string, unknown>;
  provider?: 'fake' | 'openai' | 'google';
  estimate?: number;
  /** O que a PROPOSTA diz, quando difere do ativo (os testes de proposta inconsistente). */
  payloadProvider?: 'fake' | 'openai' | 'google';
  payloadWidth?: number;
  payloadHeight?: number;
  payloadEstimate?: number;
  targetAsset?: string;
  targetProduct?: string;
}

export interface SeededAsset {
  productId: string;
  copyId: string;
  assetId: string;
  proposalId: string;
  clientRef: string;
}

export interface AssetView {
  status: string;
  failure_code: string | null;
  failure_message: string | null;
  cost: number | null;
  media_uri: string | null;
  media_sha256: string | null;
  media_bytes: number | null;
  media_type: string | null;
  media_width: number | null;
  media_height: number | null;
  submit_started_at: Date | null;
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

export interface EventView {
  actor: string;
  payload: Record<string, unknown>;
  subject_id: string;
}

export interface AssetBench {
  db: TestDatabase;
  catalog: ImageProviderCatalog;
  policy: PolicyConfig;
  provider: FakeImageProvider;
  media: InMemoryMediaStore;
  log: ReturnType<typeof captureLogger>;
  /** O motor com a política de verdade. */
  engine: PolicyEngine;
  /** O executor padrão: provedor falso de processo, armazenamento em memória, a política de verdade. */
  x5: X5ImageExecutor;
  /** Outro executor sobre a mesma bancada, com as peças trocadas. */
  executor(overrides?: Partial<X5ImageOptions>): X5ImageExecutor;
  api(): Pool;
  scheduler(): Pool;
  setLimits(limits: SiteLimits): Promise<void>;
  /** O ativo `requested` com a proposta `pending_policy`. */
  seed(options?: AssetSeed): Promise<SeededAsset>;
  decide(proposalId: string): Promise<Awaited<ReturnType<PolicyEngine['evaluateProposal']>>>;
  /** `seed` + a política LIBERA (ALLOW). Os tetos precisam estar definidos. */
  allowed(options?: AssetSeed): Promise<SeededAsset>;
  asset(id: string): Promise<AssetView>;
  action(proposalId: string): Promise<ActionView | undefined>;
  proposalStatus(proposalId: string): Promise<string>;
  costs(
    assetId: string,
  ): Promise<
    { provider: string; kind: string; units: number; cost: number; product_id: string | null }[]
  >;
  events(type: string, subjectId?: string): Promise<EventView[]>;
  /** O ativo, a ação e a proposta terminaram `failed` com este motivo, e o Ledger contou a falha. */
  expectFailed(seeded: SeededAsset, outcome: ImageOutcome, code: string): Promise<AssetView>;
  /** Nada foi enviado ao provedor nem cobrado nem guardado. */
  expectNothingSpent(seeded: SeededAsset): Promise<void>;
  close(): Promise<void>;
}

export async function createAssetBench(
  options: {
    settings?: Partial<X5Settings>;
    catalog?: ImageProviderCatalog;
    clock?: () => Date;
    /** Cria as filas do pg-boss (o migrador as cria em produção): para quem sobe workers. */
    queues?: boolean;
  } = {},
): Promise<AssetBench> {
  const db = await createTestDatabase();
  if (options.queues) await installQueueSchema(db.admin, { queues: allQueueSpecs() });
  const catalog = options.catalog ?? loadImageProviders();
  const policy = loadPolicyConfig();
  const api = (): Pool => db.pool('api_rw');
  const scheduler = (): Pool => db.pool('scheduler_rw');
  const executorPool = (): Pool => db.pool('executor_rw');
  const provider = new FakeImageProvider({ priceUsdMicros: PRICE_MICROS });
  const media = new InMemoryMediaStore();
  const log = captureLogger();
  const settings: X5Settings = { ...DEFAULT_X5_SETTINGS, ...options.settings };
  const engine = new PolicyEngine({
    pool: api(),
    config: policy,
    imageProviders: catalog,
    ownerTimeZone: 'Europe/Lisbon',
    ...(options.clock ? { clock: options.clock } : {}),
  });
  const executor = (overrides: Partial<X5ImageOptions> = {}): X5ImageExecutor =>
    new X5ImageExecutor({
      pool: executorPool(),
      provider: provider as ImageProvider,
      catalog,
      media: media as MediaWriter,
      policy,
      settings,
      logger: log,
      ownerTimeZone: 'Europe/Lisbon',
      ...(options.clock ? { clock: options.clock } : {}),
      ...overrides,
    });
  const x5 = executor();
  const admin = db.admin;
  let seq = 0;

  const setLimits = async (limits: SiteLimits): Promise<void> => {
    for (const [name, value] of Object.entries(limits)) {
      await admin.query(
        `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [LIMIT_KEYS[name as keyof typeof LIMIT_KEYS], value],
      );
    }
  };

  const seed = async (seedOptions: AssetSeed = {}): Promise<SeededAsset> => {
    seq += 1;
    const productId = seedOptions.productId ?? uuidv7();
    if (seedOptions.productId === undefined) {
      await admin.query(`INSERT INTO products (id, title, stage) VALUES ($1, $2, 'COPY')`, [
        productId,
        `Produto ${seq}`,
      ]);
    }
    const item = blueprintItem({ slot: `v${seq}`, ...seedOptions.item });
    const copyId = uuidv7();
    await admin.query(
      `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
       VALUES ($1, $2, 'copy', $3, 'draft', $4::jsonb, 'h')`,
      [copyId, productId, seq, JSON.stringify(copyDoc([item]))],
    );
    const assetId = uuidv7();
    const clientRef = `hfy-img-${assetId}`;
    const provider_ = seedOptions.provider ?? 'fake';
    const estimate = seedOptions.estimate ?? PRICE_MICROS;
    const reference = item.reference as { url: string; role: string };
    await scheduler().query(
      `INSERT INTO page_assets
         (id, product_id, copy_artifact_id, slot, kind, section, purpose, width, height, alt, variant, fact_ids,
          reference_url, reference_role, text_on_image, provider, estimate_usd_micros, client_ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULL, $11::uuid[], $12, $13, NULL, $14, $15, $16)`,
      [
        assetId,
        productId,
        copyId,
        item.slot,
        item.kind,
        item.section,
        item.purpose,
        item.width,
        item.height,
        item.alt,
        [FACT],
        reference.url,
        reference.role,
        provider_,
        estimate,
        clientRef,
      ],
    );
    const proposalId = uuidv7();
    await api().query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'operator', 'image.generate', $2::jsonb, $3::jsonb, 'imagem de teste', 'low', $4, $5)`,
      [
        proposalId,
        JSON.stringify({
          type: 'page_asset',
          assetId: seedOptions.targetAsset ?? assetId,
          productId: seedOptions.targetProduct ?? productId,
        }),
        JSON.stringify({
          assetId,
          provider: seedOptions.payloadProvider ?? provider_,
          width: seedOptions.payloadWidth ?? item.width,
          height: seedOptions.payloadHeight ?? item.height,
          estimateUsdMicros: seedOptions.payloadEstimate ?? estimate,
        }),
        Math.ceil(estimate / 10_000),
        // O banco confere `expires_at > created_at` com o relógio de VERDADE.
        new Date(Date.now() + 48 * 3_600_000),
      ],
    );
    await scheduler().query(
      `UPDATE page_assets SET status = 'requested', proposal_id = $2 WHERE id = $1`,
      [assetId, proposalId],
    );
    return { productId, copyId, assetId, proposalId, clientRef };
  };

  const decide = (proposalId: string) => engine.evaluateProposal(proposalId);

  const allowed = async (seedOptions: AssetSeed = {}): Promise<SeededAsset> => {
    const seeded = await seed(seedOptions);
    const result = await decide(seeded.proposalId);
    if (!result.evaluated || result.decision !== 'ALLOW') {
      throw new Error(`esperava ALLOW, e a política respondeu ${JSON.stringify(result)}`);
    }
    return seeded;
  };

  const bench: AssetBench = {
    db,
    catalog,
    policy,
    provider,
    media,
    log,
    engine,
    x5,
    executor,
    api,
    scheduler,
    setLimits,
    seed,
    decide,
    allowed,
    async asset(id) {
      const { rows } = await admin.query<AssetView>(
        `SELECT status, failure_code, failure_message, cost_usd_micros::float8 AS cost, media_uri, media_sha256,
                media_bytes::float8 AS media_bytes, media_type, media_width, media_height, submit_started_at, generated_at
           FROM page_assets WHERE id = $1`,
        [id],
      );
      return rows[0] as AssetView;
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
    async costs(assetId) {
      const { rows } = await admin.query(
        `SELECT provider, kind, units::float8 AS units, cost_usd_micros::float8 AS cost, product_id
           FROM cost_ledger WHERE ref_type = 'page_asset' AND ref_id = $1`,
        [assetId],
      );
      return rows as never;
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
      const asset = await bench.asset(seeded.assetId);
      expect(asset).toMatchObject({ status: 'failed', failure_code: code });
      expect(asset.failure_message).toBeTruthy();
      expect(await bench.proposalStatus(seeded.proposalId)).toBe('failed');
      const action = await bench.action(seeded.proposalId);
      expect(action).toMatchObject({ status: 'failed', error: asset.failure_message });
      const failed = await bench.events('page.asset.failed', seeded.assetId);
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatchObject({ actor: 'executor:X5', payload: { code } });
      expect(await bench.events('action.failed', action?.id)).toHaveLength(1);
      return asset;
    },
    async expectNothingSpent(seeded) {
      expect(provider.calls).toHaveLength(0);
      expect(await bench.costs(seeded.assetId)).toHaveLength(0);
      expect(media.putCount).toBe(0);
    },
    close: () => db.close(),
  };
  return bench;
}

/**
 * Um ativo JÁ gerado (com arquivo no armazenamento dado), para quem testa a leitura (a biblioteca, o cartão dos ativos) sem rodar o X5. Anda pelos
 * mesmos estados que o banco exige (planned → requested → generating → generated), como o administrador do teste.
 */
export async function seedGeneratedAsset(
  admin: Pool,
  store: InMemoryMediaStore,
  options: {
    productId: string;
    slot?: string;
    bytes: Uint8Array;
    mime?: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
    width?: number;
    height?: number;
    alt?: string;
    provider?: 'fake' | 'openai' | 'google';
    status?: 'generated' | 'approved' | 'rejected';
    copyId?: string;
    costMicros?: number;
  },
): Promise<{ assetId: string; copyId: string; key: string; sha256: string }> {
  const { createHash } = await import('node:crypto');
  const { assetKey } = await import('../../src/connectors/storage/key');
  const copyId = options.copyId ?? uuidv7();
  const slot = options.slot ?? 'v1';
  const width = options.width ?? 1024;
  const height = options.height ?? 768;
  if (options.copyId === undefined) {
    await admin.query(
      `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
       VALUES ($1, $2, 'copy', (SELECT coalesce(max(version), 0) + 1 FROM artifacts WHERE product_id = $2 AND kind = 'copy'), 'draft', $3::jsonb, 'h')`,
      [
        copyId,
        options.productId,
        JSON.stringify(copyDoc([blueprintItem({ slot, width, height })])),
      ],
    );
  }
  const assetId = uuidv7();
  const proposalId = uuidv7();
  await admin.query(
    `INSERT INTO page_assets
       (id, product_id, copy_artifact_id, slot, kind, section, purpose, width, height, alt, fact_ids, reference_url, reference_role,
        provider, estimate_usd_micros, client_ref)
     VALUES ($1, $2, $3, $4, 'image', 'visual_proof', 'Mostra o produto em uso.', $5, $6, $7, ARRAY[$8]::uuid[], $9, 'in_scale', $10, $11, $12)`,
    [
      assetId,
      options.productId,
      copyId,
      slot,
      width,
      height,
      options.alt ?? 'Rack on a fridge shelf',
      FACT,
      REFERENCE_URL,
      options.provider ?? 'fake',
      PRICE_MICROS,
      `hfy-img-${assetId}`,
    ],
  );
  await admin.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', 'image.generate', $2::jsonb, $3::jsonb, 'imagem de teste', 'low', 4, now() + interval '2 days')`,
    [
      proposalId,
      JSON.stringify({ type: 'page_asset', assetId, productId: options.productId }),
      JSON.stringify({
        assetId,
        provider: options.provider ?? 'fake',
        width,
        height,
        estimateUsdMicros: PRICE_MICROS,
      }),
    ],
  );
  await admin.query(`UPDATE page_assets SET status = 'requested', proposal_id = $2 WHERE id = $1`, [
    assetId,
    proposalId,
  ]);
  await admin.query(
    `UPDATE page_assets SET status = 'generating', submit_started_at = now() WHERE id = $1`,
    [assetId],
  );
  const sha256 = createHash('sha256').update(options.bytes).digest('hex');
  const mime = options.mime ?? 'image/png';
  const key = assetKey({ productId: options.productId, sha256, mediaType: mime });
  await store.put(key, options.bytes, mime);
  await admin.query(
    `UPDATE page_assets SET status = 'generated', cost_usd_micros = $2, media_uri = $3, media_sha256 = $4, media_bytes = $5,
            media_type = $6, media_width = $7, media_height = $8, generated_at = now() WHERE id = $1`,
    [
      assetId,
      options.costMicros ?? PRICE_MICROS,
      `r2:${key}`,
      sha256,
      options.bytes.byteLength,
      mime,
      width,
      height,
    ],
  );
  const wanted = options.status ?? 'generated';
  if (wanted !== 'generated') {
    await admin.query(`UPDATE page_assets SET status = $2, decided_at = now() WHERE id = $1`, [
      assetId,
      wanted,
    ]);
  }
  return { assetId, copyId, key, sha256 };
}
