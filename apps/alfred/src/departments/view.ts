/**
 * Os números do System Control por departamento (M12; ADR-054 ponto 2; T-1202; IMPLEMENTATION.md §13.7). Só LEITURA das tabelas que já
 * existem (`discovery_*`, `page_assets`, `artifacts`, `creatives`, `metrics_daily`, `cost_ledger`, `retention_drafts`, Ledger), uma consulta por
 * departamento, em inteiros (INV-010), e cada número já FORMATADO para o dono: a tela não calcula nada.
 *
 * Regra de ouro (INV-011): número sem dado real sai `null` ("sem dados"), nunca zero inventado. A comparação ("vs. 7 dias antes") só vem quando
 * os dois períodos têm dado. A janela é de 7 dias corridos no relógio da API: é um retrato de ritmo, não um relatório contábil.
 */
import {
  DEPARTMENT_IDS,
  DEPARTMENT_LABEL,
  departmentOfCard,
  type ApprovalCard,
  type DepartmentId,
  type DepartmentNumber,
  type DepartmentView,
} from '@homefy/contracts';
import type { Queryable } from '@homefy/db';
import { formatMicros, formatUsd } from '../channels/format';
import { listApprovals } from '../policy/cards';
import type { PolicyEngine } from '../policy/engine';

export const WINDOW_DAYS = 7;
const COMPARE_LABEL = `vs. ${WINDOW_DAYS} dias antes`;

// --- Formatação (inteiros; nada de ponto flutuante com dinheiro) --------------------------------------------------------------------

const toInt = (value: string | number | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};
const signed = (n: number, text: string): string =>
  n > 0 ? `+${text}` : n < 0 ? `−${text}` : text;
const count = (n: number): string => String(n);
const countDelta = (now: number, before: number): string =>
  signed(now - before, count(Math.abs(now - before)));
const usdDelta = (now: number, before: number): string =>
  signed(now - before, formatUsd(Math.abs(now - before)));
/** `(a / b)` em por cento inteiro, `null` sem denominador. */
const pct = (a: number, b: number): number | null => (b > 0 ? Math.round((a * 100) / b) : null);
const pctText = (p: number): string => `${p}%`;
const pointsDelta = (now: number, before: number): string =>
  signed(now - before, `${Math.abs(now - before)} pp`);

interface NumberInput {
  key: string;
  label: string;
  value: string | null;
  compare?: { label: string; delta: string } | undefined;
}
const number = (input: NumberInput): DepartmentNumber => ({
  key: input.key,
  label: input.label,
  value: input.value,
  ...(input.compare ? { compare: input.compare } : {}),
});
/** Um número de contagem com a comparação (os dois períodos sempre têm dado: contar é possível). */
const counted = (
  key: string,
  label: string,
  now: number | null,
  before: number | null,
): DepartmentNumber =>
  number({
    key,
    label,
    value: now === null ? null : count(now),
    compare:
      now !== null && before !== null
        ? { label: COMPARE_LABEL, delta: countDelta(now, before) }
        : undefined,
  });

// --- Consultas (uma por departamento) ------------------------------------------------------------------------------------------

type Reader = (db: Queryable) => Promise<DepartmentNumber[]>;

