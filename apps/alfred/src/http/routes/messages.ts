/**
 * `GET /api/messages` (a gaveta de comunicação do Jarvis; IMPLEMENTATION.md §11.2 e §12.4; RECONCILIATION G-90): a conversa do dono
 * com o Alfred no WhatsApp, entrada e saída, da mais nova para a mais antiga, com o estado de cada envio. Só leitura.
 *
 * A entrada ignorada (quem não é o dono, grupo, encaminhada...) vem SEM corpo, porque o texto dela nem foi guardado (INV-004,
 * INV-025). A paginação é por cursor sobre `(created_at, id)`, com a precisão de microssegundos do banco (nunca por número de página).
 */
import {
  MESSAGES_DEFAULT_LIMIT,
  MESSAGES_MAX_LIMIT,
  MessagesPage,
  type MessageView,
} from '@homefy/contracts';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const CURSOR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z_[0-9a-f-]{36}$/;

const MessagesQuery = z.object({
  cursor: z.string().regex(CURSOR, 'cursor inválido').optional(),
  limit: z.coerce.number().int().min(1).max(MESSAGES_MAX_LIMIT).default(MESSAGES_DEFAULT_LIMIT),
});

interface Row {
  id: string;
  direction: 'in' | 'out';
  kind: MessageView['kind'];
  status: MessageView['status'];
  severity: MessageView['severity'];
  body: string | null;
  short_code: number | null;
  command: string | null;
  created_at: Date;
  cursor_at: string;
  scheduled_for: Date | null;
  sent_at: Date | null;
  handled_at: Date | null;
  attempts: number;
  ignored_reason: MessageView['ignoredReason'];
}

export function registerMessageRoutes(api: FastifyInstance, deps: { pool: Pool }): void {
  api.get('/messages', async (request) => {
    const query = MessagesQuery.parse(request.query);
    const [cursorAt, cursorId] =
      query.cursor === undefined ? [null, null] : query.cursor.split('_');

    const { rows } = await deps.pool.query<Row>(
      `SELECT m.id, m.direction, m.kind, m.status, m.severity, m.body, a.short_code,
              m.parsed_command ->> 'kind' AS command,
              m.created_at,
              to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at,
              CASE WHEN m.direction = 'out' AND m.status = 'queued' AND m.send_after > now()
                   THEN m.send_after END AS scheduled_for,
              m.sent_at, m.handled_at, m.attempts, m.ignored_reason
         FROM messages m
         LEFT JOIN approvals a ON a.id = m.approval_id
        WHERE ($1::timestamptz IS NULL OR (m.created_at, m.id) < ($1::timestamptz, $2::uuid))
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT $3`,
      [cursorAt, cursorId, query.limit + 1], // uma a mais para saber se há próxima página
    );
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return MessagesPage.parse({
      items: page.map((row) => ({
        id: row.id,
        direction: row.direction,
        kind: row.kind,
        status: row.status,
        severity: row.severity,
        body: row.body,
        approvalCode: row.short_code,
        command: row.command,
        createdAt: row.created_at.toISOString(),
        scheduledFor: row.scheduled_for?.toISOString() ?? null,
        sentAt: row.sent_at?.toISOString() ?? null,
        handledAt: row.handled_at?.toISOString() ?? null,
        attempts: row.attempts,
        ignoredReason: row.ignored_reason,
      })),
      nextCursor: rows.length > query.limit && last ? `${last.cursor_at}_${last.id}` : null,
    });
  });
}
