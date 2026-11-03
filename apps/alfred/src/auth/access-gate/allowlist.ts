/**
 * A lista de e-mails que podem passar pelo portão Google (M13; ADR-056 ponto 2). Mora em `access_allowed_emails`, vazia de origem: com a lista
 * vazia ninguém entra (INV-011). O dono a muda pela tela Ajustes, com a passkey recente (`routes/access.ts`).
 *
 * Quem decide se um cookie ainda vale não pergunta ao banco a cada arquivo do Jarvis: confere o hash do e-mail do cookie contra um conjunto em
 * memória, renovado a cada `ttlMs` (30 s). Tirar um e-mail da lista derruba o cookie dele em até 30 s (e na hora, no processo que fez a troca).
 * Se o banco falhar, o conjunto fica VAZIO (fecha, INV-011): melhor trancar o dono para fora do domínio do que deixar alguém passar.
 */
import { MaskedEmail } from '@homefy/contracts/access';
import type { Queryable } from '@homefy/db';
import { keyedHash } from '../../lib/crypto';

/** Os 16 primeiros caracteres hexadecimais do HMAC do e-mail (64 bits): correlaciona sem guardar o endereço. */
export function emailHash(secret: string, email: string): string {
  return keyedHash(secret, 'access-email', email.trim().toLowerCase()).toString('hex').slice(0, 16);
}

/** `v***@gmail.com`: o primeiro caractere e o domínio. `null` se o texto não tem a forma de um e-mail (nada de lixo no Ledger). */
export function maskEmail(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at < 1) return null;
  const masked = `${email.slice(0, 1)}***@${email.slice(at + 1).toLowerCase()}`;
  return MaskedEmail.safeParse(masked).success ? masked : null;
}

interface CachedList {
  at: number;
  emails: string[];
  hashes: Set<string>;
}

export class AccessAllowlist {
  readonly #db: Queryable;
  readonly #secret: string;
  readonly #ttlMs: number;
  readonly #now: () => number;
  #cached: CachedList | null = null;
  #loading: Promise<void> | null = null;

  constructor(options: { db: Queryable; secret: string; ttlMs?: number; now?: () => number }) {
    this.#db = options.db;
    this.#secret = options.secret;
    this.#ttlMs = options.ttlMs ?? 30_000;
    this.#now = options.now ?? Date.now;
  }

  /** Esquece o conjunto: a próxima conferência lê o banco (depois de a lista mudar neste processo). */
  invalidate(): void {
    this.#cached = null;
  }

  async #load(): Promise<void> {
    try {
      const { rows } = await this.#db.query<{ email: string }>(
        'SELECT email FROM access_allowed_emails WHERE removed_at IS NULL ORDER BY email COLLATE "C"',
      );
      const emails = rows.map((r) => r.email);
      this.#cached = {
        at: this.#now(),
        emails,
        hashes: new Set(emails.map((e) => emailHash(this.#secret, e))),
      };
    } catch {
      // Fecha: sem banco, ninguém passa. Tenta de novo na próxima conferência.
      this.#cached = { at: this.#now(), emails: [], hashes: new Set() };
    }
  }

  async #fresh(): Promise<CachedList> {
    const current = this.#cached;
    if (current === null || this.#now() - current.at >= this.#ttlMs) {
      this.#loading ??= this.#load().finally(() => {
        this.#loading = null;
      });
      await this.#loading;
    }
    return this.#cached as CachedList;
  }

  /** Os e-mails ativos (em minúsculas). */
  async emails(): Promise<string[]> {
    return [...(await this.#fresh()).emails];
  }

  /** Há ao menos um e-mail permitido? Sem nenhum, o portão não abre (INV-011). */
  async isEmpty(): Promise<boolean> {
    return (await this.#fresh()).emails.length === 0;
  }

  /** O e-mail (já em minúsculas) está na lista? */
  async allows(email: string): Promise<boolean> {
    return (await this.#fresh()).emails.includes(email);
  }

  /** O hash do e-mail de um cookie ainda pertence a alguém da lista? */
  async allowsHash(hash: string): Promise<boolean> {
    return (await this.#fresh()).hashes.has(hash);
  }

  hash(email: string): string {
    return emailHash(this.#secret, email);
  }
}