const research: Reader = async (db) => {
  const { rows } = await db.query<{
    candidates_now: string;
    candidates_before: string;
    score_now: string | null;
    score_before: string | null;
    cost_now: string | null;
    cost_before: string | null;
    in_funnel: string;
  }>(
    `SELECT
       (SELECT count(*) FROM discovery_candidates WHERE created_at > now() - make_interval(days => $1)) AS candidates_now,
       (SELECT count(*) FROM discovery_candidates
         WHERE created_at <= now() - make_interval(days => $1) AND created_at > now() - make_interval(days => 2 * $1)) AS candidates_before,
       (SELECT round(avg(score)) FROM discovery_candidates
         WHERE score IS NOT NULL AND created_at > now() - make_interval(days => $1)) AS score_now,
       (SELECT round(avg(score)) FROM discovery_candidates
         WHERE score IS NOT NULL AND created_at <= now() - make_interval(days => $1) AND created_at > now() - make_interval(days => 2 * $1)) AS score_before,
       (SELECT (sum(cost_usd_micros) / NULLIF(count(DISTINCT product_id), 0))::bigint FROM cost_ledger
         WHERE product_id IS NOT NULL AND ts > now() - make_interval(days => $1)) AS cost_now,
       (SELECT (sum(cost_usd_micros) / NULLIF(count(DISTINCT product_id), 0))::bigint FROM cost_ledger
         WHERE product_id IS NOT NULL AND ts <= now() - make_interval(days => $1) AND ts > now() - make_interval(days => 2 * $1)) AS cost_before,
       (SELECT count(*) FROM products
         WHERE removed_at IS NULL AND stage NOT IN ('BLOCKED', 'KILLED', 'ARCHIVED')) AS in_funnel`,
    [WINDOW_DAYS],
  );
  const r = rows[0];
  const candidatesNow = toInt(r?.candidates_now) ?? 0;
  const candidatesBefore = toInt(r?.candidates_before) ?? 0;
  const scoreNow = toInt(r?.score_now);
  const scoreBefore = toInt(r?.score_before);
  const costNow = toInt(r?.cost_now);
  const costBefore = toInt(r?.cost_before);
  return [
    counted('candidates_week', 'Candidatos na semana', candidatesNow, candidatesBefore),
    number({
      key: 'score',
      label: 'Nota média (0 a 100)',
      value: scoreNow === null ? null : count(scoreNow),
      compare:
        scoreNow !== null && scoreBefore !== null
          ? { label: COMPARE_LABEL, delta: countDelta(scoreNow, scoreBefore) }
          : undefined,
    }),
    number({
      key: 'cost_per_product',
      label: 'Custo de IA por produto',
      value: costNow === null ? null : formatMicros(costNow),
      compare:
        costNow !== null && costBefore !== null
          ? {
              label: COMPARE_LABEL,
              delta: signed(costNow - costBefore, formatMicros(Math.abs(costNow - costBefore))),
            }
          : undefined,
    }),
    number({
      key: 'in_funnel',
      label: 'Produtos no funil',
      value: count(toInt(r?.in_funnel) ?? 0),
    }),
  ];
};

const generate1: Reader = async (db) => {
  const { rows } = await db.query<{
    generated_now: string;
    generated_before: string;
    cost_now: string | null;
    cost_before: string | null;
    approved_now: string;
    decided_now: string;
    approved_before: string;
    decided_before: string;
  }>(
    `WITH a AS (
       SELECT status, generated_at, decided_at, cost_usd_micros FROM page_assets WHERE generated_at IS NOT NULL
     )
     SELECT
       count(*) FILTER (WHERE generated_at > now() - make_interval(days => $1)) AS generated_now,
       count(*) FILTER (WHERE generated_at <= now() - make_interval(days => $1) AND generated_at > now() - make_interval(days => 2 * $1)) AS generated_before,
       sum(cost_usd_micros) FILTER (WHERE generated_at > now() - make_interval(days => $1)) AS cost_now,
       sum(cost_usd_micros) FILTER (WHERE generated_at <= now() - make_interval(days => $1) AND generated_at > now() - make_interval(days => 2 * $1)) AS cost_before,
       count(*) FILTER (WHERE status = 'approved' AND decided_at > now() - make_interval(days => $1)) AS approved_now,
       count(*) FILTER (WHERE status IN ('approved', 'rejected') AND decided_at > now() - make_interval(days => $1)) AS decided_now,
       count(*) FILTER (WHERE status = 'approved' AND decided_at <= now() - make_interval(days => $1) AND decided_at > now() - make_interval(days => 2 * $1)) AS approved_before,
       count(*) FILTER (WHERE status IN ('approved', 'rejected') AND decided_at <= now() - make_interval(days => $1) AND decided_at > now() - make_interval(days => 2 * $1)) AS decided_before
     FROM a`,
    [WINDOW_DAYS],
  );
  const r = rows[0];
  const generatedNow = toInt(r?.generated_now) ?? 0;
  const generatedBefore = toInt(r?.generated_before) ?? 0;
  const costNow = generatedNow > 0 ? toInt(r?.cost_now) : null;
  const costBefore = generatedBefore > 0 ? toInt(r?.cost_before) : null;
  const approvedPct = pct(toInt(r?.approved_now) ?? 0, toInt(r?.decided_now) ?? 0);
  const approvedPctBefore = pct(toInt(r?.approved_before) ?? 0, toInt(r?.decided_before) ?? 0);
  return [
    counted('assets_generated', 'Imagens geradas', generatedNow, generatedBefore),
    number({
      key: 'cost',
      label: 'Custo das imagens',
      value: costNow === null ? null : formatMicros(costNow),
      compare:
        costNow !== null && costBefore !== null
          ? {
              label: COMPARE_LABEL,
              delta: signed(costNow - costBefore, formatMicros(Math.abs(costNow - costBefore))),
            }
          : undefined,
    }),
    number({
      key: 'approved_pct',
      label: 'Aprovadas',
      value: approvedPct === null ? null : pctText(approvedPct),
      compare:
        approvedPct !== null && approvedPctBefore !== null
          ? { label: COMPARE_LABEL, delta: pointsDelta(approvedPct, approvedPctBefore) }
          : undefined,
    }),
  ];
};

