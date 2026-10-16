/**
 * Baixar o vídeo que o provedor gerou. O endereço vem na RESPOSTA do provedor, ou seja, de fora (INV-004): ele só vale se o host estiver
 * na lista do provedor (`download_hosts`), se for https, se não resolver para rede interna (a conexão confere o endereço, `lib/ssrf`),
 * e cada redirecionamento (seguido à mão, no máximo 3) passa pelas mesmas travas. Os cabeçalhos com a chave só vão enquanto o destino
 * é da MESMA origem do primeiro pedido: depois de um redirecionamento para outra origem, o `x-goog-api-key` não vai junto.
 *
 * O arquivo é lido com tamanho máximo (declarado e real) e prazo; o tipo de conteúdo precisa ser de vídeo (ou um binário genérico, que
 * alguns CDNs usam: quem confere de verdade que é MP4 é a sonda, `creatives/mp4.ts`).
 */
import http from 'node:http';
import https from 'node:https';
import { assertPublicUrl, guardedLookup, SsrfError } from '../../lib/ssrf';
import { VideoProviderError } from './errors';

export interface DownloadOptions {
  provider: string;
  /** Os hosts permitidos (`.x.com` vale para os subdomínios). Mais o host do primeiro endereço, se `trustFirstHost`. */
  allowedHosts: readonly string[];
  /** O primeiro endereço (o que veio do provedor) pode ser de um host fora da lista? Só o provedor falso de rede usa. */
  allowPrivate?: boolean;
  maxBytes: number;
  /** Tempo parado: sem nenhum byte por tanto tempo, a conexão cai. */
  idleTimeoutMs?: number;
  /** O prazo do download inteiro. */
  totalMs?: number;
  headers?: Record<string, string>;
  maxRedirects?: number;
}

export interface Downloaded {
  bytes: Uint8Array;
  contentType: string;
  finalUrl: string;
}

const VIDEO_TYPES = /^(?:video\/[a-z0-9.+-]+|application\/octet-stream|binary\/octet-stream)\b/i;

export function hostAllowed(hostname: string, allowed: readonly string[]): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return allowed.some((pattern) => {
    const p = pattern.toLowerCase();
    return p.startsWith('.') ? host === p.slice(1) || host.endsWith(p) : host === p;
  });
}

interface Hop {
  status: number;
  contentType: string;
  location: string | null;
  body: Uint8Array;
}

export async function downloadVideo(rawUrl: string, options: DownloadOptions): Promise<Downloaded> {
  const provider = options.provider;
  const idleMs = options.idleTimeoutMs ?? 20_000;
  const maxRedirects = options.maxRedirects ?? 3;
  const deadline = AbortSignal.timeout(options.totalMs ?? 180_000);
  const allowPrivate = options.allowPrivate ?? false;
  const lookup = guardedLookup(allowPrivate);

  const check = (raw: string): URL => {
    let url: URL;
    try {
      url = assertPublicUrl(raw, { allowPrivate });
    } catch (error) {
      if (error instanceof SsrfError) {
        throw new VideoProviderError(
          provider,
          'bad_destination',
          `o endereço do vídeo foi barrado: ${error.message}`,
        );
      }
      throw error;
    }
    if (!allowPrivate && url.protocol !== 'https:') {
      throw new VideoProviderError(
        provider,
        'bad_destination',
        'o endereço do vídeo precisa ser https',
      );
    }
    if (!hostAllowed(url.hostname, options.allowedHosts)) {
      // Não repete o host: pode ser o endereço que alguém tentou injetar.
      throw new VideoProviderError(
        provider,
        'bad_destination',
        'o host do vídeo não está na lista permitida do provedor (download_hosts)',
      );
    }
    return url;
  };

  const get = (url: URL, sendHeaders: boolean): Promise<Hop> =>
    new Promise((resolve, reject) => {
      const client = url.protocol === 'https:' ? https : http;
      const chunks: Buffer[] = [];
      let size = 0;
      let settled = false;
      const done = (value: Hop): void => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        request.destroy();
        reject(error);
      };
      const request = client.request(
        url,
        {
          method: 'GET',
          lookup,
          headers: {
            accept: 'video/mp4,video/*;q=0.9,*/*;q=0.5',
            'accept-encoding': 'identity',
            ...(sendHeaders ? options.headers : {}),
          },
          timeout: idleMs,
          signal: deadline,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const location = typeof res.headers.location === 'string' ? res.headers.location : null;
          const contentType = String(res.headers['content-type'] ?? '');
          res.on('error', (error) =>
            fail(
              new VideoProviderError(provider, 'network', 'o download do vídeo caiu', {
                cause: error,
              }),
            ),
          );
          if (status < 200 || status >= 300) {
            res.resume();
            done({ status, contentType, location, body: new Uint8Array() });
            return;
          }
          if (!VIDEO_TYPES.test(contentType)) {
            res.resume();
            fail(
              new VideoProviderError(
                provider,
                'not_a_video',
                `o tipo de conteúdo do download não é de vídeo (${contentType.slice(0, 40) || 'vazio'})`,
              ),
            );
            return;
          }
          const declared = Number(res.headers['content-length']);
          if (Number.isFinite(declared) && declared > options.maxBytes) {
            fail(
              new VideoProviderError(
                provider,
                'too_large',
                `o vídeo declara ${declared} bytes (limite ${options.maxBytes})`,
              ),
            );
            return;
          }
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > options.maxBytes) {
              fail(
                new VideoProviderError(
                  provider,
                  'too_large',
                  `o vídeo passou de ${options.maxBytes} bytes`,
                ),
              );
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            const all = Buffer.concat(chunks);
            done({
              status,
              contentType,
              location: null,
              body: new Uint8Array(all.buffer, all.byteOffset, all.byteLength),
            });
          });
          res.on('close', () => {
            if (!res.complete)
              fail(
                new VideoProviderError(provider, 'network', 'a conexão caiu antes do fim do vídeo'),
              );
          });
        },
      );
      request.on('timeout', () =>
        fail(
          new VideoProviderError(
            provider,
            'timeout',
            `o download ficou ${idleMs} ms sem receber bytes`,
          ),
        ),
      );
      request.on('error', (error) => {
        if (error instanceof VideoProviderError) fail(error);
        else if (error instanceof SsrfError)
          fail(
            new VideoProviderError(
              provider,
              'bad_destination',
              `o endereço do vídeo foi barrado: ${error.message}`,
            ),
          );
        else if (deadline.aborted)
          fail(new VideoProviderError(provider, 'timeout', 'o prazo total do download esgotou'));
        else
          fail(
            new VideoProviderError(provider, 'network', 'o download do vídeo falhou', {
              cause: error,
            }),
          );
      });
      request.end();
    });

  let current = check(rawUrl);
  const firstOrigin = current.origin;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await get(current, current.origin === firstOrigin);
    if (response.status >= 300 && response.status < 400 && response.location) {
      let next: URL;
      try {
        next = new URL(response.location, current);
      } catch {
        throw new VideoProviderError(
          provider,
          'bad_destination',
          'redirecionamento para um endereço inválido',
        );
      }
      current = check(next.href);
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      throw new VideoProviderError(
        provider,
        response.status === 404 || response.status === 410 ? 'rejected' : 'unavailable',
        `o download respondeu ${response.status}`,
        { status: response.status },
      );
    }
    return { bytes: response.body, contentType: response.contentType, finalUrl: current.href };
  }
  throw new VideoProviderError(
    provider,
    'bad_destination',
    `mais de ${maxRedirects} redirecionamentos no download`,
  );
}
