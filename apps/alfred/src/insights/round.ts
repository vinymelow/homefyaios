/**
 * O que a tarefa do A8 recebe: os números da semana que o motor calculou (`week-margin.ts`) e os da semana anterior (a linha de base). O A8
 * explica e propõe; não calcula nem busca dado (a ficha: "todo número vem de uma ferramenta"), e o validador do runtime confere que o
 * `margin_view` do relatório é exatamente este (T-711b).
 */
import type { WeekMarginResult } from './week-margin';

export type WeekMarginOk = Extract<WeekMarginResult, { status: 'ok' }>;

export interface InsightRound {
  /** A chave da janela em `insight_reports.window_key`. */
  windowKey: string;
  /** O primeiro e o último dia civil da semana, no fuso da loja (`AAAA-MM-DD`). */
  from: string;
  to: string;
  /** Os instantes UTC da janela (o começo do primeiro dia e o fim do último), como ficam em `insight_reports`. */
  periodFromUtc: string;
  periodToUtc: string;
  timezone: string;
  current: WeekMarginOk;
  /** A semana anterior, ou `null` quando ela não fecha (faltou dado): a retro diz que não há linha de base. */
  baseline: WeekMarginOk | null;
}
