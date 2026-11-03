/**
 * O portão Google do domínio do Jarvis (M13; ADR-056; IMPLEMENTATION.md §11.4): os contratos que o `alfred-api`, o Jarvis e o catálogo de eventos
 * compartilham. Nada aqui carrega e-mail em claro de quem NÃO é o dono, token ou segredo (INV-008): o Ledger só vê o endereço mascarado e um hash
 * curto; a tela do dono (que já está logada com a passkey) vê a lista que ele mesmo digitou.
 */
import { z } from 'zod';
import { IsoDateTime } from './primitives';

/** Por que o portão recusou um login (lista fechada: nunca a frase do Google, INV-004). */
export const ACCESS_GATE_DENIAL_REASONS = [
  /** A lista de e-mails permitidos está vazia: ninguém entra (INV-011). */
  'no_allowlist',
  'email_not_allowed',
  'email_not_verified',
  /** O `state` não confere com o do navegador, ou o cookie do fluxo sumiu. */
  'state_invalid',
  'state_expired',
  /** O Google devolveu um erro no redirecionamento (o usuário negou, por exemplo). */
  'provider_error',
  /** A troca do código pelo token falhou. */
  'token_exchange_failed',
  /** O `id_token` não passou na validação (assinatura, `iss`, `aud`, `exp`). */
  'token_invalid',
  'nonce_mismatch',
] as const;
export const AccessGateDenialReason = z.enum(ACCESS_GATE_DENIAL_REASONS);
export type AccessGateDenialReason = z.infer<typeof AccessGateDenialReason>;

/** `v***@gmail.com`: o primeiro caractere e o domínio. */
export const MaskedEmail = z
  .string()
  .max(120)
  .regex(/^[^\s@*]\*{3}@[a-z0-9.-]{3,100}$/);
/** Os 16 primeiros caracteres hexadecimais de um HMAC do e-mail: para correlacionar tentativas sem guardar o endereço. */
export const EmailHash = z.string().regex(/^[0-9a-f]{16}$/);

/** O limite de e-mails permitidos: o portão é para UMA pessoa; um segundo endereço é o dono com outra conta. */
export const ACCESS_MAX_ALLOWED_EMAILS = 5;

/** Um e-mail permitido, normalizado: minúsculas, sem espaços. */
export const AllowedEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(120)
  .regex(/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{3,100}$/, 'E-mail inválido.');

export const AccessEmailsRequest = z.strictObject({
  emails: z
    .array(AllowedEmail)
    .max(ACCESS_MAX_ALLOWED_EMAILS)
    .refine((list) => new Set(list).size === list.length, 'E-mail repetido.'),
});
export type AccessEmailsRequest = z.infer<typeof AccessEmailsRequest>;

export const AccessEmailsResponse = z.strictObject({
  allowedEmails: z.array(AllowedEmail).max(ACCESS_MAX_ALLOWED_EMAILS),
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
  /** `false` quando a lista enviada já era a vigente (nada gravado). */
  changed: z.boolean(),
});
export type AccessEmailsResponse = z.infer<typeof AccessEmailsResponse>;

/** As origens em que o Jarvis abre e em que a passkey vale (cada uma com o RP ID dela). */
export const WebauthnOriginInfo = z.strictObject({
  origin: z.url(),
  rpId: z.string().min(1).max(253),
  /** `primary`: a Tailscale (reserva e administração); `public`: o domínio, atrás do portão. */
  kind: z.enum(['primary', 'public']),
  /** Quantas passkeys ativas valem nesta origem. */
  passkeys: z.number().int().min(0),
});
export type WebauthnOriginInfo = z.infer<typeof WebauthnOriginInfo>;

/**
 * Por que o portão do domínio está (ou não) aberto:
 *  - `off`: sem `JARVIS_PUBLIC_ORIGIN`, o domínio nem existe;
 *  - `no_credentials`: falta o client id ou o client secret em Conexões (503 no domínio);
 *  - `no_allowlist`: nenhum e-mail permitido (503 no domínio);
 *  - `ready`: o login Google funciona.
 */
export const ACCESS_GATE_STATES = ['off', 'no_credentials', 'no_allowlist', 'ready'] as const;

export const AccessState = z.strictObject({
  gate: z.strictObject({
    state: z.enum(ACCESS_GATE_STATES),
    publicOrigin: z.url().nullable(),
    /** A URI de redirecionamento que o Google Cloud precisa ter (fixa). */
    redirectUri: z.url().nullable(),
    sessionMinutes: z.number().int().min(1),
    /** `owner`: o dono definiu `access.gate_session_minutes`; `default`: vale o padrão de configuração. */
    sessionMinutesSource: z.enum(['owner', 'default']),
  }),
  allowedEmails: z.array(AllowedEmail).max(ACCESS_MAX_ALLOWED_EMAILS),
  maxEmails: z.number().int().min(1),
  origins: z.array(WebauthnOriginInfo).min(1),
  updatedAt: IsoDateTime.nullable(),
});
export type AccessState = z.infer<typeof AccessState>;

/** `POST /auth/invites`: onde o convite vale. Sem `origin`, a origem de quem pediu. Tem de ser uma das origens da lista fechada. */
export const InviteRequest = z.strictObject({
  origin: z.url().optional(),
});
export type InviteRequest = z.infer<typeof InviteRequest>;

/**
 * O Google como provedor OIDC, FIXADO (INV-007): os endereços do documento de descoberta de `accounts.google.com`. O "Testar conexão" busca o
 * documento de verdade e confere que ele ainda diz o mesmo; se o Google mudar, o teste acusa em vez de o login seguir para um endereço novo.
 */
export const GOOGLE_OIDC = {
  issuer: 'https://accounts.google.com',
  /** O Google também emite tokens com o `iss` sem o esquema; os dois valem. */
  issuerAlt: 'accounts.google.com',
  discovery: 'https://accounts.google.com/.well-known/openid-configuration',
  authorization: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  jwks: 'https://www.googleapis.com/oauth2/v3/certs',
  /** Só o que o portão precisa: quem é e o e-mail. Nenhum acesso a dados da conta. */
  scope: 'openid email',
} as const;

/** A URI de redirecionamento que o Google Cloud precisa ter, a partir da origem pública do Jarvis (fixa: nunca montada a partir da requisição). */
export const accessRedirectUri = (publicOrigin: string): string =>
  `${publicOrigin.replace(/\/+$/, '')}/auth/google/callback`;
