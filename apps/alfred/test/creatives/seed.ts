/**
 * A bancada dos testes do vídeo (M5): Postgres real e um vídeo `requested` com a proposta `video.generate` na forma em que o motor do
 * scheduler e a rota da API os criam. Serve à política (T-507) e ao executor X5 (T-506).
 *
 * Um banco NOVO por bancada: o livro de custos é só-acréscimo e o que um teste deixa em voo contaria no seguinte. Cada bancada começa
 * como uma instalação nova: sem tetos, sem autonomia, sem custos e sem vídeos.
 */
import { uuidv7 } from '@homefy/core';
import type { Pool } from '@homefy/db';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import type { PolicyConfig } from '@homefy/policy';
import { loadVideoProviders, type VideoProviderCatalog } from '../../src/creatives/video-providers';
import { allQueueSpecs } from '../../src/queues';
import { PolicyEngine } from '../../src/policy/engine';
import type { StoredProposal } from '../../src/policy/facts';
import { loadPolicyConfig } from '../../src/policy/loader';
import { sampleScript } from './support';

/** 15 s a US$ 0,084 por segundo (a falsa): 126 centavos. */
export const ESTIMATE_15S = 1_260_000;
/** 10 s a US$ 0,084 por segundo (a falsa): 84 centavos. */
export const ESTIMATE_10S = 840_000;

/** Os três tetos em dinheiro (P8) folgados: o vídeo passa sem cartão. */
export const GENEROUS = { video: 600, daily: 4_000, product: 50_000_000 };

export type VideoProviderName = 'kling' | 'veo' | 'dreamina' | 'fake';

export interface VideoSeed {
  productId?: string;
  provider?: VideoProviderName;
  mode?: 'AI_PRESENTER_DEMO' | 'PRODUCT_DEMO';
  aiDisclosure?: boolean;
  /** A duração do roteiro e da proposta (padrão 15 s). */
  lengthS?: number;
  /** O veredicto do Auditor sobre o brief: `null` = nenhum (padrão PASS). */
  verdict?: 'PASS' | 'REWORK' | 'BLOCK' | null;
  /** A estimativa do criativo e da proposta, em micro-dólar (padrão: a de 15 s da falsa). */
  estimate?: number;
  /** O que a PROPOSTA diz, quando difere do criativo (os testes de proposta inconsistente). */
  payloadProvider?: VideoProviderName;
  payloadLengthS?: number;
  payloadEstimate?: number;
  targetCreative?: string;
  targetProduct?: string;
  /** O roteiro guardado; sem ele, um roteiro válido da duração pedida (ou só o `video_brief` se a duração nem o contrato aceitaria). */
  script?: unknown;
}

export interface Seeded {
  productId: string;
  briefId: string;
  creativeId: string;
  proposalId: string;
  clientRef: string;
}

export interface DecisionRow {
  decision: string;
  rule_ids: string[];
  reason: string;
  facts: Record<string, unknown>;
  failed: Array<{ fact: string; observed: unknown }> | null;
}

export interface VideoRigOptions {
  /** O relógio do motor de políticas (sem ele, o de verdade). */
  clock?: () => Date;
  ownerTimeZone?: string;
  /** Cria as filas do pg-boss (o migrador as cria em produção): para quem sobe workers ou um processo de verdade. */
  queues?: boolean;
}

export interface VideoRig {
  db: TestDatabase;
  catalog: VideoProviderCatalog;
  policy: PolicyConfig;
  /** O motor com a política de verdade: `video.generate` na autonomia 0 e `min_level_for_auto: 0`, quem decide são as condições. */
  engine: PolicyEngine;
  api(): Pool;
  scheduler(): Pool;
  executor(): Pool;
  newProduct(): Promise<string>;
  /** O produto, o brief (com o veredicto do A5), o vídeo `requested` e a proposta `video.generate` `pending_policy`. */
  seed(options?: VideoSeed): Promise<Seeded>;
  /** O A5 registra um veredicto novo sobre o brief (o mais recente vale). */
  audit(
    target: { productId: string; briefId: string },
    verdict: 'PASS' | 'REWORK' | 'BLOCK',
  ): Promise<void>;
  /** Define os tetos em dinheiro; o que não vier fica como está. */
  setLimits(limits: { video?: number; daily?: number; product?: number }): Promise<void>;
  /** Um lançamento no livro de custos. */
  ledger(micros: number, at: Date, productId?: string | null, ref?: string): Promise<void>;
  /** A política decide a proposta (o motor da API) e devolve a decisão gravada. */
  decide(proposalId: string): Promise<{
    result: Awaited<ReturnType<PolicyEngine['evaluateProposal']>>;
    row: DecisionRow;
  }>;
  /** `seed` + a política LIBERA (ALLOW): a proposta fica `allowed`. Os tetos precisam estar definidos. */
  allowed(options?: VideoSeed): Promise<Seeded>;
  /** `seed` + a política exige o dono + o dono aprova: a proposta fica `approved`. */
  approved(options?: VideoSeed): Promise<Seeded>;
  stored(proposalId: string): Promise<StoredProposal>;
  close(): Promise<void>;
}

