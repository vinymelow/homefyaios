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

export interface WebAuthnSettings {
  rpId: string;
  rpName: string;
  /** Origem do Jarvis (`JARVIS_ORIGIN`): a única em que a cerimônia pode acontecer. */
  origin: string;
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
}

const COLUMNS =
  'id, credential_id, public_key, counter, transports, device_type, backed_up, label, created_at, last_used_at';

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
});

/** Identificador estável do único operador, enviado ao autenticador como `user.id`. */
const OPERATOR_HANDLE = new TextEncoder().encode('homefy-operator-1');
const CEREMONY_TIMEOUT_MS = 120_000;

export async function activePasskeys(db: Queryable): Promise<PasskeyRow[]> {
  const { rows } = await db.query<PasskeyDbRow>(
    `SELECT ${COLUMNS} FROM passkeys WHERE revoked_at IS NULL ORDER BY created_at`,
  );
  return rows.map(toPasskey);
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
): Promise<VerifiedAuthentication> {
  const failure = (cause?: unknown): UnauthorizedError =>
    new UnauthorizedError(failureCode, 'Não foi possível confirmar a passkey.', { cause });
  try {
    const passkey = await findActivePasskey(db, Buffer.from(response.id, 'base64url'));
    if (!passkey) throw failure();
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
