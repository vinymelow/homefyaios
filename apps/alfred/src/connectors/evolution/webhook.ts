/**
 * Entrada do WhatsApp (T-403; ADR-039; G-81; INV-004, INV-025): confere o segredo do webhook e transforma a entrega
 * `MESSAGES_UPSERT` da Evolution em decisões, uma por mensagem: aceitar (texto do dono, recente, uma vez) ou ignorar, com o
 * motivo. Não tem credencial nenhuma e não faz I/O; é o `alfred-api` que o chama, e só para GRAVAR o evento.
 *
 * Tudo aqui é dado não confiável. O corpo de uma mensagem que não é do dono NUNCA sai desta função (só o id e o motivo), então
 * não há como ele ser gravado por engano. O envelope da Evolution traz a `apikey` da instância: nada dele é devolvido além do
 * que a decisão precisa.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

/** O cabeçalho em que a Evolution devolve o segredo em cada entrega do webhook (G-81). */
export const EVOLUTION_SECRET_HEADER = 'X-Evolution-Secret';

export const IGNORED_REASONS = [
  'not_operator',
  'group',
  'from_me',
  'not_text',
  'forwarded',
  'too_old',
  'unverified_sender',
] as const;
export type IgnoredReason = (typeof IGNORED_REASONS)[number];

/** O texto de uma mensagem do dono nunca passa disto (o analisador de comandos corta antes; o resto é conversa). */
export const MAX_INBOUND_TEXT = 8000;
/** O id de uma mensagem do WhatsApp tem 20 a 40 caracteres; um id enorme não é da Evolution, e não vira chave de nada. */
export const MAX_EXTERNAL_ID = 200;
/** Hora do celular à frente da nossa por mais que isto não é confiável (INV-011). */
const MAX_FUTURE_SKEW_SECONDS = 120;

export type InboundDecision =
  | {
      accepted: true;
      externalId: string;
      text: string;
      quotedExternalId: string | null;
      sentAt: Date;
    }
  | { accepted: false; externalId: string; reason: IgnoredReason };

export type WebhookOutcome =
  | { kind: 'wrong_event' }
  | { kind: 'malformed' }
  | { kind: 'messages'; decisions: InboundDecision[] };

export interface InboundRules {
  /** Os dígitos do `OPERATOR_WHATSAPP`. */
  operatorDigits: string;
  now: Date;
  maxAgeSeconds: number;
}

/** Compara o segredo sem vazar o tamanho nem o ponto da diferença (hash dos dois lados, depois tempo constante). */
export function secretMatches(received: string | undefined, expected: string): boolean {
  if (received === undefined || received === '') return false;
  const a = createHash('sha256').update(received).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** `5511999999999:12@s.whatsapp.net` → `5511999999999`; qualquer outro endereço (`@lid`, `@g.us`) → `null`. */
export function phoneDigitsOfJid(jid: string | undefined): string | null {
  if (jid === undefined) return null;
  const match = /^(\d{8,20})(?::\d+)?@(?:s\.whatsapp\.net|c\.us)$/.exec(jid);
  return match ? (match[1] as string) : null;
}

/** O horário que o celular carimbou, em segundos: número, texto numérico ou `{ low, high }` (Long do protobuf). */
function timestampSeconds(value: unknown): number | null {
  let n: number | null = null;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && /^\d{1,16}$/.test(value)) n = Number(value);
  else if (isObject(value) && typeof value.low === 'number') {
    n = value.low + (typeof value.high === 'number' ? value.high * 2 ** 32 : 0);
  }
  if (n === null || !Number.isFinite(n) || n <= 0) return null;
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n); // milissegundos → segundos
}

interface TextPart {
  text: string;
  forwarded: boolean;
  quotedId: string | null;
}

function unwrap(message: Record<string, unknown>): Record<string, unknown> {
  for (const wrapper of ['ephemeralMessage', 'viewOnceMessage', 'documentWithCaptionMessage']) {
    const inner = message[wrapper];
    if (isObject(inner) && isObject(inner.message)) return inner.message;
  }
  return message;
}

/** O texto da mensagem, ou `null` se não é texto (áudio, imagem, figurinha, reação, enquete…). */
function textOf(message: unknown): TextPart | null {
  if (!isObject(message)) return null;
  const body = unwrap(message);
  const conversation = str(body.conversation);
  if (conversation !== undefined) {
    return { text: conversation, forwarded: false, quotedId: null };
  }
  const extended = body.extendedTextMessage;
  if (isObject(extended)) {
    const text = str(extended.text);
    if (text === undefined) return null;
    const context = isObject(extended.contextInfo) ? extended.contextInfo : {};
    const score = typeof context.forwardingScore === 'number' ? context.forwardingScore : 0;
    return {
      text,
      forwarded: context.isForwarded === true || score > 0,
      quotedId: str(context.stanzaId) ?? null,
    };
  }
  return null;
}

function decide(entry: unknown, rules: InboundRules): InboundDecision | null {
  if (!isObject(entry) || !isObject(entry.key)) return null;
  const key = entry.key;
  const externalId = str(key.id);
  if (externalId === undefined || externalId.length > MAX_EXTERNAL_ID) return null;
  const ignore = (reason: IgnoredReason): InboundDecision => ({
    accepted: false,
    externalId,
    reason,
  });

  if (key.fromMe === true) return ignore('from_me');
  const remote = str(key.remoteJid);
  if (remote !== undefined && /@(?:g\.us|broadcast|newsletter)$/.test(remote))
    return ignore('group');

  // Quem fala é o número de `remoteJid` (ou o alternativo que a Evolution informa quando o principal é um `@lid`).
  const sender = [remote, str(key.remoteJidAlt), str(key.senderPn)]
    .map(phoneDigitsOfJid)
    .find((digits): digits is string => digits !== null);
  if (sender === undefined) return ignore('unverified_sender');
  if (sender !== rules.operatorDigits) return ignore('not_operator');

  const part = textOf(entry.message);
  if (part === null) return ignore('not_text');
  if (part.forwarded) return ignore('forwarded');

  const seconds = timestampSeconds(entry.messageTimestamp);
  const nowSeconds = Math.floor(rules.now.getTime() / 1000);
  if (
    seconds === null || // sem hora confiável conta como antiga (INV-011)
    nowSeconds - seconds > rules.maxAgeSeconds ||
    seconds - nowSeconds > MAX_FUTURE_SKEW_SECONDS
  ) {
    return ignore('too_old');
  }

  return {
    accepted: true,
    externalId,
    text: part.text.slice(0, MAX_INBOUND_TEXT),
    quotedExternalId: part.quotedId,
    sentAt: new Date(seconds * 1000),
  };
}

/** `MESSAGES_UPSERT` e `messages.upsert` são o mesmo evento, conforme a versão e o modo de entrega. */
const normalizeEvent = (value: unknown): string | null =>
  typeof value === 'string' ? value.toLowerCase().replace(/_/g, '.') : null;

export function parseEvolutionWebhook(body: unknown, rules: InboundRules): WebhookOutcome {
  if (!isObject(body)) return { kind: 'malformed' };
  const event = normalizeEvent(body.event);
  if (event === null) return { kind: 'malformed' };
  if (event !== 'messages.upsert') return { kind: 'wrong_event' };

  const entries = Array.isArray(body.data) ? body.data : [body.data];
  const decisions = entries
    .map((entry) => decide(entry, rules))
    .filter((d): d is InboundDecision => d !== null);
  return decisions.length === 0 ? { kind: 'malformed' } : { kind: 'messages', decisions };
}
