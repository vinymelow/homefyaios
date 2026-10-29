/**
 * Ferramentas do Analista de Insights (A8; M7; AGENTS-MANUAL §13): só LEEM, e só o que o motor da margem calculou para a semana da tarefa
 * (`insights/week-margin.ts`). O A8 não busca dado, não calcula e não arredonda: copia o `margin_view`, e o validador do runtime confere que o
 * relatório repete exatamente estes números (INV-010: dinheiro em centavos inteiros; INV-011: sem dado, sem número).
 */
import { defineTool } from './base';
import type { AgentTool } from '../runner';
import type { ToolContext } from './context';
import type { WeekMarginOk } from '../../insights/round';

/** A margem no formato do `InsightReport.margin_view` (o que o A8 copia): centavos inteiros; razões como o contrato as pede. */
export function marginViewOf(week: WeekMarginOk): {
  revenue_cents: number;
  cogs_cents: number;
  shipping_cents: number;
  fees_cents: number;
  ad_spend_cents: number;
  contribution_cents: number;
  contribution_pct: number;
  mer: number | null;
} {
  return {
    revenue_cents: week.revenueCents,
    cogs_cents: week.cogsCents,
    shipping_cents: week.shippingCents,
    fees_cents: week.feesCents,
    ad_spend_cents: week.adSpendCents,
    contribution_cents: week.contributionCents,
    contribution_pct: week.contributionBps / 100,
    mer: week.merMilli === null ? null : week.merMilli / 1000,
  };
}

export function insightTools(ctx: ToolContext): AgentTool[] {
  return [
    defineTool({
      name: 'query_metrics',
      description:
        'A margem de contribuição da semana (a última semana de segunda a domingo que já terminou, no fuso da loja) e a da semana anterior (a linha de base), já calculadas pelo motor a partir dos pedidos pagos da Shopify (menos reembolsos), do custo do produto, do frete, das taxas do dono e do gasto de anúncio dos dias fechados. Dinheiro em centavos de dólar; `contribution_pct` em porcentagem; `mer` é receita sobre gasto de anúncio. Copie `margin_view` sem recalcular. `open_ad_days` diz quantos dias de anúncio ainda estavam abertos. `baseline` é `null` quando a semana anterior não fecha por falta de dado.',
      shape: {},
      run: async () => {
        const round = ctx.insight;
        if (!round) return { ok: false, reason: 'esta tarefa não tem uma semana para explicar' };
        return {
          ok: true,
          period: { from: round.from, to: round.to, timezone: round.timezone },
          source:
            'Shopify (pedidos pagos menos reembolsos) + catálogo + limites do dono + métricas fechadas da Meta',
          margin_view: marginViewOf(round.current),
          orders: round.current.orders,
          units: round.current.units,
          refunds_cents: round.current.refundsCents,
          open_ad_days: round.current.openAdDays,
          baseline: round.baseline
            ? {
                period_label: 'semana anterior',
                margin_view: marginViewOf(round.baseline),
                orders: round.baseline.orders,
              }
            : null,
        };
      },
    }),
    defineTool({
      name: 'query_first_right',
      description:
        'Certo de primeira (ADR-055 §3): quantos "Ajustar" cada agente levou nesta semana, contra a meta `target_adjust_rounds`, e quantas lições o dono aplicou desde o começo da semana. Use para listar na retro os agentes acima da meta e as lições já aplicadas. `avg_adjust_rounds` é a média de "Ajustar" por entrega ajustada do agente. Sem agente acima da meta, a lista é vazia.',
      shape: {},
      run: async () => {
        const round = ctx.insight;
        if (!round) return { ok: false, reason: 'esta tarefa não tem uma semana para explicar' };
        return {
          ok: true,
          target_adjust_rounds: round.quality.targetAdjustRounds,
          agents_above_target: round.quality.agentsAboveTarget.map((a) => ({
            agent: a.agent,
            department: a.department,
            adjustments: a.adjustments,
            avg_adjust_rounds: a.avgAdjustRoundsMilli / 1000,
          })),
          lessons_applied_since: round.quality.lessonsAppliedSince,
        };
      },
    }),
  ];
}
