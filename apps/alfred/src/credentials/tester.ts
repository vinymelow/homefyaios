/**
 * O "testar conexão" do cofre (M7, T-707; ADR-045 ponto 8; IMPLEMENTATION.md §10.11; INV-001, INV-008, INV-011). Quem testa é o
 * processo DONO da credencial: ele lê a versão vigente do cofre AGORA (não a do boot), faz uma chamada SÓ de leitura à conta e grava o
 * resultado (`credential_tests`) e o evento `credential.tested` no Ledger. A mensagem é uma frase curta: nunca o segredo, nunca o que a
 * plataforma devolveu (dado não confiável, INV-004).
 *
 * O teste não liga nada: não muda o modo dos conectores, não escreve na conta e não reinicia o processo.
 */
import { findCredentialSlot, type CredentialReader } from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { withTransaction, type Pool } from '@homefy/db';
import { emit } from '../ledger/emit';
import type { Logger } from '../lib/logger';
import { mergeVaultEnv } from './vault-reader';

export interface ProbeResult {
  ok: boolean;
  /** Uma frase curta, sem o segredo e sem texto vindo da plataforma. */
  message: string;
}

/** A chamada de leitura de um campo. Recebe o ambiente já fundido com o cofre, só neste teste. */
export type Probe = (env: Readonly<Record<string, string | undefined>>) => Promise<ProbeResult>;

export interface CredentialTesterOptions {
  reader: CredentialReader;
  pool: Pool;
  /** O ambiente do processo (com a chave privada do cofre). */
  env: Readonly<Record<string, string | undefined>>;
  /** `serviço.campo` → chamada de leitura. */
  probes: Readonly<Record<string, Probe>>;
  logger: Logger;
  timeoutMs?: number;
  /**
   * Quem assina `credential.tested`: `system` (agendador, API), no processo dos agentes o agente que usa a credencial (`agent:A2`) e no executor
   * `executor:X1` (o banco só deixa cada papel assinar como ele mesmo).
   */
  actor?: 'system' | 'agent:A2' | 'executor:X1';
}

const DEFAULT_TIMEOUT_MS = 15_000;

const clip = (message: string): string => (message.length <= 200 ? message : message.slice(0, 199));

/**
 * A frase que vai ao Ledger (G-211; INV-008, INV-009): o que o dono digitou nas Conexões não entra no Ledger, nem o endereço da loja. A tela
 * (`credential_tests`) segue mostrando o endereço ao dono; o evento diz só "a loja". O teste de ponta a ponta da INV-008 pegou isto: o
 * "Testar conexão" da Shopify escrevia `Conectada: <loja>.myshopify.com` no `credential.tested`.
 */
export const ledgerMessage = (message: string): string =>
  message.replace(/\b[a-z0-9][a-z0-9-]*\.myshopify\.com\b/gi, 'a loja');

export class CredentialTester {
  readonly #options: CredentialTesterOptions;

  constructor(options: CredentialTesterOptions) {
    this.#options = options;
  }

  /** Testa um campo e registra. Devolve `null` quando este processo não deve (ou não consegue) testar: nada é registrado. */
  async run(target: { service: string; field: string }): Promise<ProbeResult | null> {
    const { reader, pool, env, probes, logger } = this.#options;
    const slot = findCredentialSlot(target.service, target.field);
    const name = `${target.service}.${target.field}`;
    const probe = probes[name];
    if (slot === null || slot.testReader !== reader || probe === undefined) {
      logger.warn(
        { credential: name, reader },
        'pedido de teste de um campo que este processo não testa',
      );
      return null;
    }
    const fresh = await mergeVaultEnv({ reader, env, pool });
    if (!fresh.enabled) {
      logger.warn(
        { credential: name },
        'teste de credencial sem a chave privada do cofre neste processo',
      );
      return null;
    }
    let result: ProbeResult;
    let version = fresh.report.versions[name];
    if (version === undefined) {
      // Sem versão aberta: revogada ou ilegível. Registra o motivo na última versão que o cofre tem para este processo.
      const { rows } = await pool.query<{ version: number }>(
        'SELECT max(version) AS version FROM credential_versions WHERE service = $1 AND field = $2 AND reader = $3',
        [target.service, target.field, reader],
      );
      version = rows[0]?.version ?? undefined;
      if (version === undefined || version === null) return null; // nunca houve credencial
      result = fresh.report.revoked.includes(name)
        ? { ok: false, message: 'A credencial está revogada.' }
        : {
            ok: false,
            message: 'Este processo não consegue abrir a credencial (chave do processo mudou).',
          };
    } else {
      result = await this.#probe(probe, fresh.env, name);
    }
    const message = clip(result.message);
    const testVersion = version as number;
    await withTransaction(pool, async (tx) => {
      await tx.query(
        'INSERT INTO credential_tests (id, service, field, version, ok, message) VALUES ($1, $2, $3, $4, $5, $6)',
        [uuidv7(), target.service, target.field, testVersion, result.ok, message],
      );
      await emit(tx, {
        type: 'credential.tested',
        subject: { type: 'credential', id: name },
        actor: this.#options.actor ?? 'system',
        payload: {
          service: target.service,
          field: target.field,
          version: testVersion,
          ok: result.ok,
          message: ledgerMessage(message),
        },
      });
    });
    logger.info(
      { credential: name, version: testVersion, ok: result.ok },
      'teste de conexão registrado',
    );
    return { ok: result.ok, message };
  }

  async #probe(
    probe: Probe,
    env: Readonly<Record<string, string | undefined>>,
    name: string,
  ): Promise<ProbeResult> {
    const timeoutMs = this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        probe(env),
        new Promise<ProbeResult>((resolve) => {
          timer = setTimeout(
            () => resolve({ ok: false, message: 'O serviço não respondeu a tempo.' }),
            timeoutMs,
          );
        }),
      ]);
    } catch (error) {
      // Só o tipo do erro vai para o log; a mensagem pode ter vindo da plataforma (INV-004) ou do token (INV-008).
      this.#options.logger.warn(
        { credential: name, errorType: error instanceof Error ? error.name : typeof error },
        'a chamada de teste falhou',
      );
      return { ok: false, message: 'A chamada de teste falhou.' };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}