const pageBuilder: Reader = async (db) => {
  const { rows } = await db.query<{
    ready: string;
    audited: string;
    published: string;
    published_now: string;
    published_before: string;
  }>(
    `SELECT
       count(*) FILTER (WHERE a.status = 'draft') AS ready,
       count(*) FILTER (WHERE a.status = 'audited') AS audited,
       count(*) FILTER (WHERE a.status = 'published') AS published,
       (SELECT count(*) FROM events WHERE type = 'page.published' AND ts > now() - make_interval(days => $1)) AS published_now,
       (SELECT count(*) FROM events WHERE type = 'page.published'
         AND ts <= now() - make_interval(days => $1) AND ts > now() - make_interval(days => 2 * $1)) AS published_before
     FROM artifacts a WHERE a.kind = 'html'`,
    [WINDOW_DAYS],
  );
  const r = rows[0];
  return [
    number({ key: 'ready', label: 'Páginas montadas', value: count(toInt(r?.ready) ?? 0) }),
    number({ key: 'audited', label: 'Auditadas (PASS)', value: count(toInt(r?.audited) ?? 0) }),
    number({ key: 'published', label: 'Publicadas', value: count(toInt(r?.published) ?? 0) }),
    counted(
      'published_week',
      'Publicações na semana',
      toInt(r?.published_now) ?? 0,
      toInt(r?.published_before) ?? 0,
    ),
  ];
};

const generate2: Reader = async (db) => {
  const { rows } = await db.query<{
    generated_now: string;
    generated_before: string;
    approved_now: string;
    approved_before: string;
    cost_now: string | null;
    blocked_now: string;
    blocked_before: string;
  }>(
    `WITH c AS (SELECT status, rejected_by, generated_at, cost_usd_micros FROM creatives WHERE generated_at IS NOT NULL)
     SELECT
       count(*) FILTER (WHERE generated_at > now() - make_interval(days => $1)) AS generated_now,
       count(*) FILTER (WHERE generated_at <= now() - make_interval(days => $1) AND generated_at > now() - make_interval(days => 2 * $1)) AS generated_before,
       count(*) FILTER (WHERE status = 'approved' AND generated_at > now() - make_interval(days => $1)) AS approved_now,
       count(*) FILTER (WHERE status = 'approved' AND generated_at <= now() - make_interval(days => $1) AND generated_at > now() - make_interval(days => 2 * $1)) AS approved_before,
       sum(cost_usd_micros) FILTER (WHERE generated_at > now() - make_interval(days => $1)) AS cost_now,
       count(*) FILTER (WHERE status = 'rejected' AND rejected_by IN ('checks', 'auditor') AND generated_at > now() - make_interval(days => $1)) AS blocked_now,
       count(*) FILTER (WHERE status = 'rejected' AND rejected_by IN ('checks', 'auditor') AND generated_at <= now() - make_interval(days => $1) AND generated_at > now() - make_interval(days => 2 * $1)) AS blocked_before
     FROM c`,
    [WINDOW_DAYS],
  );
  const r = rows[0];
  const generatedNow = toInt(r?.generated_now) ?? 0;
  const generatedBefore = toInt(r?.generated_before) ?? 0;
  const approvedNow = toInt(r?.approved_now) ?? 0;
  const approvedBefore = toInt(r?.approved_before) ?? 0;
  const costNow = toInt(r?.cost_now);
  // Custo por vídeo APROVADO, arredondado para cima (custo).
  const costPerApproved =
    approvedNow > 0 && costNow !== null ? Math.ceil(costNow / approvedNow) : null;
  const blockRate = pct(toInt(r?.blocked_now) ?? 0, generatedNow);
  const blockRateBefore = pct(toInt(r?.blocked_before) ?? 0, generatedBefore);
  return [
    counted('videos_generated', 'Vídeos gerados', generatedNow, generatedBefore),
    counted('videos_approved', 'Vídeos aprovados', approvedNow, approvedBefore),
    number({
      key: 'cost_per_approved',
      label: 'Custo por vídeo aprovado',
      value: costPerApproved === null ? null : formatMicros(costPerApproved),
    }),
    number({
      key: 'block_rate',
      label: 'Vetados (checagens e Auditor)',
      value: blockRate === null ? null : pctText(blockRate),
      compare:
        blockRate !== null && blockRateBefore !== null
          ? { label: COMPARE_LABEL, delta: pointsDelta(blockRate, blockRateBefore) }
          : undefined,
    }),
  ];
};

