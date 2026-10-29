/**
 * O cofre de credenciais visto da API (ADR-045; IMPLEMENTATION.md §10.11; T-704). A API só CIFRA e grava (com a chave pública de cada
 * processo leitor) e lê o ESTADO (versão, últimos 4, quando): nunca o texto cifrado (privilégio por coluna) e nunca o valor (INV-001,
 * INV-008). O valor claro existe só dentro de `put()`, na pilha, e não é gravado em log, evento nem resposta.
 *
 * Cada gravação cria uma versão nova (só-acréscimo, INV-009), uma linha por leitor do campo. Revogar é uma linha nova. A credencial
 * vigente de um campo é a versão mais nova criada DEPOIS da última revogação.
 */
import {
  CREDENTIAL_SLOTS,
  DEFAULT_CREDENTIAL_MIN_LENGTH,
  type CredentialRevokeResponse,
  type CredentialSetResponse,
  type CredentialSlotDefinition,
  type CredentialState,
} from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import { emit } from '../ledger/emit';
import { keyIdOf, maskLast4, sealSecret } from '../security/vault';
import type { VaultPublicKeys } from '../security/vault-config';

export class VaultNotReadyError extends Error {
  constructor(readonly missingReaders: readonly string[]) {
    super('o cofre não tem a chave pública de todos os leitores deste campo');
    this.name = 'VaultNotReadyError';
  }
}

interface SlotRow {
  service: string;
  field: string;
  version: number;
  last4: string;
  created_at: Date;
}
interface RevocationRow {
  service: string;
  field: string;
  revoked_at: Date;
}
interface TestRow {
  service: string;
  field: string;
  ok: boolean;
  message: string;
  tested_at: Date;
}

export class CredentialVault {
  readonly #pool: Pool;
  readonly #keys: VaultPublicKeys;

  constructor(options: { pool: Pool; publicKeys: VaultPublicKeys }) {
    this.#pool = options.pool;
    this.#keys = options.publicKeys;
  }

