/**
 * `GET /api/dashboard?period=today|7d|30d` (ADR-069; T-1532): o Painel do Jarvis. Só leitura, com `api_rw`. A tela relê quando o SSE avisa
 * de um pedido, um reembolso, uma coleta de métricas ou um custo novo (`lib/invalidate.ts`), e a cada minuto como reserva.
 */
import { DashboardQuery, DashboardResponse } from '@homefy/contracts/dashboard';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { readDashboard } from '../../insights/dashboard';

export interface DashboardRouteDeps {
  pool: Pool;
  storeTimeZone: string;
  staleAfterMinutes: number;
  clock?: () => Date;
}

export function registerDashboardRoutes(api: FastifyInstance, deps: DashboardRouteDeps): void {
  const clock = deps.clock ?? (() => new Date());
  api.get('/dashboard', async (request) => {
    const { period } = DashboardQuery.parse(request.query ?? {});
    return DashboardResponse.parse(
      await readDashboard(deps.pool, {
        period,
        now: clock(),
        storeTimeZone: deps.storeTimeZone,
        staleAfterMinutes: deps.staleAfterMinutes,
      }),
    );
  });
}