/** O estado do E1 que separa o teste da escala (ADR-047 ponto 7): o que ainda não escalou é teste. */
const SCALE_STATES = `('SCALE', 'FATIGUE', 'PAUSED_STOCK')`;

interface AdsSums {
  spend_now: string | null;
  spend_before: string | null;
  purchases_now: string | null;
  purchases_before: string | null;
  revenue_now: string | null;
  revenue_before: string | null;
  days_now: string | null;
  entities: string;
  fatigued: string;
}

/** A última revisão de cada dia de cada entidade (`metrics_daily` é só-acréscimo), somada por período, para os conjuntos de um lado (teste ou escala). */
async function adsSums(db: Queryable, scale: boolean): Promise<AdsSums | undefined> {
  const where = scale
    ? `e.e1_state IN ${SCALE_STATES}`
    : `(e.e1_state IS NULL OR e.e1_state NOT IN ${SCALE_STATES})`;
  const { rows } = await db.query<AdsSums>(
    `WITH latest AS (
       SELECT DISTINCT ON (m.entity_id, m.day_start) m.entity_id, m.day_start, m.spend_cents, m.purchases, m.revenue_cents
         FROM metrics_daily m JOIN ad_entities e ON e.id = m.entity_id
        WHERE e.level = 'adset' AND ${where}
          AND m.day_start > now() - make_interval(days => 2 * $1)
        ORDER BY m.entity_id, m.day_start, m.revision DESC
     )
     SELECT
       sum(spend_cents) FILTER (WHERE day_start > now() - make_interval(days => $1)) AS spend_now,
       sum(spend_cents) FILTER (WHERE day_start <= now() - make_interval(days => $1)) AS spend_before,
       sum(purchases) FILTER (WHERE day_start > now() - make_interval(days => $1)) AS purchases_now,
       sum(purchases) FILTER (WHERE day_start <= now() - make_interval(days => $1)) AS purchases_before,
       sum(revenue_cents) FILTER (WHERE day_start > now() - make_interval(days => $1)) AS revenue_now,
       sum(revenue_cents) FILTER (WHERE day_start <= now() - make_interval(days => $1)) AS revenue_before,
       count(DISTINCT day_start) FILTER (WHERE day_start > now() - make_interval(days => $1) AND spend_cents > 0) AS days_now,
       (SELECT count(*) FROM ad_entities e WHERE e.level = 'adset' AND ${where}) AS entities,
       (SELECT count(*) FROM ad_entities e WHERE e.level = 'adset' AND e.e1_state = 'FATIGUE') AS fatigued
     FROM latest`,
    [WINDOW_DAYS],
  );
  return rows[0];
}

/** Produtos em teste e veredictos pendentes (M12; ADR-055 §5; T-1210): os que o motor teste→escala ainda avalia, e os cartões "Defina o corte" abertos. */
async function testScaleCounts(db: Queryable): Promise<{ inTest: number; pending: number }> {
  const { rows } = await db.query<{ in_test: string; pending: string }>(
    `SELECT
       (SELECT count(*) FROM products WHERE removed_at IS NULL AND stage IN ('AD_TEST_READY', 'TESTING')) AS in_test,
       (SELECT count(*) FROM proposals
         WHERE action_type = 'product.define_test_cutoff'
           AND status IN ('pending_policy', 'allowed', 'awaiting_approval')) AS pending`,
  );
  return { inTest: toInt(rows[0]?.in_test) ?? 0, pending: toInt(rows[0]?.pending) ?? 0 };
}

