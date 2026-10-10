/**
 * Desafios do WebAuthn: curtos (5 minutos) e de uso único. `consume` apaga o desafio ao lê-lo, vale ele ou não:
 * quem erra o propósito ou chega tarde não consegue tentar de novo com o mesmo desafio.
 */
import { uuidv7 } from '@homefy/core';
import type { Queryable } from '@homefy/db';

export type ChallengePurpose = 'register' | 'login' | 'reauth';
const TTL_SECONDS = 300;

export interface NewChallenge {
  purpose: ChallengePurpose;
  challenge: string;
  sessionId?: string | undefined;
  bootstrapCodeId?: string | undefined;
}

export interface ConsumedChallenge {
  challenge: string;
  sessionId: string | null;
  bootstrapCodeId: string | null;
}

export async function createChallenge(db: Queryable, input: NewChallenge): Promise<string> {
  const id = uuidv7();
  // Limpeza oportunista: a tabela nunca acumula desafios vencidos.
  await db.query('DELETE FROM webauthn_challenges WHERE expires_at < now()');
  await db.query(
    `INSERT INTO webauthn_challenges (id, purpose, challenge, session_id, bootstrap_code_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(secs => $6))`,
    [
      id,
      input.purpose,
      input.challenge,
      input.sessionId ?? null,
      input.bootstrapCodeId ?? null,
      TTL_SECONDS,
    ],
  );
  return id;
}

export async function consumeChallenge(
  db: Queryable,
  id: string,
  purpose: ChallengePurpose,
): Promise<ConsumedChallenge | null> {
  const { rows } = await db.query<{
    purpose: ChallengePurpose;
    challenge: string;
    session_id: string | null;
    bootstrap_code_id: string | null;
    valid: boolean;
  }>(
    `DELETE FROM webauthn_challenges WHERE id = $1
     RETURNING purpose, challenge, session_id, bootstrap_code_id, expires_at > now() AS valid`,
    [id],
  );
  const row = rows[0];
  if (!row || !row.valid || row.purpose !== purpose) return null;
  return {
    challenge: row.challenge,
    sessionId: row.session_id,
    bootstrapCodeId: row.bootstrap_code_id,
  };
}
