/**
 * Sessões do operador, em Postgres (IMPLEMENTATION.md §11.4, INV-016).
 *
 *  - O cookie `hfy_session` leva um token aleatório de 256 bits; o banco guarda só o HMAC dele (`token_hash`).
 *  - A sessão morre após 12 horas sem uso OU 7 dias no total, o que vier primeiro, ou ao ser revogada.
 *  - "Confirmação forte" = uma asserção de passkey nos últimos 5 minutos (`last_strong_at`).
 *  - Todos os relógios são os do BANCO (`now()`), nunca os do processo: um único relógio decide tudo.
 */
import { uuidv7 } from '@homefy/core';
import type { Pool, Queryable } from '@homefy/db';
import { keyedHash, randomToken } from '../lib/crypto';

export const SESSION_COOKIE = 'hfy_session';
export const SESSION_IDLE_HOURS = 12;
export const SESSION_ABSOLUTE_DAYS = 7;
export const STRONG_AUTH_MINUTES = 5;
/** A hora do último uso só é regravada se tiver mais de 1 minuto: evita um UPDATE por requisição. */
const TOUCH_AFTER_SECONDS = 60;

export interface SessionContext {
  id: string;
  createdAt: Date;
  lastSeenAt: Date;
  /** O que vencer primeiro: 12 h sem uso ou 7 dias no total. */
  expiresAt: Date;
  /** Até quando vale a confirmação forte; `null` se não houver ou já tiver vencido. */
  strongUntil: Date | null;
  userAgent: string | null;
}

interface SessionRow {
  id: string;
  created_at: Date;
  last_seen_at: Date;
  expires_at: Date;
  strong_until: Date | null;
  user_agent: string | null;
}

/** Colunas que montam o `SessionContext` (sempre com o relógio do banco). */
const CONTEXT_COLUMNS = `
  s.id, s.created_at, s.last_seen_at, s.user_agent,
  least(s.absolute_expires_at, s.last_seen_at + make_interval(hours => ${SESSION_IDLE_HOURS})) AS expires_at,
  CASE WHEN s.last_strong_at > now() - make_interval(mins => ${STRONG_AUTH_MINUTES})
       THEN s.last_strong_at + make_interval(mins => ${STRONG_AUTH_MINUTES}) END AS strong_until`;

/** Condição de sessão viva, com o relógio do banco. */
const ALIVE = `
  s.revoked_at IS NULL
  AND s.absolute_expires_at > now()
  AND s.last_seen_at > now() - make_interval(hours => ${SESSION_IDLE_HOURS})`;

const toContext = (row: SessionRow): SessionContext => ({
  id: row.id,
  createdAt: row.created_at,
  lastSeenAt: row.last_seen_at,
  expiresAt: row.expires_at,
  strongUntil: row.strong_until,
  userAgent: row.user_agent,
});

export interface CreateSessionInput {
  userAgent?: string | undefined;
  ip?: string | undefined;
  /** `true` quando a sessão nasce de uma asserção de passkey (login e primeiro registro). */
  strong: boolean;
}

export class SessionStore {
  readonly #pool: Pool;
  readonly #secret: string;

  constructor(pool: Pool, secret: string) {
    this.#pool = pool;
    this.#secret = secret;
  }

  /** Cria a sessão e devolve o token para o cookie. O token só existe aqui e no navegador. */
  async create(
    db: Queryable,
    input: CreateSessionInput,
  ): Promise<{ token: string; session: SessionContext }> {
    const token = randomToken();
    const id = uuidv7();
    await db.query(
      `INSERT INTO sessions (id, operator_id, token_hash, absolute_expires_at, last_strong_at, user_agent, ip)
       VALUES ($1, 1, $2, now() + make_interval(days => ${SESSION_ABSOLUTE_DAYS}),
               CASE WHEN $3::boolean THEN now() END, $4, $5)`,
      [
        id,
        keyedHash(this.#secret, 'session', token),
        input.strong,
        input.userAgent?.slice(0, 300) ?? null,
        input.ip?.slice(0, 64) ?? null,
      ],
    );
    const session = await this.get(db, id);
    if (!session) throw new Error('sessão recém-criada não encontrada');
    return { token, session };
  }

  async get(db: Queryable, id: string): Promise<SessionContext | null> {
    const { rows } = await db.query<SessionRow>(
      `SELECT ${CONTEXT_COLUMNS} FROM sessions s WHERE s.id = $1 AND ${ALIVE}`,
      [id],
    );
    return rows[0] ? toContext(rows[0]) : null;
  }

  /** Valida o token do cookie. Sessão viva é "tocada" (renova os 12 h ociosos); vencida ou revogada devolve `null`. */
  async authenticate(token: string): Promise<SessionContext | null> {
    if (token.length < 20 || token.length > 200) return null;
    const { rows } = await this.#pool.query<SessionRow>(
      `WITH alive AS (
         SELECT s.id FROM sessions s WHERE s.token_hash = $1 AND ${ALIVE}
       ), touched AS (
         UPDATE sessions s SET last_seen_at = now()
           FROM alive a
          WHERE s.id = a.id AND s.last_seen_at < now() - make_interval(secs => ${TOUCH_AFTER_SECONDS})
       )
       SELECT ${CONTEXT_COLUMNS} FROM sessions s JOIN alive a ON a.id = s.id`,
      [keyedHash(this.#secret, 'session', token)],
    );
    return rows[0] ? toContext(rows[0]) : null;
  }

  async revoke(id: string): Promise<boolean> {
    const { rowCount } = await this.#pool.query(
      'UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
      [id],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Marca a sessão como "confirmada agora" e devolve até quando vale. */
  async markStrong(db: Queryable, id: string): Promise<Date | null> {
    const { rows } = await db.query<{ strong_until: Date }>(
      `UPDATE sessions s SET last_strong_at = now()
        WHERE s.id = $1 AND ${ALIVE}
        RETURNING s.last_strong_at + make_interval(mins => ${STRONG_AUTH_MINUTES}) AS strong_until`,
      [id],
    );
    return rows[0]?.strong_until ?? null;
  }

  /** Sessões vivas, da mais recente para a mais antiga. */
  async list(): Promise<SessionContext[]> {
    const { rows } = await this.#pool.query<SessionRow>(
      `SELECT ${CONTEXT_COLUMNS} FROM sessions s WHERE ${ALIVE} ORDER BY s.last_seen_at DESC`,
    );
    return rows.map(toContext);
  }

  /** Apaga o que já venceu há mais de um dia ou foi revogado há mais de 30 (tabela efêmera). */
  async purge(db: Queryable = this.#pool): Promise<number> {
    const { rowCount } = await db.query(
      `DELETE FROM sessions
        WHERE absolute_expires_at < now() - interval '1 day'
           OR last_seen_at < now() - make_interval(hours => ${SESSION_IDLE_HOURS}) - interval '1 day'
           OR revoked_at < now() - interval '30 days'`,
    );
    return rowCount ?? 0;
  }
}
