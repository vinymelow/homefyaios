/**
 * `GET /api/overview` (o Núcleo) e `GET /api/ledger` (auditoria), IMPLEMENTATION.md §11.2.
 * O Jarvis não guarda estado: ele lê estas rotas e o SSE só diz QUANDO reler (§11.3).
 */
import {
  EventTypeSchema,
  LEDGER_DEFAULT_LIMIT,
  LEDGER_MAX_LIMIT,
  LedgerPage,
  OverviewResponse,
} from '@homefy/contracts';
import { getKillswitch, type Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { readChannelsOverview } from '../../channels/overview';
import type { ChannelLimits } from '../../channels/limits';
import type { ApiConfig } from '../../config';
import { EVENT_COLUMNS, toStreamEvent } from '../../stream/hub';

const LedgerQuery = z.object({
  type: EventTypeSchema.optional(),
  /** `tipo:id`, por exemplo `product:p-1`. */
  subject: z
    .string()
    .regex(/^[a-z_]+:.+$/, 'use tipo:id, por exemplo product:p-1')
    .max(300)
    .optional(),
  cursor: z
    .string()
    .regex(/^\d{1,15}$/, 'cursor inválido')
    .optional(),
  limit: z.coerce.number().int().min(1).max(LEDGER_MAX_LIMIT).default(LEDGER_DEFAULT_LIMIT),
});

export function registerOverviewRoutes(
  api: FastifyInstance,
  deps: {
    pool: Pool;
    config: Pick<ApiConfig, 'env' | 'connectorsMode' | 'voice' | 'channels'>;
    limits: Pick<
      ChannelLimits,
      | 'ownerTimeZone'
      | 'cardsPerDayMax'
      | 'quietHours'
      | 'voiceIdleCloseSeconds'
      | 'voiceWakeWordDefault'
    >;
    clock?: () => Date;
  },
): void {
  const { pool, config } = deps;
  const clock = deps.clock ?? (() => new Date());

  api.get('/overview', async () => {
    const [state, ledger, approvals] = await Promise.all([
      getKillswitch(pool),
      pool.query<{ head: number; last_day: number }>(
        `SELECT coalesce(max(seq), 0) AS head,
                count(*) FILTER (WHERE ts > now() - interval '24 hours')::int AS last_day
           FROM events`,
      ),
      // Os cartões abertos são os da fila de Decisões: proposta em `awaiting_approval` (o mesmo critério de `listApprovals`).
      pool.query<{ open: number; oldest: Date | null; next_expires: Date | null }>(
        `SELECT count(*)::int AS open, min(a.requested_at) AS oldest, min(a.expires_at) AS next_expires
           FROM approvals a JOIN proposals p ON p.id = a.proposal_id
          WHERE p.status = 'awaiting_approval'`,
      ),
    ]);
    const open = approvals.rows[0];
    const channels = await readChannelsOverview(pool, {
      voice: config.voice,
      limits: deps.limits,
      quietHoursOff: config.channels.quietHoursOff,
      now: clock(),
    });
    return OverviewResponse.parse({
      generatedAt: new Date().toISOString(),
      environment: config.env,
      connectorsMode: config.connectorsMode,
      killswitch: {
        level: state.level,
        changedAt: state.changedAt.toISOString(),
        changedBy: state.changedBy,
        reason: state.reason,
      },
      ledger: { head: ledger.rows[0]?.head ?? 0, eventsLast24h: ledger.rows[0]?.last_day ?? 0 },
      approvals: {
        open: open?.open ?? 0,
        oldestRequestedAt: open?.oldest?.toISOString() ?? null,
        nextExpiresAt: open?.next_expires?.toISOString() ?? null,
      },
      channels,
    });
  });

  api.get('/ledger', async (request) => {
    const query = LedgerQuery.parse(request.query);
    const [subjectType, ...rest] = (query.subject ?? '').split(':');
    const subjectId = rest.join(':');

    const { rows } = await pool.query<Parameters<typeof toStreamEvent>[0]>(
      `SELECT ${EVENT_COLUMNS} FROM events
        WHERE ($1::bigint IS NULL OR seq < $1)
          AND ($2::text IS NULL OR type = $2)
          AND ($3::text IS NULL OR (subject_type = $3 AND subject_id = $4))
        ORDER BY seq DESC LIMIT $5`,
      [
        query.cursor ?? null,
        query.type ?? null,
        query.subject ? subjectType : null,
        query.subject ? subjectId : null,
        query.limit + 1, // uma a mais para saber se há próxima página
      ],
    );
    const page = rows.slice(0, query.limit);
    const items = page.flatMap((row) => {
      const event = toStreamEvent(row);
      return event ? [event] : [];
    });
    const last = page.at(-1);
    return LedgerPage.parse({
      items,
      nextCursor: rows.length > query.limit && last ? String(last.seq) : null,
    });
  });
}
