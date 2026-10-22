/**
 * O roteiro do modo falso do A8, o Analista de Insights (INV-013): chama a MESMA ferramenta (`query_metrics`) e escreve um `InsightReport`
 * determinístico a partir dela: copia a margem, compara com a semana anterior e diz o que não tinha. Nenhum número é calculado aqui.
 */
import { formatUsd } from '../../channels/format';
import { call, type FakeScript, type Json } from './common';

const pct = (value: number): string => `${value.toFixed(1).replace('.', ',')}%`;

export const a8: FakeScript = async (ctx) => {
  const metrics = (await call(ctx, 'query_metrics')) as Json;
  if (!metrics.ok) throw new Error(`o motor da margem não entregou a semana: ${metrics.reason}`);
  const m = metrics.margin_view as Json;
  const base = metrics.baseline?.margin_view as Json | undefined;

  const delta = base ? Math.round((m.contribution_pct - base.contribution_pct) * 10) / 10 : null;
  const vsBaseline =
    delta === null
      ? 'Sem linha de base: a semana anterior não fechou por falta de dado.'
      : `${delta >= 0 ? '+' : ''}${String(delta).replace('.', ',')} pontos contra a semana anterior (${pct(base.contribution_pct)}).`;
  const negative = m.contribution_cents < 0;

  return {
    period: { from: metrics.period.from, to: metrics.period.to, timezone: metrics.period.timezone },
    headline: negative
      ? `A semana deu prejuízo de ${formatUsd(-m.contribution_cents)} depois do anúncio`
      : `A semana deixou ${formatUsd(m.contribution_cents)} de margem de contribuição (${pct(m.contribution_pct)})`,
    margin_view: { ...m, vs_baseline: vsBaseline },
    funnel_findings: [],
    creative_findings: [],
    customer_findings: [],
    proposed_experiments: [],
    proposed_lessons: [],
    data_gaps: [
      'Funil por produto (clique, carrinho, checkout, compra): ainda não há ferramenta para ele.',
      'Métricas de criativo (taxa de gancho, retenção, frequência): ainda não há ferramenta para elas.',
      'Perguntas e reclamações de clientes: sem integração de atendimento.',
      ...(metrics.open_ad_days > 0
        ? [
            `${metrics.open_ad_days} dia(s) de anúncio ainda estavam abertos: o gasto deles não entrou.`,
          ]
        : []),
    ],
    control_findings: null,
    audit_coverage: null,
    opportunities: null,
    owner_note: [
      negative
        ? `A semana perdeu ${formatUsd(-m.contribution_cents)} depois do anúncio.`
        : `A semana deixou ${formatUsd(m.contribution_cents)} (${pct(m.contribution_pct)}).`,
      delta === null
        ? 'Sem semana anterior para comparar.'
        : `Contra a semana anterior: ${delta >= 0 ? '+' : ''}${String(delta).replace('.', ',')} pontos.`,
      'Falta funil e criativo por produto para dizer o porquê: ainda sem ferramenta.',
    ],
  };
};
