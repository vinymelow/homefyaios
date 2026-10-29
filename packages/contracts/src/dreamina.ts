/**
 * A Dreamina (Seedance) na tela Conexões (M11; ADR-050 pontos 2 e 3; IMPLEMENTATION.md §8.8; ROADMAP T-1111): o estado da sessão e os pedidos de
 * login, teste e saída (`GET /api/credentials/dreamina`, `POST …/login`, `GET …/login/:id`, `POST …/test`, `POST …/logout`).
 *
 * A Dreamina não tem chave de API: a credencial é a SESSÃO da CLI oficial, que mora só no `alfred-executor` (volume privado, INV-001). A API
 * nunca toca a sessão: ela grava o pedido do dono e o executor faz o resto. Nenhum esquema daqui tem campo para token, código de dispositivo
 * ou token de crédito (INV-008). O que a tela mostra do login é o que o próprio dono digita no site da Dreamina: o link oficial e o código
 * curto, válidos por minutos.
 *
 * Fora do índice principal, como `studio`: só a tela Conexões importa (INV-023). Uso: `import { DreaminaState } from '@homefy/contracts/dreamina'`.
 */
import { z } from 'zod';
import { IsoDateTime, Uuid } from './primitives';

const strict = z.strictObject;

/** A versão da CLI que o executor aceita (INV-007): outra versão não sobe. Mudar é um pull request com os testes de contrato. */
export const DREAMINA_CLI_VERSION = '1.2.0';

/** O que o dono pediu: entrar, trocar de conta (sair e entrar), testar (só leitura) ou sair. */
export const DREAMINA_ACTIONS = ['login', 'switch', 'test', 'logout'] as const;
export const DreaminaAction = z.enum(DREAMINA_ACTIONS);
export type DreaminaAction = z.infer<typeof DreaminaAction>;

/**
 * O estado de um pedido. `queued`: na fila do executor; `awaiting_owner`: o código está na tela, esperando o dono autorizar no site;
 * `connected` (login e troca), `tested` (teste) e `disconnected` (saída) terminam bem; `failed` termina mal, com a frase em `message`.
 * `expired` não é gravado: a API o calcula quando o executor não pegou o pedido a tempo ou o código venceu (INV-011).
 */
export const DREAMINA_STATUSES = [
  'queued',
  'awaiting_owner',
  'connected',
  'tested',
  'disconnected',
  'failed',
] as const;
export const DreaminaStoredStatus = z.enum(DREAMINA_STATUSES);
export type DreaminaStoredStatus = z.infer<typeof DreaminaStoredStatus>;
export const DreaminaStatus = z.enum([...DREAMINA_STATUSES, 'expired']);
export type DreaminaStatus = z.infer<typeof DreaminaStatus>;

/** Onde o dono autoriza: só endereço https da própria Dreamina (o link vem da CLI e é dado não confiável, INV-004). */
export const DREAMINA_VERIFICATION_HOSTS = ['dreamina.capcut.com', '.capcut.com'] as const;

export function isDreaminaVerificationUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false;
  const host = url.hostname.toLowerCase();
  return DREAMINA_VERIFICATION_HOSTS.some((allowed) =>
    allowed.startsWith('.') ? host.endsWith(allowed) : host === allowed,
  );
}

/** O código curto que o dono digita no site (letras, dígitos e hífen). */
export const DreaminaUserCode = z.string().regex(/^[A-Z0-9-]{4,16}$/, 'código de dispositivo');
export const DreaminaVerificationUri = z
  .string()
  .max(500)
  .refine(isDreaminaVerificationUri, 'endereço de verificação fora da Dreamina');

/** A conta, como `auth account` a mostra: o nome, os créditos disponíveis e quando o lote mais próximo vence. */
export const DreaminaAccount = strict({
  name: z.string().max(120).nullable(),
  credits: z.number().int().min(0).nullable(),
  creditsExpireAt: IsoDateTime.nullable(),
  checkedAt: IsoDateTime,
});
export type DreaminaAccount = z.infer<typeof DreaminaAccount>;

/** Um pedido (login, troca, teste ou saída) e o que o executor fez com ele. */
export const DreaminaRequestView = strict({
  id: Uuid,
  action: DreaminaAction,
  status: DreaminaStatus,
  /** Só enquanto `awaiting_owner`: o link oficial e o código para o dono autorizar. Depois, `null`. */
  verificationUri: DreaminaVerificationUri.nullable(),
  userCode: DreaminaUserCode.nullable(),
  codeExpiresAt: IsoDateTime.nullable(),
  /** Uma frase curta em português (o motivo da falha, o resultado do teste). Nunca texto vindo da Dreamina. */
  message: z.string().max(200).nullable(),
  account: DreaminaAccount.nullable(),
  requestedAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type DreaminaRequestView = z.infer<typeof DreaminaRequestView>;

/** `GET /api/credentials/dreamina`: a ficha da Dreamina na tela Conexões. */
export const DreaminaState = strict({
  connected: z.boolean(),
  account: DreaminaAccount.nullable(),
  connectedAt: IsoDateTime.nullable(),
  lastTest: strict({ ok: z.boolean(), message: z.string().max(200), at: IsoDateTime }).nullable(),
  /** O login ou a troca em andamento (para a tela voltar ao código depois de recarregar). */
  pending: DreaminaRequestView.nullable(),
  cliVersion: z.literal(DREAMINA_CLI_VERSION),
});
export type DreaminaState = z.infer<typeof DreaminaState>;

/** `POST /api/credentials/dreamina/login`: `switch` sai da conta atual antes de entrar (trocar de conta). */
export const DreaminaLoginRequest = strict({ switch: z.boolean().default(false) });
export type DreaminaLoginRequest = z.infer<typeof DreaminaLoginRequest>;

/** O corpo das respostas `202` de login, teste e saída: o pedido gravado, ainda na fila. */
export const DreaminaAccepted = strict({ request: DreaminaRequestView });
export type DreaminaAccepted = z.infer<typeof DreaminaAccepted>;
