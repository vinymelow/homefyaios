/**
 * Código de bootstrap: o segredo de uso único que autoriza o PRIMEIRO registro de passkey (IMPLEMENTATION.md §11.4).
 * É impresso no terminal do servidor por `alfred bootstrap` e nunca trafega por canal nenhum além de você digitá-lo.
 *
 *  - 100 bits de entropia (20 caracteres do alfabeto Crockford, sem I, L, O, U), em grupos de 5 para ler e digitar;
 *  - vale 15 minutos e um único uso; gerar um novo invalida os anteriores;
 *  - o banco guarda só o HMAC (`code_hash`).
 */
import { uuidv7 } from '@homefy/core';
import type { Pool, Queryable } from '@homefy/db';
import { keyedHash, randomIndex } from '../lib/crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 32 símbolos = 5 bits cada
const CODE_LENGTH = 20;
export const BOOTSTRAP_TTL_MINUTES = 15;

export function generateBootstrapCode(): string {
  const chars = Array.from(
    { length: CODE_LENGTH },
    () => ALPHABET[randomIndex(ALPHABET.length)] as string,
  );
  return (chars.join('').match(/.{5}/g) as string[]).join('-');
}

/** Tolera o que a pessoa digita: minúsculas, espaços, hífens e os erros clássicos O→0 e I/L→1. */
export function normalizeBootstrapCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export interface IssuedBootstrapCode {
  code: string;
  expiresAt: Date;
}

export async function issueBootstrapCode(pool: Pool, secret: string): Promise<IssuedBootstrapCode> {
  const code = generateBootstrapCode();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Só um código ativo por vez. Os desafios que apontam para os códigos antigos saem junto (chave estrangeira).
    await client.query(
      `DELETE FROM webauthn_challenges
        WHERE bootstrap_code_id IN (SELECT id FROM bootstrap_codes WHERE used_at IS NULL)`,
    );
    await client.query('DELETE FROM bootstrap_codes WHERE used_at IS NULL');
    const { rows } = await client.query<{ expires_at: Date }>(
      `INSERT INTO bootstrap_codes (id, code_hash, expires_at)
       VALUES ($1, $2, now() + make_interval(mins => $3)) RETURNING expires_at`,
      [
        uuidv7(),
        keyedHash(secret, 'bootstrap', normalizeBootstrapCode(code)),
        BOOTSTRAP_TTL_MINUTES,
      ],
    );
    await client.query('COMMIT');
    return { code, expiresAt: (rows[0] as { expires_at: Date }).expires_at };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** O código digitado corresponde a um código ativo (não usado, não vencido)? */
export async function findUsableBootstrapCode(
  db: Queryable,
  secret: string,
  typed: string,
): Promise<{ id: string } | null> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM bootstrap_codes
      WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()`,
    [keyedHash(secret, 'bootstrap', normalizeBootstrapCode(typed))],
  );
  return rows[0] ?? null;
}

/** Consome o código. Só UMA chamada, entre quantas forem simultâneas, recebe `true`. */
export async function claimBootstrapCode(db: Queryable, id: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE bootstrap_codes SET used_at = now()
      WHERE id = $1 AND used_at IS NULL AND expires_at > now()`,
    [id],
  );
  return (rowCount ?? 0) === 1;
}
