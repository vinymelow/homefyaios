/**
 * Os fatos das quatro ações de anúncio (M6; IMPLEMENTATION.md §10.10, ADR-047 pontos 2 e 9): `ads.create_paused`, `ads.activate`, `ads.pause`
 * e `ads.budget_change`. O motor de políticas os pede quando a proposta chega e de novo quando o dono aprova; o X2 os pede uma terceira vez,
 * no instante da execução (INV-002). Regra de ouro (INV-011): fato que não se consegue provar fica AUSENTE e a condição que depende dele não
 * vale. Sem estoque lido e sem rastreio lido (a Shopify ainda não é ingerida), `product.stock_cover_days` e `data.tracking_divergence_pct`
 * ficam ausentes: nenhum aumento de verba é liberado sozinho.
 *
 * O gasto comprometido (`account.spend_after_cents`) é o orçamento diário das campanhas e conjuntos ATIVOS que o Alfred espelha, mais o que
 * a proposta acrescenta: é o que a conta gastaria por dia se tudo corresse, e é isso que o teto diário do dono (`ads.daily_spend_cap_cents`)
 * limita.
 */
import { AdTestPlan, planVerdict } from '@homefy/contracts/agents';
import {
  BudgetChangePayload,
  CreatePausedPayload,
  ActivatePayload,
} from '@homefy/contracts/proposals';
import { DEFAULT_STORE_TZ, dayBoundsUtc, localDate } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import type { FactValue } from '@homefy/policy';
import { readProductEnvelope, storeToday, toAdPlanRound } from '../ads/envelope';
import { adPlanProblems } from '../ads/plan-check';
import { readPlanCreatives } from '../agents/tools/ads';
import {
  ACTION_ACTIVATE,
  ACTION_BUDGET_CHANGE,
  ACTION_CREATE_PAUSED,
  ACTION_PAUSE,
} from '../ads/actions';
import type { FactsDeps, StoredProposal } from './facts';

type Facts = Record<string, FactValue>;

/** Quanto as campanhas e conjuntos ATIVOS gastariam por dia (orçamento diário, em centavos de USD). */
export async function committedDailyCents(db: Queryable): Promise<number> {
  const { rows } = await db.query<{ total: string }>(
    `SELECT COALESCE(sum(daily_budget_cents), 0)::text AS total FROM ad_entities
      WHERE status = 'active' AND level IN ('campaign', 'adset') AND daily_budget_cents IS NOT NULL`,
  );
  return Number(rows[0]?.total ?? '0');
}

export async function adsFacts(
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
): Promise<Facts> {
  switch (proposal.actionType) {
    case ACTION_CREATE_PAUSED:
      return createPausedFacts(db, proposal, deps);
    case ACTION_ACTIVATE:
    case ACTION_PAUSE:
    case ACTION_BUDGET_CHANGE:
      return entityFacts(db, proposal, deps);
    default:
      return {};
  }
}

// --- Criar o rascunho -----------------------------------------------------------------------------------------------

async function createPausedFacts(
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
): Promise<Facts> {
  const facts: Facts = {};
  const payload = CreatePausedPayload.safeParse(proposal.payload);
  const productId = proposal.target.productId;
  if (!payload.success || typeof productId !== 'string') return facts; // sem alvo legível, nenhuma condição vale

  const artifact = await db.query<{ content: unknown }>(
    `SELECT content FROM artifacts WHERE id = $1 AND kind = 'ad_plan' AND product_id = $2`,
    [payload.data.planArtifactId, productId],
  );
  const plan = AdTestPlan.safeParse(artifact.rows[0]?.content);
  if (!plan.success) {
    facts['plan.ok'] = false;
    return facts;
  }

  const today = storeToday(deps.now, deps.storeTimeZone ?? DEFAULT_STORE_TZ);
  const envelope = await readProductEnvelope(db, productId, { today });
  facts['product.margin_ok'] = envelope.status === 'ok';
  const creatives = await readPlanCreatives(db, productId);
  const problems =
    envelope.status === 'ok'
      ? adPlanProblems(plan.data, {
          envelope: toAdPlanRound(envelope.envelope).envelope,
          creatives,
        })
      : ['sem envelope'];
  facts['plan.ok'] = planVerdict(plan.data) !== 'needs_input' && problems.length === 0;

  const byId = new Map(creatives.map((c) => [c.id, c]));
  const ads = plan.data.ad_sets.flatMap((s) => s.ads);
  facts['creative.audit_passed'] = ads.every((a) => byId.has(a.creative_ref));
  facts['creative.ai_disclosure_ok'] = ads.every(
    (a) => byId.get(a.creative_ref)?.aiDisclosure === a.ai_label,
  );

  const daily = plan.data.ad_sets.reduce((sum, s) => sum + s.daily_budget_cents, 0);
  facts['plan.daily_budget_cents'] = daily;
  facts['account.spend_after_cents'] = (await committedDailyCents(db)) + daily;

  // O orçamento de teste de um conceito é o diário do conjunto na janela do teste: sem a janela definida, o fato some (INV-011).
  const window = await db.query<{ value: string }>(
    `SELECT value::text AS value FROM limits WHERE key = 'ads.test_window_days'`,
  );
  const days = window.rows[0] ? Number(window.rows[0].value) : null;
  if (days !== null && Number.isFinite(days)) {
    const maxDaily = Math.max(...plan.data.ad_sets.map((s) => s.daily_budget_cents));
    facts['plan.max_adset_test_budget_cents'] = maxDaily * days;
  }
  return facts;
}

// --- Ativar, pausar, mudar orçamento --------------------------------------------------------------------------------

