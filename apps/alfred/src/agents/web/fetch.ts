/**
 * Buscar uma página de fora (fornecedor, concorrente) sem abrir a porta de dentro (INV-004, INV-008). O processo de agentes
 * roda numa rede com o banco e outros serviços: uma URL que o modelo ou a página ofereça NUNCA pode chegar a eles. As travas:
 *  - só `http` e `https`, nas portas 80 e 443, sem usuário nem senha na URL;
 *  - o endereço é conferido NA HORA DE CONECTAR (a função `lookup` da conexão), não antes: o endereço conferido é o usado, então
 *    reapontar o DNS entre a conferência e a conexão (DNS rebinding) não funciona;
 *  - endereço privado, de loopback, de link-local (incluindo o do metadado de nuvem), CGNAT, multicast ou reservado é recusado, em
 *    IPv4, IPv6 e IPv6 mapeado;
 *  - redirecionamento é seguido à mão, no máximo 3 vezes, conferindo cada destino;
 *  - tempo, tamanho e tipo de conteúdo limitados. O que volta é texto; o chamador o passa pelo extrator (nunca ao agente cru).
 */
import { createHash } from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

export type FetchFailure = 'status' | 'type' | 'size' | 'timeout' | 'redirects' | 'network';

export class FetchError extends Error {
  constructor(
    readonly failure: FetchFailure,
    message: string,
  ) {
    super(message);
    this.name = 'FetchError';
  }
}

export interface FetchedPage {
  /** A URL final, depois dos redirecionamentos. */
  url: string;
  status: number;
  contentType: string;
  html: string;
  bytes: number;
  fetchedAt: Date;
  /** SHA-256 do corpo bruto: identifica a versão da página que foi lida. */
  contentHash: string;
}

export interface PageFetcher {
  fetch(url: string, options?: { signal?: AbortSignal }): Promise<FetchedPage>;
}

// --- Endereços ---------------------------------------------------------------------------------------------

const v4 = (ip: string): number[] => ip.split('.').map(Number);

function privateV4(ip: string): boolean {
  const [a, b] = v4(ip) as [number, number, number, number];
  return (
    a === 0 || // "esta rede"
    a === 10 ||
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local e metadado de nuvem
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) || // protocolo IETF e documentação
    (a === 198 && (b === 18 || b === 19)) || // teste de desempenho
    a >= 224 // multicast, reservado e broadcast
  );
}

/** É um endereço que nunca deve ser alcançado a partir de uma URL vinda de fora? */
export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  const kind = net.isIP(ip);
  if (kind === 4) return privateV4(ip);
  if (kind !== 6) return true; // não é endereço: na dúvida, recusa
  // IPv6 mapeado em IPv4 (::ffff:10.0.0.1 ou ::ffff:a00:1): vale o endereço IPv4 de dentro.
  const mapped = /^(?:0{0,4}:){0,5}ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) return privateV4(mapped[1] as string);
  const hex = /^(?:0{0,4}:){0,5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (hex) {
    const hi = parseInt(hex[1] as string, 16);
    const lo = parseInt(hex[2] as string, 16);
    return privateV4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const groups = ip.split(':');
  const first = parseInt(groups[0] || '0', 16);
  return (
    ip === '::' ||
    ip === '::1' ||
    (first & 0xfe00) === 0xfc00 || // fc00::/7 (única local)
    (first & 0xffc0) === 0xfe80 || // fe80::/10 (link-local)
    (first & 0xff00) === 0xff00 || // ff00::/8 (multicast)
    ip.startsWith('2001:db8') || // documentação
    ip.startsWith('64:ff9b') // NAT64 (alcança IPv4 de dentro)
  );
}

/** A URL em si: esquema, porta, credencial e endereço literal. O nome de domínio é conferido na conexão. */
export function assertPublicUrl(raw: string, options: { allowPrivate?: boolean } = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfError('URL inválida');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new SsrfError(`esquema ${url.protocol} não é permitido (só http e https)`);
  }
  if (url.username !== '' || url.password !== '')
    throw new SsrfError('URL com usuário ou senha não é permitida');
  if (!options.allowPrivate) {
    const port = url.port === '' ? (url.protocol === 'https:' ? '443' : '80') : url.port;
    if (port !== '80' && port !== '443')
      throw new SsrfError(`porta ${port} não é permitida (só 80 e 443)`);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) !== 0 && isPrivateAddress(host))
      throw new SsrfError(`endereço ${host} é de rede interna`);
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.internal') ||
      host.endsWith('.local')
    ) {
      throw new SsrfError(`o nome ${host} é de rede interna`);
    }
  }
  return url;
}

// --- Busca ---------------------------------------------------------------------------------------------------

export interface HttpFetcherOptions {
  /** Tempo parado: sem nenhum byte por tanto tempo, a conexão cai. */
  timeoutMs?: number;
  /** Prazo da busca inteira (todos os redirecionamentos e o corpo): um servidor que pinga um byte por vez não prende o agente. */
  totalMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  /** SÓ para testes (servidor local): desliga as travas de endereço. Nenhum ponto de entrada o liga. */
  allowPrivate?: boolean;
}

const HTML_TYPES = /^(?:text\/html|application\/xhtml\+xml)\b/i;

