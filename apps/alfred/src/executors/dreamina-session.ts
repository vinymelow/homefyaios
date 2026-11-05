/**
 * A sessão da Dreamina pela tela Conexões, do lado do executor (M11, T-1111; ADR-050 ponto 3; IMPLEMENTATION.md §8.8). O `alfred-api` grava o
 * pedido do dono e o enfileira (`dreamina.session`); este worker, o ÚNICO com a CLI e a sessão (INV-001), faz o resto e grava o resultado:
 *
 *   - `login`: pede o código de dispositivo, mostra na tela o link oficial e o código (a linha vai a `awaiting_owner`), espera o dono autorizar
 *     no site e lê a conta (nome, créditos, vencimento). `credential.connected`;
 *   - `switch` (trocar de conta): sai da conta atual (`credential.revoked`, motivo `switch`) e entra de novo, como no login;
 *   - `test`: só leitura (`auth account`). `credential.tested`;
 *   - `logout`: encerra a sessão. `credential.revoked`, motivo `logout`.
 *
 * Conectar não gera nada e não gasta crédito: nenhuma geração passa por aqui (ADR-050, consequências). O código de dispositivo fica só na
 * memória deste worker enquanto ele espera; nenhum evento, log ou linha o leva (INV-008). Toda frase gravada é do Alfred, nunca da CLI (INV-004).
 * O padrão seguro é parar (INV-011): pedido velho demais, executor que reiniciou no meio do login ou CLI que não responde terminam `failed`, e o
 * dono pede de novo.
 */
import type { DreaminaAccount } from '@homefy/contracts/dreamina';
import { withTransaction, type Pool, type Queryable } from '@homefy/db';
import { DreaminaCliFailure } from '../connectors/video/dreamina/writer-cli';
import type { DreaminaSession } from '../connectors/video/dreamina/writer-session';
import {
  DREAMINA_PICKUP_SECONDS,
  DREAMINA_QUEUE,
  DreaminaJob,
} from '../credentials/dreamina-queue';
import { emit } from '../ledger/emit';
import { noopLogger, type Logger } from '../lib/logger';
import type { JobQueue } from '../lib/queue';
import { defineWorker } from '../lib/worker';

const ACTOR = 'executor:X5';
const SUBJECT = { type: 'credential' as const, id: 'dreamina' };

interface RequestRow {
  id: string;
  action: 'login' | 'switch' | 'test' | 'logout';
  status: string;
  age_seconds: number;
}

type Finish =
  | {
      status: 'connected' | 'tested' | 'disconnected';
      ok: boolean;
      message: string;
      account: DreaminaAccount | null;
    }
  | { status: 'failed'; message: string; account?: DreaminaAccount | null };

export interface DreaminaSessionWorkerOptions {
  pool: Pool;
  session: DreaminaSession;
  /** Quanto esperar o dono autorizar no site, no máximo. */
  loginWaitSeconds: number;
  logger?: Logger;
  clock?: () => Date;
}

const accountLine = (account: DreaminaAccount): string => {
  const name = account.name ?? 'conta sem nome';
  const credits =
    account.credits === null
      ? 'créditos não informados'
      : `${account.credits.toLocaleString('pt-BR')} créditos`;
  return `${name} · ${credits}`.slice(0, 180);
};

export class DreaminaSessionWorker {
  readonly #pool: Pool;
  readonly #session: DreaminaSession;
  readonly #waitSeconds: number;
  readonly #log: Logger;
  readonly #clock: () => Date;

  constructor(options: DreaminaSessionWorkerOptions) {
    this.#pool = options.pool;
    this.#session = options.session;
    this.#waitSeconds = options.loginWaitSeconds;
    this.#log = options.logger ?? noopLogger;
    this.#clock = options.clock ?? (() => new Date());
  }

