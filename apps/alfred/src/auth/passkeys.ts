/**
 * Passkeys (WebAuthn) do operador, com o SimpleWebAuthn (ADR-016). Este módulo é a ÚNICA ponte entre a biblioteca
 * e o nosso banco: tudo que entra nele já passou pelo zod (forma) e sai daqui como erro tipado, sem detalhe do
 * motivo (um atacante não aprende por que falhou).
 *
 * Decisões:
 *  - `userVerification: 'required'` em tudo: a passkey só vale com biometria ou PIN do aparelho;
 *  - credenciais descobríveis (`residentKey: 'required'`): o login não precisa de nome de usuário;
 *  - sem atestado (`attestationType: 'none'`): não pedimos identidade do fabricante, só a chave pública;
 *  - o contador do autenticador só pode subir (a biblioteca recusa regressão, sinal de credencial clonada).
 */
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@homefy/contracts';
import { UnauthorizedError } from '@homefy/core';
import type { Queryable } from '@homefy/db';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';

/** Uma cerimônia: o par (origem, RP ID) escolhido para ela e o nome do site. Ver `WebAuthnDirectory.settingsFor`. */
export interface WebAuthnSettings {
  rpId: string;
  rpName: string;
  /** A origem do Jarvis em que a cerimônia acontece: uma da lista fechada. */
  origin: string;
}

/**
 * A lista FECHADA de pares (origem, RP ID) em que a cerimônia pode acontecer (ADR-056 ponto 6): a primária (a Tailscale) e, se existir, o
 * domínio. Uma passkey nasce presa a um RP ID e só vale nele. A origem de cada cerimônia vem do cabeçalho `Origin` (ou do host, nas leituras)
 * conferido contra esta lista, nunca de texto livre.
 */
export class WebAuthnDirectory {
  readonly rpName: string;
  readonly origins: readonly { origin: string; rpId: string; kind: 'primary' | 'public' }[];

  constructor(config: {
    rpName: string;
    origins: readonly { origin: string; rpId: string; kind: 'primary' | 'public' }[];
  }) {
    if (config.origins.length === 0) throw new Error('a lista de origens do WebAuthn está vazia');
    this.rpName = config.rpName;
    this.origins = config.origins;
  }

  get primary(): WebAuthnSettings {
    const first = this.origins[0] as (typeof this.origins)[number];
    return { rpId: first.rpId, rpName: this.rpName, origin: first.origin };
  }

  /** O par para uma origem EXATA da lista (`Origin`); `null` se não está nela. */
  settingsForOrigin(origin: string | undefined | null): WebAuthnSettings | null {
    if (!origin) return null;
    const found = this.origins.find((o) => o.origin === origin);
    return found ? { rpId: found.rpId, rpName: this.rpName, origin: found.origin } : null;
  }

  /**
   * O par cujo NOME de host é o dado (com ou sem porta: o Caddy repassa o host sem ela); usado nas leituras, que não levam `Origin`. Os hosts da
   * lista são todos diferentes (a configuração recusa o contrário), então o nome basta.
   */
  settingsForHost(host: string | undefined | null): WebAuthnSettings | null {
    if (!host) return null;
    const wanted = host.trim().toLowerCase().replace(/:\d+$/, '');
    const found = this.origins.find((o) => new URL(o.origin).hostname === wanted);
    return found ? { rpId: found.rpId, rpName: this.rpName, origin: found.origin } : null;
  }

  /** Cerimônia que muda estado: o `Origin` validado; senão o host; senão a primária. */
  resolve(input: { origin?: string | undefined; host?: string | undefined }): WebAuthnSettings {
    return this.settingsForOrigin(input.origin) ?? this.settingsForHost(input.host) ?? this.primary;
  }

  /** O RP ID da origem primária: o das credenciais de antes da migração 0040 (`rp_id` nulo). */
  get primaryRpId(): string {
    return (this.origins[0] as (typeof this.origins)[number]).rpId;
  }
}

