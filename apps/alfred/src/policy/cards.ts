/**
 * O que o Jarvis lê sobre as decisões do dono (`GET /api/approvals`, `GET /api/proposals/:id`; IMPLEMENTATION.md §9.4, §11.2,
 * §13.3). Só leitura, com o papel `api_rw`: o cartão é montado aqui e o Jarvis apenas o mostra.
 *
 * Um cartão é a proposta (o que, por quê, quanto risco), o resultado da política com os números exatos e as condições que
 * falharam, o prazo e a resposta do dono. O estado do cartão é o da proposta (`awaiting_approval` = aberto).
 */
import type {
  ApprovalCard,
  ApprovalListQuery,
  ApprovalPage,
  PageAssetSummary,
  PolicyDecisionView,
  ProposalDetail,
} from '@homefy/contracts';
import { GENERATED_PRODUCTION_MODES, microsToCentsCeil, ProductStage } from '@homefy/contracts';
import {
  AgentRevision,
  CreativeBrief,
  EvidencePack,
  RetentionReply,
} from '@homefy/contracts/agents';
import {
  ApplyRevisionPayload,
  OwnerDecisionPayload,
  ApproveAssetsPayload,
  ApproveCompetitorsPayload,
  ApproveRoundPayload,
  DefineTestCutoffPayload,
  ResolveOutcomePayload,
  ResolveOutcomeTarget,
  SendReplyTarget,
} from '@homefy/contracts/proposals';
import { dayBoundsUtc, localDate } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import { readVideoCaps } from '../creatives/preflight';
import type { PolicyEngine } from './engine';

interface PolicyRow {
  id: string;
  proposal_id: string;
  moment: 'request' | 'approval';
  decision: 'ALLOW' | 'REQUIRE_APPROVAL' | 'DENY';
  rule_ids: string[];
  reason: string;
  failed: unknown;
  facts: Record<string, unknown>;
  policy_version: string;
  evaluated_at: Date;
}

const iso = (d: Date): string => d.toISOString();

const factValue = (value: unknown): string | number | boolean | null =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : null;

function decisionView(row: PolicyRow): PolicyDecisionView {
  const failed = (Array.isArray(row.failed) ? row.failed : []).map(
    (c: Record<string, unknown>) => ({
      fact: String(c.fact),
      op: c.op as 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'in',
      expected: Array.isArray(c.expected) ? c.expected.map(factValue) : factValue(c.expected),
      observed: factValue(c.observed),
    }),
  );
  return {
    id: row.id,
    moment: row.moment,
    decision: row.decision,
    ruleIds: row.rule_ids,
    reason: row.reason,
    failed,
    facts: Object.fromEntries(Object.entries(row.facts).map(([k, v]) => [k, factValue(v)])),
    policyVersion: row.policy_version,
    evaluatedAt: iso(row.evaluated_at),
  };
}

async function decisionsByProposal(
  db: Queryable,
  proposalIds: readonly string[],
): Promise<Map<string, PolicyDecisionView[]>> {
  const out = new Map<string, PolicyDecisionView[]>();
  if (proposalIds.length === 0) return out;
  const { rows } = await db.query<PolicyRow>(
    `SELECT id, proposal_id, moment, decision, rule_ids, reason, failed, facts, policy_version, evaluated_at
       FROM policy_decisions WHERE proposal_id = ANY($1::uuid[]) ORDER BY evaluated_at, id`,
    [proposalIds],
  );
  for (const row of rows) {
    const list = out.get(row.proposal_id) ?? [];
    list.push(decisionView(row));
    out.set(row.proposal_id, list);
  }
  return out;
}

/** Quantos adiamentos cada cartão já usou: o Ledger é a verdade (INV-009). */
async function defersByApproval(
  db: Queryable,
  approvalIds: readonly string[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (approvalIds.length === 0) return out;
  const { rows } = await db.query<{ subject_id: string; n: number }>(
    `SELECT subject_id, count(*)::int AS n FROM events
      WHERE type = 'approval.decided' AND subject_type = 'approval' AND subject_id = ANY($1::text[])
        AND payload ->> 'decision' = 'defer'
      GROUP BY subject_id`,
    [approvalIds],
  );
  for (const row of rows) out.set(row.subject_id, row.n);
  return out;
}

/** A escolha gravada (`jsonb`): só uma lista de inteiros de 1 a 8 vale; o resto vira `null`. */
function selectionOf(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const numbers = value.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= 8);
  return numbers.length === value.length && numbers.length > 0 ? numbers : null;
}