export class HttpPageFetcher implements PageFetcher {
  readonly #timeoutMs: number;
  readonly #totalMs: number;
  readonly #maxBytes: number;
  readonly #maxRedirects: number;
  readonly #userAgent: string;
  readonly #allowPrivate: boolean;

  constructor(options: HttpFetcherOptions = {}) {
    this.#timeoutMs = options.timeoutMs ?? 10_000;
    this.#totalMs = options.totalMs ?? 30_000;
    this.#maxBytes = options.maxBytes ?? 2_000_000;
    this.#maxRedirects = options.maxRedirects ?? 3;
    this.#userAgent = options.userAgent ?? 'HomefyBot/1.0 (market research; read-only)';
    this.#allowPrivate = options.allowPrivate ?? false;
  }

  /** O DNS é resolvido AQUI e o endereço conferido é o que a conexão usa. */
  #lookup: net.LookupFunction = (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, '', 4);
      const list = addresses as dns.LookupAddress[];
      const bad = this.#allowPrivate ? undefined : list.find((a) => isPrivateAddress(a.address));
      if (bad)
        return callback(
          new SsrfError(`${hostname} resolve para ${bad.address}, de rede interna`),
          '',
          4,
        );
      if (options.all) return callback(null, list as never, undefined as never);
      const first = list[0] as dns.LookupAddress;
      return callback(null, first.address, first.family);
    });
  };

  async fetch(rawUrl: string, options: { signal?: AbortSignal } = {}): Promise<FetchedPage> {
    let current = assertPublicUrl(rawUrl, { allowPrivate: this.#allowPrivate });
    const deadline = AbortSignal.timeout(this.#totalMs);
    const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
    for (let hop = 0; hop <= this.#maxRedirects; hop += 1) {
      const response = await this.#get(current, signal);
      if (response.status >= 300 && response.status < 400 && response.location) {
        let next: URL;
        try {
          next = new URL(response.location, current);
        } catch {
          throw new SsrfError('redirecionamento para URL inválida');
        }
        current = assertPublicUrl(next.href, { allowPrivate: this.#allowPrivate });
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        throw new FetchError('status', `a página respondeu ${response.status}`);
      }
      if (!HTML_TYPES.test(response.contentType)) {
        throw new FetchError(
          'type',
          `tipo de conteúdo não aceito: ${response.contentType || 'desconhecido'}`,
        );
      }
      return {
        url: current.href,
        status: response.status,
        contentType: response.contentType,
        html: new TextDecoder('utf-8').decode(response.body),
        bytes: response.body.byteLength,
        fetchedAt: new Date(),
        contentHash: createHash('sha256').update(response.body).digest('hex'),
      };
    }
    throw new FetchError('redirects', `mais de ${this.#maxRedirects} redirecionamentos`);
  }

  #get(
    url: URL,
    signal: AbortSignal,
  ): Promise<{ status: number; contentType: string; location: string | null; body: Uint8Array }> {
    const client = url.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let settled = false;
      // A promessa se resolve UMA vez, e a conexão é derrubada SEM passar erro (o motivo vai a quem espera): passar um erro a
      // `destroy` depois da resposta faz o Node emiti-lo onde ninguém escuta, e o processo cai.
      const succeed = (value: {
        status: number;
        contentType: string;
        location: string | null;
        body: Uint8Array;
      }): void => {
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
          lookup: this.#lookup,
          headers: {
            'user-agent': this.#userAgent,
            accept: 'text/html,application/xhtml+xml',
            'accept-encoding': 'identity',
          },
          timeout: this.#timeoutMs,
          signal,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const location = typeof res.headers.location === 'string' ? res.headers.location : null;
          res.on('error', (error) => fail(new FetchError('network', error.message)));
          if (status >= 300 && status < 400) {
            res.resume();
            succeed({ status, contentType: '', location, body: new Uint8Array() });
            return;
          }
          const contentType = String(res.headers['content-type'] ?? '');
          if (status < 200 || status >= 300 || !HTML_TYPES.test(contentType)) {
            res.resume();
            succeed({ status, contentType, location: null, body: new Uint8Array() });
            return;
          }
          const declared = Number(res.headers['content-length']);
          if (Number.isFinite(declared) && declared > this.#maxBytes) {
            fail(
              new FetchError(
                'size',
                `a página declara ${declared} bytes (limite ${this.#maxBytes})`,
              ),
            );
            return;
          }
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > this.#maxBytes) {
              fail(new FetchError('size', `a página passou de ${this.#maxBytes} bytes`));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () =>
            succeed({ status, contentType, location: null, body: Buffer.concat(chunks) }),
          );
          res.on('close', () => {
            if (!res.complete)
              fail(new FetchError('network', 'a conexão caiu antes do fim da página'));
          });
        },
      );
      request.on('timeout', () =>
        fail(new FetchError('timeout', `sem resposta por ${this.#timeoutMs} ms`)),
      );
      request.on('error', (error) => {
        if (error instanceof SsrfError || error instanceof FetchError) fail(error);
        else if (signal.aborted)
          fail(new FetchError('timeout', 'busca cancelada ou prazo total esgotado'));
        else fail(new FetchError('network', error.message));
      });
      request.end();
    });
  }
}