export interface PasskeyRow {
  id: string;
  credentialId: Buffer;
  publicKey: Buffer;
  counter: number;
  transports: string[];
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
  label: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
  /** O RP ID em que nasceu; `null` = de antes da migração 0040 (vale na origem primária). */
  rpId: string | null;
}

interface PasskeyDbRow {
  id: string;
  credential_id: Buffer;
  public_key: Buffer;
  counter: number;
  transports: string[];
  device_type: 'singleDevice' | 'multiDevice';
  backed_up: boolean;
  label: string | null;
  created_at: Date;
  last_used_at: Date | null;
  rp_id: string | null;
}

const COLUMNS =
  'id, credential_id, public_key, counter, transports, device_type, backed_up, label, created_at, last_used_at, rp_id';

const toPasskey = (r: PasskeyDbRow): PasskeyRow => ({
  id: r.id,
  credentialId: r.credential_id,
  publicKey: r.public_key,
  counter: r.counter,
  transports: r.transports,
  deviceType: r.device_type,
  backedUp: r.backed_up,
  label: r.label,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
  rpId: r.rp_id,
});

/** Identificador estável do único operador, enviado ao autenticador como `user.id`. */
const OPERATOR_HANDLE = new TextEncoder().encode('homefy-operator-1');
const CEREMONY_TIMEOUT_MS = 120_000;

/** Onde a passkey vale: o RP ID da cerimônia e o da origem primária (as credenciais de antes da 0040, sem `rp_id`, são dela). */
export interface PasskeyScope {
  rpId: string;
  primaryRpId: string;
}

/** A passkey vale neste RP ID? (`rp_id` nulo = a primária.) */
export const passkeyBelongsTo = (passkey: PasskeyRow, scope: PasskeyScope): boolean =>
  (passkey.rpId ?? scope.primaryRpId) === scope.rpId;

/**
 * As passkeys ativas. Com `scope`, só as que valem naquele RP ID (cada origem tem as suas); sem ele, todas (a lista de aparelhos dos Ajustes e a
 * regra de nunca revogar a última).
 */
export async function activePasskeys(db: Queryable, scope?: PasskeyScope): Promise<PasskeyRow[]> {
  const { rows } = await db.query<PasskeyDbRow>(
    `SELECT ${COLUMNS} FROM passkeys WHERE revoked_at IS NULL ORDER BY created_at`,
  );
  const all = rows.map(toPasskey);
  return scope === undefined ? all : all.filter((p) => passkeyBelongsTo(p, scope));
}

export async function findActivePasskey(
  db: Queryable,
  credentialId: Buffer,
): Promise<PasskeyRow | null> {
  const { rows } = await db.query<PasskeyDbRow>(
    `SELECT ${COLUMNS} FROM passkeys WHERE credential_id = $1 AND revoked_at IS NULL`,
    [credentialId],
  );
  return rows[0] ? toPasskey(rows[0]) : null;
}

const asDescriptor = (p: PasskeyRow): { id: string; transports?: string[] } => ({
  id: p.credentialId.toString('base64url'),
  ...(p.transports.length > 0 ? { transports: p.transports } : {}),
});

