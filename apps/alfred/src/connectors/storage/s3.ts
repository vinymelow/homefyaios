/**
 * O transporte S3 compartilhado pelo leitor (API, credencial só de leitura) e pelo escritor (executor, credencial de escrita): assina
 * com SigV4 (`aws4fetch`, sem SDK), fixa o destino na origem configurada, recusa redirecionamento (o `fetch` repetiria a assinatura
 * para outro destino), dá prazo a cada chamada e lê as respostas com tamanho máximo. Este arquivo NÃO tem credencial própria: quem o
 * cria passa o par de chaves, e é por isso que ele pode ficar fora da barreira dos arquivos `writer*`.
 *
 * O corpo de erro do armazenamento (XML) é dado externo (INV-004): nunca entra numa mensagem de erro.
 */
import { AwsClient } from 'aws4fetch';
import { assertBucketName, parseMediaEndpoint } from './endpoint';
import { MediaStoreError, reasonForStatus } from './errors';
import { assertMediaKey } from './key';
import type { MediaHead, MediaObject, MediaRange } from './types';

export interface StorageFetchInit {
  method: string;
  headers: Record<string, string>;
  body?: Uint8Array;
  signal: AbortSignal;
  redirect: 'error';
}
/** O mesmo formato do `fetch` global, só com o que o conector usa (os testes trocam). */
export type StorageFetch = (url: string, init: StorageFetchInit) => Promise<Response>;

export interface S3Options {
  /** `real`: só `https://<conta>.r2.cloudflarestorage.com`. `fake`: `http://host:porta` do `fake-r2`. */
  mode: 'real' | 'fake';
  endpoint: string;
  bucket: string;
  /** Contém segredo: nunca registrar. */
  accessKeyId: string;
  /** Contém segredo: nunca registrar. */
  secretAccessKey: string;
  fetch?: StorageFetch;
  /** Prazo de `head` e `get` (padrão 60 s). */
  timeoutMs?: number;
  /** Prazo do `put` (padrão 180 s: o arquivo sobe inteiro). */
  putTimeoutMs?: number;
  /** O maior objeto que `get` aceita ler (padrão 64 MB). */
  maxGetBytes?: number;
  now?: () => Date;
}

export const DEFAULT_MAX_GET_BYTES = 64 * 1024 * 1024;

export interface S3Session {
  /** Uma chamada assinada. `body` só vai no `put`. */
  send(
    method: 'GET' | 'HEAD' | 'PUT',
    key: string,
    headers: Record<string, string>,
    body?: Uint8Array,
  ): Promise<Response>;
  head(key: string): Promise<MediaHead | null>;
  get(key: string, range?: MediaRange): Promise<MediaObject | null>;
}

const amzDate = (date: Date): string => date.toISOString().replace(/[:-]|\.\d{3}/g, '');

function failure(response: Response): MediaStoreError {
  return new MediaStoreError(
    reasonForStatus(response.status),
    `o armazenamento respondeu ${response.status}`,
    { status: response.status },
  );
}

