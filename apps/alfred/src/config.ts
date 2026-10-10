/**
 * Configuração do processo alfred-api, lida do ambiente UMA vez no boot e validada INTEIRA: se algo estiver
 * errado, o processo não sobe e a mensagem lista todos os problemas de uma vez.
 *
 * Regras que protegem o dinheiro (IMPLEMENTATION.md §4.3, §15.2, §17.1):
 *  - INV-013: `CONNECTORS_MODE` padrão é `fake`. `real` só em staging e produção; produção EXIGE `real` e todas as
 *    variáveis explícitas (nada de padrão de desenvolvimento em produção).
 *  - INV-017: `ALLOW_TEST_INJECTION=1` jamais vale em produção; o boot recusa a combinação.
 *  - O ambiente é declarado em `ALFRED_ENV`. `NODE_ENV=production` sem `ALFRED_ENV` é erro: é impossível "cair" em
 *    desenvolvimento por esquecimento, e staging usa imagens de produção (`NODE_ENV=production`).
 * Mensagens de erro nunca repetem o valor recebido (podem ser segredos).
 */
import {
  assertTimeZone,
  DEFAULT_OPERATOR_TZ,
  DEFAULT_STORE_TZ,
  ValidationError,
} from '@homefy/core';
import { ROLE_NAMES, type RoleName } from '@homefy/db';
import type { LogLevel } from './lib/log';
import { findWriteCredentials } from './security/write-credentials';

export const ALFRED_ENVS = ['local', 'staging', 'production'] as const;
export type AlfredEnv = (typeof ALFRED_ENVS)[number];

export const CONNECTORS_MODES = ['fake', 'record', 'real'] as const;
export type ConnectorsMode = (typeof CONNECTORS_MODES)[number];

const NODE_ENVS = ['development', 'test', 'production'] as const;
type NodeEnv = (typeof NODE_ENVS)[number];

const LOG_LEVELS: readonly LogLevel[] = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
];

/** Segredo de sessão de desenvolvimento: só vale em `ALFRED_ENV=local`. Nunca em staging ou produção. */
export const LOCAL_SESSION_SECRET = 'local-development-only-session-secret-do-not-use-elsewhere';

export interface ApiConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  host: string;
  port: number;
  /** Conexão do papel `api_rw`. Contém senha: nunca registrar. */
  databaseUrl: string;
  /** `ALFRED_PUBLIC_URL`, sem barra final. */
  publicUrl: string;
  /** Única origem aceita pelo CSRF e pelo WebAuthn (`https://hq.<tailnet>.ts.net`). */
  jarvisOrigin: string;
  webauthn: { rpId: string; rpName: string };
  sessionSecret: string;
  timeZones: { store: string; operator: string };
  connectorsMode: ConnectorsMode;
  allowTestInjection: boolean;
  logLevel: LogLevel;
}