// --- Registro -----------------------------------------------------------------------------------
export function registrationOptions(
  settings: WebAuthnSettings,
  displayName: string,
  existing: readonly PasskeyRow[],
) {
  return generateRegistrationOptions({
    rpName: settings.rpName,
    rpID: settings.rpId,
    userName: 'operador',
    userDisplayName: displayName,
    userID: OPERATOR_HANDLE,
    attestationType: 'none',
    timeout: CEREMONY_TIMEOUT_MS,
    excludeCredentials: existing.map(asDescriptor), // o mesmo aparelho não registra duas vezes
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
}

export interface VerifiedRegistration {
  credentialId: Buffer;
  publicKey: Buffer;
  counter: number;
  transports: string[];
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
}

export async function verifyRegistration(
  settings: WebAuthnSettings,
  response: RegistrationResponseJSON,
  expectedChallenge: string,
): Promise<VerifiedRegistration> {
  try {
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge,
      expectedOrigin: settings.origin,
      expectedRPID: settings.rpId,
      requireUserPresence: true,
      requireUserVerification: true,
    });
    if (!result.verified) throw new Error('não verificado');
    const { credential, credentialDeviceType, credentialBackedUp } = result.registrationInfo;
    return {
      credentialId: Buffer.from(credential.id, 'base64url'),
      publicKey: Buffer.from(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ?? response.response.transports ?? [],
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
    };
  } catch (cause) {
    throw new UnauthorizedError(
      'auth.registration_failed',
      'Não foi possível registrar a passkey.',
      { cause },
    );
  }
}

// --- Autenticação -------------------------------------------------------------------------------
/** Login (sem lista: o navegador oferece as passkeys do site) ou confirmação forte (restrita às do operador). */
export function authenticationOptions(
  settings: WebAuthnSettings,
  restrictTo?: readonly PasskeyRow[],
) {
  return generateAuthenticationOptions({
    rpID: settings.rpId,
    userVerification: 'required',
    timeout: CEREMONY_TIMEOUT_MS,
    ...(restrictTo ? { allowCredentials: restrictTo.map(asDescriptor) } : {}),
  });
}

export interface VerifiedAuthentication {
  passkey: PasskeyRow;
  newCounter: number;
  backedUp: boolean;
}

/**
 * Confere a asserção. Qualquer falha (credencial desconhecida, revogada, assinatura inválida, origem errada,
 * contador que voltou) vira o MESMO erro: quem tenta não descobre qual foi.
 */
export async function verifyAuthentication(
  db: Queryable,
  settings: WebAuthnSettings,
  response: AuthenticationResponseJSON,
  expectedChallenge: string,
  failureCode: 'auth.login_failed' | 'auth.reauth_failed',
  primaryRpId: string = settings.rpId,
): Promise<VerifiedAuthentication> {
  const failure = (cause?: unknown): UnauthorizedError =>
    new UnauthorizedError(failureCode, 'Não foi possível confirmar a passkey.', { cause });
  try {
    const passkey = await findActivePasskey(db, Buffer.from(response.id, 'base64url'));
    if (!passkey) throw failure();
    // Uma passkey de outra origem (outro RP ID) não vale aqui, mesmo que a assinatura fosse válida (ADR-056 ponto 6).
    if (!passkeyBelongsTo(passkey, { rpId: settings.rpId, primaryRpId })) throw failure();
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: settings.origin,
      expectedRPID: settings.rpId,
      requireUserVerification: true,
      credential: {
        id: passkey.credentialId.toString('base64url'),
        publicKey: new Uint8Array(passkey.publicKey),
        counter: passkey.counter,
        ...(passkey.transports.length > 0 ? { transports: passkey.transports } : {}),
      },
    });
    if (!result.verified) throw failure();
    return {
      passkey,
      newCounter: result.authenticationInfo.newCounter,
      backedUp: result.authenticationInfo.credentialBackedUp,
    };
  } catch (cause) {
    throw cause instanceof UnauthorizedError ? cause : failure(cause);
  }
}

/**
 * Torna explícito o RP ID das credenciais de antes da migração 0040 (`rp_id` nulo = a origem primária): as que existem hoje nasceram na Tailscale.
 * Idempotente e só preenche o que está vazio. Quem lê continua tratando o nulo como a primária (a volta automática do updater roda a versão
 * anterior sobre o banco migrado, e ela insere sem `rp_id`). Devolve quantas linhas preencheu.
 */
export async function backfillPasskeyRpId(db: Queryable, primaryRpId: string): Promise<number> {
  const { rowCount } = await db.query('UPDATE passkeys SET rp_id = $1 WHERE rp_id IS NULL', [
    primaryRpId,
  ]);
  return rowCount ?? 0;
}

export async function recordPasskeyUse(
  db: Queryable,
  passkey: PasskeyRow,
  newCounter: number,
  backedUp: boolean,
): Promise<void> {
  await db.query(
    'UPDATE passkeys SET counter = $2, backed_up = $3, last_used_at = now() WHERE id = $1',
    [passkey.id, newCounter, backedUp],
  );
}
