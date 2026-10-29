/**
 * O cofre visto pelo processo que USA a credencial (ADR-045 pontos 3, 5 e 7; IMPLEMENTATION.md §10.11; INV-001): o executor, os agentes
 * e o agendador (e a API, só para a chave da Ultravox, ADR-052) leem as linhas endereçadas a eles (o banco já impõe: segurança por linha), decifram com a chave PRIVADA que só eles têm
 * (`VAULT_PRIVATE_KEY_<PROCESSO>`) e entregam os valores ao carregador de configuração como se fossem variáveis de ambiente.
 *
 * Quem decide é o cofre: com a credencial no cofre, ela vence a variável de ambiente (que fica como reserva e bootstrap); revogada, a
 * variável de ambiente NÃO volta a valer (revogar derruba a integração, INV-011). Sem a chave privada no ambiente o processo nem
 * consulta o cofre e tudo segue como era (só ambiente).
 *
 * Girar e revogar valem na recarga: o vigia (`lib/reloadable.ts`, ADR-053) vê que o cofre mudou e o processo recarrega sem reiniciar.
 */
import { CREDENTIAL_SLOTS, findCredentialSlot, type CredentialReader } from '@homefy/contracts';
import { createPool, type Pool } from '@homefy/db';
import { keyIdOf, openSecret, publicKeyOf, VaultError } from '../security/vault';

export interface VaultLoadReport {
  /** `serviço.campo` carregados do cofre (só os nomes, nunca o valor). */
  loaded: string[];
  /** `serviço.campo` revogados: a variável de ambiente deles foi ignorada. */
  revoked: string[];
  /** `serviço.campo` que existem no cofre mas este processo não conseguiu abrir (chave girada ou texto adulterado). */
  unreadable: string[];
  /** A versão vigente de cada `serviço.campo` carregado (para o "testar conexão" dizer qual versão testou). */
  versions: Record<string, number>;
}

export interface VaultEnvResult {
  env: Record<string, string | undefined>;
  report: VaultLoadReport;
  /** A impressão do que o cofre tinha para este processo; o vigia compara com ela. */
  fingerprint: string;
  /** `true` quando o processo tem a chave privada e consultou o cofre (mesmo vazio): só então vale armar o vigia. */
  enabled: boolean;
}

interface Row {
  service: string;
  field: string;
  version: number;
  key_id: string;
  ephemeral_pub: Buffer;
  nonce: Buffer;
  ciphertext: Buffer;
}

const EMPTY: VaultLoadReport = { loaded: [], revoked: [], unreadable: [], versions: {} };

export const VAULT_PRIVATE_KEY_ENV = (reader: CredentialReader): string =>
  `VAULT_PRIVATE_KEY_${reader.toUpperCase()}`;

/** O estado do cofre para este processo, sem decifrar nada: o que o vigia compara de tempos em tempos. */
export async function vaultFingerprint(pool: Pool, reader: CredentialReader): Promise<string> {
  const { rows } = await pool.query<{ k: string }>(
    `SELECT v.service || '.' || v.field || ':v' || max(v.version)::text ||
            ':r' || COALESCE((SELECT extract(epoch FROM max(r.revoked_at))::text FROM credential_revocations r
                              WHERE r.service = v.service AND r.field = v.field), '-') AS k
       FROM credential_versions v WHERE v.reader = $1 GROUP BY v.service, v.field ORDER BY 1`,
    [reader],
  );
  return rows.map((r) => r.k).join('|');
}

