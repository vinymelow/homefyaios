/**
 * Apoio dos testes do fluxo de criativos (M5, T-508): o Product Engine inteiro em modo falso leva um produto à página auditada; daí o
 * teste o põe em PUBLISHED, pede a rodada e anda a execução de `PLB-CREATIVE-001` com o A6 e o A5 falsos, os motores de verdade e o
 * Postgres 17 real. O que o X5 (gerar o vídeo) e o motor de checagens (T-509) farão depois é simulado pelo administrador do banco,
 * passando pelas MESMAS arestas e restrições que a tabela impõe a cada papel.
 */
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { emit } from '../../src/ledger/emit';
import { loadEvent, type StoredEvent } from '../../src/ledger/event-job';
import type { StartResult } from '../../src/orchestrator/engine';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { lastStep, type Rig } from '../orchestrator/rig';
import type { pipelineFor } from '../agents/support';

export type Pipeline = ReturnType<typeof pipelineFor>;

/**
 * Os três tetos em dinheiro folgados (P8): com eles o vídeo passa sem cartão. O teto do DIA é da conta inteira e o que está em voo conta
 * (ADR-041 ponto 3): os testes de uma mesma bancada deixam vídeos em voo, então ele é largo para um teste não depender do anterior.
 */
export const GENEROUS = { video: 600, daily: 10_000_000, product: 50_000_000 };

