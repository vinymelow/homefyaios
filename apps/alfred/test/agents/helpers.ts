/**
 * Bancada dos testes de agentes: Postgres 17 real, o papel `agents_rw` como o runtime o usa e dados semeados pelo administrador.
 * Nada aqui chama modelo nem rede: o buscador é o de fixtures.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FactClass } from '@homefy/contracts/agents';
import { uuidv7 } from '@homefy/core';
import type { Pool } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import type { AgentId } from '../../src/agents/definitions';
import type { ToolContext } from '../../src/agents/tools/context';
import { FixturePageFetcher } from '../../src/agents/web/fixture-fetcher';
import { resourceRoot } from '../../src/lib/resources';
import { captureLogger } from '../helpers';

export interface AgentRig {
  db: TestDatabase;
  /** O papel do runtime de agentes. */
  agents: Pool;
  api: Pool;
  admin: Pool;
  close(): Promise<void>;
}

export async function createAgentRig(): Promise<AgentRig> {
  const db = await createTestDatabase();
  return {
    db,
    agents: db.pool('agents_rw'),
    api: db.pool('api_rw'),
    admin: db.admin,
    close: () => db.close(),
  };
}

export const NOW = new Date('2026-10-11T18:00:00Z');

export const INTAKE = {
  sourceUrl: 'https://supplier.example/item/fridge-rack',
  supplier: 'cj',
  market: 'US',
  notes: 'herói do Q4',
  unitCostCents: 610,
  sourceMode: 'owner_submission' as const,
  discovery: null,
};

export interface SeedProduct {
  title?: string;
  stage?: string;
  supplier?: string | null;
  vendor?: string | null;
  productType?: string | null;
  tags?: string[];
  category?: string | null;
  priceCents?: number | null;
  shopifyGid?: string | null;
  handle?: string | null;
}

/** Um produto (e o fornecedor, se pedido), semeado pelo administrador. */
export async function seedProduct(rig: AgentRig, over: SeedProduct = {}): Promise<string> {
  const id = uuidv7();
  let supplierId: string | null = null;
  if (over.supplier) {
    supplierId = uuidv7();
    await rig.admin.query(`INSERT INTO suppliers (id, name, channel) VALUES ($1, $2, 'cj')`, [
      supplierId,
      over.supplier,
    ]);
  }
  await rig.admin.query(
    `INSERT INTO products (id, title, stage, category, supplier_id, vendor, product_type, tags, price_cents, shopify_gid, handle)
     VALUES ($1, $2, $3::product_stage, $4, $5, $6, $7, $8::text[], $9, $10, $11)`,
    [
      id,
      over.title ?? 'Fridge Storage Rack',
      over.stage ?? 'SUBMITTED',
      over.category ?? null,
      supplierId,
      over.vendor ?? null,
      over.productType ?? null,
      over.tags ?? [],
      over.priceCents ?? null,
      over.shopifyGid ?? null,
      over.handle ?? null,
    ],
  );
  return id;
}

export async function seedEvidence(
  rig: AgentRig,
  productId: string,
  kind: 'supplier_page' | 'competitor' = 'supplier_page',
  extracted: Record<string, unknown> = { title: 'página' },
): Promise<string> {
  const id = uuidv7();
  await rig.admin.query(
    `INSERT INTO evidence (id, product_id, kind, url, fetched_at, content_hash, extracted)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      id,
      productId,
      kind,
      'https://supplier.example/item/fridge-rack',
      NOW,
      'a'.repeat(64),
      JSON.stringify(extracted),
    ],
  );
  return id;
}

export async function seedFact(
  rig: AgentRig,
  productId: string,
  fact: {
    key: string;
    value: string;
    unit?: string | null;
    cls: FactClass;
    evidenceId?: string | null;
    supersededBy?: string | null;
  },
): Promise<string> {
  const id = uuidv7();
  const evidenceId =
    fact.evidenceId !== undefined
      ? fact.evidenceId
      : fact.cls === 'FACT'
        ? await seedEvidence(rig, productId)
        : null;
  await rig.admin.query(
    `INSERT INTO product_facts (id, product_id, key, value, unit, class, evidence_id)
     VALUES ($1, $2, $3, $4, $5, $6::fact_class, $7)`,
    [id, productId, fact.key, fact.value, fact.unit ?? null, fact.cls, evidenceId],
  );
  if (fact.supersededBy) {
    await rig.admin.query('UPDATE product_facts SET superseded_by = $2 WHERE id = $1', [
      id,
      fact.supersededBy,
    ]);
  }
  return id;
}

export async function seedArtifact(
  rig: AgentRig,
  productId: string,
  kind: 'intel_brief' | 'evidence_pack' | 'copy' | 'html',
  version: number,
  content: unknown,
  status = 'draft',
): Promise<string> {
  const id = uuidv7();
  await rig.admin.query(
    `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [id, productId, kind, version, status, JSON.stringify(content), 'b'.repeat(64)],
  );
  return id;
}

