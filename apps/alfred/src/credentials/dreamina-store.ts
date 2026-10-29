/**
 * O que a API LÊ e GRAVA da Dreamina pelo Jarvis (M11, T-1111; ADR-050 ponto 3): o pedido do dono (só `id` e `action`, privilégio por coluna)
 * e a ficha da tela, montada das linhas que o executor terminou. A API não tem a sessão, o token nem o código de dispositivo (INV-001,
 * INV-008); o link e o código curto aparecem só enquanto o login espera o dono, e somem quando vencem.
 */
import {
  DREAMINA_CLI_VERSION,
  DreaminaRequestView,
  DreaminaState,
  type DreaminaAction,
  type DreaminaStatus,
} from '@homefy/contracts/dreamina';
import type { Queryable } from '@homefy/db';
import { DREAMINA_PICKUP_SECONDS } from './dreamina-queue';

interface RequestSql {
  id: string;
  action: DreaminaAction;
  status: Exclude<DreaminaStatus, 'expired'>;
  verification_uri: string | null;
  user_code: string | null;
  code_expires_at: Date | null;
  ok: boolean | null;
  message: string | null;
  account_name: string | null;
  account_credits: string | null;
  credits_expire_at: Date | null;
  account_checked_at: Date | null;
  requested_at: Date;
  updated_at: Date;
  finished_at: Date | null;
  age_seconds: number;
}

const COLUMNS = `id, action, status, verification_uri, user_code, code_expires_at, ok, message, account_name, account_credits::text,
  credits_expire_at, account_checked_at, requested_at, updated_at, finished_at,
  EXTRACT(EPOCH FROM (now() - requested_at))::float8 AS age_seconds`;

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

/** A linha como a tela a vê: o vencido calculado agora (INV-011) e o código só enquanto vale. */
export function requestView(row: RequestSql, now: Date): DreaminaRequestView {
  let status: DreaminaStatus = row.status;
  let message = row.message;
  if (row.status === 'queued' && row.age_seconds > DREAMINA_PICKUP_SECONDS) {
    status = 'expired';
    message =
      'O executor não pegou o pedido a tempo. Confira se a Dreamina está ligada no executor e peça de novo.';
  } else if (
    row.status === 'awaiting_owner' &&
    row.code_expires_at !== null &&
    row.code_expires_at.getTime() <= now.getTime()
  ) {
    status = 'expired';
    message = 'O código venceu. Peça um novo.';
  }
  const showCode = status === 'awaiting_owner';
  return DreaminaRequestView.parse({
    id: row.id,
    action: row.action,
    status,
    verificationUri: showCode ? row.verification_uri : null,
    userCode: showCode ? row.user_code : null,
    codeExpiresAt: showCode ? iso(row.code_expires_at) : null,
    message,
    account:
      row.account_checked_at === null
        ? null
        : {
            name: row.account_name,
            credits: row.account_credits === null ? null : Number(row.account_credits),
            creditsExpireAt: iso(row.credits_expire_at),
            checkedAt: row.account_checked_at.toISOString(),
          },
    requestedAt: row.requested_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  });
}

export async function findDreaminaRequest(
  db: Queryable,
  id: string,
  now: Date = new Date(),
): Promise<DreaminaRequestView | null> {
  const { rows } = await db.query<RequestSql>(
    `SELECT ${COLUMNS} FROM dreamina_requests WHERE id = $1`,
    [id],
  );
  return rows[0] === undefined ? null : requestView(rows[0], now);
}

/** Um pedido ainda vivo desta ação (ou destas): a API não abre outro igual por cima (um login por vez). */
export async function openDreaminaRequest(
  db: Queryable,
  actions: readonly DreaminaAction[],
  now: Date = new Date(),
): Promise<DreaminaRequestView | null> {
  const { rows } = await db.query<RequestSql>(
    `SELECT ${COLUMNS} FROM dreamina_requests
      WHERE status IN ('queued', 'awaiting_owner') AND action = ANY($1::text[])
      ORDER BY requested_at DESC, id DESC LIMIT 5`,
    [actions],
  );
  for (const row of rows) {
    const view = requestView(row, now);
    if (view.status === 'queued' || view.status === 'awaiting_owner') return view;
  }
  return null;
}

export async function insertDreaminaRequest(
  db: Queryable,
  id: string,
  action: DreaminaAction,
  now: Date = new Date(),
): Promise<DreaminaRequestView> {
  await db.query('INSERT INTO dreamina_requests (id, action) VALUES ($1, $2)', [id, action]);
  return (await findDreaminaRequest(db, id, now)) as DreaminaRequestView;
}

/**
 * A ficha da tela: conectada ou não (o último login/troca/saída que terminou), a conta como foi lida por último depois de conectar, o último
 * teste e o login em andamento.
 */
export async function dreaminaState(db: Queryable, now: Date = new Date()): Promise<DreaminaState> {
  // A troca de conta que falhou pode ter saído da conta antiga: na dúvida, a ficha diz "não conectada" (INV-011) e o dono entra de novo.
  const last = await db.query<RequestSql>(
    `SELECT ${COLUMNS} FROM dreamina_requests
      WHERE status IN ('connected', 'disconnected') OR (action = 'switch' AND status = 'failed')
      ORDER BY finished_at DESC, id DESC LIMIT 1`,
  );
  const lastSession = last.rows[0];
  const connected = lastSession?.status === 'connected';
  const since = connected ? (lastSession as RequestSql).requested_at : null;
  const accountRow =
    since === null
      ? undefined
      : (
          await db.query<RequestSql>(
            `SELECT ${COLUMNS} FROM dreamina_requests
              WHERE account_checked_at IS NOT NULL AND requested_at >= $1
              ORDER BY account_checked_at DESC, id DESC LIMIT 1`,
            [since],
          )
        ).rows[0];
  const test = (
    await db.query<RequestSql>(
      `SELECT ${COLUMNS} FROM dreamina_requests
        WHERE action = 'test' AND status IN ('tested', 'failed')
        ORDER BY finished_at DESC, id DESC LIMIT 1`,
    )
  ).rows[0];
  const pending = await openDreaminaRequest(db, ['login', 'switch'], now);
  const accountView = accountRow === undefined ? null : requestView(accountRow, now).account;
  return DreaminaState.parse({
    connected,
    account: connected ? accountView : null,
    connectedAt: connected ? iso((lastSession as RequestSql).finished_at) : null,
    lastTest:
      test === undefined || test.finished_at === null
        ? null
        : {
            ok: test.ok === true,
            message: test.message ?? 'Sem resultado.',
            at: test.finished_at.toISOString(),
          },
    pending,
    cliVersion: DREAMINA_CLI_VERSION,
  });
}
