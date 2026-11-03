/**
 * Código de bootstrap e convite de primeiro acesso: o segredo de uso único que autoriza registrar uma passkey (IMPLEMENTATION.md §11.4 e §17.6).
 *
 *  - Código (`alfred bootstrap`): impresso no terminal do servidor e digitado na tela de entrada. 100 bits (20 caracteres do alfabeto Crockford,
 *    sem I, L, O, U), em grupos de 5; vale 15 minutos.
 *  - Convite (`alfred invite`, `install.sh` ou Ajustes com passkey recente; M11, T-1115): um LINK com o segredo no fragmento (`/convite#…`),
 *    que o navegador não manda ao servidor nem aos logs da borda. 150 bits (30 caracteres); vale `AUTH_INVITE_TTL_MINUTES` (24 h por padrão).
 *  - Os dois são de uso único; emitir um invalida os anteriores ainda não usados; o banco guarda só o HMAC (`code_hash`); o Ledger recebe
 *    `auth.invite_issued` (sem o segredo).
 */
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool, type Queryable } from '@homefy/db';
import { emit } from '../ledger/emit';
import { keyedHash, randomIndex } from '../lib/crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 32 símbolos = 5 bits cada
const CODE_LENGTH = 20;
const INVITE_LENGTH = 30;
export const BOOTSTRAP_TTL_MINUTES = 15;

function crockford(length: number): string {
  const chars = Array.from({ length }, () => ALPHABET[randomIndex(ALPHABET.length)] as string);
  return (chars.join('').match(/.{5}/g) as string[]).join('-');
}

export function generateBootstrapCode(): string {
  return crockford(CODE_LENGTH);
}

export function generateInviteToken(): string {
  return crockford(INVITE_LENGTH);
}

export type AccessCodeKind = 'bootstrap_code' | 'invite';

export interface IssuedAccessCode {
  id: string;
  /** O segredo (código ou token do convite). Só para quem pediu: nunca no log nem no Ledger. */
  secret: string;
  expiresAt: Date;
}

/**
 * Emite um código ou um convite e grava `auth.invite_issued` na mesma transação. Só um ativo por vez: os anteriores ainda não usados saem
 * (com os desafios que apontam para eles).
 */
export async function issueAccessCode(
  pool: Pool,
  secret: string,
  options: { kind: AccessCodeKind; ttlMinutes: number; via: 'cli' | 'session' },
): Promise<IssuedAccessCode> {
  const value = options.kind === 'invite' ? generateInviteToken() : generateBootstrapCode();
  const id = uuidv7();
  const expiresAt = await withTransaction(pool, async (tx) => {
    await tx.query(
      `DELETE FROM webauthn_challenges
        WHERE bootstrap_code_id IN (SELECT id FROM bootstrap_codes WHERE used_at IS NULL)`,
    );
    await tx.query('DELETE FROM bootstrap_codes WHERE used_at IS NULL');
    const { rows } = await tx.query<{ expires_at: Date }>(
      `INSERT INTO bootstrap_codes (id, code_hash, expires_at, kind)
       VALUES ($1, $2, now() + make_interval(mins => $3), $4) RETURNING expires_at`,
      [
        id,
        keyedHash(secret, 'bootstrap', normalizeBootstrapCode(value)),
        options.ttlMinutes,
        options.kind,
      ],
    );
    const at = (rows[0] as { expires_at: Date }).expires_at;
    await emit(tx, {
      type: 'auth.invite_issued',
      subject: { type: 'access_invite', id },
      actor: options.via === 'cli' ? 'system' : 'operator',
      payload: { inviteId: id, kind: options.kind, via: options.via, expiresAt: at.toISOString() },
    });
    return at;
  });
  return { id, secret: value, expiresAt };
}

/** O link do convite: o segredo no fragmento, para não ir ao servidor nem aos logs. */
export function inviteUrl(jarvisOrigin: string, token: string): string {
  return `${jarvisOrigin.replace(/\/+$/, '')}/convite#${token}`;
}

/**
 * A origem do convite (ADR-056 ponto 7): `--origin primary` (a padrão, a Tailscale), `--origin public` (o domínio, atrás do login Google) ou um
 * endereço exato da lista fechada. A passkey que o convite cria fica presa ao RP ID dessa origem.
 */
export function inviteOrigin(
  origins: readonly { origin: string; kind: 'primary' | 'public' }[],
  argument: string | undefined,
): string {
  const wanted = argument ?? 'primary';
  const found =
    origins.find((o) => o.kind === wanted) ??
    origins.find((o) => o.origin === wanted.replace(/\/+$/, ''));
  if (found === undefined) {
    throw new Error(
      `--origin "${wanted}" não é um endereço do Jarvis (use primary, public ou um destes: ${origins.map((o) => o.origin).join(', ')})`,
    );
  }
  return found.origin;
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

/** O código de bootstrap do terminal (15 minutos). */
export async function issueBootstrapCode(pool: Pool, secret: string): Promise<IssuedBootstrapCode> {
  const issued = await issueAccessCode(pool, secret, {
    kind: 'bootstrap_code',
    ttlMinutes: BOOTSTRAP_TTL_MINUTES,
    via: 'cli',
  });
  return { code: issued.secret, expiresAt: issued.expiresAt };
}

/** O código digitado (ou o token do convite) corresponde a um ativo (não usado, não vencido)? */
export async function findUsableBootstrapCode(
  db: Queryable,
  secret: string,
  typed: string,
): Promise<{ id: string; kind: AccessCodeKind } | null> {
  const { rows } = await db.query<{ id: string; kind: AccessCodeKind }>(
    `SELECT id, kind FROM bootstrap_codes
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
