/**
 * A sessão da Dreamina no executor (M11, T-1111; ADR-050 pontos 2 e 3): entrar por código de dispositivo, esperar o dono autorizar, ler a
 * conta, sair. Só o `alfred-executor` importa isto (regra `writer*`, INV-001): a sessão é a credencial que GASTA os créditos do dono.
 *
 * O código de dispositivo (`deviceCode`) é o segredo de quem espera a autorização: ele fica só na memória, entre `login` e `wait`, e nunca vai
 * para log, banco ou evento (INV-008). Para a tela vai só o que o dono digita no site: o link oficial e o código curto.
 */
import { isDreaminaVerificationUri, type DreaminaAccount } from '@homefy/contracts/dreamina';
import {
  AuthAccountData,
  AuthLoginData,
  AuthLogoutData,
  AuthStatusData,
  VersionData,
  type AuthAccountData as AuthAccountDataT,
  type CliError,
} from './schemas';
import type { DreaminaCli } from './writer-cli';

export interface DeviceChallenge {
  /** SEGREDO: só na memória do executor. */
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresAt: Date | null;
}

export type LoginStart =
  | { kind: 'challenge'; challenge: DeviceChallenge }
  | { kind: 'already' }
  | { kind: 'failed'; error: CliError | null };

export type WaitOutcome = { ok: true } | { ok: false; reason: 'expired' | 'denied' | 'error' };

/** "1.234" ou "1234" → 1234; qualquer outra coisa → `null` (a CLI escreve os créditos como texto). */
export function parseCredits(text: string | undefined): number | null {
  if (text === undefined) return null;
  const digits = text.trim().replace(/[.,\s](?=\d{3}(\D|$))/g, '');
  return /^\d{1,12}$/.test(digits) ? Number(digits) : null;
}

const isoOrNull = (text: string | undefined): string | null => {
  if (text === undefined) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/** A conta como a tela a mostra: nome, créditos disponíveis e o vencimento mais próximo dos lotes que ainda têm crédito. */
export function accountView(data: AuthAccountDataT, now: Date): DreaminaAccount {
  const credits = parseCredits(data.credits?.available ?? data.availableCredits);
  const expiries = (data.credits?.details ?? [])
    .filter((d) => (parseCredits(d.available) ?? 0) > 0)
    .map((d) => isoOrNull(d.expiresAt))
    .filter((d): d is string => d !== null)
    .sort();
  // Sem caracteres de controle (dado de fora, INV-004).
  const name = [...(data.displayName ?? '')]
    .filter((c) => c >= ' ' && c !== '\u007f')
    .join('')
    .trim()
    .slice(0, 120);
  return {
    name: name === '' ? null : name,
    credits,
    creditsExpireAt: expiries[0] ?? null,
    checkedAt: now.toISOString(),
  };
}

export class DreaminaSession {
  readonly #cli: DreaminaCli;

  constructor(cli: DreaminaCli) {
    this.#cli = cli;
  }

  /** A versão da CLI instalada (o boot recusa outra que não a fixada, INV-007). */
  async version(): Promise<string | null> {
    const result = await this.#cli.run(['version'], VersionData);
    return result.ok ? result.data.version : null;
  }

  async loggedIn(): Promise<boolean> {
    const result = await this.#cli.run(['auth', 'status'], AuthStatusData);
    return result.ok && result.data.loggedIn;
  }

  /** Pede o código de dispositivo. `force`: descarta a sessão atual antes (trocar de conta). */
  async login(force: boolean): Promise<LoginStart> {
    const result = await this.#cli.run(
      ['auth', 'login', ...(force ? ['--force'] : [])],
      AuthLoginData,
    );
    if (!result.ok) return { kind: 'failed', error: result.error };
    const { challenge, state } = result.data;
    if (challenge === undefined) {
      return state?.loggedIn === true ? { kind: 'already' } : { kind: 'failed', error: null };
    }
    const uri = challenge.verificationUriComplete ?? challenge.verificationUri;
    const userCode = challenge.userCode.trim().toUpperCase();
    // O link e o código vão para a tela: só se forem mesmo da Dreamina e no formato esperado (INV-004).
    if (!isDreaminaVerificationUri(uri) || !/^[A-Z0-9-]{4,16}$/.test(userCode)) {
      return { kind: 'failed', error: null };
    }
    const expires = challenge.expiresAt === undefined ? null : new Date(challenge.expiresAt);
    return {
      kind: 'challenge',
      challenge: {
        deviceCode: challenge.deviceCode,
        userCode,
        verificationUri: uri,
        expiresAt: expires !== null && !Number.isNaN(expires.getTime()) ? expires : null,
      },
    };
  }

  /** Espera o dono autorizar no site, até `timeoutSeconds`. */
  async wait(challenge: DeviceChallenge, timeoutSeconds: number): Promise<WaitOutcome> {
    const result = await this.#cli.run(
      [
        'auth',
        'wait',
        '--device-code',
        challenge.deviceCode,
        '--timeout',
        `${Math.max(1, Math.floor(timeoutSeconds))}s`,
      ],
      AuthLoginData,
      { timeoutMs: (timeoutSeconds + 30) * 1000 },
    );
    if (result.ok)
      return result.data.state?.loggedIn === true ? { ok: true } : { ok: false, reason: 'error' };
    const code = `${result.error.code} ${result.error.reason ?? ''}`.toLowerCase();
    if (code.includes('expired') || result.exitCode === 20) return { ok: false, reason: 'expired' };
    if (code.includes('denied') || code.includes('rejected'))
      return { ok: false, reason: 'denied' };
    return { ok: false, reason: 'error' };
  }

  /** A conta (só leitura). `null` quando a sessão não vale. */
  async account(
    now: Date,
  ): Promise<{ ok: true; account: DreaminaAccount } | { ok: false; error: CliError }> {
    const result = await this.#cli.run(['auth', 'account'], AuthAccountData);
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, account: accountView(result.data, now) };
  }

  async logout(): Promise<boolean> {
    const result = await this.#cli.run(['auth', 'logout'], AuthLogoutData);
    return result.ok && result.data.loggedOut;
  }
}
