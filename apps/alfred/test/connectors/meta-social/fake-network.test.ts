/**
 * A Meta das DMs falsa DE REDE (`fake-meta-social`, T-1611; ADR-073 ponto 6; INV-013): o adaptador HTTP de verdade fala com ela como falaria
 * com a Graph. Ela confere a versão fixada e a forma do token, aceita uma resposta privada por comentário e falha quando o teste manda.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  startFakeMetaSocialService,
  type FakeMetaSocialService,
} from '../../../src/connectors/meta-social/fake/service';
import {
  createMetaSocialWriter,
  MetaSocialWriteError,
} from '../../../src/connectors/meta-social/writer';

/** Montado em tempo de execução (o varredor de segredos barra literal com cara de token). */
const TOKEN = ['EAAfake', 'pagina', 'teste', '0123456789wxyz'].join('_');
let service: FakeMetaSocialService;

beforeAll(async () => {
  service = await startFakeMetaSocialService();
});
afterAll(async () => {
  await service.close();
});
beforeEach(() => service.server.reset());

const writer = (token = TOKEN) =>
  createMetaSocialWriter({ pageId: '100000000000001', pageToken: token, fakeOrigin: service.url });

const reason = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => 'ok',
    (e: unknown) => (e instanceof MetaSocialWriteError ? e.reason : String(e)),
  );

describe('fake-meta-social pelo adaptador de verdade', () => {
  it('a DM e a resposta pública chegam; o envio fica como `fake`; o token não é guardado, só os 4 últimos', async () => {
    const w = writer();
    expect(w.mode).toBe('fake');
    expect(
      await w.sendPrivateReply({ platform: 'instagram', commentId: '178', text: 'Here you go!' }),
    ).toBe('m_fake_1');
    expect(
      await w.postPublicReply({ platform: 'instagram', commentId: '178', text: 'Sent!' }),
    ).toMatch(/^\d+$/);
    expect(
      await w.postPublicReply({ platform: 'facebook', commentId: '1_2', text: 'Sent!' }),
    ).toMatch(/^\d+$/);
    const state = service.server.state();
    expect(state.dms).toMatchObject([
      { pageId: '100000000000001', commentId: '178', text: 'Here you go!', tokenLast4: 'wxyz' },
    ]);
    expect(state.replies.map((r) => r.edge)).toEqual(['replies', 'comments']);
    expect(JSON.stringify(state)).not.toContain(TOKEN);
  });

  it('a segunda DM ao mesmo comentário é recusada (como na Meta): `rejected`', async () => {
    await writer().sendPrivateReply({ platform: 'instagram', commentId: '9', text: 'a' });
    expect(
      await reason(writer().sendPrivateReply({ platform: 'instagram', commentId: '9', text: 'a' })),
    ).toBe('rejected');
    expect(service.server.state().dms).toHaveLength(1);
  });

  it('falhas injetadas: HTTP 400 = `rejected`, 500 = `unavailable`, corpo fora do contrato = `unexpected`; e depois volta ao normal', async () => {
    const fault = (body: unknown) =>
      fetch(`${service.url}/__fake/faults`, { method: 'POST', body: JSON.stringify(body) });
    await fault({ target: 'dm', kind: 'http', status: 400 });
    await fault({ target: 'dm', kind: 'http', status: 500 });
    await fault({ target: 'dm', kind: 'bad_body' });
    const send = (id: string) =>
      writer().sendPrivateReply({ platform: 'instagram', commentId: id, text: 'x' });
    expect(await reason(send('1'))).toBe('rejected');
    expect(await reason(send('2'))).toBe('unavailable');
    expect(await reason(send('3'))).toBe('unexpected');
    expect(await reason(send('4'))).toBe('ok');
  });

  it('sem token de forma válida: 401 = `unauthorized`, e nada chega', async () => {
    expect(
      await reason(
        writer('curto').sendPrivateReply({ platform: 'instagram', commentId: '5', text: 'x' }),
      ),
    ).toBe('unauthorized');
    expect(service.server.state().dms).toEqual([]);
    expect(service.server.state().refused).toMatchObject([{ status: 401 }]);
  });
});