const adsTest: Reader = async (db) => {
  const r = await adsSums(db, false);
  const counts = await testScaleCounts(db);
  const spendNow = toInt(r?.spend_now);
  const spendBefore = toInt(r?.spend_before);
  const purchasesNow = toInt(r?.purchases_now);
  const purchasesBefore = toInt(r?.purchases_before);
  const revenueNow = toInt(r?.revenue_now);
  const cpa =
    spendNow !== null && purchasesNow !== null && purchasesNow > 0
      ? Math.ceil(spendNow / purchasesNow)
      : null;
  const roasMilli =
    spendNow !== null && revenueNow !== null && spendNow > 0
      ? Math.floor((revenueNow * 1000) / spendNow)
      : null;
  return [
    number({
      key: 'spend',
      label: `Gasto (${WINDOW_DAYS} dias)`,
      value: spendNow === null ? null : formatUsd(spendNow),
      compare:
        spendNow !== null && spendBefore !== null
          ? { label: COMPARE_LABEL, delta: usdDelta(spendNow, spendBefore) }
          : undefined,
    }),
    number({ key: 'cpa', label: 'CPA', value: cpa === null ? null : formatUsd(cpa) }),
    number({
      key: 'roas',
      label: 'ROAS',
      value:
        roasMilli === null
          ? null
          : `${Math.trunc(roasMilli / 1000)},${String(roasMilli % 1000)
              .padStart(3, '0')
              .slice(0, 1)}×`,
    }),
    number({
      key: 'purchases',
      label: 'Compras',
      value: purchasesNow === null ? null : count(purchasesNow),
      compare:
        purchasesNow !== null && purchasesBefore !== null
          ? { label: COMPARE_LABEL, delta: countDelta(purchasesNow, purchasesBefore) }
          : undefined,
    }),
    number({
      key: 'test_days',
      label: 'Dias de teste com gasto',
      value: spendNow === null ? null : count(toInt(r?.days_now) ?? 0),
    }),
    // A regra teste→escala (ADR-055 §5): produtos em teste e, quando o corte ainda não existe, o veredicto pendente (o cartão "Defina o corte").
    number({
      key: 'verdict_pending',
      label: 'Veredicto pendente',
      value: counts.inTest === 0 ? null : count(counts.pending),
    }),
  ];
};

const adsScale: Reader = async (db) => {
  const r = await adsSums(db, true);
  const entities = toInt(r?.entities) ?? 0;
  const spendNow = toInt(r?.spend_now);
  const spendBefore = toInt(r?.spend_before);
  const revenueNow = toInt(r?.revenue_now);
  const revenueBefore = toInt(r?.revenue_before);
  // Contribuição bruta = receita − gasto de mídia (sem custo do produto: o E2 é por produto, e aqui é o bloco inteiro).
  const marginNow = spendNow !== null && revenueNow !== null ? revenueNow - spendNow : null;
  const marginBefore =
    spendBefore !== null && revenueBefore !== null ? revenueBefore - spendBefore : null;
  return [
    number({
      key: 'contribution',
      label: `Receita − mídia (${WINDOW_DAYS} dias)`,
      value: marginNow === null ? null : formatUsd(marginNow),
      compare:
        marginNow !== null && marginBefore !== null
          ? { label: COMPARE_LABEL, delta: usdDelta(marginNow, marginBefore) }
          : undefined,
    }),
    number({
      key: 'spend',
      label: 'Gasto em escala',
      value: spendNow === null ? null : formatUsd(spendNow),
      compare:
        spendNow !== null && spendBefore !== null
          ? { label: COMPARE_LABEL, delta: usdDelta(spendNow, spendBefore) }
          : undefined,
    }),
    number({
      key: 'fatigue',
      label: 'Conjuntos em fadiga',
      value: entities === 0 ? null : count(toInt(r?.fatigued) ?? 0),
    }),
  ];
};