interface CardRow {
  approval_id: string;
  short_code: number;
  requested_at: Date;
  approval_expires_at: Date;
  /** O mesmo prazo como texto, com os microssegundos do banco: o cursor não pode perdê-los (um `Date` só tem milissegundos). */
  approval_expires_text: string;
  decision: 'approve' | 'reject' | 'defer' | null;
  decided_at: Date | null;
  decided_via: 'whatsapp' | 'jarvis' | 'voice' | null;
  note: string | null;
  selection: unknown;
  proposal_id: string;
  run_id: string | null;
  action_type: string;
  risk: 'low' | 'medium' | 'high';
  money_at_risk_cents: number;
  rationale: string;
  status: ApprovalCard['status'];
  target: Record<string, unknown>;
  payload: Record<string, unknown>;
  product_id: string | null;
  product_title: string | null;
  product_stage: string | null;
}

const CARD_SELECT = `
  SELECT a.id AS approval_id, a.short_code, a.requested_at, a.expires_at AS approval_expires_at,
         a.expires_at::text AS approval_expires_text, a.decision, a.decided_at, a.decided_via, a.note, a.selection,
         p.id AS proposal_id, p.run_id, p.action_type, p.risk, p.money_at_risk_cents, p.rationale, p.status, p.target, p.payload,
         pr.id AS product_id, pr.title AS product_title, pr.stage AS product_stage
    FROM approvals a
    JOIN proposals p ON p.id = a.proposal_id
    LEFT JOIN workflow_runs r ON r.id = p.run_id
    LEFT JOIN products pr ON pr.id::text = COALESCE(p.target ->> 'productId', r.subject_id)`;

/**
 * O resumo da rodada de criativos (ADR-043): o que o dono precisa ler para aprovar ANTES de qualquer vídeo. Os conceitos vêm do brief
 * que o Auditor aprovou (o do payload: a aprovação vale para ESSA versão); o veredicto é o do Auditor sobre ele; os três tetos são os
 * do dono, e o gasto do dia é o do livro (`cost_ledger`) no fuso dele. Brief ilegível: o cartão diz isso e não mostra roteiro nenhum.
 */
async function roundSummaryOf(
  db: Queryable,
  row: CardRow,
  engine: PolicyEngine,
): Promise<ApprovalCard['summary']> {
  const payload = ApproveRoundPayload.safeParse(row.payload);
  if (!payload.success) return { kind: 'generic' };
  const { briefArtifactId, providers, videos, worstCaseCents } = payload.data;

  const artifact = await db.query<{ content: unknown }>(
    `SELECT content FROM artifacts WHERE id = $1 AND kind = 'creative_brief'`,
    [briefArtifactId],
  );
  const brief = CreativeBrief.safeParse(artifact.rows[0]?.content);
  const concepts = brief.success
    ? brief.data.concepts.map((c) => ({
        id: c.concept_id,
        type: c.type,
        angle: c.angle,
        format: c.format,
        persona: c.persona,
        setting: c.setting,
        proofType: c.proof_type,
        productionMode: c.production_mode,
        lengthSeconds: c.video_brief.length_s,
        hooks: c.hooks.map((h) => ({ id: h.id, type: h.type, line: h.line, visual: h.visual })),
      }))
    : null;
  const totalSeconds = brief.success
    ? brief.data.concepts
        .filter((c) => GENERATED_PRODUCTION_MODES.includes(c.production_mode))
        .reduce((sum, c) => sum + c.video_brief.length_s * c.hooks.length * providers.length, 0)
    : 0;

  const verdict = await db.query<{ verdict: 'PASS' | 'REWORK' | 'BLOCK'; issues: number }>(
    `SELECT output ->> 'verdict' AS verdict, jsonb_array_length(output -> 'issues') AS issues
       FROM agent_tasks
      WHERE agent = 'A5' AND status = 'succeeded' AND output -> 'target' ->> 'ref' = $1
      ORDER BY finished_at DESC LIMIT 1`,
    [briefArtifactId],
  );

  const caps = await readVideoCaps(db);
  const tz = engine.ownerTimeZone;
  const { start, end } = dayBoundsUtc(localDate(engine.now(), tz), tz);
  const today = await db.query<{ micros: string }>(
    `SELECT COALESCE(sum(cost_usd_micros), 0)::text AS micros FROM cost_ledger WHERE ts >= $1 AND ts < $2`,
    [start, end],
  );
  return {
    kind: 'creative_round',
    briefArtifactId,
    concepts,
    videos,
    totalSeconds,
    providers,
    worstCaseCents,
    caps: {
      perVideoCents: caps.get('ai.video_max_cents') ?? null,
      dailyCents: caps.get('ai.daily_cap_cents') ?? null,
      perProductMicros: caps.get('ai.cost_per_product_cap_micros') ?? null,
      spentTodayCents: microsToCentsCeil(Number(today.rows[0]?.micros ?? '0')),
    },
    verdict: verdict.rows[0]?.verdict ?? 'NONE',
    issueCount: verdict.rows[0]?.issues ?? 0,
  };
}

