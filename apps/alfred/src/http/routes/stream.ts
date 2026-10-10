/**
 * `GET /api/stream`: eventos do Ledger por SSE (IMPLEMENTATION.md §11.3, ADR-014).
 *
 *  - Cada mensagem tem `id: <seq>`, `event: <tipo>` e `data: <StreamEvent em JSON>`.
 *  - Ao reconectar, o navegador envia `Last-Event-ID`: o servidor relê do Ledger os eventos com `seq` maior (até
 *    500) e então passa ao fluxo ao vivo. Se a lacuna for maior que isso, manda `resync` e o Jarvis invalida tudo.
 *  - A inscrição no hub é feita ANTES de ler o Ledger e o que chega no meio fica em fila: nenhum evento cai na
 *    fresta entre "li o passado" e "comecei a ouvir o presente", e o que aparece nos dois lados é descartado.
 *  - Um comentário de batimento a cada 15 s mantém a conexão aberta através do proxy.
 *  - A sessão é reconferida de tempos em tempos: stream aberto não mantém viva uma sessão vencida ou revogada.
 */
import {
  EventTypeSchema,
  RESYNC_EVENT,
  STREAM_HEARTBEAT_MS,
  STREAM_REPLAY_LIMIT,
  type StreamEvent,
} from '@homefy/contracts';
import { ValidationError } from '@homefy/core';
import type { Pool } from '@homefy/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { SessionContext, SessionStore } from '../../auth/sessions';
import { EVENT_COLUMNS, toStreamEvent, type EventHub } from '../../stream/hub';

export interface StreamRouteDeps {
  pool: Pool;
  hub: EventHub;
  sessions: SessionStore;
  /** Intervalo do batimento. Padrão: 15 s (§11.3). */
  heartbeatMs?: number;
  /** De quanto em quanto tempo reconferir a sessão. Padrão: 60 s. */
  sessionCheckMs?: number;
  /** Máximo reenviado numa reconexão. Padrão: 500 (§11.3). */
  replayLimit?: number;
  /** Cliente que não lê e acumula mais que isto é desconectado (ele volta com Last-Event-ID). Padrão: 1 MiB. */
  maxBufferedBytes?: number;
}

const Query = z.object({
  types: z.string().max(2_000).optional(),
  lastEventId: z.string().max(20).optional(),
});

/** Fecha todos os streams abertos (usado ao desligar o servidor, que senão esperaria os clientes). */
export interface StreamRegistry {
  closeAll(): void;
}

const parseLastEventId = (raw: unknown): number | null => {
  if (typeof raw !== 'string' || !/^\d{1,15}$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
};

function parseTypes(raw: string | undefined): Set<string> | null {
  if (raw === undefined || raw.trim() === '') return null;
  const wanted = raw.split(',').map((t) => t.trim());
  const bad = wanted.filter((t) => !EventTypeSchema.safeParse(t).success);
  if (bad.length > 0) {
    throw new ValidationError(
      'stream.bad_types',
      `tipos de evento desconhecidos: ${bad.slice(0, 5).join(', ')}`,
    );
  }
  return new Set(wanted);
}

const frame = (event: StreamEvent): string =>
  `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

export function registerStreamRoutes(api: FastifyInstance, deps: StreamRouteDeps): StreamRegistry {
  const heartbeatMs = deps.heartbeatMs ?? STREAM_HEARTBEAT_MS;
  const sessionCheckMs = deps.sessionCheckMs ?? 60_000;
  const replayLimit = deps.replayLimit ?? STREAM_REPLAY_LIMIT;
  const maxBuffered = deps.maxBufferedBytes ?? 1_048_576;
  const open = new Set<() => void>();

  api.get('/stream', async (request, reply) => {
    const query = Query.parse(request.query);
    const types = parseTypes(query.types);
    const lastEventId = parseLastEventId(request.headers['last-event-id'] ?? query.lastEventId);
    const session = request.auth as SessionContext;

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no', // o Caddy e o nginx não seguram a resposta em buffer
      'X-Content-Type-Options': 'nosniff',
      'X-Request-Id': request.id,
    });

    let closed = false;
    let live = false;
    const queued: StreamEvent[] = [];
    const replayed = new Set<number>();
    const timers: NodeJS.Timeout[] = [];
    let unsubscribe: (() => void) | null = null;

    const end = (reason: string): void => {
      if (closed) return;
      closed = true;
      for (const t of timers) clearInterval(t);
      unsubscribe?.();
      open.delete(endNow);
      request.log.info({ reason, lastEventId }, 'stream encerrado');
      if (!raw.writableEnded) raw.end();
    };
    const endNow = (): void => end('servidor encerrando');

    const write = (chunk: string): void => {
      if (closed) return;
      if (raw.writableLength > maxBuffered) {
        end('cliente lento demais');
        return;
      }
      raw.write(chunk);
    };
    const send = (event: StreamEvent): void => {
      if (types && !types.has(event.type)) return;
      write(frame(event));
    };

    open.add(endNow);
    raw.once('close', () => end('cliente desconectou'));
    write('retry: 3000\n\n');
    request.log.info({ lastEventId, types: types ? [...types] : 'todos' }, 'stream aberto');

    try {
      unsubscribe = await deps.hub.subscribe((events) => {
        if (closed) return;
        if (!live) queued.push(...events);
        // O hub pode entregar DEPOIS o que o reenvio já mandou (ele ainda não tinha processado o NOTIFY): descarta.
        else for (const e of events) if (!replayed.has(e.seq)) send(e);
      });
      if (closed) {
        unsubscribe();
        return reply;
      }

      if (lastEventId !== null) {
        const { rows } = await deps.pool.query<Parameters<typeof toStreamEvent>[0]>(
          `SELECT ${EVENT_COLUMNS} FROM events WHERE seq > $1 ORDER BY seq LIMIT $2`,
          [lastEventId, replayLimit + 1],
        );
        if (rows.length > replayLimit) {
          // Lacuna maior do que o reenvio: o cliente invalida tudo e segue do topo atual.
          const head =
            (await deps.pool.query<{ head: number }>('SELECT max(seq) AS head FROM events')).rows[0]
              ?.head ?? 0;
          write(`id: ${head}\nevent: ${RESYNC_EVENT}\ndata: ${JSON.stringify({ seq: head })}\n\n`);
        } else {
          for (const row of rows) {
            replayed.add(row.seq);
            const event = toStreamEvent(row);
            if (event) send(event);
          }
        }
      }
      for (const event of queued.splice(0)) if (!replayed.has(event.seq)) send(event);
      live = true;

      timers.push(
        setInterval(() => write(': keepalive\n\n'), heartbeatMs),
        setInterval(() => {
          deps.sessions
            .get(deps.pool, session.id)
            .then((alive) => {
              if (!alive) end('sessão encerrada');
            })
            .catch((err: unknown) =>
              request.log.warn({ err }, 'não consegui reconferir a sessão do stream'),
            );
        }, sessionCheckMs),
      );
    } catch (error) {
      request.log.error({ err: error }, 'falha ao montar o stream');
      end('erro');
    }
    return reply;
  });

  return { closeAll: () => [...open].forEach((close) => close()) };
}