  /** No boot: o login que esperava o dono perdeu o código (ele só existia na memória). O pedido termina `failed`; o dono pede de novo. */
  async recoverOrphans(): Promise<number> {
    const { rowCount } = await this.#pool.query(
      `UPDATE dreamina_requests
          SET status = 'failed', ok = false, finished_at = now(), verification_uri = NULL, user_code = NULL, code_expires_at = NULL,
              message = 'O executor reiniciou durante o login. Peça um novo código.'
        WHERE status = 'awaiting_owner'`,
    );
    return rowCount ?? 0;
  }

  async handle(job: DreaminaJob): Promise<void> {
    const { rows } = await this.#pool.query<RequestRow>(
      `SELECT id, action, status, EXTRACT(EPOCH FROM (now() - requested_at))::float8 AS age_seconds
         FROM dreamina_requests WHERE id = $1`,
      [job.requestId],
    );
    const row = rows[0];
    if (row === undefined || row.status !== 'queued' || row.action !== job.action) {
      this.#log.warn(
        { requestId: job.requestId },
        'pedido da Dreamina já tratado ou inexistente: ignorado',
      );
      return;
    }
    if (row.age_seconds > DREAMINA_PICKUP_SECONDS) {
      await this.#finish(row, {
        status: 'failed',
        message: 'O pedido esperou demais na fila e venceu. Peça de novo.',
      });
      return;
    }
    await this.#pool.query(
      `UPDATE dreamina_requests SET started_at = now() WHERE id = $1 AND status = 'queued'`,
      [row.id],
    );
    let outcome: Finish;
    try {
      outcome = await this.#run(row);
    } catch (error) {
      // Só o tipo do erro vai para o log: a mensagem pode carregar texto da CLI (INV-004). Para a CLI, também o tipo da falha (`spawn`, `timeout`
      // ou `bad_output`, um conjunto fechado do Alfred), que é o que separa "não está instalada" de "passou do tempo" de "respondeu outra coisa" (G-196).
      this.#log.warn(
        {
          requestId: row.id,
          action: row.action,
          errorType: error instanceof Error ? error.name : typeof error,
          ...(error instanceof DreaminaCliFailure ? { failureKind: error.kind } : {}),
        },
        'a CLI da Dreamina falhou no pedido do dono',
      );
      outcome = {
        status: 'failed',
        message: 'A Dreamina não respondeu no executor. Tente de novo em instantes.',
      };
    }
    await this.#finish(row, outcome);
  }

  async #run(row: RequestRow): Promise<Finish> {
    switch (row.action) {
      case 'test': {
        const read = await this.#session.account(this.#clock());
        if (!read.ok) {
          return {
            status: 'tested',
            ok: false,
            message:
              read.error.class === 'auth_required'
                ? 'A Dreamina não está conectada.'
                : 'A Dreamina não respondeu ao teste.',
            account: null,
          };
        }
        return {
          status: 'tested',
          ok: true,
          message: `Conectada: ${accountLine(read.account)}.`,
          account: read.account,
        };
      }
      case 'logout': {
        const done = await this.#session.logout();
        if (!done)
          return { status: 'failed', message: 'A Dreamina não confirmou a saída. Tente de novo.' };
        await this.#event(row, 'credential.revoked', { reason: 'logout' });
        return {
          status: 'disconnected',
          ok: true,
          message: 'Desconectada. Nada mais é gerado na Dreamina.',
          account: null,
        };
      }
      case 'login':
      case 'switch':
        return this.#login(row);
    }
  }

  async #login(row: RequestRow): Promise<Finish> {
    if (row.action === 'switch' && (await this.#session.loggedIn())) {
      if (!(await this.#session.logout())) {
        return { status: 'failed', message: 'Não consegui sair da conta atual. Tente de novo.' };
      }
      await this.#event(row, 'credential.revoked', { reason: 'switch' });
    }
    const start = await this.#session.login(row.action === 'switch');
    if (start.kind === 'failed') {
      return { status: 'failed', message: 'A Dreamina não deu o código de login. Tente de novo.' };
    }
    if (start.kind === 'challenge') {
      const { challenge } = start;
      const moved = await this.#pool.query(
        `UPDATE dreamina_requests SET status = 'awaiting_owner', verification_uri = $2, user_code = $3, code_expires_at = $4
          WHERE id = $1 AND status = 'queued'`,
        [row.id, challenge.verificationUri, challenge.userCode, challenge.expiresAt],
      );
      if (moved.rowCount !== 1)
        return { status: 'failed', message: 'O pedido mudou enquanto o código era gerado.' };
      this.#log.info(
        { requestId: row.id },
        'código de login da Dreamina na tela: esperando o dono autorizar',
      );
      const left =
        challenge.expiresAt === null
          ? this.#waitSeconds
          : Math.floor((challenge.expiresAt.getTime() - this.#clock().getTime()) / 1000);
      const waited = await this.#session.wait(
        challenge,
        Math.max(1, Math.min(this.#waitSeconds, left)),
      );
      if (!waited.ok) {
        return {
          status: 'failed',
          message:
            waited.reason === 'expired'
              ? 'O código venceu antes da autorização. Peça um novo.'
              : waited.reason === 'denied'
                ? 'A autorização foi recusada no site da Dreamina.'
                : 'O login não terminou. Tente de novo.',
        };
      }
    }
    const read = await this.#session.account(this.#clock());
    if (!read.ok) {
      return {
        status: 'failed',
        message: 'Entrou, mas a Dreamina não mostrou a conta. Use Testar conexão.',
      };
    }
    await this.#event(row, 'credential.connected', {});
    return {
      status: 'connected',
      ok: true,
      message: `Conectada: ${accountLine(read.account)}.`,
      account: read.account,
    };
  }

  async #event(
    row: RequestRow,
    type: 'credential.connected' | 'credential.revoked',
    extra: { reason?: 'logout' | 'switch' },
  ): Promise<void> {
    const base = { service: 'dreamina' as const, field: 'session' as const, requestId: row.id };
    const idempotencyKey = `${type}:dreamina:${row.id}`;
    if (type === 'credential.connected') {
      await emit(this.#pool, {
        type,
        subject: SUBJECT,
        actor: ACTOR,
        payload: base,
        idempotencyKey,
      });
      return;
    }
    await emit(this.#pool, {
      type,
      subject: SUBJECT,
      actor: ACTOR,
      payload: { ...base, reason: extra.reason ?? 'logout' },
      idempotencyKey,
    });
  }

  async #finish(row: RequestRow, outcome: Finish): Promise<void> {
    const account = outcome.account ?? null;
    const ok = outcome.status === 'failed' ? false : outcome.ok;
    await withTransaction(this.#pool, async (tx: Queryable) => {
      const done = await tx.query(
        `UPDATE dreamina_requests
            SET status = $2, ok = $3, message = $4, finished_at = now(),
                verification_uri = NULL, user_code = NULL, code_expires_at = NULL,
                account_name = $5, account_credits = $6, credits_expire_at = $7, account_checked_at = $8
          WHERE id = $1 AND status IN ('queued', 'awaiting_owner')`,
        [
          row.id,
          outcome.status,
          ok,
          outcome.message.slice(0, 200),
          account?.name ?? null,
          account?.credits ?? null,
          account?.creditsExpireAt ?? null,
          account?.checkedAt ?? null,
        ],
      );
      if (done.rowCount !== 1) return;
      if (row.action === 'test') {
        await emit(tx, {
          type: 'credential.tested',
          subject: SUBJECT,
          actor: ACTOR,
          payload: {
            service: 'dreamina',
            field: 'session',
            requestId: row.id,
            ok,
            message: outcome.message.slice(0, 200),
          },
          idempotencyKey: `credential.tested:dreamina:${row.id}`,
        });
      }
    });
    this.#log.info(
      { requestId: row.id, action: row.action, status: outcome.status },
      'pedido da Dreamina terminado',
    );
  }
}

/** O worker da fila `dreamina.session` no executor. Pedido malformado é descartado: nunca vai funcionar. */
export async function registerDreaminaWorker(options: {
  jobs: JobQueue;
  db: Pool;
  worker: DreaminaSessionWorker;
  logger?: Logger;
}): Promise<void> {
  const log = options.logger ?? noopLogger;
  await defineWorker<object>({
    name: 'executor-dreamina',
    queue: DREAMINA_QUEUE,
    jobs: options.jobs,
    db: options.db,
    logger: log,
    handler: async (queued) => {
      const parsed = DreaminaJob.safeParse(queued.data);
      if (!parsed.success) {
        log.error({ jobId: queued.id }, 'pedido da Dreamina malformado descartado');
        return;
      }
      await options.worker.handle(parsed.data);
    },
  });
}