const retention: Reader = async (db) => {
  const { rows } = await db.query<{
    drafts: string;
    drafts_now: string;
    drafts_before: string;
    pasted_now: string;
    pasted_before: string;
    signals_now: string;
    signals_before: string;
    open_replies: string;
  }>(
    `SELECT
       (SELECT count(*) FROM retention_drafts) AS drafts,
       (SELECT count(*) FROM retention_drafts WHERE created_at > now() - make_interval(days => $1)) AS drafts_now,
       (SELECT count(*) FROM retention_drafts WHERE created_at <= now() - make_interval(days => $1) AND created_at > now() - make_interval(days => 2 * $1)) AS drafts_before,
       (SELECT count(*) FROM retention_draft_pastes WHERE pasted_at > now() - make_interval(days => $1)) AS pasted_now,
       (SELECT count(*) FROM retention_draft_pastes WHERE pasted_at <= now() - make_interval(days => $1) AND pasted_at > now() - make_interval(days => 2 * $1)) AS pasted_before,
       (SELECT count(*) FROM store_signals WHERE received_at > now() - make_interval(days => $1)) AS signals_now,
       (SELECT count(*) FROM store_signals WHERE received_at <= now() - make_interval(days => $1) AND received_at > now() - make_interval(days => 2 * $1)) AS signals_before,
       (SELECT count(*) FROM proposals WHERE action_type = 'retention.send_reply'
         AND status IN ('pending_policy', 'allowed', 'awaiting_approval')) AS open_replies`,
    [WINDOW_DAYS],
  );
  const r = rows[0];
  return [
    // Sinais da loja (M12; ADR-055 §6): o total dos últimos 7 dias (o detalhe por tipo fica na vista Retenção).
    counted(
      'signals_week',
      'Sinais da loja (7 dias)',
      toInt(r?.signals_now) ?? 0,
      toInt(r?.signals_before) ?? 0,
    ),
    number({
      key: 'open_replies',
      label: 'Respostas a aprovar',
      value: count(toInt(r?.open_replies) ?? 0),
    }),
    number({ key: 'drafts', label: 'Rascunhos escritos', value: count(toInt(r?.drafts) ?? 0) }),
    counted(
      'drafts_week',
      'Rascunhos na semana',
      toInt(r?.drafts_now) ?? 0,
      toInt(r?.drafts_before) ?? 0,
    ),
    counted(
      'pasted_week',
      'Colados no Klaviyo na semana',
      toInt(r?.pasted_now) ?? 0,
      toInt(r?.pasted_before) ?? 0,
    ),
    // A receita por fluxo depende dos números do Klaviyo (M7+): até lá, "sem dados" (INV-011).
    number({ key: 'revenue_by_flow', label: 'Receita por fluxo', value: null }),
  ];
};

const READERS: Record<DepartmentId, Reader> = {
  research,
  generate_1: generate1,
  page_builder: pageBuilder,
  generate_2: generate2,
  ads_test: adsTest,
  ads_scale: adsScale,
  retention,
};

export const readDepartmentNumbers = (
  db: Queryable,
  id: DepartmentId,
): Promise<DepartmentNumber[]> => READERS[id](db);

/** Quantos dias a média de "Ajustar" olha para trás (ADR-055 §3). */
const ADJUST_WINDOW_DAYS = 30;

/** Uma razão em milésimos (1234 = 1,2): uma casa decimal, com vírgula (pt-BR). */
const ratioText = (milli: number): string =>
  `${Math.trunc(milli / 1000)},${Math.round((milli % 1000) / 100)}`;
const ratioDelta = (nowMilli: number, targetMilli: number): string =>
  signed(nowMilli - targetMilli, ratioText(Math.abs(nowMilli - targetMilli)));

/**
 * "Ajustes por entrega (30 dias)" (M12; ADR-055 §3): a média de "Ajustar" por entrega que chegou ao dono no departamento, contra a meta
 * `quality.target_adjust_rounds` (0 = certo de primeira). O numerador são os rounds de `delivery.adjusted`; o denominador, as entregas que o
 * dono aprovou (um cartão aprovado de entrega, um "colei no Klaviyo"). Sem entrega aprovada na janela, "sem dados" (INV-011): nunca um número
 * inventado. Esta é uma decisão de implementação além da letra da ADR-055 (RECONCILIATION G-191).
 */
