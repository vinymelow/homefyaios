/**
 * M5 · T-510 · `GET /api/creatives/:id/media`: o proxy do vídeo (ADR-041 ponto 6). O Jarvis toca o vídeo por aqui e só por aqui: atrás
 * da sessão, com a credencial de LEITURA do armazenamento, `Content-Type: video/mp4` FIXO (nunca o que o armazenamento diz),
 * `nosniff`, `Range` de um trecho e o corpo lido em janelas. Postgres 17 real, o mesmo `buildServer` de produção.
 *
 * INV-004: todo byte do armazenamento é conteúdo não confiável, só servido como vídeo. INV-006: a rota só lê. INV-008: nenhuma
 * credencial, endereço ou texto do armazenamento chega ao navegador nem à mensagem de erro.
 */
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MediaStoreError } from '../../src/connectors/storage/errors';
import { InMemoryMediaStore } from '../../src/connectors/storage/memory';
import type {
  MediaHead,
  MediaObject,
  MediaRange,
  MediaReader,
} from '../../src/connectors/storage/types';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { registerFirstPasskey } from '../auth/flows';
import { SESSION_COOKIE } from '../../src/auth/sessions';
import { pipelineFor } from '../agents/support';
import { createRig, type Rig } from '../orchestrator/rig';
import { patternBytes, seedRound, storeVideo, type SeededRound } from '../creatives/api-support';
import { generate } from '../creatives/run-support';
import { createTestApp, type TestApp } from './app';

const WINDOW = 1_000;
const SIZE = 3_500; // 4 janelas de 1000 (a última com 500)

/** Um leitor que conta os pedidos e pode mentir sobre o objeto (a resposta do armazenamento é dado de fora). */
class SpyReader implements MediaReader {
  gets: MediaRange[] = [];
  /** O tipo que o "armazenamento" diz ter: o proxy nunca o repete. */
  contentType: string | null = 'text/html; charset=utf-8';
  /** Muda o tamanho total que o armazenamento diz ter. */
  totalOverride: number | null = null;
  missing = false;
  failWith: MediaStoreError | null = null;
  delayMs = 0;
  constructor(private readonly inner: InMemoryMediaStore) {}
  head(key: string): Promise<MediaHead | null> {
    return this.inner.head(key);
  }
  async get(key: string, range?: MediaRange): Promise<MediaObject | null> {
    if (range) this.gets.push(range);
    if (this.failWith) throw this.failWith;
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    if (this.missing) return null;
    const found = await this.inner.get(key, range);
    if (found === null) return null;
    return {
      ...found,
      contentType: this.contentType,
      totalBytes: this.totalOverride ?? found.totalBytes,
    };
  }
}

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
let t: TestApp;
let cookie: string;
let round: SeededRound;
/** O vídeo de 3500 bytes (4 janelas) e um de 1 MB (1000 janelas), guardados uma vez: o arquivo de um vídeo nunca muda. */
let main: { id: string; key: string; sha256: string };
let big: { id: string; key: string; sha256: string };

const store = new InMemoryMediaStore();
const spy = new SpyReader(store);
const bytes = patternBytes(SIZE);

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
  round = await seedRound(rig, p);
  t = await createTestApp({ db: rig.db, extra: { media: spy, mediaWindowBytes: WINDOW } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
  main = await video(0, bytes);
  big = await video(1, patternBytes(1_000_000, 11));
});
afterAll(async () => {
  await t.close();
  await rig.close();
});

/** O vídeo `index` da rodada, guardado no armazenamento sob a chave que o X5 usaria. */
async function video(
  index: number,
  content: Uint8Array,
): Promise<{ id: string; key: string; sha256: string }> {
  const row = round.rows[index];
  if (!row) throw new Error('acabaram os vídeos semeados');
  return { id: row.id, ...(await storeVideo(rig, store, round, row.id, content)) };
}

const fetchMedia = (
  id: string,
  headers: Record<string, string> = {},
  method: 'GET' | 'HEAD' = 'GET',
) => {
  spy.gets = [];
  return t.app.inject({
    method,
    url: `/api/creatives/${id}/media`,
    headers: { cookie: `${SESSION_COOKIE}=${cookie}`, ...headers },
  });
};

const problem = (res: { json(): unknown }): { code: string; detail: string } =>
  res.json() as { code: string; detail: string };

