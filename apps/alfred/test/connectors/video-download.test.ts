/**
 * O download do vídeo (M5; ADR-041, ponto 5; INV-004): o endereço vem na resposta do provedor, ou seja, de FORA. Só vale se o host
 * estiver na lista do provedor, se for https (e não resolver para rede interna), e cada redirecionamento passa pelas mesmas travas.
 * Os cabeçalhos com a chave só vão enquanto o destino é da MESMA origem do primeiro pedido. Os servidores abaixo são locais
 * (`allowPrivate`, que só os serviços falsos e os testes ligam); a trava de rede interna é testada à parte, com `allowPrivate` falso.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadVideo, hostAllowed } from '../../src/connectors/video/download';
import { VideoProviderError } from '../../src/connectors/video/errors';
import { guardedLookup, SsrfError } from '../../src/lib/ssrf';

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

const servers: Server[] = [];
async function serve(handler: Handler): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise<void>((resolve) => {
          s.closeAllConnections();
          s.close(() => resolve());
        }),
    ),
  );
});

const BYTES = Buffer.from('0123456789abcdef');
const mp4 = (_req: IncomingMessage, res: ServerResponse): void => {
  res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(BYTES.length) });
  res.end(BYTES);
};

const options = {
  provider: 'teste',
  allowedHosts: ['127.0.0.1'],
  allowPrivate: true,
  maxBytes: 1_000,
};

const failure = async (promise: Promise<unknown>): Promise<VideoProviderError> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(VideoProviderError);
    return error as VideoProviderError;
  }
  throw new Error('era para recusar');
};

describe('hostAllowed', () => {
  it('host exato, subdomínios com ponto na frente, ponto final do DNS e caixa', () => {
    expect(hostAllowed('cdn.klingai.com', ['.klingai.com'])).toBe(true);
    expect(hostAllowed('klingai.com', ['.klingai.com'])).toBe(true);
    expect(hostAllowed('CDN.KLINGAI.COM.', ['.klingai.com'])).toBe(true);
    expect(hostAllowed('api.example.com', ['api.example.com'])).toBe(true);
  });

  it('não confunde o sufixo com outro domínio', () => {
    expect(hostAllowed('evilklingai.com', ['.klingai.com'])).toBe(false);
    expect(hostAllowed('klingai.com.evil.example', ['.klingai.com'])).toBe(false);
    expect(hostAllowed('sub.api.example.com', ['api.example.com'])).toBe(false);
    expect(hostAllowed('x.com', [])).toBe(false);
  });
});

describe('downloadVideo', () => {
  it('baixa o vídeo inteiro de um host permitido', async () => {
    const base = await serve(mp4);
    const out = await downloadVideo(`${base}/v.mp4`, options);
    expect(Buffer.from(out.bytes)).toEqual(BYTES);
    expect(out.contentType).toBe('video/mp4');
    expect(out.finalUrl).toBe(`${base}/v.mp4`);
  });

  it('manda os cabeçalhos pedidos (a chave do Veo) ao primeiro destino', async () => {
    let seen: string | undefined;
    const base = await serve((req, res) => {
      seen = req.headers['x-goog-api-key'] as string | undefined;
      mp4(req, res);
    });
    await downloadVideo(`${base}/v.mp4`, { ...options, headers: { 'x-goog-api-key': 'k-test' } });
    expect(seen).toBe('k-test');
  });

  it('host fora da lista é barrado antes de abrir a conexão', async () => {
    let hit = false;
    const base = await serve((req, res) => {
      hit = true;
      mp4(req, res);
    });
    const error = await failure(
      downloadVideo(`${base}/v.mp4`, { ...options, allowedHosts: ['.klingai.com'] }),
    );
    expect(error.reason).toBe('bad_destination');
    expect(error.message).not.toContain('127.0.0.1');
    expect(hit).toBe(false);
  });

  it('sem `allowPrivate`: http, IP de rede interna, localhost e porta fora de 80/443 são barrados', async () => {
    const strict = {
      provider: 'teste',
      allowedHosts: [
        '127.0.0.1',
        'localhost',
        '169.254.169.254',
        'metadata.internal',
        'cdn.example.com',
      ],
      maxBytes: 1_000,
    };
    for (const url of [
      'http://cdn.example.com/v.mp4',
      'https://127.0.0.1/v.mp4',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/v.mp4',
      'https://localhost/v.mp4',
      'https://metadata.internal/v.mp4',
      'https://cdn.example.com:8443/v.mp4',
      'ftp://cdn.example.com/v.mp4',
      'https://user:pass@cdn.example.com/v.mp4',
      'file:///etc/passwd',
    ]) {
      expect((await failure(downloadVideo(url, strict))).reason, url).toBe('bad_destination');
    }
  });

  it('segue um redirecionamento do mesmo host e leva os cabeçalhos junto', async () => {
    let seen: string | undefined;
    const base = await serve((req, res) => {
      if (req.url === '/start') {
        res.writeHead(302, { location: '/final.mp4' });
        res.end();
        return;
      }
      seen = req.headers['x-goog-api-key'] as string | undefined;
      mp4(req, res);
    });
    const out = await downloadVideo(`${base}/start`, {
      ...options,
      headers: { 'x-goog-api-key': 'k-test' },
    });
    expect(out.finalUrl).toBe(`${base}/final.mp4`);
    expect(seen).toBe('k-test');
  });

  it('redirecionamento para OUTRA origem (outra porta) é seguido só se o host for permitido, e SEM a chave', async () => {
    let seen: string | undefined = 'não chegou';
    const other = await serve((req, res) => {
      seen = req.headers['x-goog-api-key'] as string | undefined;
      mp4(req, res);
    });
    const first = await serve((_req, res) => {
      res.writeHead(302, { location: `${other}/v.mp4` });
      res.end();
    });
    const out = await downloadVideo(`${first}/start`, {
      ...options,
      headers: { 'x-goog-api-key': 'k-test' },
    });
    expect(Buffer.from(out.bytes)).toEqual(BYTES);
    expect(seen).toBeUndefined();
  });

  it('redirecionamento para host fora da lista é barrado', async () => {
    const first = await serve((_req, res) => {
      res.writeHead(302, { location: 'https://evil.example.com/v.mp4' });
      res.end();
    });
    expect((await failure(downloadVideo(`${first}/start`, options))).reason).toBe(
      'bad_destination',
    );
  });

  it('a resolução de nomes recusa o que aponta para rede interna (DNS rebinding), a menos que o serviço seja uma falsa', async () => {
    const resolve = (allowPrivate: boolean) =>
      new Promise<unknown>((ok, fail) => {
        guardedLookup(allowPrivate)('localhost', {}, (error, address) =>
          error ? fail(error) : ok(address),
        );
      });
    await expect(resolve(false)).rejects.toBeInstanceOf(SsrfError);
    await expect(resolve(true)).resolves.toMatch(/^(127\.0\.0\.1|::1)$/);
  });

  it('mais de 3 redirecionamentos é barrado (laço)', async () => {
    const base = await serve((_req, res) => {
      res.writeHead(302, { location: '/again' });
      res.end();
    });
    const error = await failure(downloadVideo(`${base}/start`, options));
    expect(error.reason).toBe('bad_destination');
    expect(error.message).toMatch(/redirecionamentos/);
  });

  it('o tipo de conteúdo precisa ser de vídeo (ou binário genérico): HTML não é vídeo', async () => {
    const html = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>login</html>');
    });
    expect((await failure(downloadVideo(`${html}/v`, options))).reason).toBe('not_a_video');
    const generic = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(BYTES);
    });
    expect(Buffer.from((await downloadVideo(`${generic}/v`, options)).bytes)).toEqual(BYTES);
  });

  it('tamanho acima do limite é `too_large`, declarado ou não (e a leitura para)', async () => {
    const declared = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': '5000' });
      res.end(Buffer.alloc(5000));
    });
    expect((await failure(downloadVideo(`${declared}/v`, options))).reason).toBe('too_large');
    const streamed = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      res.write(Buffer.alloc(600));
      res.end(Buffer.alloc(600));
    });
    expect((await failure(downloadVideo(`${streamed}/v`, options))).reason).toBe('too_large');
  });

  it('status de erro: 404 e 410 são `rejected`; 5xx é `unavailable`', async () => {
    for (const [status, reason] of [
      [404, 'rejected'],
      [410, 'rejected'],
      [500, 'unavailable'],
      [503, 'unavailable'],
    ] as const) {
      const base = await serve((_req, res) => {
        res.writeHead(status);
        res.end();
      });
      expect((await failure(downloadVideo(`${base}/v`, options))).reason, String(status)).toBe(
        reason,
      );
    }
  });

  it('conexão que cai no meio do arquivo é `network`; silêncio além do prazo parado é `timeout`', async () => {
    const dropped = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': '1000' });
      res.write(Buffer.alloc(100));
      setTimeout(() => res.destroy(), 20);
    });
    expect((await failure(downloadVideo(`${dropped}/v`, options))).reason).toBe('network');
    const silent = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': '1000' });
      res.write(Buffer.alloc(10));
    });
    const error = await failure(downloadVideo(`${silent}/v`, { ...options, idleTimeoutMs: 100 }));
    expect(error.reason).toBe('timeout');
  });
});
