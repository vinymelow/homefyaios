/**
 * A Ultravox falsa (a voz, ADR-040) vista pelo teste: as chamadas que o `alfred-api` criou e o papel do MODELO, que chama as
 * ferramentas de voz do Alfred pelo endereço, pelo método e com o cabeçalho que a DEFINIÇÃO da chamada manda, com o token dela.
 * Fala direto com a Ultravox falsa, sem passar pela Alfred.
 */
import { FAKE_ULTRAVOX_URL } from './env';

export interface FakeCallView {
  callId: string;
  joinUrl: string;
  createdAt: string;
  maxDuration: string;
  tools: { name: string; kind: 'servidor' | 'cliente' }[];
}

/**
 * O que o Alfred respondeu à ferramenta que o "modelo" chamou. Uma ferramenta que a chamada nem declarou (a que baixaria o kill
 * switch, por exemplo) não chega ao Alfred: a Ultravox falsa responde 404, e aqui isso vira `status: 404` e o `detail` dela.
 */
export interface ToolAnswer {
  status: number;
  body: { result?: string; detail?: string } | unknown;
  url: string;
  authHeader: { name: string; sent: boolean };
}

async function call<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  accept: number[] = [200],
): Promise<T> {
  const response = await fetch(`${FAKE_ULTRAVOX_URL}${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!accept.includes(response.status)) {
    throw new Error(`a Ultravox falsa respondeu ${response.status} em ${path}`);
  }
  return (await response.json()) as T;
}

/** As chamadas criadas, da mais antiga à mais nova (sem os tokens). */
export const fakeCalls = (): Promise<FakeCallView[]> => call('GET', '/__fake/calls');

/**
 * O "modelo" chama uma ferramenta da chamada. `omitAuth` tira o cabeçalho do token e `token` põe outro valor (a chamada de outra
 * conversa): provam que a Alfred recusa sem o token certo.
 */
export const modelCalls = (
  callId: string,
  tool: string,
  args: unknown = {},
  options: { omitAuth?: boolean; token?: string } = {},
): Promise<ToolAnswer> =>
  call<ToolAnswer | { detail: string }>(
    'POST',
    `/__fake/calls/${encodeURIComponent(callId)}/invoke`,
    { tool, args, ...options },
    [200, 404],
  ).then((answer) =>
    'status' in answer
      ? answer
      : { status: 404, body: answer, url: '', authHeader: { name: '', sent: false } },
  );

/** A criação da próxima chamada falha como a Ultravox falharia (`http`, `network` ou `bad_body`). */
export const breakNextCalls = (
  kind: 'http' | 'network' | 'bad_body',
  times = 1,
): Promise<unknown> => call('POST', '/__fake/faults', { kind, times });

export const resetUltravox = (): Promise<unknown> => call('POST', '/__fake/reset');