describe('quem pode ver e o que existe', () => {
  it('exige sessão', async () => {
    const { id } = main;
    const res = await t.app.inject({ method: 'GET', url: `/api/creatives/${id}/media` });
    expect(res.statusCode).toBe(401);
    expect(res.rawPayload.byteLength).toBeLessThan(2_000); // um problema JSON, nunca o vídeo
  });

  it('id malformado é 400; vídeo que não existe é 404', async () => {
    expect((await fetchMedia('nao-e-uuid')).statusCode).toBe(400);
    const missing = await fetchMedia('0190a7b0-0000-7000-8000-000000000000');
    expect(missing.statusCode).toBe(404);
    expect(problem(missing).code).toBe('creative.not_found');
  });

  it('vídeo que ainda não tem arquivo é 404 dizendo isso, sem tocar no armazenamento', async () => {
    const row = round.rows[14] as { id: string }; // ninguém usa o último: continua `requested`
    const res = await fetchMedia(row.id);
    expect(res.statusCode).toBe(404);
    expect(problem(res)).toMatchObject({ code: 'creative.no_media' });
    expect(problem(res).detail).toMatch(/ainda não tem arquivo/);
    expect(spy.gets).toEqual([]);
  });
});

describe('o vídeo inteiro', () => {
  it('200 com o tipo FIXO, nosniff, ETag do hash, Accept-Ranges e o corpo exato, lido em janelas', async () => {
    const { id, sha256 } = main;
    const res = await fetchMedia(id);
    expect(res.statusCode, res.body).toBe(200);
    // O armazenamento disse `text/html`: o proxy nunca repete o que ele diz.
    expect(res.headers['content-type']).toBe('video/mp4');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.headers['content-length']).toBe(String(SIZE));
    expect(res.headers.etag).toBe(`"${sha256}"`);
    expect(res.headers['content-disposition']).toBe('inline');
    expect(res.headers['cache-control']).toMatch(/^private,/);
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(res.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(Buffer.compare(res.rawPayload, Buffer.from(bytes))).toBe(0);
    // 3500 bytes em janelas de 1000: quatro pedidos, nunca o arquivo de uma vez.
    expect(spy.gets).toEqual([
      { start: 0, end: 999 },
      { start: 1000, end: 1999 },
      { start: 2000, end: 2999 },
      { start: 3000, end: 3499 },
    ]);
  });

  it('HEAD diz o tamanho e não lê nada do armazenamento', async () => {
    const { id } = main;
    const res = await fetchMedia(id, {}, 'HEAD');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-length']).toBe(String(SIZE));
    expect(res.headers['content-type']).toBe('video/mp4');
    expect(res.rawPayload.byteLength).toBe(0);
    expect(spy.gets).toEqual([]);
  });
});

describe('Range: o que o <video> pede para tocar e pular', () => {
  it.each([
    ['um trecho no começo', 'bytes=0-99', 0, 99],
    ['um trecho que cruza janelas', 'bytes=900-2100', 900, 2100],
    ['do meio ao fim', 'bytes=3000-', 3000, 3499],
    ['os últimos 100 bytes', 'bytes=-100', 3400, 3499],
    ['o fim passa do arquivo', 'bytes=3400-99999', 3400, 3499],
    ['um byte só', 'bytes=1234-1234', 1234, 1234],
  ])('206 · %s', async (_label, range, start, end) => {
    const { id } = main;
    const res = await fetchMedia(id, { range });
    expect(res.statusCode, res.body).toBe(206);
    expect(res.headers['content-range']).toBe(`bytes ${start}-${end}/${SIZE}`);
    expect(res.headers['content-length']).toBe(String(end - start + 1));
    expect(res.headers['content-type']).toBe('video/mp4');
    expect(Buffer.compare(res.rawPayload, Buffer.from(bytes.slice(start, end + 1)))).toBe(0);
    // Só se pede ao armazenamento o que o navegador pediu (em janelas), nunca o arquivo todo.
    const asked = spy.gets.reduce((sum, g) => sum + (g.end ?? 0) - g.start + 1, 0);
    expect(asked).toBe(end - start + 1);
  });

  it('416 quando o trecho não existe, com o tamanho no Content-Range e sem ler o armazenamento', async () => {
    const { id } = main;
    const res = await fetchMedia(id, { range: `bytes=${SIZE}-` });
    expect(res.statusCode).toBe(416);
    expect(res.headers['content-range']).toBe(`bytes */${SIZE}`);
    expect(problem(res).code).toBe('creatives.range_not_satisfiable');
    expect(spy.gets).toEqual([]);
  });

  it.each([
    ['outra unidade', 'items=0-5'],
    ['vários trechos', 'bytes=0-1,5-6'],
    ['fim antes do começo', 'bytes=200-100'],
  ])('o que o servidor pode ignorar vira 200 com o vídeo inteiro: %s', async (_label, range) => {
    const { id } = main;
    const res = await fetchMedia(id, { range });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-length']).toBe(String(SIZE));
    expect(Buffer.compare(res.rawPayload, Buffer.from(bytes))).toBe(0);
  });
});