export class ConfigError extends ValidationError {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(
      'config.invalid',
      `Configuração inválida:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
      {
        details: { problems: [...problems] },
      },
    );
    this.problems = problems;
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** Leitura tipada do ambiente, acumulando os problemas em vez de parar no primeiro. */
function createReader(env: Env, problems: string[]) {
  const get = (name: string): string | undefined => {
    const value = env[name]?.trim();
    return value ? value : undefined;
  };
  const oneOf = <T extends string>(name: string, allowed: readonly T[]): T | undefined => {
    const value = get(name);
    if (value === undefined) return undefined;
    if ((allowed as readonly string[]).includes(value)) return value as T;
    problems.push(`${name} deve ser um de: ${allowed.join(', ')}`);
    return undefined;
  };
  return { get, oneOf };
}

/** Ambiente declarado (`ALFRED_ENV`/`NODE_ENV`) e a regra do INV-001, iguais em todos os processos. */
function readEnvironment(env: Env, processName: string, problems: string[]) {
  const { get, oneOf } = createReader(env, problems);
  const writeCredentials = findWriteCredentials(env);
  if (writeCredentials.length > 0) {
    problems.push(
      `credencial de escrita no ambiente do ${processName} (INV-001): ${writeCredentials.join(', ')}. ` +
        'Só o alfred-executor recebe variáveis terminadas em _WRITE',
    );
  }
  const nodeEnv = oneOf('NODE_ENV', NODE_ENVS) ?? 'development';
  const declaredEnv = oneOf('ALFRED_ENV', ALFRED_ENVS);
  // Um valor inválido encerra aqui: o resto da validação depende do ambiente e só geraria ruído.
  if (declaredEnv === undefined && get('ALFRED_ENV') !== undefined) throw new ConfigError(problems);
  if (declaredEnv === undefined && nodeEnv === 'production') {
    problems.push(
      'ALFRED_ENV é obrigatória quando NODE_ENV=production (local, staging ou production)',
    );
  }
  const alfredEnv: AlfredEnv = declaredEnv ?? 'local';
  const logLevel = oneOf('LOG_LEVEL', LOG_LEVELS) ?? (nodeEnv === 'test' ? 'silent' : 'info');
  return { get, oneOf, nodeEnv, env: alfredEnv, isLocal: alfredEnv === 'local', logLevel };
}

const databaseUrlOf = (env: Env, problems: string[]): string | undefined => {
  const value = env.DATABASE_URL?.trim();
  if (!value) {
    problems.push('DATABASE_URL é obrigatória');
    return undefined;
  }
  try {
    const protocol = new URL(value).protocol;
    if (protocol !== 'postgres:' && protocol !== 'postgresql:') throw new Error();
  } catch {
    problems.push('DATABASE_URL deve ser uma URL postgres://… válida');
    return undefined;
  }
  return value;
};

const HOSTNAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

export function loadApiConfig(env: Env = process.env): ApiConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'alfred-api', problems);
  const { get, oneOf, nodeEnv, isLocal, logLevel } = base;
  const env_ = base.env;
  const isProduction = env_ === 'production';

  const required = (name: string, localDefault: string | undefined): string | undefined => {
    const value = get(name) ?? (isLocal ? localDefault : undefined);
    if (value === undefined) problems.push(`${name} é obrigatória em ALFRED_ENV=${env_}`);
    return value;
  };

  // --- Rede --------------------------------------------------------------------------------------
  const port = ((): number => {
    const raw = get('PORT');
    if (raw === undefined) return 3001;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      problems.push('PORT deve ser um inteiro entre 1 e 65535');
      return 3001;
    }
    return n;
  })();
  const host = get('HOST') ?? (isLocal ? '127.0.0.1' : '0.0.0.0');

  const parseOrigin = (
    name: string,
    value: string | undefined,
    allowPath: boolean,
  ): string | undefined => {
    if (value === undefined) return undefined;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      problems.push(`${name} não é uma URL válida`);
      return undefined;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      problems.push(`${name} deve começar com http:// ou https://`);
      return undefined;
    }
    if (!isLocal && url.protocol !== 'https:') {
      problems.push(`${name} deve usar https:// em ALFRED_ENV=${env_}`);
      return undefined;
    }
    if (url.username || url.password) {
      problems.push(`${name} não pode conter usuário nem senha`);
      return undefined;
    }
    if (!allowPath && (url.pathname !== '/' || url.search || url.hash)) {
      problems.push(`${name} deve ser só a origem (esquema, host e porta), sem caminho`);
      return undefined;
    }
    return allowPath ? value.replace(/\/+$/, '') : url.origin;
  };

  const jarvisOrigin = parseOrigin(
    'JARVIS_ORIGIN',
    required('JARVIS_ORIGIN', 'http://localhost:3000'),
    false,
  );
  const publicUrl = parseOrigin(
    'ALFRED_PUBLIC_URL',
    required('ALFRED_PUBLIC_URL', 'http://localhost:3001'),
    true,
  );

  // --- Banco -------------------------------------------------------------------------------------
  const databaseUrl = databaseUrlOf(env, problems);

  // --- WebAuthn e sessão -------------------------------------------------------------------------
  const rpId = ((): string | undefined => {
    const value = required('WEBAUTHN_RP_ID', 'localhost');
    if (value === undefined) return undefined;
    if (!HOSTNAME.test(value) || IPV4.test(value)) {
      problems.push(
        'WEBAUTHN_RP_ID deve ser um domínio em minúsculas, sem esquema, porta nem caminho',
      );
      return undefined;
    }
    if (jarvisOrigin !== undefined) {
      const originHost = new URL(jarvisOrigin).hostname;
      if (originHost !== value && !originHost.endsWith(`.${value}`)) {
        problems.push(
          'WEBAUTHN_RP_ID precisa ser o domínio de JARVIS_ORIGIN (ou um domínio-pai dele)',
        );
        return undefined;
      }
    }
    return value;
  })();

  const sessionSecret = ((): string | undefined => {
    const value = required('SESSION_SECRET', LOCAL_SESSION_SECRET);
    if (value === undefined) return undefined;
    if (value.length < 32) {
      problems.push('SESSION_SECRET deve ter ao menos 32 caracteres');
      return undefined;
    }
    if (!isLocal && value === LOCAL_SESSION_SECRET) {
      problems.push(`SESSION_SECRET de desenvolvimento não vale em ALFRED_ENV=${env_}`);
      return undefined;
    }
    return value;
  })();

  // --- Fusos -------------------------------------------------------------------------------------
  const zone = (name: string, fallback: string): string => {
    const value = get(name) ?? fallback;
    try {
      return assertTimeZone(value);
    } catch {
      problems.push(`${name} deve ser um fuso IANA válido (ex.: ${fallback})`);
      return fallback;
    }
  };
  const timeZones = {
    store: zone('TZ_STORE', DEFAULT_STORE_TZ),
    operator: zone('TZ_OPERATOR', DEFAULT_OPERATOR_TZ),
  };

  // --- Conectores e injeção de teste (INV-013, INV-017) -------------------------------------------
  const connectorsMode = oneOf('CONNECTORS_MODE', CONNECTORS_MODES) ?? 'fake';
  if (connectorsMode === 'real' && (isLocal || nodeEnv === 'test')) {
    problems.push('CONNECTORS_MODE=real não é permitido em ambiente local nem em testes (INV-013)');
  }
  if (isProduction && connectorsMode !== 'real') {
    problems.push('ALFRED_ENV=production exige CONNECTORS_MODE=real explícito (INV-013)');
  }

  const allowTestInjection = ((): boolean => {
    const raw = get('ALLOW_TEST_INJECTION');
    if (raw === undefined || raw === '0') return false;
    if (raw !== '1') {
      problems.push('ALLOW_TEST_INJECTION deve ser 1 ou 0');
      return false;
    }
    if (isProduction) {
      problems.push('ALLOW_TEST_INJECTION=1 é proibido em ALFRED_ENV=production (INV-017)');
      return false;
    }
    return true;
  })();

  if (problems.length > 0) throw new ConfigError(problems);

  return Object.freeze({
    env: env_,
    nodeEnv,
    host,
    port,
    databaseUrl: databaseUrl as string,
    publicUrl: publicUrl as string,
    jarvisOrigin: jarvisOrigin as string,
    webauthn: Object.freeze({
      rpId: rpId as string,
      rpName: get('WEBAUTHN_RP_NAME') ?? 'Homefy HQ',
    }),
    sessionSecret: sessionSecret as string,
    timeZones: Object.freeze(timeZones),
    connectorsMode,
    allowTestInjection,
    logLevel,
  });
}

