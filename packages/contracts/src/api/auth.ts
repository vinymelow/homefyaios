/**
 * DTOs da autenticação (`/auth/*`, IMPLEMENTATION.md §11.4). O Jarvis e a Alfred importam os mesmos tipos, então
 * uma mudança de contrato quebra a compilação dos dois lados (§11.1).
 *
 * As respostas do WebAuthn chegam do navegador como JSON (formato do SimpleWebAuthn). Aqui validamos só a FORMA,
 * com tetos de tamanho; quem confere a criptografia (desafio, origem, assinatura, contador) é o servidor.
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from '../primitives';

/** base64url sem preenchimento; um anexo de WebAuthn tem poucos KB, então há um teto. */
const Base64Url = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/, 'base64url inválido')
  .min(1)
  .max(16_384);

export const AuthenticatorTransport = z.enum([
  'ble',
  'cable',
  'hybrid',
  'internal',
  'nfc',
  'smart-card',
  'usb',
]);

const Attachment = z.enum(['cross-platform', 'platform']);
const ClientExtensionResults = z.record(z.string(), z.unknown());

/** Resposta de `navigator.credentials.create()` serializada. */
export const RegistrationResponseJSON = z.object({
  id: Base64Url,
  rawId: Base64Url,
  response: z.object({
    clientDataJSON: Base64Url,
    attestationObject: Base64Url,
    authenticatorData: Base64Url.optional(),
    transports: z.array(AuthenticatorTransport).optional(),
    publicKeyAlgorithm: z.number().int().optional(),
    publicKey: Base64Url.optional(),
  }),
  authenticatorAttachment: Attachment.optional(),
  clientExtensionResults: ClientExtensionResults,
  type: z.literal('public-key'),
});
export type RegistrationResponseJSON = z.infer<typeof RegistrationResponseJSON>;

/** Resposta de `navigator.credentials.get()` serializada. */
export const AuthenticationResponseJSON = z.object({
  id: Base64Url,
  rawId: Base64Url,
  response: z.object({
    clientDataJSON: Base64Url,
    authenticatorData: Base64Url,
    signature: Base64Url,
    userHandle: z.union([Base64Url, z.literal('')]).optional(),
  }),
  authenticatorAttachment: Attachment.optional(),
  clientExtensionResults: ClientExtensionResults,
  type: z.literal('public-key'),
});
export type AuthenticationResponseJSON = z.infer<typeof AuthenticationResponseJSON>;

// --- Pedidos ---------------------------------------------------------------------------------------
/** Sem sessão, o registro exige o código impresso por `alfred bootstrap`; com sessão forte, não. */
export const RegisterOptionsRequest = z.strictObject({
  bootstrapCode: z.string().trim().min(8).max(64).optional(),
});
export type RegisterOptionsRequest = z.infer<typeof RegisterOptionsRequest>;

export const RegisterVerifyRequest = z.strictObject({
  challengeId: Uuid,
  response: RegistrationResponseJSON,
  label: z.string().trim().min(1).max(60).optional(),
});
export type RegisterVerifyRequest = z.infer<typeof RegisterVerifyRequest>;

/** Serve ao login (`/auth/login/verify`) e à confirmação forte (`/auth/reauth/verify`). */
export const AuthVerifyRequest = z.strictObject({
  challengeId: Uuid,
  response: AuthenticationResponseJSON,
});
export type AuthVerifyRequest = z.infer<typeof AuthVerifyRequest>;

// --- Respostas -------------------------------------------------------------------------------------
/** Opções para `startRegistration`/`startAuthentication` do `@simplewebauthn/browser`. */
export const ChallengeResponse = z.strictObject({
  challengeId: Uuid,
  options: z.record(z.string(), z.unknown()),
});
export type ChallengeResponse = z.infer<typeof ChallengeResponse>;

export const SessionInfo = z.strictObject({
  id: Uuid,
  createdAt: IsoDateTime,
  lastSeenAt: IsoDateTime,
  /** O que vencer primeiro: 12 h sem uso ou 7 dias no total. */
  expiresAt: IsoDateTime,
  /** Até quando vale a confirmação forte (passkey nos últimos 5 minutos); nulo se já venceu. */
  strongUntil: IsoDateTime.nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
});
export type SessionInfo = z.infer<typeof SessionInfo>;

export const PasskeyInfo = z.strictObject({
  id: Uuid,
  /** M13 (ADR-056): o RP ID em que a passkey nasceu (a Tailscale ou o domínio); só ali ela vale. */
  rpId: z.string().optional(),
  label: z.string().nullable(),
  deviceType: z.enum(['singleDevice', 'multiDevice']),
  backedUp: z.boolean(),
  createdAt: IsoDateTime,
  lastUsedAt: IsoDateTime.nullable(),
});
export type PasskeyInfo = z.infer<typeof PasskeyInfo>;

export const AuthSessionResponse = z.discriminatedUnion('authenticated', [
  z.strictObject({
    authenticated: z.literal(true),
    operator: z.strictObject({ displayName: z.string() }),
    session: SessionInfo,
  }),
  z.strictObject({
    authenticated: z.literal(false),
    /** Ainda não há nenhuma passkey NESTA origem (cada origem tem o seu RP ID, ADR-056): o primeiro registro precisa de um convite ou do código de `alfred bootstrap`. */
    bootstrapRequired: z.boolean(),
    /** M13: não há passkey nesta origem, mas há em outra (o domínio ainda sem passkey, com a Tailscale já configurada): a tela manda pedir o convite. */
    passkeysElsewhere: z.boolean().optional(),
  }),
]);
export type AuthSessionResponse = z.infer<typeof AuthSessionResponse>;

export const LoginResponse = z.strictObject({ session: SessionInfo });
export type LoginResponse = z.infer<typeof LoginResponse>;

export const RegisterVerifyResponse = z.strictObject({
  passkey: PasskeyInfo,
  /** Só no primeiro registro (bootstrap): já nasce uma sessão com confirmação forte. */
  session: SessionInfo.nullable(),
});
export type RegisterVerifyResponse = z.infer<typeof RegisterVerifyResponse>;

export const ReauthResponse = z.strictObject({ strongUntil: IsoDateTime });
export type ReauthResponse = z.infer<typeof ReauthResponse>;

export const SessionListResponse = z.strictObject({ sessions: z.array(SessionInfo) });
export const PasskeyListResponse = z.strictObject({ passkeys: z.array(PasskeyInfo) });