/**
 * O resumo da lista de concorrentes (D-20): quem anuncia o produto, na ordem do cartão (o número `i+1` é o que o dono marca). Vem do
 * pacote da fase `candidates` que o payload aponta (a aprovação vale para ESSA lista); ilegível: o cartão diz isso e não lista ninguém.
 */
async function competitorSetSummaryOf(
  db: Queryable,
  row: CardRow,
): Promise<ApprovalCard['summary']> {
  const payload = ApproveCompetitorsPayload.safeParse(row.payload);
  if (!payload.success) return { kind: 'generic' };
  const { candidatesArtifactId, urls } = payload.data;
  const artifact = await db.query<{ content: unknown }>(
    `SELECT content FROM artifacts WHERE id = $1 AND kind = 'evidence_pack'`,
    [candidatesArtifactId],
  );
  const pack = EvidencePack.safeParse(artifact.rows[0]?.content);
  if (!pack.success) return { kind: 'competitor_set', candidatesArtifactId, competitors: null };
  // A ordem e o conjunto são os do payload (o que o dono viu); o resto vem do pacote.
  const byUrl = new Map(pack.data.candidates.map((c) => [c.url, c]));
  const competitors = urls.flatMap((url) => {
    const c = byUrl.get(url);
    return c
      ? [
          {
            url: c.url,
            name: c.name,
            platform: c.platform,
            daysRunning: c.days_running,
            adFormat: c.ad_format,
            offer: c.offer,
          },
        ]
      : [];
  });
  return { kind: 'competitor_set', candidatesArtifactId, competitors };
}

/**
 * O resumo dos ativos da página (M5b): o que o dono vai ver e marcar, na ordem do cartão (o número `i+1` é o que ele marca). A ordem e o
 * conjunto são os do payload; o resto vem de `page_assets`. Texto do roteiro (propósito, alt) é DADO de agente: o Jarvis o mostra como texto.
 */
interface AssetRow {
  id: string;
  slot: string;
  kind: 'image' | 'infographic' | 'gif';
  section: string;
  purpose: string;
  alt: string;
  width: number;
  height: number;
  provenance: 'authentic' | 'edited' | 'ai_generated';
  reference_url: string;
  cost_usd_micros: string | null;
}
const ASSET_COLUMNS = `id, slot, kind, section, purpose, alt, width, height, provenance, reference_url,
            cost_usd_micros::text AS cost_usd_micros`;
const toAssetSummary = (a: AssetRow): PageAssetSummary => ({
  id: a.id,
  slot: a.slot,
  kind: a.kind,
  section: a.section,
  purpose: a.purpose,
  alt: a.alt,
  width: a.width,
  height: a.height,
  provenance: a.provenance,
  referenceUrl: a.reference_url,
  costUsdMicros: a.cost_usd_micros === null ? null : Number(a.cost_usd_micros),
});

/**
 * As imagens que entram na página do cartão de publicar (M12; ADR-054 ponto 6: a porta 3 unida à porta 4): as aprovadas desta execução (ou, sem
 * execução, as do produto). `[]` = a página segue só com as fotos do produto.
 */
async function pageAssetsOf(db: Queryable, row: CardRow): Promise<PageAssetSummary[]> {
  const { rows } = await db.query<AssetRow>(
    `SELECT ${ASSET_COLUMNS}
       FROM page_assets
      WHERE status = 'approved'
        AND (($1::uuid IS NOT NULL AND run_id = $1::uuid) OR ($1::uuid IS NULL AND product_id = $2::uuid))
      ORDER BY slot`,
    [row.run_id, row.product_id],
  );
  return rows.map(toAssetSummary);
}