  /** O campo é gravável quando a API tem a chave pública de TODOS os seus leitores. */
  missingReaders(slot: CredentialSlotDefinition): string[] {
    return slot.readers.filter((reader) => this.#keys[reader] === undefined);
  }

  get ready(): boolean {
    return Object.keys(this.#keys).length > 0;
  }

  /** O estado de todos os campos do catálogo. Nunca o valor. */
  async list(): Promise<CredentialState[]> {
    const [latest, revoked, tests] = await Promise.all([
      this.#pool.query<SlotRow>(
        `SELECT DISTINCT ON (service, field) service, field, version, last4, created_at
           FROM credential_versions ORDER BY service, field, version DESC, created_at DESC`,
      ),
      this.#pool.query<RevocationRow>(
        `SELECT DISTINCT ON (service, field) service, field, revoked_at
           FROM credential_revocations ORDER BY service, field, revoked_at DESC`,
      ),
      this.#pool.query<TestRow>(
        `SELECT DISTINCT ON (service, field) service, field, ok, message, tested_at
           FROM credential_tests ORDER BY service, field, tested_at DESC`,
      ),
    ]);
    const key = (r: { service: string; field: string }): string => `${r.service}.${r.field}`;
    const versions = new Map(latest.rows.map((r) => [key(r), r]));
    const revocations = new Map(revoked.rows.map((r) => [key(r), r]));
    const lastTests = new Map(tests.rows.map((r) => [key(r), r]));
    return CREDENTIAL_SLOTS.map((slot) => {
      const k = `${slot.service}.${slot.field}`;
      const version = versions.get(k);
      const revocation = revocations.get(k);
      const active =
        version !== undefined &&
        (revocation === undefined || version.created_at > revocation.revoked_at);
      const test = lastTests.get(k);
      return {
        service: slot.service,
        field: slot.field,
        label: slot.label,
        help: slot.help,
        write: slot.write,
        kind: slot.secret === false ? 'setting' : 'secret',
        pattern: slot.pattern ?? null,
        minLength: slot.minLength ?? DEFAULT_CREDENTIAL_MIN_LENGTH,
        example: slot.example ?? null,
        readers: [...slot.readers],
        connected: active,
        testable: slot.testReader !== undefined,
        writable: this.missingReaders(slot).length === 0,
        version: active ? version.version : null,
        last4: active ? version.last4 : null,
        connectedAt: active ? version.created_at.toISOString() : null,
        revokedAt: !active && revocation !== undefined ? revocation.revoked_at.toISOString() : null,
        lastTest:
          test === undefined || !active
            ? null
            : { at: test.tested_at.toISOString(), ok: test.ok, message: test.message },
      };
    });
  }

  /** Cifra para cada leitor e grava a próxima versão, com o evento, numa transação. O valor claro não sai desta função. */
  async put(slot: CredentialSlotDefinition, value: string): Promise<CredentialSetResponse> {
    const missing = this.missingReaders(slot);
    if (missing.length > 0) throw new VaultNotReadyError(missing);
    // Configuração não é segredo (ADR-053): os 4 últimos sempre ajudam o dono a reconhecer o valor. Segredo curto não mostra nada.
    const last4 = slot.secret === false ? value.slice(-4) : maskLast4(value);
    return withTransaction(this.#pool, async (tx) => {
      // Duas gravações do mesmo campo se enfileiram: cada uma enxerga a versão que a outra criou.
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `credential:${slot.service}.${slot.field}`,
      ]);
      const current = await tx.query<{
        version: number;
        created_at: Date;
        revoked_at: Date | null;
      }>(
        `SELECT v.version, v.created_at,
                (SELECT max(r.revoked_at) FROM credential_revocations r WHERE r.service = $1 AND r.field = $2) AS revoked_at
           FROM credential_versions v WHERE v.service = $1 AND v.field = $2
          ORDER BY v.version DESC LIMIT 1`,
        [slot.service, slot.field],
      );
      const head = current.rows[0];
      const previous = head?.version ?? 0;
      const rotated =
        head !== undefined && (head.revoked_at === null || head.created_at > head.revoked_at);
      const version = previous + 1;

      const row = await tx.query<{ created_at: Date }>('SELECT now() AS created_at');
      const createdAt = (row.rows[0] as { created_at: Date }).created_at;
      for (const reader of slot.readers) {
        const publicKey = this.#keys[reader] as string;
        const sealed = sealSecret({
          recipientPublicKey: publicKey,
          slot: { service: slot.service, field: slot.field, version },
          plaintext: value,
        });
        await tx.query(
          `INSERT INTO credential_versions
             (id, service, field, reader, is_write, version, key_id, ephemeral_pub, nonce, ciphertext, last4, created_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'operator')`,
          [
            uuidv7(),
            slot.service,
            slot.field,
            reader,
            slot.write,
            version,
            keyIdOf(publicKey),
            sealed.ephemeralPub,
            sealed.nonce,
            sealed.ciphertext,
            last4,
            createdAt,
          ],
        );
      }
      const subject = { type: 'credential' as const, id: `${slot.service}.${slot.field}` };
      if (rotated) {
        await emit(tx, {
          type: 'credential.rotated',
          subject,
          actor: 'operator',
          payload: {
            service: slot.service,
            field: slot.field,
            fromVersion: previous,
            toVersion: version,
            last4,
          },
        });
      } else {
        await emit(tx, {
          type: 'credential.connected',
          subject,
          actor: 'operator',
          payload: { service: slot.service, field: slot.field, version, last4 },
        });
      }
      return {
        service: slot.service,
        field: slot.field,
        version,
        last4,
        connectedAt: createdAt.toISOString(),
        rotated,
      };
    });
  }

  /** Revoga a credencial vigente (uma linha nova). Sem credencial vigente, não grava nada e devolve `revokedVersion: null`. */
  async revoke(slot: CredentialSlotDefinition): Promise<CredentialRevokeResponse> {
    return withTransaction(this.#pool, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `credential:${slot.service}.${slot.field}`,
      ]);
      const current = await tx.query<{
        version: number;
        created_at: Date;
        revoked_at: Date | null;
        now: Date;
      }>(
        `SELECT v.version, v.created_at, now() AS now,
                (SELECT max(r.revoked_at) FROM credential_revocations r WHERE r.service = $1 AND r.field = $2) AS revoked_at
           FROM credential_versions v WHERE v.service = $1 AND v.field = $2
          ORDER BY v.version DESC LIMIT 1`,
        [slot.service, slot.field],
      );
      const head = current.rows[0];
      const now =
        head?.now ??
        (await tx.query<{ now: Date }>('SELECT now() AS now')).rows[0]?.now ??
        new Date();
      const active =
        head !== undefined && (head.revoked_at === null || head.created_at > head.revoked_at);
      if (!active)
        return {
          service: slot.service,
          field: slot.field,
          revokedVersion: null,
          revokedAt: now.toISOString(),
        };
      await tx.query(
        `INSERT INTO credential_revocations (id, service, field, revoked_at, revoked_by) VALUES ($1, $2, $3, $4, 'operator')`,
        [uuidv7(), slot.service, slot.field, now],
      );
      await emit(tx, {
        type: 'credential.revoked',
        subject: { type: 'credential', id: `${slot.service}.${slot.field}` },
        actor: 'operator',
        payload: { service: slot.service, field: slot.field, revokedVersion: head.version },
      });
      return {
        service: slot.service,
        field: slot.field,
        revokedVersion: head.version,
        revokedAt: now.toISOString(),
      };
    });
  }
}
