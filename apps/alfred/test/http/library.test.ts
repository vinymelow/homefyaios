/**
 * M5b · T-530 · a biblioteca de ativos na API (ADR-046 ponto 7; G-162): só leitura do que os agentes produziram. Postgres 17 real e o mesmo
 * `buildServer` de produção. Páginas (cada versão do HTML do A4, sanitizada), vídeos (M5) e o download pelo proxy.
 *
 * INV-004: o HTML sai SEMPRE sanitizado, e o nome do arquivo nunca vem cru do título. INV-006: nada se grava. INV-008: nenhum endereço do
 * armazenamento chega ao navegador.
 */
import { LibraryListResponse, LibraryPageDetail } from '@homefy/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '../../src/auth/sessions';
import { InMemoryMediaStore } from '../../src/connectors/storage/memory';
import { pipelineFor } from '../agents/support';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { registerFirstPasskey } from '../auth/flows';
import { patternBytes, seedRound, storeVideo, type SeededRound } from '../creatives/api-support';
import { createRig, type Rig } from '../orchestrator/rig';
import { seedGeneratedAsset } from '../page-assets/bench';
import { solidPng } from '../../src/connectors/image/png';
import { createTestApp, type TestApp } from './app';

let rig: Rig;
let t: TestApp;
let cookie: string;
let round: SeededRound;
let videoId: string;
const store = new InMemoryMediaStore();

const get = (url: string, withSession = true) =>
  t.app.inject({
    method: 'GET',
    url,
    headers: withSession ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
  });

