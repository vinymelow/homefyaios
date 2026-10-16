/**
 * A Evolution falsa (o WhatsApp, ADR-039) vista pelo teste: o que o Alfred MANDOU ao dono (a verdade independente do que o sistema
 * diz ter enviado) e o "celular do dono", que responde como o dono digitaria. Fala direto com a Evolution falsa, sem passar pela Alfred.
 */
import { FAKE_EVOLUTION_URL } from './env';

/** Uma mensagem que a Evolution falsa recebeu do Alfred. */
export interface SentWhatsapp {
  id: string;
  number: string;
  text: string;
  at: string;
}

/** Uma entrega do celular ao webhook do Alfred e o que ele respondeu. */
export interface PhoneDelivery {
  at: string;
  messageId: string;
  /** O status HTTP do `alfred-api`; `null` se a entrega nem chegou. */
  status: number | null;
}

export interface PhoneMessage {
  text?: string;
  /** O id da mensagem do Alfred que o dono cita (a resposta ao cartão). */
  quotedId?: string;
  ageSeconds?: number;
  forwarded?: boolean;
  group?: boolean;
  fromMe?: boolean;
  /** Outro número (só dígitos): quem NÃO é o dono. */
  from?: string;
  kind?: 'text' | 'audio';
  lid?: boolean;
  /** O mesmo id duas vezes prova a deduplicação. */
  id?: string;
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${FAKE_EVOLUTION_URL}${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`a Evolution falsa respondeu ${response.status} em ${path}`);
  return (await response.json()) as T;
}

/** Tudo o que o Alfred enviou, do mais antigo ao mais novo. */
export const whatsappSent = (): Promise<SentWhatsapp[]> => call('GET', '/__fake/sent');

/** As entregas do celular ao webhook (e o status que o Alfred devolveu a cada uma). */
export const phoneDeliveries = (): Promise<PhoneDelivery[]> => call('GET', '/__fake/deliveries');

/** O dono escreve do celular. Devolve o id da mensagem e o status que o `alfred-api` respondeu ao webhook. */
export const ownerSays = (
  text: string,
  options: Omit<PhoneMessage, 'text'> = {},
): Promise<{ id: string; status: number | null }> =>
  call('POST', '/__fake/phone', { text, ...options });

/** Outra pessoa (ou o próprio celular, um grupo...) escreve: o que a Alfred precisa IGNORAR. */
export const someoneSays = (
  message: PhoneMessage,
): Promise<{ id: string; status: number | null }> => call('POST', '/__fake/phone', message);

/** O próximo envio falha como uma Evolution que caiu (`http`, `network` ou `bad_body`), `times` vezes. */
export const breakNextSends = (
  kind: 'http' | 'network' | 'bad_body',
  times = 1,
): Promise<unknown> => call('POST', '/__fake/faults', { kind, times });

export const setConnection = (state: 'open' | 'connecting' | 'close'): Promise<unknown> =>
  call('POST', '/__fake/connection', { state });

/** Esquece o que foi enviado e as faltas (o registro do webhook continua). */
export const resetEvolution = (): Promise<unknown> => call('POST', '/__fake/reset');
