/**
 * O validador de domínio do relatório do A8 (M7; T-711b; INV-005, INV-010, INV-011): o que o contrato `InsightReport` não consegue saber, porque
 * depende do que o motor calculou. O `margin_view` do relatório é EXATAMENTE o do motor (nenhum número vem do modelo), o período é o da janela e,
 * enquanto o A8 só tem a ferramenta da margem, ele não afirma funil, criativo, cliente nem lição: o que faltou vai para `data_gaps`.
 * Devolve a lista de problemas em português (vazia = vale); o runtime a repete ao modelo numa nova tentativa.
 */
import type { InsightReport } from '@homefy/contracts/agents';
import { marginViewOf } from '../agents/tools/insights';
import type { InsightRound } from './round';

const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.0051;

export function insightReportProblems(report: InsightReport, round: InsightRound): string[] {
  const problems: string[] = [];
  const { period, margin_view: got } = report;
  if (period.from !== round.from || period.to !== round.to) {
    problems.push(`o período é ${round.from} a ${round.to} (veio ${period.from} a ${period.to})`);
  }
  if (period.timezone !== round.timezone) {
    problems.push(`o fuso é ${round.timezone} (veio ${period.timezone})`);
  }
  const want = marginViewOf(round.current);
  for (const key of [
    'revenue_cents',
    'cogs_cents',
    'shipping_cents',
    'fees_cents',
    'ad_spend_cents',
    'contribution_cents',
  ] as const) {
    if (got[key] !== want[key]) {
      problems.push(
        `margin_view.${key} é ${want[key]} em query_metrics (veio ${got[key]}): copie, não calcule`,
      );
    }
  }
  if (!near(got.contribution_pct, want.contribution_pct)) {
    problems.push(
      `margin_view.contribution_pct é ${want.contribution_pct} em query_metrics (veio ${got.contribution_pct})`,
    );
  }
  const merMatches =
    want.mer === null ? got.mer === null : got.mer !== null && near(got.mer, want.mer);
  if (!merMatches) {
    problems.push(
      `margin_view.mer é ${want.mer === null ? 'null' : want.mer} em query_metrics (veio ${got.mer === null ? 'null' : got.mer})`,
    );
  }

  // Sem ferramenta de funil, de criativo, de cliente ou de experimento, nada disso pode ser afirmado (INV-011): vai para data_gaps.
  for (const [field, list] of [
    ['funnel_findings', report.funnel_findings],
    ['creative_findings', report.creative_findings],
    ['customer_findings', report.customer_findings],
    ['proposed_lessons', report.proposed_lessons],
  ] as const) {
    if (list.length > 0) {
      problems.push(
        `${field} fica vazio: você só tem query_metrics (a margem); diga em data_gaps o que faltou`,
      );
    }
  }
  if (
    report.control_findings !== null ||
    report.audit_coverage !== null ||
    report.opportunities !== null
  ) {
    problems.push(
      'não houve pedido de auditoria da conta: control_findings, audit_coverage e opportunities são null',
    );
  }
  if (report.proposed_experiments.length > 3) {
    problems.push('proponha no máximo 3 experimentos');
  }
  if (report.data_gaps.length === 0) {
    problems.push(
      'data_gaps não pode ficar vazio: funil por produto, métricas de criativo e sinais de cliente não estavam disponíveis',
    );
  }
  return problems;
}