export interface SchedulerConfig {
  env: AlfredEnv;
  nodeEnv: NodeEnv;
  /** Conexão do papel `scheduler_rw`. Contém senha: nunca registrar. */
  databaseUrl: string;
  timeZones: { store: string; operator: string };
  /** Sinal de vida externo (healthchecks.io) (§17.4). Opcional fora de produção. */
  healthchecksPingUrl: string | null;
  /** De quanto em quanto tempo o sinal de vida sai. Padrão: 300 s (§17.4). */
  heartbeatIntervalSeconds: number;
  logLevel: LogLevel;
}

/** Configuração do `alfred-scheduler`: despachante do Ledger, supervisão da fila e (depois) agendamentos. */
export function loadSchedulerConfig(env: Env = process.env): SchedulerConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'alfred-scheduler', problems);
  const databaseUrl = databaseUrlOf(env, problems);

  const zone = (name: string, fallback: string): string => {
    const value = base.get(name) ?? fallback;
    try {
      return assertTimeZone(value);
    } catch {
      problems.push(`${name} deve ser um fuso IANA válido (ex.: ${fallback})`);
      return fallback;
    }
  };
  const timeZones = {
    store: zone('TZ_STORE', DEFAULT_STORE_TZ),
    operator: zone('TZ_OPERATOR', DEFAULT_OPERATOR_TZ),
  };

  const ping = base.get('HEALTHCHECKS_PING_URL');
  if (ping !== undefined) {
    try {
      if (new URL(ping).protocol !== 'https:') throw new Error();
    } catch {
      problems.push('HEALTHCHECKS_PING_URL deve ser uma URL https://… válida');
    }
  } else if (base.env === 'production') {
    problems.push(
      'HEALTHCHECKS_PING_URL é obrigatória em ALFRED_ENV=production (sinal de vida externo, §17.4)',
    );
  }

  const heartbeatIntervalSeconds = ((): number => {
    const raw = base.get('HEARTBEAT_INTERVAL_SECONDS');
    if (raw === undefined) return DEFAULT_HEARTBEAT_SECONDS;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 10 || n > 3600) {
      problems.push('HEARTBEAT_INTERVAL_SECONDS deve ser um inteiro entre 10 e 3600');
      return DEFAULT_HEARTBEAT_SECONDS;
    }
    return n;
  })();

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    env: base.env,
    nodeEnv: base.nodeEnv,
    databaseUrl: databaseUrl as string,
    timeZones: Object.freeze(timeZones),
    healthchecksPingUrl: ping ?? null,
    heartbeatIntervalSeconds,
    logLevel: base.logLevel,
  });
}