describe('cache: o arquivo nunca muda (o hash está na chave)', () => {
  it('If-None-Match com o ETag é 304, sem corpo e sem ler o armazenamento', async () => {
    const { id, sha256 } = main;
    const res = await fetchMedia(id, { 'if-none-match': `"${sha256}"` });
    expect(res.statusCode).toBe(304);
    expect(res.rawPayload.byteLength).toBe(0);
    expect(spy.gets).toEqual([]);
    const other = await fetchMedia(id, { 'if-none-match': `"${'0'.repeat(64)}"` });
    expect(other.statusCode).toBe(200);
  });

  it('If-Range com o ETag certo respeita o Range; com outro, manda o arquivo inteiro', async () => {
    const { id, sha256 } = main;
    const same = await fetchMedia(id, { range: 'bytes=0-9', 'if-range': `"${sha256}"` });
    expect(same.statusCode).toBe(206);
    const stale = await fetchMedia(id, { range: 'bytes=0-9', 'if-range': `"${'0'.repeat(64)}"` });
    expect(stale.statusCode).toBe(200);
    expect(stale.headers['content-length']).toBe(String(SIZE));
  });
});

describe('o armazenamento é dado de fora (INV-004): o que não confere não é servido', () => {
  it('um media_uri que não é uma chave de vídeo válida nunca chega ao armazenamento', async () => {
    const row = round.rows[2] as { id: string };
    // O X5 grava `r2:creatives/<produto>/<criativo>/<sha256>.mp4`; um caminho com `..` não é uma chave.
    await generate(rig, row.id, { mediaUri: 'r2:creatives/../../etc/passwd', bytes: SIZE });
    const res = await fetchMedia(row.id);
    expect(res.statusCode).toBe(404);
    expect(problem(res).code).toBe('creative.no_media');
    expect(spy.gets).toEqual([]);
  });

  it('o objeto sumiu do armazenamento: 404 dizendo isso', async () => {
    const { id } = main;
    spy.missing = true;
    try {
      const res = await fetchMedia(id);
      expect(res.statusCode).toBe(404);
      expect(problem(res).detail).toMatch(/não foi encontrado no armazenamento/);
    } finally {
      spy.missing = false;
    }
  });

  it('o armazenamento diz outro tamanho que o do banco: 502 genérico, sem repetir nada dele', async () => {
    const { id } = main;
    spy.totalOverride = SIZE + 1;
    try {
      const res = await fetchMedia(id);
      expect(res.statusCode).toBe(502);
      expect(problem(res).code).toBe('creatives.media_unreadable');
      expect(problem(res).detail).not.toMatch(/armazenamento|tamanho/i);
    } finally {
      spy.totalOverride = null;
    }
  });

  it('o armazenamento fora do ar: 502, e a mensagem dele (que pode ter endereço e chave) fica só no log', async () => {
    const { id } = main;
    const leak = 'https://conta-secreta.r2.cloudflarestorage.com/segredo-abcdef';
    spy.failWith = new MediaStoreError('unavailable', `falhou em ${leak}`, { status: 503 });
    try {
      const res = await fetchMedia(id);
      expect(res.statusCode).toBe(502);
      expect(res.body).not.toContain('conta-secreta');
      expect(res.body).not.toContain('segredo-abcdef');
      expect(t.log.text()).not.toContain('segredo-abcdef');
    } finally {
      spy.failWith = null;
    }
  });
});

describe('sem armazenamento configurado', () => {
  it('503 em português (INV-011: sem armazenamento, sem vídeo na tela), e o resto da API segue', async () => {
    const { id } = main;
    const off = await createTestApp({ db: rig.db, extra: { media: null } });
    try {
      // A sessão está no banco: o mesmo cookie vale para este outro servidor, que lê o mesmo banco.
      const res = await off.app.inject({
        method: 'GET',
        url: `/api/creatives/${id}/media`,
        headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      });
      expect(res.statusCode).toBe(503);
      expect(problem(res).code).toBe('creatives.media_unavailable');
      expect(problem(res).detail).toMatch(/não está configurado/);
    } finally {
      await off.close();
    }
  });
});

describe('o navegador que desiste no meio', () => {
  it('a conexão fechada para a leitura do armazenamento (a memória e o R2 não são gastos à toa)', async () => {
    const { id } = big; // 1000 janelas de 1000 bytes
    spy.delayMs = 10;
    spy.gets = [];
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = t.app.server.address() as AddressInfo;
    try {
      await new Promise<void>((resolve, reject) => {
        const req = httpRequest(
          {
            host: '127.0.0.1',
            port,
            path: `/api/creatives/${id}/media`,
            headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
          },
          (res) => {
            res.once('data', () => {
              req.destroy(); // o <video> foi fechado depois do primeiro pedaço
              resolve();
            });
            res.once('error', () => undefined);
          },
        );
        req.on('error', (error) => {
          if ((error as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(error);
        });
        req.end();
      });
      await new Promise((r) => setTimeout(r, 400));
      const seen = spy.gets.length;
      await new Promise((r) => setTimeout(r, 400));
      // Parou: sem o cancelamento seriam ~100 pedidos em 800 ms (10 ms cada); com ele, poucos e sem crescer.
      expect(spy.gets.length).toBe(seen);
      expect(seen).toBeLessThan(20);
    } finally {
      spy.delayMs = 0;
    }
  });
});