async function assetSetSummaryOf(db: Queryable, row: CardRow): Promise<ApprovalCard['summary']> {
  const payload = ApproveAssetsPayload.safeParse(row.payload);
  if (!payload.success) return { kind: 'generic' };
  const { copyArtifactId, assetIds } = payload.data;
  const { rows } = await db.query<AssetRow>(
    `SELECT ${ASSET_COLUMNS} FROM page_assets WHERE id = ANY($1::uuid[])`,
    [assetIds],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const assets = assetIds.flatMap((id) => {
    const a = byId.get(id);
    return a ? [toAssetSummary(a)] : [];
  });
  return {
    kind: 'asset_set',
    copyArtifactId,
    assets: assets.length === assetIds.length ? assets : null,
  };
}

/**
 * O resumo do cartão "Aprender isto?" (M11; ADR-049 §3): a revisão em português curto, com o diff; o que aconteceu com ela (aplicada ou
 * rejeitada, pelo dono ou pela regressão) e, se a regressão a segurou, qual caso voltaria a falhar (o fato que a anulação gravou, T-1107).
 */
async function revisionSummaryOf(db: Queryable, row: CardRow): Promise<ApprovalCard['summary']> {
  const payload = ApplyRevisionPayload.safeParse(row.payload);
  if (!payload.success) return { kind: 'generic' };
  const { rows } = await db.query<{
    content: unknown;
    reverts_revision_id: string | null;
    decision: 'applied' | 'rejected' | null;
    reason: 'owner' | 'regression' | null;
    decided_at: Date | null;
  }>(
    `SELECT r.content, r.reverts_revision_id, d.decision, d.reason, d.decided_at
       FROM agent_revisions r LEFT JOIN agent_revision_decisions d ON d.revision_id = r.id
      WHERE r.id = $1`,
    [payload.data.revisionId],
  );
  const found = rows[0];
  const revision = AgentRevision.safeParse(found?.content);
  if (!found || !revision.success) return { kind: 'generic' };
  let regression: { caseId: string; input: string; mustNot: string } | null = null;
  if (found.reason === 'regression') {
    const fact = await db.query<{ case_id: string | null }>(
      `SELECT facts ->> 'regression.case_id' AS case_id FROM policy_decisions
        WHERE proposal_id = $1 AND moment = 'approval' ORDER BY evaluated_at DESC LIMIT 1`,
      [row.proposal_id],
    );
    const caseId = fact.rows[0]?.case_id ?? null;
    if (caseId === payload.data.revisionId) {
      // O caso da própria revisão (ela não se aplica mais ao texto de hoje).
      regression = {
        caseId,
        input: revision.data.test_case?.input ?? revision.data.owner_summary,
        mustNot: revision.data.test_case?.must_not ?? 'a mudança não entra no texto de hoje',
      };
    } else if (caseId) {
      const c = await db.query<{ id: string; input: string; must_not: string }>(
        'SELECT id, input, must_not FROM agent_eval_cases WHERE id = $1',
        [caseId],
      );
      if (c.rows[0])
        regression = { caseId: c.rows[0].id, input: c.rows[0].input, mustNot: c.rows[0].must_not };
    }
  }
  const r = revision.data;
  return {
    kind: 'agent_revision',
    revisionId: payload.data.revisionId,
    agent: payload.data.agent,
    revisionKind: r.kind,
    scope: r.scope,
    scopeRef: r.scope_ref,
    rule: r.rule,
    ownerSummary: r.owner_summary,
    changes: r.changes.map((c) => ({ path: c.path, before: c.before, after: c.after })),
    testCase: r.test_case
      ? { input: r.test_case.input, mustNot: r.test_case.must_not, expected: r.test_case.expected }
      : null,
    revertsRevisionId: found.reverts_revision_id,
    decision:
      found.decision && found.reason && found.decided_at
        ? { decision: found.decision, reason: found.reason, decidedAt: iso(found.decided_at) }
        : null,
    regression,
  };
}

/**
 * A decisão que um agente criado pela tela pede (`agent.owner_decision`; T-1109): o que ele propõe, as três linhas, a evidência e as premissas,
 * com o nome que o dono deu ao agente. Aprovar só registra a decisão (nada é executado, INV-001).
 */
async function ownerDecisionSummaryOf(
  db: Queryable,
  row: CardRow,
): Promise<ApprovalCard['summary']> {
  const payload = OwnerDecisionPayload.safeParse(row.payload);
  if (!payload.success) return { kind: 'generic' };
  const { rows } = await db.query<{ name: string | null }>(
    `SELECT r.content #>> '{new_agent,name}' AS name
       FROM agent_registry g JOIN agent_revisions r ON r.id = g.revision_id
      WHERE g.agent = $1 AND g.action = 'created'`,
    [payload.data.agent],
  );
  const p = payload.data;
  return {
    kind: 'agent_proposal',
    agent: p.agent,
    agentName: rows[0]?.name ?? p.agent,
    title: p.title,
    proposal: p.proposal,
    rationale: p.rationale,
    ownerNote: p.ownerNote,
    evidence: p.evidence,
    assumptions: p.assumptions,
  };
}

/**
 * O cartão de um resultado terminal do fluxo (`product.resolve_outcome`; M12, ADR-054 ponto 6): qual agente parou, a pergunta e o que falta, como o
 * orquestrador gravou (texto de agente, INV-004), e o departamento em que o System Control o mostra.
 */
function outcomeSummaryOf(row: CardRow): ApprovalCard['summary'] {
  const payload = ResolveOutcomePayload.safeParse(row.payload);
  const target = ResolveOutcomeTarget.safeParse(row.target);
  if (!payload.success || !target.success) return { kind: 'generic' };
  return {
    kind: 'outcome',
    outcome: payload.data.outcome,
    agent: payload.data.agent,
    message: payload.data.message,
    missing: payload.data.missing,
    department: payload.data.department,
    runId: target.data.runId,
  };
}

/**
 * O cartão "Defina o corte do teste" (`product.define_test_cutoff`; M12, ADR-055 §5): os números medidos para o dono escolher o corte. A tela os
 * mostra e aponta para Ajustes, onde ele define os parâmetros (`limitKeys`) com a passkey.
 */
function testCutoffSummaryOf(row: CardRow): ApprovalCard['summary'] {
  const payload = DefineTestCutoffPayload.safeParse(row.payload);
  if (!payload.success) return { kind: 'generic' };
  return {
    kind: 'test_cutoff',
    spendCents: payload.data.spendCents,
    purchases: payload.data.purchases,
    cpaCents: payload.data.cpaCents,
    roasMilli: payload.data.roasMilli,
    daysInTest: payload.data.daysInTest,
    limitKeys: payload.data.limitKeys,
  };
}

/** O resumo da resposta pré-venda (`retention.send_reply`; M12, ADR-055 §6): a pergunta e a resposta, lidas do rascunho. */
async function replySummaryOf(db: Queryable, row: CardRow): Promise<ApprovalCard['summary']> {
  const target = SendReplyTarget.safeParse(row.target);
  if (!target.success) return { kind: 'generic' };
  const { rows } = await db.query<{ content: unknown; market: string }>(
    `SELECT content, market FROM retention_reply_drafts WHERE id = $1`,
    [target.data.replyId],
  );
  const draft = rows[0];
  const parsed = draft ? RetentionReply.safeParse(draft.content) : null;
  if (!parsed?.success) return { kind: 'generic' };
  return {
    kind: 'retention_reply',
    question: parsed.data.question,
    reply: parsed.data.reply,
    market: parsed.data.market,
  };
}

/** O resumo do que está em jogo, por tipo de ação. Ação sem resumo próprio aparece como `generic`. */
async function summaryOf(
  db: Queryable,
  row: CardRow,
  engine: PolicyEngine,
): Promise<ApprovalCard['summary']> {
  if (row.action_type === 'creatives.approve_round') return roundSummaryOf(db, row, engine);
  if (row.action_type === 'product.resolve_outcome') return outcomeSummaryOf(row);
  if (row.action_type === 'product.define_test_cutoff') return testCutoffSummaryOf(row);
  if (row.action_type === 'retention.send_reply') return replySummaryOf(db, row);
  if (row.action_type === 'research.approve_competitors') return competitorSetSummaryOf(db, row);
  if (row.action_type === 'page.approve_assets') return assetSetSummaryOf(db, row);
  if (row.action_type === 'agent.apply_revision') return revisionSummaryOf(db, row);
  if (row.action_type === 'agent.owner_decision') return ownerDecisionSummaryOf(db, row);
  // Publicar e atualizar a descrição de um produto em rascunho (G-69) têm a mesma página por trás; o rótulo muda no Jarvis, pelo
  // tipo da ação.
  if (
    row.action_type !== 'shopify.publish_page' &&
    row.action_type !== 'shopify.update_description' &&
    // ADR-059: o rascunho nasce com a mesma página; o cartão mostra o que vai ser gravado.
    row.action_type !== 'shopify.create_draft_product'
  ) {
    return { kind: 'generic' };
  }
  const htmlArtifactId = row.payload.htmlArtifactId;
  if (typeof htmlArtifactId !== 'string') return { kind: 'generic' };

  const html = await db.query<{ bytes: number | null; sections: string[] | null }>(
    `SELECT (content ->> 'bytes')::int AS bytes,
            ARRAY(SELECT jsonb_array_elements_text(content -> 'sections')) AS sections
       FROM artifacts WHERE id = $1 AND kind = 'html'`,
    [htmlArtifactId],
  );
  const verdict = await db.query<{ verdict: 'PASS' | 'REWORK' | 'BLOCK'; issues: number }>(
    `SELECT output ->> 'verdict' AS verdict, jsonb_array_length(output -> 'issues') AS issues
       FROM agent_tasks
      WHERE agent = 'A5' AND status = 'succeeded' AND output -> 'target' ->> 'ref' = $1
      ORDER BY finished_at DESC LIMIT 1`,
    [htmlArtifactId],
  );
  return {
    kind: 'publish_page',
    htmlArtifactId,
    bytes: html.rows[0]?.bytes ?? null,
    sections: html.rows[0]?.sections ?? [],
    verdict: verdict.rows[0]?.verdict ?? 'NONE',
    issueCount: verdict.rows[0]?.issues ?? 0,
    assets: await pageAssetsOf(db, row),
  };
}

async function buildCards(
  db: Queryable,
  rows: readonly CardRow[],
  engine: PolicyEngine,
): Promise<ApprovalCard[]> {
  const decisions = await decisionsByProposal(
    db,
    rows.map((r) => r.proposal_id),
  );
  const defers = await defersByApproval(
    db,
    rows.map((r) => r.approval_id),
  );
  const cards: ApprovalCard[] = [];
  for (const row of rows) {
    const policy = decisions.get(row.proposal_id) ?? [];
    const atRequest = policy.find((d) => d.moment === 'request');
    const stage = ProductStage.safeParse(row.product_stage);
    cards.push({
      shortCode: row.short_code,
      approvalId: row.approval_id,
      proposalId: row.proposal_id,
      status: row.status,
      actionType: row.action_type,
      risk: row.risk,
      moneyAtRiskCents: row.money_at_risk_cents,
      rationale: row.rationale,
      requestedAt: iso(row.requested_at),
      expiresAt: iso(row.approval_expires_at),
      decision: row.decision,
      decidedAt: row.decided_at ? iso(row.decided_at) : null,
      decidedVia: row.decided_via,
      note: row.note,
      selection: selectionOf(row.selection),
      defersLeft: Math.max(
        0,
        engine.maxDefersFor(atRequest?.ruleIds[0]) - (defers.get(row.approval_id) ?? 0),
      ),
      strongRequired: engine.strongRequiredFor(row.action_type, row.money_at_risk_cents, 'jarvis'),
      product:
        row.product_id && row.product_title !== null && stage.success
          ? { id: row.product_id, title: row.product_title, stage: stage.data }
          : null,
      runId: row.run_id,
      summary: await summaryOf(db, row, engine),
      policy,
    });
  }
  return cards;
}

// --- Cursor ---------------------------------------------------------------------------------------------------------
// `open`: do prazo mais curto para o mais longo (o que vence primeiro aparece primeiro). `decided` e `all`: do mais novo.

const encodeCursor = (value: string): string => Buffer.from(value, 'utf8').toString('base64url');
function decodeCursor(cursor: string | undefined): string[] | null {
  if (!cursor) return null;
  try {
    return Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  } catch {
    return null;
  }
}

export async function listApprovals(
  db: Queryable,
  query: ApprovalListQuery,
  engine: PolicyEngine,
): Promise<ApprovalPage> {
  const open = query.status === 'open';
  const filter =
    query.status === 'open'
      ? `p.status = 'awaiting_approval'`
      : query.status === 'decided'
        ? `p.status <> 'awaiting_approval'`
        : 'true';
  const cursor = decodeCursor(query.cursor);
  const params: unknown[] = [query.limit + 1];
  let after = '';
  if (cursor) {
    if (open) {
      // Chave composta (prazo, código): o próximo vem depois dos dois.
      params.push(cursor[0], Number(cursor[1]));
      after = `AND (a.expires_at, a.short_code) > ($2::timestamptz, $3::int)`;
    } else {
      params.push(Number(cursor[0]));
      after = `AND a.short_code < $2::int`;
    }
  }
  const { rows } = await db.query<CardRow>(
    `${CARD_SELECT}
      WHERE ${filter} ${after}
      ORDER BY ${open ? 'a.expires_at ASC, a.short_code ASC' : 'a.short_code DESC'}
      LIMIT $1`,
    params,
  );
  const page = rows.slice(0, query.limit);
  const last = page[page.length - 1];
  const nextCursor =
    rows.length > query.limit && last
      ? encodeCursor(
          open ? `${last.approval_expires_text}|${last.short_code}` : String(last.short_code),
        )
      : null;
  return { items: await buildCards(db, page, engine), nextCursor };
}

export async function getApprovalCard(
  db: Queryable,
  shortCode: number,
  engine: PolicyEngine,
): Promise<ApprovalCard | null> {
  const { rows } = await db.query<CardRow>(`${CARD_SELECT} WHERE a.short_code = $1`, [shortCode]);
  const [card] = await buildCards(db, rows, engine);
  return card ?? null;
}

// --- Proposta -------------------------------------------------------------------------------------------------------

export async function getProposalDetail(
  db: Queryable,
  proposalId: string,
): Promise<ProposalDetail | null> {
  const { rows } = await db.query<{
    id: string;
    run_id: string | null;
    proposed_by: string;
    action_type: string;
    target: Record<string, unknown>;
    payload: Record<string, unknown>;
    rationale: string;
    risk: 'low' | 'medium' | 'high';
    money_at_risk_cents: number;
    status: ProposalDetail['status'];
    expires_at: Date;
    created_at: Date;
  }>(
    `SELECT id, run_id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, status,
            expires_at, created_at
       FROM proposals WHERE id = $1`,
    [proposalId],
  );
  const proposal = rows[0];
  if (!proposal) return null;

  const decisions = (await decisionsByProposal(db, [proposalId])).get(proposalId) ?? [];
  const approval = await db.query<{
    short_code: number;
    requested_at: Date;
    expires_at: Date;
    decision: 'approve' | 'reject' | 'defer' | null;
    decided_at: Date | null;
    decided_via: 'whatsapp' | 'jarvis' | 'voice' | null;
    note: string | null;
  }>(
    `SELECT short_code, requested_at, expires_at, decision, decided_at, decided_via, note
       FROM approvals WHERE proposal_id = $1`,
    [proposalId],
  );
  const a = approval.rows[0];
  const action = await db.query<{
    id: string;
    executor: string;
    status: 'started' | 'succeeded' | 'failed' | 'rolled_back';
    external_ref: string | null;
    started_at: Date;
    finished_at: Date | null;
    error: string | null;
    rollback: { kind?: string } | null;
  }>(
    `SELECT id, executor, status, external_ref, started_at, finished_at, error, rollback
       FROM actions WHERE proposal_id = $1`,
    [proposalId],
  );
  const act = action.rows[0];

  return {
    id: proposal.id,
    runId: proposal.run_id,
    proposedBy: proposal.proposed_by,
    actionType: proposal.action_type,
    target: proposal.target,
    payload: proposal.payload,
    rationale: proposal.rationale,
    risk: proposal.risk,
    moneyAtRiskCents: proposal.money_at_risk_cents,
    status: proposal.status,
    expiresAt: iso(proposal.expires_at),
    createdAt: iso(proposal.created_at),
    decisions,
    approval: a
      ? {
          shortCode: a.short_code,
          requestedAt: iso(a.requested_at),
          expiresAt: iso(a.expires_at),
          decision: a.decision,
          decidedAt: a.decided_at ? iso(a.decided_at) : null,
          decidedVia: a.decided_via,
          note: a.note,
        }
      : null,
    action: act
      ? {
          id: act.id,
          executor: act.executor,
          status: act.status,
          externalRef: act.external_ref,
          startedAt: iso(act.started_at),
          finishedAt: act.finished_at ? iso(act.finished_at) : null,
          error: act.error,
          reversible: act.rollback !== null && act.rollback.kind !== 'none',
        }
      : null,
  };
}