async function adjustRoundsNumber(
  db: Queryable,
  id: DepartmentId,
  targetAdjustRounds: number,
): Promise<DepartmentNumber> {
  const { rows } = await db.query<{ adjustments: string; deliveries: string }>(
    `WITH adj AS (
       SELECT count(*)::int AS n FROM delivery_adjustments
        WHERE department = $1 AND created_at > now() - make_interval(days => $2)
     ), den AS (
       SELECT count(*)::int AS n FROM (
         SELECT 1 FROM approvals a JOIN proposals p ON p.id = a.proposal_id
          WHERE a.decision = 'approve' AND a.decided_at > now() - make_interval(days => $2)
            AND (CASE p.action_type
                   WHEN 'shopify.publish_page' THEN 'page_builder'
                   WHEN 'shopify.update_description' THEN 'page_builder'
                   WHEN 'shopify.create_draft_product' THEN 'page_builder'
                   WHEN 'creatives.approve_round' THEN 'generate_2'
                   WHEN 'ads.create_paused' THEN 'ads_test'
                 END) = $1
         UNION ALL
         SELECT 1 FROM retention_draft_pastes
          WHERE $1 = 'retention' AND pasted_at > now() - make_interval(days => $2)
       ) d
     )
     SELECT adj.n::text AS adjustments, den.n::text AS deliveries FROM adj, den`,
    [id, ADJUST_WINDOW_DAYS],
  );
  const adjustments = toInt(rows[0]?.adjustments) ?? 0;
  const deliveries = toInt(rows[0]?.deliveries) ?? 0;
  const targetMilli = Math.round(targetAdjustRounds * 1000);
  if (deliveries === 0) {
    return number({ key: 'adjust_rounds', label: 'Ajustes por entrega (30 dias)', value: null });
  }
  const avgMilli = Math.round((adjustments * 1000) / deliveries);
  return number({
    key: 'adjust_rounds',
    label: 'Ajustes por entrega (30 dias)',
    value: ratioText(avgMilli),
    compare: { label: `meta ${ratioText(targetMilli)}`, delta: ratioDelta(avgMilli, targetMilli) },
  });
}

/** Os cartões abertos, pelo prazo que vence primeiro, agrupados por departamento (o que a tabela não conhece não entra em bloco nenhum). */
export async function openCardsByDepartment(
  db: Queryable,
  engine: PolicyEngine,
): Promise<Map<DepartmentId, ApprovalCard[]>> {
  const groups = new Map<DepartmentId, ApprovalCard[]>(DEPARTMENT_IDS.map((id) => [id, []]));
  const page = await listApprovals(db, { status: 'open', limit: 100 }, engine);
  for (const card of page.items) {
    const id = departmentOfCard(card);
    if (id) groups.get(id)?.push(card);
  }
  return groups;
}

export async function readDepartment(
  db: Queryable,
  engine: PolicyEngine,
  id: DepartmentId,
  now: Date,
  cards?: Map<DepartmentId, ApprovalCard[]>,
  targetAdjustRounds = 0,
): Promise<DepartmentView> {
  const grouped = cards ?? (await openCardsByDepartment(db, engine));
  const numbers = await readDepartmentNumbers(db, id);
  // "Certo de primeira" (ADR-055 §3): a média de "Ajustar" entra depois dos números da área, em todo departamento.
  numbers.push(await adjustRoundsNumber(db, id, targetAdjustRounds));
  return {
    id,
    name: DEPARTMENT_LABEL[id].name,
    short: DEPARTMENT_LABEL[id].short,
    numbers,
    cards: grouped.get(id) ?? [],
    updatedAt: now.toISOString(),
  };
}

export async function readDepartments(
  db: Queryable,
  engine: PolicyEngine,
  now: Date,
  targetAdjustRounds = 0,
): Promise<DepartmentView[]> {
  const cards = await openCardsByDepartment(db, engine);
  const views: DepartmentView[] = [];
  // Em sequência: `db` pode ser a conexão de uma transação, que não aceita consultas simultâneas.
  for (const id of DEPARTMENT_IDS)
    views.push(await readDepartment(db, engine, id, now, cards, targetAdjustRounds));
  return views;
}