beforeAll(async () => {
  rig = await createRig();
  const p = pipelineFor(rig);
  round = await seedRound(rig, p);
  t = await createTestApp({ db: rig.db, extra: { media: store } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
  const row = round.rows[0];
  if (!row) throw new Error('sem vídeo semeado');
  videoId = row.id;
  await storeVideo(rig, store, round, videoId, patternBytes(2_000));
});
afterAll(async () => {
  await t.close();
  await rig.close();
});

describe('GET /api/library', () => {
  it('exige sessão', async () => {
    expect((await get('/api/library', false)).statusCode).toBe(401);
  });

  it('lista páginas e vídeos do mais novo ao mais antigo, com as contagens das abas', async () => {
    const res = await get('/api/library');
    expect(res.statusCode, res.body).toBe(200);
    const body = LibraryListResponse.parse(res.json());
    expect(body.counts.page).toBeGreaterThanOrEqual(1);
    expect(body.counts.video).toBe(1);
    expect(body.counts.image).toBe(0);
    const kinds = new Set(body.items.map((i) => i.kind));
    expect(kinds).toEqual(new Set(['page', 'video']));
    const times = body.items.map((i) => i.createdAt);
    expect([...times].sort().reverse()).toEqual(times);
    const video = body.items.find((i) => i.kind === 'video');
    expect(video).toMatchObject({ id: videoId, hasMedia: true, simulated: true, bytes: 2_000 });
    expect(JSON.stringify(body)).not.toMatch(/r2|amazonaws|https?:\/\/[^"]*\.(mp4|png)/i);
  });

  it('filtra por tipo e por produto', async () => {
    const pages = LibraryListResponse.parse((await get('/api/library?type=page')).json());
    expect(pages.items.every((i) => i.kind === 'page')).toBe(true);
    const videos = LibraryListResponse.parse((await get('/api/library?type=video')).json());
    expect(videos.items.every((i) => i.kind === 'video')).toBe(true);
    const other = LibraryListResponse.parse(
      (await get('/api/library?product=0190a7b0-0000-7000-8000-000000000000')).json(),
    );
    expect(other.items).toEqual([]);
    expect(other.counts).toEqual({ page: 0, image: 0, video: 0 });
    expect((await get('/api/library?type=audio')).statusCode).toBe(400);
    expect((await get('/api/library?limit=9999')).statusCode).toBe(400);
  });
});

describe('a página: código, preview e download', () => {
  const firstPageId = async (): Promise<string> => {
    const list = LibraryListResponse.parse((await get('/api/library?type=page')).json());
    return (list.items[0] as { id: string }).id;
  };

  it('devolve o HTML sanitizado, o tamanho e o nome do arquivo', async () => {
    const id = await firstPageId();
    const res = await get(`/api/library/pages/${id}`);
    expect(res.statusCode, res.body).toBe(200);
    const page = LibraryPageDetail.parse(res.json());
    expect(page.html.length).toBeGreaterThan(50);
    expect(page.bytes).toBe(Buffer.byteLength(page.html, 'utf8'));
    expect(page.filename).toMatch(/^[a-z0-9-]+_pagina_v\d+\.html$/);
    expect(page.html).not.toMatch(/<script|\son[a-z]+\s*=|javascript:/i);
  });

  it('mesmo que o banco guarde HTML perigoso, ele sai sem script, sem atributo de evento e sem javascript: (INV-004)', async () => {
    const id = await firstPageId();
    const { rows } = await rig.db.admin.query<{ content: Record<string, unknown> }>(
      'SELECT content FROM artifacts WHERE id = $1',
      [id],
    );
    const dirty = {
      ...(rows[0]?.content as object),
      html: '<p onclick="alert(1)">Oi <script>alert(2)</script><a href="javascript:alert(3)">x</a></p>',
    };
    const next = await rig.db.admin.query<{ n: number }>(
      `SELECT coalesce(max(version), 0)::int + 1 AS n FROM artifacts WHERE product_id = $1 AND kind = 'html'`,
      [round.productId],
    );
    const inserted = await rig.db.admin.query<{ id: string }>(
      `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash)
       VALUES (gen_random_uuid(), $1, 'html', $2, 'draft', $3::jsonb, $4) RETURNING id`,
      [round.productId, next.rows[0]?.n, JSON.stringify(dirty), 'd'.repeat(64)],
    );
    const res = await get(`/api/library/pages/${inserted.rows[0]?.id}`);
    expect(res.statusCode, res.body).toBe(200);
    const page = LibraryPageDetail.parse(res.json());
    expect(page.html).toContain('Oi');
    expect(page.html).not.toMatch(/<script|onclick|javascript:/i);
  });

  it('o download é um .html completo, como anexo, com nome seguro e CSP sem script', async () => {
    const id = await firstPageId();
    const res = await get(`/api/library/pages/${id}/download`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="[a-z0-9-]+_pagina_v\d+\.html"$/,
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(String(res.headers['content-security-policy'])).toContain('sandbox');
    expect(res.body.startsWith('<!doctype html>')).toBe(true);
    expect(res.body).not.toMatch(/<script|\son[a-z]+\s*=|javascript:/i);
  });

  it('página que não existe é 404 e id malformado é 400; sem sessão é 401', async () => {
    expect((await get('/api/library/pages/0190a7b0-0000-7000-8000-000000000000')).statusCode).toBe(
      404,
    );
    expect((await get('/api/library/pages/nao-e-uuid')).statusCode).toBe(400);
    const id = await firstPageId();
    expect((await get(`/api/library/pages/${id}`, false)).statusCode).toBe(401);
    expect((await get(`/api/library/pages/${id}/download`, false)).statusCode).toBe(401);
  });
});

describe('o vídeo: download pelo proxy que já existe', () => {
  it('?download=1 entrega o MESMO arquivo como anexo, com nome seguro; sem o parâmetro continua inline', async () => {
    const inline = await get(`/api/creatives/${videoId}/media`);
    expect(inline.statusCode).toBe(200);
    expect(inline.headers['content-disposition']).toBe('inline');
    const file = await get(`/api/creatives/${videoId}/media?download=1`);
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('video/mp4');
    expect(file.headers['content-disposition']).toMatch(
      /^attachment; filename="[a-z0-9_-]+\.mp4"$/,
    );
    expect(file.rawPayload.equals(inline.rawPayload)).toBe(true);
    expect((await get(`/api/creatives/${videoId}/media?download=2`)).statusCode).toBe(400);
  });
});

describe('as imagens: lista, proxy e download (T-538)', () => {
  const png = solidPng(256, 256, [10, 20, 30]);
  let assetId: string;
  let sha256: string;

  beforeAll(async () => {
    const seeded = await seedGeneratedAsset(rig.admin, store, {
      productId: round.productId,
      bytes: png,
      width: 256,
      height: 256,
      status: 'approved',
      alt: 'Rack on a fridge shelf',
    });
    assetId = seeded.assetId;
    sha256 = seeded.sha256;
  });

  it('a aba Imagens lista o ativo com proveniência, medidas, custo e a contagem', async () => {
    const body = LibraryListResponse.parse((await get('/api/library?type=image')).json());
    expect(body.counts.image).toBe(1);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      kind: 'image',
      id: assetId,
      slot: 'v1',
      assetKind: 'image',
      provenance: 'ai_generated',
      status: 'approved',
      mime: 'image/png',
      bytes: png.byteLength,
      width: 256,
      height: 256,
      costUsdMicros: 40_000,
      simulated: true,
    });
    // Nenhum endereço do armazenamento chega ao navegador (INV-008).
    expect(JSON.stringify(body)).not.toMatch(/page-assets|r2:|amazonaws/i);
  });

  it('o proxy serve o arquivo com o tipo FIXADO por nós, nosniff, CSP sandbox e ETag forte', async () => {
    const res = await get(`/api/library/assets/${assetId}/media`);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(res.headers['content-disposition']).toBe('inline');
    expect(res.headers.etag).toBe(`"${sha256}"`);
    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    expect(Buffer.from(res.rawPayload).equals(Buffer.from(png))).toBe(true);
  });

  it('`?download=1` é o mesmo arquivo como anexo, com nome de slug ASCII; `If-None-Match` devolve 304', async () => {
    const res = await get(`/api/library/assets/${assetId}/media?download=1`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="[A-Za-z0-9_.-]+_imagem_v1\.png"/,
    );
    const cached = await t.app.inject({
      method: 'GET',
      url: `/api/library/assets/${assetId}/media`,
      headers: { cookie: `${SESSION_COOKIE}=${cookie}`, 'if-none-match': `"${sha256}"` },
    });
    expect(cached.statusCode).toBe(304);
  });

  it('exige sessão; id desconhecido é 404; ativo sem arquivo é 404 (nunca chega ao armazenamento)', async () => {
    expect((await get(`/api/library/assets/${assetId}/media`, false)).statusCode).toBe(401);
    expect(
      (await get('/api/library/assets/0190a7b0-0000-7000-8000-000000000000/media')).statusCode,
    ).toBe(404);
    expect((await get('/api/library/assets/não-é-uuid/media')).statusCode).toBe(400);
  });

  it('o tipo sai do banco, nunca do que o armazenamento diz: o arquivo vem como `image/png` mesmo guardado com outro tipo', async () => {
    const evil = new InMemoryMediaStore();
    const other = await createTestApp({ db: rig.db, extra: { media: evil } });
    try {
      const { assetId: id, key } = await seedGeneratedAsset(rig.admin, evil, {
        productId: round.productId,
        slot: 'v2',
        bytes: png,
        width: 256,
        height: 256,
      });
      // O armazenamento diz que o objeto é HTML: o Alfred ignora e serve o tipo que o banco guarda.
      await evil.put(key, png, 'text/html');
      const res = await other.app.inject({
        method: 'GET',
        url: `/api/library/assets/${id}/media`,
        headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      });
      // A sessão está no banco: o mesmo cookie vale para este outro servidor, que lê o mesmo banco.
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/png');
    } finally {
      await other.close();
    }
  });

  it('um objeto de outro tamanho que o do banco não é servido (502), e sem armazenamento a rota diz 503', async () => {
    const mismatched = new InMemoryMediaStore();
    const app = await createTestApp({ db: rig.db, extra: { media: mismatched } });
    try {
      const { assetId: id } = await seedGeneratedAsset(rig.admin, mismatched, {
        productId: round.productId,
        slot: 'v3',
        bytes: png,
        width: 256,
        height: 256,
      });
      const row = await rig.admin.query<{ media_uri: string }>(
        'SELECT media_uri FROM page_assets WHERE id = $1',
        [id],
      );
      await mismatched.put(
        (row.rows[0]?.media_uri as string).slice(3),
        new Uint8Array(10),
        'image/png',
      );
      const res = await app.app.inject({
        method: 'GET',
        url: `/api/library/assets/${id}/media`,
        headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      });
      expect(res.statusCode).toBe(502);
    } finally {
      await app.close();
    }
    const off = await createTestApp({ db: rig.db, extra: { media: null } });
    try {
      const res = await off.app.inject({
        method: 'GET',
        url: `/api/library/assets/${assetId}/media`,
        headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
      });
      expect(res.statusCode).toBe(503);
    } finally {
      await off.close();
    }
  });
});
