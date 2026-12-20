/**
 * A Meta FALSA do comentário → direct (M15; ADR-073 ponto 7; ADR-074): em memória, atende `POST /v26.0/{id}/messages`, o `GET /v26.0/{Página}`
 * do "testar conexão" e a lista dos posts publicados (`/{ig}/media`, `/{página}/published_posts`) como a Graph API — confere o token, aceita UMA resposta por comentário (a segunda é recusada, como na Meta) e guarda o que "saiu" para os testes e o e2e conferirem.
 * Nenhum byte sai para a rede.
 */
import { GRAPH_API_VERSION } from './version';

export const FAKE_META_PAGE_TOKEN = 'fake-meta-page-token-not-real';
/** O token SÓ de leitura (ADR-074): lista os posts; a Meta falsa recusa ele no envio de mensagem. */
export const FAKE_META_PAGE_TOKEN_READ = 'fake-meta-page-token-read-not-real';
export const FAKE_META_PAGE_ID = '104000000000001';
export const FAKE_META_IG_USER_ID = '17841400000000001';

export interface FakeSentMessage {
  accountId: string;
  commentId: string;
  text: string;
  messageId: string;
}

/** Um post publicado na Meta falsa (ADR-074), no formato cru da Graph API. */
export type FakePost =
  | {
      platform: 'instagram';
      id: string;
      caption?: string;
      media_type: 'IMAGE' | 'VIDEO' | 'CAROUSEL_ALBUM';
      media_product_type: 'FEED' | 'REELS';
      permalink: string;
      timestamp: string;
    }
  | {
      platform: 'facebook';
      id: string;
      message?: string;
      permalink_url: string;
      created_time: string;
      status_type: string;
    };

/** Três posts de exemplo, para a tela Social ter o que mostrar em desenvolvimento. */
export const FAKE_META_DEMO_POSTS: readonly FakePost[] = [
  {
    platform: 'instagram',
    id: '17895695668004550',
    caption: 'Comment "I want" and we send you the link 👇',
    media_type: 'VIDEO',
    media_product_type: 'REELS',
    permalink: 'https://www.instagram.com/reel/DEMO1/',
    timestamp: '2026-12-19T15:00:00+0000',
  },
  {
    platform: 'instagram',
    id: '17895695668004551',
    caption: 'New in: the Glowfy Ball. Comment "I want".',
    media_type: 'IMAGE',
    media_product_type: 'FEED',
    permalink: 'https://www.instagram.com/p/DEMO2/',
    timestamp: '2026-12-18T15:00:00+0000',
  },
  {
    platform: 'facebook',
    id: `${FAKE_META_PAGE_ID}_200000000000002`,
    message: 'Comment "I want" for the link.',
    permalink_url: 'https://www.facebook.com/homefy/posts/200000000000002',
    created_time: '2026-12-19T16:00:00+0000',
    status_type: 'added_video',
  },
];

export class FakeMetaSocialServer {
  readonly sent: FakeSentMessage[] = [];
  /** Os posts publicados (ADR-074). Os testes trocam à vontade. */
  posts: FakePost[] = [...FAKE_META_DEMO_POSTS];
  /** Próximas respostas forçadas (status e corpo), para testar falhas. */
  readonly failures: { status: number; body: unknown }[] = [];
  #seq = 0;

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const forced = this.failures.shift();
    if (forced) return json(forced.status, forced.body);
    const path = new URL(url).pathname;
    const auth = new Headers(init.headers).get('authorization');
    const anyToken =
      auth === `Bearer ${FAKE_META_PAGE_TOKEN}` || auth === `Bearer ${FAKE_META_PAGE_TOKEN_READ}`;
    const unauthorized = () =>
      json(401, { error: { code: 190, message: 'Invalid OAuth access token.' } });
    if (init.method === 'GET') {
      if (!anyToken) return unauthorized();
      const limit = Number(new URL(url).searchParams.get('limit') ?? '25');
      if (path === `/${GRAPH_API_VERSION}/${FAKE_META_PAGE_ID}`) {
        return json(200, { id: FAKE_META_PAGE_ID });
      }
      if (path === `/${GRAPH_API_VERSION}/${FAKE_META_IG_USER_ID}/media`) {
        const data = this.posts
          .filter((p) => p.platform === 'instagram')
          .map(({ platform: _platform, ...rest }) => rest)
          .slice(0, limit);
        return json(200, { data, paging: {} });
      }
      if (path === `/${GRAPH_API_VERSION}/${FAKE_META_PAGE_ID}/published_posts`) {
        const data = this.posts
          .filter((p) => p.platform === 'facebook')
          .map(({ platform: _platform, ...rest }) => rest)
          .slice(0, limit);
        return json(200, { data, paging: {} });
      }
      return json(404, { error: { code: 803, message: 'unknown path' } });
    }
    const match = new RegExp(`^/${GRAPH_API_VERSION.replace('.', '\\.')}/([0-9]+)/messages$`).exec(
      path,
    );
    if (init.method !== 'POST' || !match)
      return json(404, { error: { code: 803, message: 'unknown path' } });
    // O token de leitura não manda mensagem (como na Meta: falta a permissão).
    if (auth === `Bearer ${FAKE_META_PAGE_TOKEN_READ}`) {
      return json(403, { error: { code: 10, message: 'Permission denied.' } });
    }
    if (auth !== `Bearer ${FAKE_META_PAGE_TOKEN}`) return unauthorized();
    const accountId = match[1] as string;
    if (accountId !== FAKE_META_PAGE_ID && accountId !== FAKE_META_IG_USER_ID) {
      return json(400, { error: { code: 100, message: 'Unsupported post request.' } });
    }
    const body = JSON.parse(String(init.body)) as {
      recipient?: { comment_id?: string };
      message?: { text?: string };
    };
    const commentId = body.recipient?.comment_id;
    const text = body.message?.text;
    if (typeof commentId !== 'string' || typeof text !== 'string') {
      return json(400, { error: { code: 100, message: 'Invalid parameter' } });
    }
    if (this.sent.some((m) => m.commentId === commentId)) {
      return json(400, { error: { code: 10900, message: 'Activity already replied to' } });
    }
    this.#seq += 1;
    const messageId = `m_fake_${String(this.#seq)}`;
    this.sent.push({ accountId, commentId, text, messageId });
    return json(200, { recipient_id: `r_${commentId}`, message_id: messageId });
  };
}
