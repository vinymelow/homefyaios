/**
 * Um processo da Alfred que RECARREGA sem reiniciar (M11; ADR-053 ponto 4; T-1118). O processo sobe com o ambiente fundido ao cofre
 * (`mergeVaultEnv`); um vigia compara de tempos em tempos a impressão do que o cofre tem para este processo (`vaultFingerprint`, sem decifrar nada)
 * e, quando o dono conecta, gira ou revoga algo em Conexões:
 *
 *  - `reload` (padrão): para com graça o que estava rodando (filas, varreduras, servidor), relê o cofre e sobe de novo, NO MESMO PROCESSO. O
 *    contêiner não reinicia; `reloads` conta quantas vezes;
 *  - `exit`: encerra com graça para o supervisor subir de novo (o comportamento da ADR-045);
 *  - `log`: só avisa (testes sem supervisor).
 *
 * Uma recarga que falha encerra o processo (o supervisor sobe de novo): o boot degradado (ADR-053 ponto 3) faz com que falta de credencial não
 * seja motivo de falha, então isso só acontece com problema de verdade (banco fora, arquivo inválido).
 */
import type { CredentialReader } from '@homefy/contracts';
import { createPool, type Pool } from '@homefy/db';
import {
  mergeVaultEnv,
  vaultFingerprint,
  vaultOnChange,
  type VaultEnvResult,
} from '../credentials/vault-reader';
import { ConfigError } from '../config';
import type { Logger } from './logger';
import { installShutdown } from './shutdown';

export interface BootContext {
  /** O ambiente do processo fundido com o cofre (o cofre vence; revogado some). */
  env: Readonly<Record<string, string | undefined>>;
  vault: VaultEnvResult;
  /** Quando o processo (este PID) subiu: recarregar não muda. */
  startedAt: Date;
  /** Quantas vezes já recarregou. */
  reloads: number;
}

export interface Running {
  /** Para com graça tudo o que o boot ligou (não sai do processo). */
  stop(): Promise<void>;
  logger: Logger;
}

const DEFAULT_WATCH_SECONDS = 15;

/** `VAULT_WATCH_SECONDS`: de quanto em quanto tempo o vigia olha o cofre. Padrão: 15 (2 a 300). */
export function vaultWatchSeconds(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env.VAULT_WATCH_SECONDS?.trim();
  if (raw === undefined || raw === '') return DEFAULT_WATCH_SECONDS;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 2 || n > 300) {
    throw new Error('VAULT_WATCH_SECONDS deve ser um inteiro entre 2 e 300');
  }
  return n;
}

export async function runReloadable(options: {
  /** O nome do processo (`alfred-executor`…), para o pool do vigia. */
  name: string;
  reader: CredentialReader;
  graceMs: number;
  boot: (context: BootContext) => Promise<Running>;
  /** O ambiente do processo (os testes trocam). */
  env?: Readonly<Record<string, string | undefined>>;
}): Promise<{ stop: () => Promise<void> }> {
  const env = options.env ?? process.env;
  const shutdown = installShutdown({ graceMs: options.graceMs }); // antes de tudo: um sinal no boot não mata sem limpeza
  const onChange = vaultOnChange(env); // valida no boot: um valor inválido não pode estourar depois, no vigia
  const everySeconds = vaultWatchSeconds(env);
  const startedAt = new Date();
  let reloads = 0;

  let vault = await mergeVaultEnv({ reader: options.reader, env });
  let current: Running | null = await options.boot({ env: vault.env, vault, startedAt, reloads });
  shutdown.useLogger(current.logger);
  let logger = current.logger;
  let baseline = vault.fingerprint;
  let busy: Promise<void> | null = null;
  let stopping = false;
  let reloading = false;

  const databaseUrl = env.DATABASE_URL;
  const watchPool: Pool | null =
    vault.enabled && databaseUrl
      ? createPool(databaseUrl, { max: 1, applicationName: `${options.name}-vault` })
      : null;

  const reload = async (): Promise<void> => {
    reloading = true;
    logger.warn({ recarga: reloads + 1 }, 'o cofre mudou: recarregando sem reiniciar o processo');
    await current?.stop();
    current = null;
    vault = await mergeVaultEnv({ reader: options.reader, env });
    reloads += 1;
    baseline = vault.fingerprint;
    current = await options.boot({ env: vault.env, vault, startedAt, reloads });
    logger = current.logger;
    shutdown.useLogger(logger);
    reloading = false;
    logger.info(
      { recarga: reloads, cofre: vault.report },
      'recarregado: as credenciais novas valem (sem reiniciar)',
    );
  };

  const tick = (): void => {
    if (busy !== null || stopping || watchPool === null) return;
    busy = vaultFingerprint(watchPool, options.reader)
      .then(async (now) => {
        if (now === baseline || stopping) return;
        if (onChange === 'log') {
          baseline = now; // avisa uma vez por mudança
          logger.warn({}, 'o cofre mudou: reinicie o processo para carregar as credenciais novas');
          return;
        }
        if (onChange === 'exit') {
          stopping = true;
          logger.warn({}, 'o cofre mudou: encerrando para carregar as credenciais novas');
          process.kill(process.pid, 'SIGTERM');
          return;
        }
        await reload();
      })
      .catch((error: unknown) => {
        if (reloading) {
          // A recarga caiu no meio: sem o que rodar, o supervisor sobe o processo de novo (nunca fica meio ligado).
          // A mensagem de ConfigError nunca contém valores; das outras, só o tipo (podem trazer texto de biblioteca).
          process.stderr.write(
            `${options.name} não recarregou: ${error instanceof ConfigError ? error.message : error instanceof Error ? error.name : 'erro'}\n`,
          );
          process.exit(1);
        }
        logger.warn({ err: error }, 'o vigia do cofre falhou ao consultar');
      })
      .finally(() => {
        busy = null;
      });
  };
  const timer = watchPool === null ? null : setInterval(tick, everySeconds * 1000);
  timer?.unref();

  const stop = async (): Promise<void> => {
    stopping = true;
    if (timer !== null) clearInterval(timer);
    await busy;
    await current?.stop();
    current = null;
    await watchPool?.end();
  };
  shutdown.arm(stop);
  return { stop };
}