interface EntityRow {
  id: string;
  level: 'campaign' | 'adset' | 'ad';
  status: string;
  product_id: string | null;
  daily_budget_cents: string | null;
  created_at: Date;
}

/** O alvo de uma ação de entidade, como o Alfred o espelha; `null` se não existe ou a proposta não bate com ele. */
export async function loadTargetEntity(
  db: Queryable,
  target: Record<string, unknown>,
): Promise<EntityRow | null> {
  const { platform, level, externalId } = target;
  if (typeof platform !== 'string' || typeof level !== 'string' || typeof externalId !== 'string') {
    return null;
  }
  const { rows } = await db.query<EntityRow>(
    `SELECT id, level, status, product_id, daily_budget_cents::text AS daily_budget_cents, created_at
       FROM ad_entities WHERE platform = $1 AND external_id = $2 AND level = $3`,
    [platform, externalId, level],
  );
  return rows[0] ?? null;
}

/** Os criativos dos anúncios sob a entidade (ela mesma, se for um anúncio). */
async function creativesUnder(
  db: Queryable,
  entity: EntityRow,
): Promise<
  { status: string; verdict: string | null; ai_generated: boolean; ai_disclosure: boolean }[]
> {
  const { rows } = await db.query<{
    status: string;
    verdict: string | null;
    ai_generated: boolean;
    ai_disclosure: boolean;
  }>(
    `WITH RECURSIVE tree AS (
       SELECT id, level, creative_id FROM ad_entities WHERE id = $1
       UNION ALL
       SELECT c.id, c.level, c.creative_id FROM ad_entities c JOIN tree t ON c.parent_id = t.id
     )
     SELECT cr.status::text AS status, cr.audit_verdict AS verdict, cr.ai_generated, cr.ai_disclosure
       FROM tree JOIN creatives cr ON cr.id = tree.creative_id
      WHERE tree.level = 'ad'`,
    [entity.id],
  );
  return rows;
}

async function entityFacts(
  db: Queryable,
  proposal: StoredProposal,
  deps: FactsDeps,
): Promise<Facts> {
  const facts: Facts = {};
  const entity = await loadTargetEntity(db, proposal.target);
  if (!entity) return facts; // a entidade não existe no Alfred: nada do que a proposta diz vale
  facts['entity.is_paused'] = entity.status === 'paused';
  facts['entity.is_active'] = entity.status === 'active';
  facts['entity.age_days'] = Math.floor(
    (deps.now.getTime() - entity.created_at.getTime()) / 86_400_000,
  );

  if (entity.product_id) {
    const today = storeToday(deps.now, deps.storeTimeZone ?? DEFAULT_STORE_TZ);
    const envelope = await readProductEnvelope(db, entity.product_id, { today });
    facts['product.margin_ok'] = envelope.status === 'ok';
  }
  const committed = await committedDailyCents(db);
  const current = entity.daily_budget_cents === null ? null : Number(entity.daily_budget_cents);

  if (proposal.actionType === ACTION_ACTIVATE) {
    const payload = ActivatePayload.safeParse(proposal.payload);
    const creatives = await creativesUnder(db, entity);
    facts['creative.audit_passed'] =
      creatives.length > 0 &&
      creatives.every((c) => c.status === 'approved' && c.verdict === 'PASS');
    facts['creative.ai_disclosure_ok'] =
      payload.success &&
      payload.data.aiLabelConfirmed &&
      creatives.every((c) => !c.ai_generated || c.ai_disclosure);
    // O que se ativa passa a gastar: o orçamento do conjunto (ou da campanha em CBO); um anúncio herda o do conjunto, que já conta se ativo.
    const adds =
      entity.level === 'ad'
        ? 0
        : (current ??
          (
            await db.query<{ total: string }>(
              `SELECT COALESCE(sum(daily_budget_cents), 0)::text AS total FROM ad_entities
                WHERE parent_id = $1 AND level = 'adset' AND daily_budget_cents IS NOT NULL`,
              [entity.id],
            )
          ).rows.reduce((sum, r) => sum + Number(r.total), 0));
    facts['account.spend_after_cents'] = committed + adds;
    return facts;
  }

  if (proposal.actionType === ACTION_BUDGET_CHANGE) {
    const payload = BudgetChangePayload.safeParse(proposal.payload);
    if (!payload.success) return facts;
    const { fromCents, toCents } = payload.data;
    facts['entity.budget_matches'] = current !== null && current === fromCents;
    if (fromCents > 0) {
      // Arredonda para CIMA: um aumento de 20,1% nunca passa por 20% (INV-011).
      facts['proposal.delta_pct'] = Math.ceil(((toCents - fromCents) * 100) / fromCents);
    }
    facts['account.spend_after_cents'] = committed - (current ?? 0) + toCents;

    const tz = deps.storeTimeZone ?? DEFAULT_STORE_TZ;
    const { start, end } = dayBoundsUtc(localDate(deps.now, tz), tz);
    const changes = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM actions a JOIN proposals p ON p.id = a.proposal_id
        WHERE p.action_type = $1 AND a.status IN ('started', 'succeeded')
          AND p.target ->> 'externalId' = $2 AND p.target ->> 'level' = $3
          AND p.id <> $4 AND a.started_at >= $5 AND a.started_at < $6`,
      [
        ACTION_BUDGET_CHANGE,
        String(proposal.target.externalId),
        String(proposal.target.level),
        proposal.id,
        start,
        end,
      ],
    );
    facts['entity.budget_changes_today'] = changes.rows[0]?.n ?? 0;
  }
  return facts;
}