/** Lê o corpo até `maxBytes`, declarado ou real. */
async function readBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new MediaStoreError(
      'too_large',
      `o objeto declara ${declared} bytes (limite ${maxBytes})`,
    );
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new MediaStoreError('too_large', `o objeto passou de ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  // Uma visão `Uint8Array` pura (não um `Buffer`): é o que a porta promete e o que os testes comparam.
  const all = Buffer.concat(chunks);
  return new Uint8Array(all.buffer, all.byteOffset, all.byteLength);
}

/** `bytes a-b/total` (o `Content-Range` de um 206). */
function parseContentRange(
  value: string | null,
): { start: number; end: number; total: number } | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(value ?? '');
  if (!m) return null;
  const start = Number(m[1]);
  const end = Number(m[2]);
  const total = Number(m[3]);
  return Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    Number.isSafeInteger(total) &&
    start <= end &&
    end < total
    ? { start, end, total }
    : null;
}

function rangeHeader(range: MediaRange): string {
  const { start, end } = range;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    (end !== undefined && (!Number.isSafeInteger(end) || end < start))
  ) {
    throw new MediaStoreError('bad_range', 'intervalo inválido');
  }
  return `bytes=${start}-${end === undefined ? '' : end}`;
}

export function createS3(options: S3Options): S3Session {
  const endpoint = parseMediaEndpoint(options.endpoint, options.mode);
  assertBucketName(options.bucket);
  const client = new AwsClient({
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    service: 's3',
    region: 'auto',
    retries: 0,
  });
  const doFetch: StorageFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? 60_000;
  const putTimeoutMs = options.putTimeoutMs ?? 180_000;
  const maxGetBytes = options.maxGetBytes ?? DEFAULT_MAX_GET_BYTES;

  async function send(
    method: 'GET' | 'HEAD' | 'PUT',
    key: string,
    headers: Record<string, string>,
    body?: Uint8Array,
  ): Promise<Response> {
    assertMediaKey(key);
    const target = new URL(`/${options.bucket}/${key}`, endpoint);
    if (target.origin !== endpoint.origin) {
      throw new MediaStoreError(
        'bad_destination',
        'destino fora do armazenamento configurado: a chamada foi barrada',
      );
    }
    const signed = await client.sign(target.toString(), {
      method,
      headers: { 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', ...headers },
      ...(body === undefined ? {} : { body }),
      aws: { datetime: amzDate(now()) },
    });
    const sent: Record<string, string> = {};
    signed.headers.forEach((value, name) => {
      sent[name] = value;
    });
    try {
      return await doFetch(target.toString(), {
        method,
        headers: sent,
        ...(body === undefined ? {} : { body }),
        signal: AbortSignal.timeout(method === 'PUT' ? putTimeoutMs : timeoutMs),
        redirect: 'error',
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new MediaStoreError('timeout', 'o armazenamento não respondeu no prazo', {
          cause: error,
        });
      }
      throw new MediaStoreError('network', 'não consegui falar com o armazenamento', {
        cause: error,
      });
    }
  }

  async function head(key: string): Promise<MediaHead | null> {
    const response = await send('HEAD', key, {});
    if (response.status === 404) return null;
    if (!response.ok) throw failure(response);
    const declared = response.headers.get('content-length');
    const bytes = declared === null || declared.trim() === '' ? Number.NaN : Number(declared);
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      throw new MediaStoreError(
        'bad_response',
        'o armazenamento não informou o tamanho do objeto',
        { status: response.status },
      );
    }
    return {
      bytes,
      contentType: response.headers.get('content-type'),
      etag: response.headers.get('etag'),
    };
  }

  async function get(key: string, range?: MediaRange): Promise<MediaObject | null> {
    const response = await send(
      'GET',
      key,
      range === undefined ? {} : { range: rangeHeader(range) },
    );
    if (response.status === 404) return null;
    if (response.status === 416) {
      await response.body?.cancel();
      throw new MediaStoreError('bad_range', 'o intervalo pedido está fora do objeto', {
        status: 416,
      });
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw failure(response);
    }
    const contentType = response.headers.get('content-type');
    if (response.status === 206) {
      const part = parseContentRange(response.headers.get('content-range'));
      if (!part) {
        await response.body?.cancel();
        throw new MediaStoreError(
          'bad_response',
          'o armazenamento respondeu 206 sem um Content-Range legível',
          { status: 206 },
        );
      }
      const bytes = await readBytes(response, maxGetBytes);
      if (bytes.byteLength !== part.end - part.start + 1) {
        throw new MediaStoreError(
          'bad_response',
          'o trecho recebido não tem o tamanho que o Content-Range diz',
          { status: 206 },
        );
      }
      return {
        bytes,
        contentType,
        totalBytes: part.total,
        range: { start: part.start, end: part.end },
      };
    }
    // 200: o objeto inteiro (um armazenamento pode ignorar o `Range`; então o trecho é recortado aqui).
    const all = await readBytes(response, maxGetBytes);
    if (range === undefined)
      return { bytes: all, contentType, totalBytes: all.byteLength, range: null };
    if (range.start >= all.byteLength)
      throw new MediaStoreError('bad_range', 'o intervalo pedido está fora do objeto');
    const end = Math.min(range.end ?? all.byteLength - 1, all.byteLength - 1);
    return {
      bytes: all.subarray(range.start, end + 1),
      contentType,
      totalBytes: all.byteLength,
      range: { start: range.start, end },
    };
  }

  return { send, head, get };
}
