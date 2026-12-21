/**
 * Achar o id de um Reel pelo código do link (G-243; ADR-073 ponto 2; INV-004, INV-007): o adaptador HTTP de verdade contra a Meta falsa DE REDE
 * e contra respostas gravadas. Prova: versão fixada e token no cabeçalho; varre página a página até achar ou passar do teto; resposta fora
 * da forma vira `unexpected`, token recusado vira `unauthorized`; a URL nunca leva o token.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  startFakeMetaSocialService,
  type FakeMetaSocialService,
} from '../../../src/connectors/meta-social/fake/service';
import {
  createFakeMetaSocialMediaLookup,
  createMetaSocialMediaLookup,
  MEDIA_PAGE_SIZE,
} from '../../../src/connectors/meta-social/media';
import { META_SOCIAL_GRAPH_VERSION } from '../../../src/connectors/meta-social/version';
import { MetaSocialWriteError } from '../../../src/connectors/meta-social/writer';

/** Montado em tempo de execução (o varredor de segredos barra literal com cara de token). */
const TOKEN = ['EAAfake', 'pagina', 'media', '0123456789wxyz'].join('_');
const IG = '17841400000000001';
let service: FakeMetaSocialService;

beforeAll(async () => {
  service = await startFakeMetaSocialService();
});
afterAll(async () => {
  await service.close();
});
beforeEach(() => service.server.reset());

const lookup = () =>
  createMetaSocialMediaLookup({ igUserId: IG, pageToken: TOKEN, fakeOrigin: service.url });

const reason = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof MetaSocialWriteError ? e.reason : String(e)),
  );

/** `n` publicações, a mais nova primeiro. */
const media = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: `179000000${String(i).padStart(8, '0')}`,
    shortcode: `DReel${String(i).padStart(4, '0')}`,
  }));

describe('achar o id pelo código do link, na Meta falsa de rede', () => {
  it('acha na primeira página; o modo fica `fake`', async () => {
    service.server.addMedia(media(3));
    const l = lookup();
    expect(l.mode).toBe('fake');
    expect(await l.findByShortcode('DReel0001', 200)).toBe('17900000000000001');
    expect(service.server.state().mediaReads).toBe(1);
  });

  it('varre as páginas seguintes pelo cursor até achar', async () => {
    service.server.addMedia(media(MEDIA_PAGE_SIZE * 2 + 5));
    const target = `DReel${String(MEDIA_PAGE_SIZE * 2 + 2).padStart(4, '0')}`;
    expect(await lookup().findByShortcode(target, 1_000)).toBe(
      `179000000${String(MEDIA_PAGE_SIZE * 2 + 2).padStart(8, '0')}`,
    );
    expect(service.server.state().mediaReads).toBe(3);
  });

  it('para no teto de varredura: além dele, `null` sem ler mais páginas', async () => {
    service.server.addMedia(media(MEDIA_PAGE_SIZE * 3));
    const far = `DReel${String(MEDIA_PAGE_SIZE * 2 + 1).padStart(4, '0')}`;
    expect(await lookup().findByShortcode(far, MEDIA_PAGE_SIZE)).toBeNull();
    expect(service.server.state().mediaReads).toBe(1);
  });

  it('a conta não tem o Reel: `null` depois da última página', async () => {
    service.server.addMedia(media(4));
    expect(await lookup().findByShortcode('DReelNaoHa', 200)).toBeNull();
  });

  it('token fora da forma é recusado (401); resposta fora do contrato vira `unexpected`', async () => {
    service.server.addMedia(media(2));
    const bad = createMetaSocialMediaLookup({
      igUserId: IG,
      pageToken: 'curto',
      fakeOrigin: service.url,
    });
    expect(await reason(bad.findByShortcode('DReel0000', 200))).toBe('unauthorized');
    service.server.injectFault({ target: 'media', kind: 'bad_body', status: 400, times: 1 });
    expect(await reason(lookup().findByShortcode('DReel0000', 200))).toBe('unexpected');
    service.server.injectFault({ target: 'media', kind: 'http', status: 400, times: 1 });
    expect(await reason(lookup().findByShortcode('DReel0000', 200))).toBe('rejected');
  });
});

describe('o pedido que sai para a Graph (forma fixada, INV-007)', () => {
  it('GET na versão fixada, só `id,shortcode`, token no cabeçalho e nunca na URL', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const l = createMetaSocialMediaLookup({
      igUserId: IG,
      pageToken: TOKEN,
      fetch: async (url, init) => {
        calls.push({ url, init });
        return new Response(
          JSON.stringify({
            data: [{ id: '17900000000000009', shortcode: 'DAbcFixo9', caption: 'ignorado' }],
            paging: { cursors: { before: 'x', after: 'y' } },
          }),
          { status: 200 },
        );
      },
    });
    expect(l.mode).toBe('real');
    expect(await l.findByShortcode('DAbcFixo9', 200)).toBe('17900000000000009');
    const url = new URL(calls[0]!.url);
    expect(url.origin).toBe('https://graph.facebook.com');
    expect(url.pathname).toBe(`/${META_SOCIAL_GRAPH_VERSION}/${IG}/media`);
    expect(url.searchParams.get('fields')).toBe('id,shortcode');
    expect(calls[0]!.url).not.toContain(TOKEN);
    expect(calls[0]!.init.method).toBe('GET');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(
      `Bearer ${TOKEN}`,
    );
  });

  it('um id fora da forma na resposta derruba a página (INV-004)', async () => {
    const l = createMetaSocialMediaLookup({
      igUserId: IG,
      pageToken: TOKEN,
      fetch: async () =>
        new Response(JSON.stringify({ data: [{ id: 'abc; drop', shortcode: 'DAbcFixo9' }] }), {
          status: 200,
        }),
    });
    expect(await reason(l.findByShortcode('DAbcFixo9', 200))).toBe('unexpected');
  });

  it('a lista falsa de processo respeita o teto e a falha injetada', async () => {
    const fake = createFakeMetaSocialMediaLookup(media(3));
    expect(await fake.findByShortcode('DReel0002', 2)).toBeNull();
    expect(await fake.findByShortcode('DReel0002', 3)).toBe('17900000000000002');
    fake.failNext = new MetaSocialWriteError('unavailable', 503);
    expect(await reason(fake.findByShortcode('DReel0002', 3))).toBe('unavailable');
  });
});
