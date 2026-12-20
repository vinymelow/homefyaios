/**
 * A Meta FALSA do comentário → direct (M15; ADR-073 ponto 7): em memória, atende só `POST /v26.0/{id}/messages` (e o `GET /v26.0/{Página}`
 * do "testar conexão") como a Graph API — confere o
 * token, aceita UMA resposta por comentário (a segunda é recusada, como na Meta) e guarda o que "saiu" para os testes e o e2e conferirem.
 * Nenhum byte sai para a rede.
 */
import { GRAPH_API_VERSION } from './version';

export const FAKE_META_PAGE_TOKEN = 'fake-meta-page-token-not-real';
export const FAKE_META_PAGE_ID = '104000000000001';
export const FAKE_META_IG_USER_ID = '17841400000000001';

export interface FakeSentMessage {
  accountId: string;
  commentId: string;
  text: string;
  messageId: string;
}

export class FakeMetaSocialServer {
  readonly sent: FakeSentMessage[] = [];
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
    if (init.method === 'GET' && path === `/${GRAPH_API_VERSION}/${FAKE_META_PAGE_ID}`) {
      return auth === `Bearer ${FAKE_META_PAGE_TOKEN}`
        ? json(200, { id: FAKE_META_PAGE_ID })
        : json(401, { error: { code: 190, message: 'Invalid OAuth access token.' } });
    }
    const match = new RegExp(`^/${GRAPH_API_VERSION.replace('.', '\\.')}/([0-9]+)/messages$`).exec(
      path,
    );
    if (init.method !== 'POST' || !match)
      return json(404, { error: { code: 803, message: 'unknown path' } });
    if (auth !== `Bearer ${FAKE_META_PAGE_TOKEN}`) {
      return json(401, { error: { code: 190, message: 'Invalid OAuth access token.' } });
    }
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