/** Lê e decifra o que o cofre tem para este processo e funde no ambiente: o cofre vence, e a credencial revogada some. */
export async function mergeVaultEnv(options: {
  reader: CredentialReader;
  env: Readonly<Record<string, string | undefined>>;
  /** Pool já aberto (testes). Sem ele, abre um de vida curta com `DATABASE_URL` do ambiente e o fecha. */
  pool?: Pool;
}): Promise<VaultEnvResult> {
  const privateKey = options.env[VAULT_PRIVATE_KEY_ENV(options.reader)]?.trim();
  if (privateKey === undefined || privateKey === '') {
    return {
      env: { ...options.env },
      report: { ...EMPTY, loaded: [], revoked: [], unreadable: [], versions: {} },
      fingerprint: '',
      enabled: false,
    };
  }
  const databaseUrl = options.env.DATABASE_URL;
  const own = options.pool === undefined;
  if (options.pool === undefined && (databaseUrl === undefined || databaseUrl === '')) {
    return {
      env: { ...options.env },
      report: { ...EMPTY, loaded: [], revoked: [], unreadable: [], versions: {} },
      fingerprint: '',
      enabled: false,
    }; // o carregador de configuração acusa a falta
  }
  const pool =
    options.pool ??
    createPool(databaseUrl as string, { max: 1, applicationName: `vault-${options.reader}` });
  try {
    const myKeyId = keyIdOf(publicKeyOf(privateKey));
    const [active, everything, fingerprint] = await Promise.all([
      // A API não tem privilégio no texto cifrado da tabela: ela lê só as linhas dela por função (ADR-052, migração 0035).
      options.reader === 'api'
        ? pool.query<Row>(
            `SELECT DISTINCT ON (v.service, v.field) v.service, v.field, v.version, v.key_id, v.ephemeral_pub, v.nonce, v.ciphertext
               FROM vault_sealed_for_api() v
              WHERE NOT EXISTS (SELECT 1 FROM credential_revocations r
                                 WHERE r.service = v.service AND r.field = v.field AND r.revoked_at >= v.created_at)
              ORDER BY v.service, v.field, v.version DESC`,
          )
        : pool.query<Row>(
            `SELECT DISTINCT ON (v.service, v.field) v.service, v.field, v.version, v.key_id, v.ephemeral_pub, v.nonce, v.ciphertext
               FROM credential_versions v
              WHERE v.reader = $1
                AND NOT EXISTS (SELECT 1 FROM credential_revocations r
                                 WHERE r.service = v.service AND r.field = v.field AND r.revoked_at >= v.created_at)
              ORDER BY v.service, v.field, v.version DESC`,
            [options.reader],
          ),
      pool.query<{ service: string; field: string }>(
        'SELECT DISTINCT service, field FROM credential_versions WHERE reader = $1',
        [options.reader],
      ),
      vaultFingerprint(pool, options.reader),
    ]);

    const env: Record<string, string | undefined> = { ...options.env };
    const report: VaultLoadReport = { loaded: [], revoked: [], unreadable: [], versions: {} };
    const opened = new Set<string>();
    for (const row of active.rows) {
      const slot = findCredentialSlot(row.service, row.field);
      if (slot === null || !(slot.readers as readonly string[]).includes(options.reader)) continue;
      const name = `${row.service}.${row.field}`;
      if (row.key_id !== myKeyId) {
        report.unreadable.push(name); // a chave do processo girou: sem credencial, nunca um palpite (INV-011)
        continue;
      }
      try {
        env[slot.envVar] = openSecret({
          privateKey,
          slot: { service: row.service, field: row.field, version: row.version },
          sealed: {
            keyId: row.key_id,
            ephemeralPub: row.ephemeral_pub,
            nonce: row.nonce,
            ciphertext: row.ciphertext,
          },
        });
        report.loaded.push(name);
        report.versions[name] = row.version;
        opened.add(name);
      } catch (error) {
        if (!(error instanceof VaultError)) throw error;
        report.unreadable.push(name);
      }
    }
    // O cofre tem histórico do campo e nada vigente: foi revogado (ou não abre). A variável de reserva não volta a valer.
    for (const row of everything.rows) {
      const slot = CREDENTIAL_SLOTS.find((s) => s.service === row.service && s.field === row.field);
      const name = `${row.service}.${row.field}`;
      if (slot === undefined || opened.has(name)) continue;
      delete env[slot.envVar];
      if (!report.unreadable.includes(name)) report.revoked.push(name);
    }
    report.loaded.sort();
    report.revoked.sort();
    report.unreadable.sort();
    return { env, report, fingerprint, enabled: true };
  } finally {
    if (own) await pool.end();
  }
}

/**
 * O que fazer quando o cofre muda: `reload` (padrão desde a ADR-053: recarrega dentro do mesmo processo, sem reiniciar), `exit` (encerra para o
 * supervisor subir de novo, a ADR-045) ou só `log` (local e testes, sem supervisor).
 */
export type VaultOnChange = 'reload' | 'exit' | 'log';

export function vaultOnChange(env: Readonly<Record<string, string | undefined>>): VaultOnChange {
  const raw = env.VAULT_ON_CHANGE?.trim().toLowerCase();
  if (raw === undefined || raw === '' || raw === 'reload') return 'reload';
  if (raw === 'exit') return 'exit';
  if (raw === 'log') return 'log';
  throw new Error('VAULT_ON_CHANGE deve ser "reload", "exit" ou "log"');
}

/**
 * Vigia do cofre: de tempos em tempos compara a impressão do que o cofre tem para este processo com a do boot. Se mudou (o dono girou,
 * conectou ou revogou), chama `onChange` UMA vez: o processo encerra com graça e o supervisor o sobe com a configuração nova.
 */
export function watchVault(options: {
  pool: Pool;
  reader: CredentialReader;
  baseline: string;
  intervalSeconds?: number;
  onChange: () => void;
  onError?: (error: unknown) => void;
}): { stop: () => void } {
  let fired = false;
  const timer = setInterval(
    () => {
      if (fired) return;
      vaultFingerprint(options.pool, options.reader).then(
        (now) => {
          if (fired || now === options.baseline) return;
          fired = true;
          options.onChange();
        },
        (error: unknown) => options.onError?.(error),
      );
    },
    (options.intervalSeconds ?? 15) * 1000,
  );
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