export function toolContext(
  rig: AgentRig,
  productId: string,
  over: Partial<ToolContext> = {},
): ToolContext {
  return {
    db: rig.agents,
    productId,
    taskId: uuidv7(),
    agent: 'A1' as AgentId,
    intake: INTAKE,
    inputs: [],
    fetcher: new FixturePageFetcher(undefined, () => NOW),
    apify: null,
    maxFetches: 6,
    now: () => NOW,
    timeZone: 'America/Denver',
    log: captureLogger(),
    ...over,
  };
}

/**
 * Uma cópia da pasta `knowledge/` num diretório temporário, com arquivos trocados: para provar o que a ferramenta faz quando o
 * dono PREENCHE a política (a política real do repositório ainda é TODO). Devolve a raiz e a limpeza.
 */
export function sandboxRoot(overrides: Record<string, string> = {}): {
  root: string;
  cleanup(): void;
} {
  const root = mkdtempSync(join(tmpdir(), 'homefy-knowledge-'));
  cpSync(join(resourceRoot(), 'knowledge'), join(root, 'knowledge'), { recursive: true });
  for (const [path, text] of Object.entries(overrides)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** Uma copy válida pelo contrato do A3: toda frase cita o fato dado (ou a lista de fatos). */
export function makeCopyDoc(
  factIds: string | string[],
  text = 'Holds up to 11 lb (5 kg).',
): Record<string, unknown> {
  const fact_ids = Array.isArray(factIds) ? factIds : [factIds];
  const benefit = (t: string) => ({ text: t, fact_ids });
  return {
    status: 'OK',
    strategy: {
      awareness: 'problem_aware',
      angle: 'organization',
      backup_angle: 'space_saving',
      offer: { offer_id: null, bundle: null, guarantee: null },
      season_frame: null,
      rationale: 'The product solves a cluttered fridge shelf.',
      evidence_refs: [],
    },
    page: {
      headline: 'A tidier fridge shelf',
      subheadline: 'Stack, slide and see everything.',
      benefits: [
        benefit(text),
        benefit('Powder-coated steel body.'),
        benefit('Comes with 4 rubber feet.'),
      ],
      how_it_works: [],
      use_cases: [],
      objections: [],
      faq: [
        { q: 'What is it made of?', a: 'Powder-coated carbon steel.', fact_ids },
        { q: 'How much does it hold?', a: 'Up to 11 lb (5 kg).', fact_ids },
        { q: 'What is in the box?', a: '1 rack and 4 rubber feet.', fact_ids },
      ],
      shipping_line: 'Shipping details are shown at checkout.',
      guarantee_line: null,
      cta: 'Add to cart',
    },
    ad_blocks: {
      headlines_by_awareness: { problem_aware: [], solution_aware: [], product_aware: [] },
      primary_texts: {
        short: 'A tidier fridge.',
        medium: 'A tidier fridge shelf.',
        long: 'A tidier fridge shelf, simply.',
      },
    },
    seo: { title_tag: 'Fridge Storage Rack', meta_description: 'A stackable fridge storage rack.' },
    dropped_claims: [],
    facts_needed: [],
  };
}
