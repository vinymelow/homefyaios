/**
 * `GET /api/access` e `PUT /api/access/emails` (M13; ADR-056 pontos 2 e 8; IMPLEMENTATION.md §11.2). O dono vê em que estado está o portão Google do
 * domínio (credencial, e-mail permitido, validade, as origens e quantas passkeys cada uma tem) e define a lista de e-mails que podem passar.
 *
 *  - `GET`: só a sessão. Mostra a lista que o próprio dono digitou (ele já está logado com a passkey); nunca a credencial do Google.
 *  - `PUT /emails`: a passkey recente (mexer em quem entra é decisão de segurança) vem ANTES de olhar o corpo. Troca a lista inteira; remover é
 *    marcar (nada se apaga); no máximo 5; grava `access.allowlist_changed` (endereços mascarados) na MESMA transação. Repetir a lista vigente não grava.
 */
import {
  ACCESS_MAX_ALLOWED_EMAILS,
  AccessEmailsRequest,
  AccessEmailsResponse,
  AccessState,
} from '@homefy/contracts/access';
import { PG, parseDbError, type Pool } from '@homefy/db';
import { ConflictError } from '@homefy/core';
import type { FastifyInstance } from 'fastify';
import { maskEmail } from '../../auth/access-gate/allowlist';
import type { AccessGate } from '../../auth/access-gate/gate';
import { activePasskeys, passkeyBelongsTo, type WebAuthnDirectory } from '../../auth/passkeys';
import { emit } from '../../ledger/emit';
import type { AuthHooks } from '../auth-hooks';
import { runIdempotent } from '../idempotency';

export interface AccessRouteDeps {
  pool: Pool;
  hooks: AuthHooks;
  gate: AccessGate;
  directory: WebAuthnDirectory;
}

async function activeEmails(db: Pick<Pool, 'query'>): Promise<string[]> {
  const { rows } = await db.query<{ email: string }>(
    'SELECT email FROM access_allowed_emails WHERE removed_at IS NULL ORDER BY email COLLATE "C"',
  );
  return rows.map((r) => r.email);
}

export function registerAccessRoutes(api: FastifyInstance, deps: AccessRouteDeps): void {
  const { pool, hooks, gate, directory } = deps;

  api.get('/access', async () => {
    const [availability, minutes, emails, passkeys, stamp] = await Promise.all([
      gate.availability(),
      gate.sessionMinutes(),
      activeEmails(pool),
      activePasskeys(pool),
      pool.query<{ at: Date | null }>(
        'SELECT max(greatest(added_at, removed_at)) AS at FROM access_allowed_emails',
      ),
    ]);
    const { config } = gate;
    return AccessState.parse({
      gate: {
        state: availability,
        publicOrigin: config.publicOrigin,
        redirectUri: config.redirectUri,
        sessionMinutes: minutes.minutes,
        sessionMinutesSource: minutes.source,
      },
      allowedEmails: emails,
      maxEmails: ACCESS_MAX_ALLOWED_EMAILS,
      origins: directory.origins.map((o) => ({
        origin: o.origin,
        rpId: o.rpId,
        kind: o.kind,
        passkeys: passkeys.filter((p) =>
          passkeyBelongsTo(p, { rpId: o.rpId, primaryRpId: directory.primaryRpId }),
        ).length,
      })),
      updatedAt: stamp.rows[0]?.at?.toISOString() ?? null,
    });
  });

  api.put('/access/emails', async (request, reply) => {
    // A passkey recente vem primeiro: quem não a tem não descobre nada sobre a lista nem sobre o formato aceito.
    await hooks.requireStrong(request);
    const body = AccessEmailsRequest.parse(request.body);

    return runIdempotent(pool, request, reply, 'PUT /api/access/emails', body, async (tx) => {
      // Duas trocas simultâneas se enfileiram: cada uma registra o "de antes" que de fato viu.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['access:emails']);
      const before = await activeEmails(tx);
      const wanted = new Set(body.emails);
      const added = body.emails.filter((e) => !before.includes(e));
      const removed = before.filter((e) => !wanted.has(e));
      if (added.length === 0 && removed.length === 0) {
        return {
          status: 200,
          body: AccessEmailsResponse.parse({
            allowedEmails: before,
            added: 0,
            removed: 0,
            changed: false,
          }),
        };
      }
      try {
        // Primeiro tira, depois põe: o teto de 5 ativos (gatilho do banco) vale para o resultado final.
        for (const email of removed) {
          await tx.query('UPDATE access_allowed_emails SET removed_at = now() WHERE email = $1', [
            email,
          ]);
        }
        for (const email of added) {
          await tx.query(
            `INSERT INTO access_allowed_emails (email) VALUES ($1)
             ON CONFLICT (email) DO UPDATE SET removed_at = NULL, added_at = now()`,
            [email],
          );
        }
      } catch (error) {
        if (parseDbError(error).sqlstate === PG.checkViolation) {
          throw new ConflictError(
            'access.allowlist_full',
            `No máximo ${ACCESS_MAX_ALLOWED_EMAILS} e-mails (o portão é para uma pessoa).`,
          );
        }
        throw error;
      }
      const masked = body.emails.map((e) => maskEmail(e)).filter((m): m is string => m !== null);
      await emit(tx, {
        type: 'access.allowlist_changed',
        subject: { type: 'access_gate', id: 'google' },
        actor: 'operator',
        payload: {
          count: body.emails.length,
          added: added.length,
          removed: removed.length,
          emailsMasked: masked,
        },
      });
      request.log.warn(
        { count: body.emails.length, added: added.length, removed: removed.length },
        'lista de e-mails do portão alterada pelo dono',
      );
      return {
        status: 200,
        body: AccessEmailsResponse.parse({
          allowedEmails: body.emails,
          added: added.length,
          removed: removed.length,
          changed: true,
        }),
      };
    }).then((res) => {
      // A lista mudou: o próximo cookie é conferido contra a lista nova (sem esperar o cache de 30 s).
      gate.allowlist.invalidate();
      return res;
    });
  });
}
