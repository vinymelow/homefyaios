/**
 * Quem roda a CLI `dreamina-canvas` (ADR-050 pontos 1 e 2; INV-001, INV-007, INV-008). Mora ao lado dos escritores e leva o nome deles de
 * propósito: a regra de lint `writer*` só deixa o `alfred-executor` importá-lo. A sessão da conta do dono é a credencial: ela vive no volume
 * privado do executor (`DREAMINA_HOME`, que vira o `HOME` da CLI, e `DREAMINA_CANVAS_STATE_DIR`), nunca no banco, na API ou no navegador.
 *
 * O processo filho recebe um ambiente MÍNIMO, montado aqui: o `PATH`, o `HOME` privado, as pastas da CLI e o proxy de saída, e nada mais.
 * Nenhuma outra credencial do executor (Shopify, Meta, R2, WhatsApp) chega à CLI (INV-001, INV-008).
 *
 * Toda chamada leva `--format json --non-interactive` e devolve o envelope já conferido. Nenhum argumento vai para o log (um deles é o token
 * de crédito); o log leva só o comando e o código de erro.
 */
import { execFile } from 'node:child_process';
import type { z } from 'zod';
import { noopLogger, type Logger } from '../../../lib/logger';
import { CliEnvelope, type CliError } from './schemas';

export type DreaminaMode = 'real' | 'fake';

export interface DreaminaCliConfig {
  mode: DreaminaMode;
  /** O binário fixado (real) ou o script da CLI falsa (`.js`, ou `.ts` em desenvolvimento). */
  command: string;
  /** O `HOME` da CLI: o volume privado do executor, onde a sessão fica. */
  home: string;
  /** `DREAMINA_CANVAS_STATE_DIR`: os registros de recuperação da CLI (canvas atual, envios). */
  stateDir: string;
  /** O tempo máximo de uma chamada comum. */
  timeoutMs: number;
  /** Só a CLI falsa: os botões dela (aprovação automática do login, créditos iniciais...). */
  fakeEnv?: Readonly<Record<string, string>>;
}

/** As variáveis do ambiente do executor que a CLI pode ver: só o proxy de saída e os certificados (sem segredo). */
const PASS_THROUGH = [
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'TZ',
] as const;

/** O ambiente do processo filho. Exportado para o teste provar que nenhuma outra variável passa. */
export function cliEnvironment(
  config: DreaminaCliConfig,
  parent: Readonly<Record<string, string | undefined>> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {
    PATH: '/usr/local/bin:/usr/bin:/bin',
    HOME: config.home,
    XDG_CONFIG_HOME: `${config.home}/.config`,
    XDG_DATA_HOME: `${config.home}/.local/share`,
    XDG_CACHE_HOME: `${config.home}/.cache`,
    DREAMINA_CANVAS_STATE_DIR: config.stateDir,
    LANG: 'C.UTF-8',
  };
  for (const name of PASS_THROUGH) {
    const value = parent[name];
    if (value !== undefined && value !== '') env[name] = value;
  }
  if (config.mode === 'fake') Object.assign(env, config.fakeEnv ?? {});
  return env;
}

/** Uma falha da CLI que não é um envelope de erro: o binário não existe, passou do tempo, ou a saída não é o JSON do contrato. */
export class DreaminaCliFailure extends Error {
  readonly kind: 'spawn' | 'timeout' | 'bad_output';
  constructor(kind: 'spawn' | 'timeout' | 'bad_output', message: string) {
    super(message);
    this.name = 'DreaminaCliFailure';
    this.kind = kind;
  }
}

export type CliResult<T> =
  { ok: true; data: T; exitCode: number } | { ok: false; error: CliError; exitCode: number };

export interface RunOptions {
  timeoutMs?: number;
}

/** O que a CLI responde, por comando: os testes trocam o executor de processo por um roteiro. */
export type CliTransport = (
  args: readonly string[],
  options: { timeoutMs: number },
) => Promise<{ stdout: string; exitCode: number }>;

function processTransport(config: DreaminaCliConfig): CliTransport {
  const env = cliEnvironment(config);
  const script = /\.(c|m)?(j|t)s$/.test(config.command);
  const file = script ? process.execPath : config.command;
  const prefix = script
    ? [...(config.command.endsWith('.ts') ? ['--import', 'tsx'] : []), config.command]
    : [];
  return (args, { timeoutMs }) =>
    new Promise((resolve, reject) => {
      execFile(
        file,
        [...prefix, ...args],
        { env, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
        (error, stdout) => {
          if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
            reject(
              new DreaminaCliFailure('spawn', 'a CLI da Dreamina não está instalada no executor'),
            );
            return;
          }
          if (error && error.killed) {
            reject(new DreaminaCliFailure('timeout', 'a CLI da Dreamina passou do tempo'));
            return;
          }
          const exitCode = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
          resolve({ stdout: String(stdout), exitCode });
        },
      );
    });
}

export class DreaminaCli {
  readonly mode: DreaminaMode;
  readonly #config: DreaminaCliConfig;
  readonly #transport: CliTransport;
  readonly #log: Logger;

  constructor(
    config: DreaminaCliConfig,
    options: { transport?: CliTransport; logger?: Logger } = {},
  ) {
    this.mode = config.mode;
    this.#config = config;
    this.#transport = options.transport ?? processTransport(config);
    this.#log = options.logger ?? noopLogger;
  }

  get home(): string {
    return this.#config.home;
  }

  /**
   * Roda um comando e confere o envelope e o `data` contra o esquema. `ok: false` é o erro estruturado da CLI (decida por ele); lança
   * `DreaminaCliFailure` quando nem isso há.
   */
  async run<S extends z.ZodType>(
    args: readonly string[],
    schema: S,
    options: RunOptions = {},
  ): Promise<CliResult<z.infer<S>>> {
    const command = args
      .filter((a) => !a.startsWith('-'))
      .slice(0, 2)
      .join(' ');
    const { stdout, exitCode } = await this.#transport(
      ['--format', 'json', '--non-interactive', ...args],
      { timeoutMs: options.timeoutMs ?? this.#config.timeoutMs },
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout.trim());
    } catch {
      this.#log.warn({ comando: command, saida: exitCode }, 'a CLI da Dreamina não respondeu JSON');
      throw new DreaminaCliFailure('bad_output', 'a CLI da Dreamina respondeu fora do contrato');
    }
    const envelope = CliEnvelope.safeParse(parsed);
    if (!envelope.success) {
      throw new DreaminaCliFailure('bad_output', 'a CLI da Dreamina respondeu fora do contrato');
    }
    if (envelope.data.ok === false) {
      const error = envelope.data.error as CliError;
      this.#log.info(
        { comando: command, codigo: error.code, classe: error.class ?? null, saida: exitCode },
        'a CLI da Dreamina devolveu um erro',
      );
      return { ok: false, error, exitCode };
    }
    const data = schema.safeParse((envelope.data as { data: unknown }).data);
    if (!data.success) {
      this.#log.warn({ comando: command }, 'a CLI da Dreamina mudou a forma da resposta');
      throw new DreaminaCliFailure('bad_output', 'a CLI da Dreamina respondeu fora do contrato');
    }
    return { ok: true, data: data.data as z.infer<S>, exitCode };
  }
}