export async function setCaps(
  rig: Rig,
  limits: { video?: number; daily?: number; product?: number },
): Promise<void> {
  const rows: Array<[string, number]> = [];
  if (limits.video !== undefined) rows.push(['ai.video_max_cents', limits.video]);
  if (limits.daily !== undefined) rows.push(['ai.daily_cap_cents', limits.daily]);
  if (limits.product !== undefined) rows.push(['ai.cost_per_product_cap_micros', limits.product]);
  for (const [key, value] of rows) {
    await rig.admin.query(
      `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, value],
    );
  }
}

export async function clearCaps(rig: Rig): Promise<void> {
  await rig.admin.query(
    `DELETE FROM limits WHERE key IN ('ai.video_max_cents', 'ai.daily_cap_cents', 'ai.cost_per_product_cap_micros')`,
  );
}

/** O fluxo da página até o fim (A1 a A5 e a proposta de publicar esperando), e o produto passa a estar no ar. */
export async function publishedProduct(
  rig: Rig,
  p: Pipeline,
  notes = '',
): Promise<{ productId: string; salesRunId: string }> {
  const { productId, runId } = await p.submitRack(notes);
  await p.drive(runId);
  await rig.admin.query(`UPDATE products SET stage = 'PUBLISHED' WHERE id = $1`, [productId]);
  return { productId, salesRunId: runId };
}

export interface Requested {
  result: StartResult;
  event: StoredEvent;
}

/** O que `POST /api/products/:id/creatives` faz: o evento do dono; depois o orquestrador abre a execução. */
export async function requestCreatives(
  rig: Rig,
  productId: string,
  options: {
    providers?: ('kling' | 'veo' | 'fake')[];
    note?: string | null;
    source?: 'owner' | 'auto';
    actor?: 'operator' | 'system';
  } = {},
): Promise<Requested> {
  const sent = await emit(rig.api, {
    type: 'creatives.requested',
    subject: { type: 'product', id: productId },
    actor: options.actor ?? 'operator',
    payload: {
      source: options.source ?? 'owner',
      providers: options.providers ?? ['fake'],
      note: options.note ?? null,
    },
  });
  const event = await loadEvent(rig.pool, sent.id);
  return { result: await rig.orchestrator.startFromEvent(event), event };
}

/** Roda os passos de AGENTE (o A6 e o Auditor do roteiro) até a execução chegar a um passo de motor, a uma parada ou a uma espera. */
export async function driveAgents(rig: Rig, p: Pipeline, runId: string, max = 10): Promise<void> {
  for (let i = 0; i < max; i += 1) {
    const last = await lastStep(rig, runId);
    if (last.status !== 'queued') return;
    await p.step(runId);
  }
  throw new Error('os passos de agente não pararam');
}

const policyEngine = (rig: Rig): PolicyEngine =>
  new PolicyEngine({
    pool: rig.api,
    config: loadPolicyConfig(),
    videoProviders: loadVideoProviders(),
  });

/**
 * A porta 4 (D-10, ADR-043), primeira metade: a política de verdade avalia o pedido da rodada (o motor da API) e o cartão do dono abre.
 * Devolve a proposta e o código do cartão.
 */
export async function openRoundCard(
  rig: Rig,
  runId: string,
): Promise<{ proposalId: string; shortCode: number }> {
  const found = await rig.admin.query<{ id: string; status: string }>(
    `SELECT id, status FROM proposals WHERE run_id = $1 AND action_type = 'creatives.approve_round'
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [runId],
  );
  const proposal = found.rows[0];
  if (!proposal) throw new Error('a execução não abriu o cartão da rodada');
  if (proposal.status === 'pending_policy') await policyEngine(rig).evaluateProposal(proposal.id);
  const card = await rig.admin.query<{ short_code: number }>(
    'SELECT short_code FROM approvals WHERE proposal_id = $1',
    [proposal.id],
  );
  const shortCode = card.rows[0]?.short_code;
  if (shortCode === undefined) throw new Error('a política não abriu um cartão para a rodada');
  return { proposalId: proposal.id, shortCode };
}

/**
 * A porta 4, segunda metade: o dono decide o cartão e a execução acorda (no sistema vivo, o evento `approval.decided` faz isso).
 * Devolve o código do cartão e o que a decisão deu.
 */
export async function decideRound(
  rig: Rig,
  runId: string,
  decision: 'approve' | 'reject' | 'defer' = 'approve',
  note = '',
): Promise<{ proposalId: string; shortCode: number; outcome: string }> {
  const { proposalId, shortCode } = await openRoundCard(rig, runId);
  const decided = await policyEngine(rig).decide({
    shortCode,
    decision,
    note,
    via: 'jarvis',
    strong: true,
  });
  await rig.orchestrator.advance(runId);
  return { proposalId, shortCode, outcome: decided.outcome };
}

/**
 * A rodada é LIBERADA: desde a ADR-055 §1 (T-1209), dentro dos tetos ela é AUTOMÁTICA (a política dá ALLOW, status `allowed`, sem cartão);
 * só volta ao cartão do dono se o Auditor não aprovou. Este ajudante cobre os dois caminhos, para o passo `produce` começar.
 */
export const approveRound = async (rig: Rig, runId: string): Promise<void> => {
  const found = await rig.admin.query<{ id: string; status: string }>(
    `SELECT id, status FROM proposals WHERE run_id = $1 AND action_type = 'creatives.approve_round'
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [runId],
  );
  const proposal = found.rows[0];
  if (!proposal) throw new Error('a execução não abriu a rodada');
  if (proposal.status === 'pending_policy') await policyEngine(rig).evaluateProposal(proposal.id);
  const after = await rig.admin.query<{ status: string }>(
    'SELECT status FROM proposals WHERE id = $1',
    [proposal.id],
  );
  // Liberação automática dentro dos tetos: nenhum cartão a decidir, só deixar o orquestrador andar.
  if (after.rows[0]?.status === 'allowed') {
    await rig.orchestrator.advance(runId);
    return;
  }
  await decideRound(rig, runId, 'approve');
};

// --- O que o X5 e o motor de checagens farão, simulado pelo administrador -------------------------------------------------

export interface CreativeRow {
  id: string;
  status: string;
  concept_id: string;
  hook_id: string;
  variant: number;
  name: string;
  provider: string;
  production_mode: string;
  proposal_id: string | null;
  failure_code: string | null;
  failure_message: string | null;
  estimate_usd_micros: string;
  sprint_id: string;
}

export async function creativesOf(rig: Rig, runId: string): Promise<CreativeRow[]> {
  const { rows } = await rig.admin.query<CreativeRow>(
    `SELECT id, status, concept_id, hook_id, variant, name, provider, production_mode, proposal_id, failure_code, failure_message,
            estimate_usd_micros::text AS estimate_usd_micros, sprint_id
       FROM creatives WHERE run_id = $1 ORDER BY length(concept_id), concept_id, hook_id, variant`,
    [runId],
  );
  return rows;
}

/**
 * `requested → generating → generated`: o arquivo existe e o custo foi contado (as colunas que o X5 grava). O vídeo dura o que o roteiro
 * pediu, é vertical, tem áudio e o inspetor falso o achou limpo; `patch` troca o que o teste quer estragar.
 */
export async function generate(
  rig: Rig,
  id: string,
  patch: {
    media?: Record<string, unknown>;
    visual?: Record<string, unknown> | null;
    bytes?: number;
    /** O `media_uri` e o hash do arquivo (o X5 grava a chave `creatives/<produto>/<criativo>/<sha256>.mp4`). */
    mediaUri?: string;
    sha256?: string;
    /** Quanto o provedor levou (do envio ao vídeo pronto), em segundos: o envio é gravado esse tanto no passado. */
    latencySeconds?: number;
  } = {},
): Promise<void> {
  await rig.admin.query(
    `UPDATE creatives SET status = 'generating', provider_state = 'submitted', provider_job_id = $2,
            submit_started_at = now() - make_interval(secs => $3), submitted_at = now() WHERE id = $1`,
    [id, `job-${id}`, patch.latencySeconds ?? 0],
  );
  const { rows } = await rig.admin.query<{ length_s: number }>(
    `SELECT (script -> 'video_brief' ->> 'length_s')::int AS length_s FROM creatives WHERE id = $1`,
    [id],
  );
  const probe = {
    container: 'mp4',
    brand: 'isom',
    durationMs: (rows[0]?.length_s ?? 10) * 1000,
    width: 1080,
    height: 1920,
    rotation: 0,
    videoCodec: 'avc1',
    audioCodec: 'mp4a',
    hasAudio: true,
    fragmented: false,
    bytes: patch.bytes ?? 123_456,
    ...patch.media,
  };
  const visual =
    patch.visual === undefined
      ? { inspector: 'fake-manifest', product: 'match', text: 'legible', brands: 'none' }
      : patch.visual;
  await rig.admin.query(
    `UPDATE creatives SET status = 'generated', provider_state = 'succeeded', generated_at = now(), cost_usd_micros = 840000,
            media_uri = $2, media_sha256 = $3, media_bytes = $4, media_type = 'video/mp4', media = $5::jsonb, visual = $6::jsonb
      WHERE id = $1`,
    [
      id,
      patch.mediaUri ?? `r2:creatives/test/${id}.mp4`,
      patch.sha256 ?? 'a'.repeat(64),
      patch.bytes ?? 123_456,
      JSON.stringify(probe),
      visual === null ? null : JSON.stringify(visual),
    ],
  );
}

/** `generated → checked → in_review | approved | rejected` (as checagens, o Auditor e a amostragem do T-509; a revisão do dono). */
export async function judge(
  rig: Rig,
  id: string,
  final: 'in_review' | 'approved' | 'rejected_by_checks' | 'rejected_by_auditor',
  options: {
    /** O resultado de cada checagem (`[]` por padrão: o teste não olha para elas). */
    checks?: Array<{ id: string; result: 'pass' | 'fail' | 'unknown'; detail: string }>;
    /** Os problemas que o Auditor apontou (`[]` por padrão). */
    issues?: Array<Record<string, unknown>>;
    /** Por que o vídeo foi à revisão do dono (`first_in_category` por padrão). */
    sampleReason?: 'first_in_category' | 'sampled' | 'visual_unverified' | 'rejection_rate_high';
  } = {},
): Promise<void> {
  const checks = JSON.stringify(options.checks ?? []);
  const issues = JSON.stringify(options.issues ?? []);
  if (final === 'rejected_by_checks') {
    await rig.admin.query(
      `UPDATE creatives SET status = 'rejected', rejected_by = 'checks', checks = $2::jsonb, checks_passed = false, checked_at = now() WHERE id = $1`,
      [id, checks],
    );
    return;
  }
  await rig.admin.query(
    `UPDATE creatives SET status = 'checked', checks = $2::jsonb, checks_passed = true, checked_at = now() WHERE id = $1`,
    [id, checks],
  );
  if (final === 'rejected_by_auditor') {
    await rig.admin.query(
      `UPDATE creatives SET status = 'rejected', rejected_by = 'auditor', audit_verdict = 'BLOCK', audit_issues = $2::jsonb, audited_at = now() WHERE id = $1`,
      [id, issues],
    );
    return;
  }
  if (final === 'in_review') {
    await rig.admin.query(
      `UPDATE creatives SET status = 'in_review', audit_verdict = 'PASS', audit_issues = $2::jsonb, audited_at = now(),
              sampled = true, sample_reason = $3 WHERE id = $1`,
      [id, issues, options.sampleReason ?? 'first_in_category'],
    );
    return;
  }
  await rig.admin.query(
    `UPDATE creatives SET status = 'approved', audit_verdict = 'PASS', audit_issues = '[]'::jsonb, audited_at = now(),
            sampled = false, reviewed_at = now(), reviewed_via = 'auto', review_decision = 'approve' WHERE id = $1`,
    [id],
  );
}

/** O dono aprova um vídeo que esperava a revisão (o que `POST /api/creatives/:id/review` fará no T-510). */
export async function ownerApproves(rig: Rig, id: string): Promise<void> {
  await rig.admin.query(
    `UPDATE creatives SET status = 'approved', review_decision = 'approve', reviewed_at = now(), reviewed_via = 'owner' WHERE id = $1`,
    [id],
  );
}