/** A política de verdade, com `video.generate` pedindo o dono em toda proposta (nível mínimo 1 e a ação no nível 0). */
export function strictPolicy(): PolicyConfig {
  const base = loadPolicyConfig();
  return {
    ...base,
    rules: base.rules.map((r) =>
      r.action === 'video.generate' ? { ...r, minLevelForAuto: 1 } : r,
    ),
  };
}

export async function createVideoRig(options: VideoRigOptions = {}): Promise<VideoRig> {
  const db = await createTestDatabase();
  if (options.queues) await installQueueSchema(db.admin, { queues: allQueueSpecs() });
  const catalog = loadVideoProviders();
  const policy = loadPolicyConfig();
  const api = (): Pool => db.pool('api_rw');
  const scheduler = (): Pool => db.pool('scheduler_rw');
  const executor = (): Pool => db.pool('executor_rw');
  const engineOptions = {
    videoProviders: catalog,
    ...(options.clock ? { clock: options.clock } : {}),
    ...(options.ownerTimeZone ? { ownerTimeZone: options.ownerTimeZone } : {}),
  };
  const engine = new PolicyEngine({ pool: api(), config: policy, ...engineOptions });
  let seq = 0;

  const newProduct = async (): Promise<string> => {
    const id = uuidv7();
    seq += 1;
    await db.admin.query(`INSERT INTO products (id, title, stage) VALUES ($1, $2, 'PUBLISHED')`, [
      id,
      `Produto ${seq}`,
    ]);
    return id;
  };

  /** O A5 registra o veredicto sobre um brief; o mais recente vale (uma tarefa que terminou é definitiva). */
  const audit = async (
    target: { productId: string; briefId: string },
    verdict: 'PASS' | 'REWORK' | 'BLOCK',
  ): Promise<void> => {
    const issues =
      verdict === 'PASS'
        ? []
        : verdict === 'REWORK'
          ? [
              {
                rule_id: 'R1',
                check: 'C1',
                severity: 'medium',
                location: 'beat 3',
                quote: 'q',
                evidence: 'e',
                fix: 'f',
              },
            ]
          : [
              {
                rule_id: 'R3',
                check: 'C3',
                severity: 'block',
                location: 'beat 3',
                quote: 'q',
                evidence: 'e',
                fix: 'f',
              },
            ];
    await db.admin.query(
      `INSERT INTO agent_tasks (id, product_id, agent, model, prompt_version, input, status, output, finished_at)
       VALUES ($1, $2, 'A5', 'sonnet', $3, '{}', 'succeeded', $4::jsonb, clock_timestamp())`,
      [
        uuidv7(),
        target.productId,
        'f'.repeat(64),
        JSON.stringify({
          target: { type: 'script', ref: target.briefId },
          verdict,
          issues,
          legal_review_suggested: false,
          checked_at: new Date().toISOString(),
          inputs_hash: 'h',
        }),
      ],
    );
  };

  const seed = async (seedOptions: VideoSeed = {}): Promise<Seeded> => {
    seq += 1;
    const productId = seedOptions.productId ?? (await newProduct());
    const briefId = uuidv7();
    await db.admin.query(
      `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
       VALUES ($1, $2, 'creative_brief', $3, 'audited', '{"sprint_id":"s1"}', 'h')`,
      [briefId, productId, seq],
    );
    const verdict = seedOptions.verdict === undefined ? 'PASS' : seedOptions.verdict;
    if (verdict !== null) await audit({ productId, briefId }, verdict);

    const provider = seedOptions.provider ?? 'fake';
    const mode = seedOptions.mode ?? 'PRODUCT_DEMO';
    const lengthS = seedOptions.lengthS ?? 15;
    const estimate = seedOptions.estimate ?? ESTIMATE_15S;
    const script =
      seedOptions.script ??
      (lengthS >= 5 && lengthS <= 120
        ? sampleScript({ lengthS, productionMode: mode })
        : { video_brief: { length_s: lengthS } });
    const creativeId = uuidv7();
    const clientRef = `ref-${creativeId}`;
    await scheduler().query(
      `INSERT INTO creatives (id, product_id, brief_artifact_id, sprint_id, concept_id, hook_id, variant, name,
          angle, format, persona, setting, proof_type, production_mode, ai_generated, ai_disclosure, script, provider,
          estimate_usd_micros, client_ref)
       VALUES ($1, $2, $3, 's1', 'c1', 'h1', $12, $4, 'speed', 'spoken ugc', 'busy mom', 'kitchen', 'live demo', $5, $6, $7,
          $8::jsonb, $9, $10, $11)`,
      [
        creativeId,
        productId,
        briefId,
        `p${seq}_c1_h1_v1_${creativeId.slice(-6)}`,
        mode,
        mode === 'AI_PRESENTER_DEMO',
        seedOptions.aiDisclosure ?? mode === 'AI_PRESENTER_DEMO',
        JSON.stringify(script),
        provider,
        estimate,
        clientRef,
        seq,
      ],
    );

    const proposalId = uuidv7();
    await api().query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'operator', 'video.generate', $2::jsonb, $3::jsonb, 'vídeo de teste', 'low', $4, $5)`,
      [
        proposalId,
        JSON.stringify({
          type: 'creative',
          creativeId: seedOptions.targetCreative ?? creativeId,
          productId: seedOptions.targetProduct ?? productId,
        }),
        JSON.stringify({
          creativeId,
          provider: seedOptions.payloadProvider ?? provider,
          lengthSeconds: seedOptions.payloadLengthS ?? lengthS,
          estimateUsdMicros: seedOptions.payloadEstimate ?? estimate,
        }),
        Math.ceil(estimate / 10_000),
        // O banco confere `expires_at > created_at` com o relógio de VERDADE: o prazo é relativo a ele, não ao relógio dos fatos.
        new Date(Date.now() + 48 * 3_600_000),
      ],
    );
    await scheduler().query(
      `UPDATE creatives SET status = 'requested', proposal_id = $2 WHERE id = $1`,
      [creativeId, proposalId],
    );
    return { productId, briefId, creativeId, proposalId, clientRef };
  };

  const setLimits = async (limits: {
    video?: number;
    daily?: number;
    product?: number;
  }): Promise<void> => {
    const rows: Array<[string, number]> = [];
    if (limits.video !== undefined) rows.push(['ai.video_max_cents', limits.video]);
    if (limits.daily !== undefined) rows.push(['ai.daily_cap_cents', limits.daily]);
    if (limits.product !== undefined) rows.push(['ai.cost_per_product_cap_micros', limits.product]);
    for (const [key, value] of rows) {
      await db.admin.query(
        `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
        [key, value],
      );
    }
  };

  const ledger = async (
    micros: number,
    at: Date,
    productId: string | null = null,
    ref?: string,
  ): Promise<void> => {
    await db.admin.query(
      `INSERT INTO cost_ledger (id, ts, provider, kind, units, cost_usd_micros, product_id, ref_type, ref_id)
       VALUES ($1, $2, 'anthropic', 'llm', 100, $3, $4, $5, $6)`,
      [uuidv7(), at, micros, productId, ref ? 'creative' : null, ref ?? null],
    );
  };

  const decide = async (proposalId: string) => {
    const result = await engine.evaluateProposal(proposalId);
    const { rows } = await db.admin.query<DecisionRow>(
      `SELECT decision, rule_ids, reason, facts, failed FROM policy_decisions WHERE proposal_id = $1 AND moment = 'request'`,
      [proposalId],
    );
    return { result, row: rows[0] as DecisionRow };
  };

  const stored = async (proposalId: string): Promise<StoredProposal> => {
    const { rows } = await db.admin.query(`SELECT * FROM proposals WHERE id = $1`, [proposalId]);
    const r = rows[0];
    return {
      id: r.id,
      runId: r.run_id,
      proposedBy: r.proposed_by,
      actionType: r.action_type,
      target: r.target,
      payload: r.payload,
      rationale: r.rationale,
      risk: r.risk,
      moneyAtRiskCents: r.money_at_risk_cents,
      status: r.status,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
    };
  };

  const allowed = async (seedOptions: VideoSeed = {}): Promise<Seeded> => {
    const seeded = await seed(seedOptions);
    const { result } = await decide(seeded.proposalId);
    if (!result.evaluated || result.decision !== 'ALLOW') {
      throw new Error(`esperava ALLOW, e a política respondeu ${JSON.stringify(result)}`);
    }
    return seeded;
  };

  const approved = async (seedOptions: VideoSeed = {}): Promise<Seeded> => {
    const seeded = await seed(seedOptions);
    const strict = new PolicyEngine({ pool: api(), config: strictPolicy(), ...engineOptions });
    const evaluated = await strict.evaluateProposal(seeded.proposalId);
    if (
      !evaluated.evaluated ||
      evaluated.status !== 'awaiting_approval' ||
      evaluated.shortCode === null
    ) {
      throw new Error(
        `esperava um cartão aberto, e a política respondeu ${JSON.stringify(evaluated)}`,
      );
    }
    const decided = await strict.decide({
      shortCode: evaluated.shortCode,
      decision: 'approve',
      note: '',
      via: 'jarvis',
      strong: true,
    });
    if (decided.outcome !== 'approved') {
      throw new Error(`esperava a aprovação, e o motor respondeu ${JSON.stringify(decided)}`);
    }
    return seeded;
  };

  return {
    db,
    catalog,
    policy,
    engine,
    api,
    scheduler,
    executor,
    newProduct,
    seed,
    audit,
    setLimits,
    ledger,
    decide,
    allowed,
    approved,
    stored,
    close: () => db.close(),
  };
}