export interface MigrateConfig {
  nodeEnv: NodeEnv;
  env: AlfredEnv;
  /** Conexão do ADMINISTRADOR do banco (dono do esquema). Contém senha: nunca registrar. */
  databaseUrl: string;
  /** Senha que cada papel de aplicação passa a ter. Vem do cofre de segredos: nunca registrar. */
  rolePasswords: Readonly<Record<RoleName, string>>;
}

/** Nome da variável com a senha de um papel: `api_rw` → `DB_PASSWORD_API_RW`. */
export const rolePasswordVariable = (role: RoleName): string => `DB_PASSWORD_${role.toUpperCase()}`;

const MIN_ROLE_PASSWORD = 12;
const DEFAULT_HEARTBEAT_SECONDS = 300;

/**
 * Configuração do `alfred migrate`, o contêiner avulso que roda ANTES de subir os processos (§17.2): sobe as
 * migrações como administrador e define a senha de cada papel de aplicação. É o único lugar com a credencial de
 * administrador; os processos de aplicação só recebem a do próprio papel.
 */
export function loadMigrateConfig(env: Env = process.env): MigrateConfig {
  const problems: string[] = [];
  const base = readEnvironment(env, 'alfred-migrate', problems);

  const raw = base.get('MIGRATE_DATABASE_URL');
  let databaseUrl: string | undefined;
  if (raw === undefined) {
    problems.push('MIGRATE_DATABASE_URL é obrigatória (conexão do administrador do banco)');
  } else {
    try {
      const protocol = new URL(raw).protocol;
      if (protocol !== 'postgres:' && protocol !== 'postgresql:') throw new Error();
      databaseUrl = raw;
    } catch {
      problems.push('MIGRATE_DATABASE_URL deve ser uma URL postgres://… válida');
    }
  }

  const rolePasswords = {} as Record<RoleName, string>;
  for (const role of ROLE_NAMES) {
    const name = rolePasswordVariable(role);
    const value = base.get(name);
    if (value === undefined) problems.push(`${name} é obrigatória (senha do papel ${role})`);
    else if (value.length < MIN_ROLE_PASSWORD) {
      problems.push(`${name} deve ter ao menos ${MIN_ROLE_PASSWORD} caracteres`);
    } else rolePasswords[role] = value;
  }

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze({
    nodeEnv: base.nodeEnv,
    env: base.env,
    databaseUrl: databaseUrl as string,
    rolePasswords: Object.freeze(rolePasswords),
  });
}

/** Resumo para o log de partida: sem segredos, sem a URL do banco. */
export function describeConfig(config: ApiConfig): Record<string, unknown> {
  return {
    env: config.env,
    nodeEnv: config.nodeEnv,
    listen: `${config.host}:${config.port}`,
    publicUrl: config.publicUrl,
    jarvisOrigin: config.jarvisOrigin,
    rpId: config.webauthn.rpId,
    timeZones: config.timeZones,
    connectorsMode: config.connectorsMode,
    allowTestInjection: config.allowTestInjection,
    logLevel: config.logLevel,
  };
}
