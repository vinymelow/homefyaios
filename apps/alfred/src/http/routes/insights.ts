/**
 * `GET /api/insights/retro` (M7, T-713; IMPLEMENTATION.md §8.6 e §11.2; G-176): a retro semanal mais recente que o A8 gravou. Só leitura, com
 * `api_rw` (que só tem SELECT em `insight_reports`). O conteúdo é lido de volta com o contrato do agente: o que não bate não chega à tela.
 */
import { InsightRetroResponse, type InsightRetroView } from '@homefy/contracts/insights';
import { InsightReport } from '@homefy/contracts/agents';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';

export interface InsightRouteDeps {
  pool: Pool;
}

export function registerInsightRoutes(api: FastifyInstance, deps: InsightRouteDeps): void {
  api.get('/insights/retro', async () => {
    const { rows } = await deps.pool.query<{
      id: string;
      window_key: string;
      created_at: Date;
      content: unknown;
    }>(
      `SELECT id, window_key, created_at, content FROM insight_reports
        WHERE kind = 'weekly_retro' ORDER BY period_to DESC, created_at DESC LIMIT 1`,
    );
    const row = rows[0];
    if (!row) return InsightRetroResponse.parse({ retro: null });
    const report = InsightReport.parse(row.content);
    const m = report.margin_view;
    const retro: InsightRetroView = {
      id: row.id,
      windowKey: row.window_key,
      createdAt: row.created_at.toISOString(),
      period: report.period,
      headline: report.headline,
      margin: {
        revenueCents: m.revenue_cents,
        cogsCents: m.cogs_cents,
        shippingCents: m.shipping_cents,
        feesCents: m.fees_cents,
        adSpendCents: m.ad_spend_cents,
        contributionCents: m.contribution_cents,
        contributionPct: m.contribution_pct,
        mer: m.mer,
        vsBaseline: m.vs_baseline,
      },
      ownerNote: report.owner_note,
      dataGaps: report.data_gaps,
      experiments: report.proposed_experiments.map((e) => ({
        hypothesis: e.hypothesis,
        metric: e.metric,
        durationDays: e.duration_days,
      })),
    };
    return InsightRetroResponse.parse({ retro });
  });
}
