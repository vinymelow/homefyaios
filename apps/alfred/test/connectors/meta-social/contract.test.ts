/**
 * Contrato do conector de comentários e mensagens da Meta (M15; ADR-073 ponto 6; INV-004, INV-007). As formas abaixo vêm da documentação da
 * Meta (sem conta conectada: `META_SOCIAL_CONTRACT_VERIFIED = false` até o T-1612). O teste prende o que o Alfred envia e o que ele aceita de
 * volta: mudar a forma é mudar este teste no mesmo pull request.
 */
import { describe, expect, it } from 'vitest';
import {
  commenterHashOf,
  MetaWebhookShapeError,
  parseMetaComments,
  signMetaBody,
  verifyMetaSignature,
} from '../../../src/connectors/meta-social/webhook';
import {
  createFakeMetaSocialWriter,
  createMetaSocialWriter,
  MetaSocialWriteError,
  type FetchLike,
} from '../../../src/connectors/meta-social/writer';
import {
  META_SOCIAL_CONTRACT_VERIFIED,
  META_SOCIAL_GRAPH_VERSION,
} from '../../../src/connectors/meta-social/version';

const SECRET = 'example-meta-app-secret-not-real';
const NOW = new Date('2026-12-20T18:30:00Z');

const IG_BODY = {
  object: 'instagram',
  entry: [
    {
      id: '17841400000000001',
      time: 1_797_791_400,
      changes: [
        {
          field: 'comments',
          value: {
            id: '17800000000000001',
            text: 'I WANT!!! 😍',
            from: { id: '17840000000000777', username: 'fulana' },
            media: { id: '17900000000000001', media_product_type: 'REELS' },
          },
        },
        // A própria conta respondendo (a nossa resposta pública): ignorado.
        {
          field: 'comments',
          value: {
            id: '17800000000000002',
            text: 'Sent! Check your DMs',
            from: { id: '17841400000000001' },
            media: { id: '17900000000000001' },
          },
        },
        { field: 'mentions', value: { media_id: '1' } },
      ],
    },
  ],
};

const PAGE_BODY = {
  object: 'page',
  entry: [
    {
      id: '100000000000001',
      time: 1_797_791_400_000,
      changes: [
        {
          field: 'feed',
          value: {
            item: 'comment',
            verb: 'add',
            comment_id: '100000000000009_200000000000001',
            post_id: '100000000000001_100000000000009',
            message: 'i want it',
            from: { id: '300000000000001', name: 'Fulana' },
            created_time: 1_797_791_300,
          },
        },
        { field: 'feed', value: { item: 'reaction', verb: 'add', post_id: '1_2' } },
        {
          field: 'feed',
          value: {
            item: 'comment',
            verb: 'edited',
            comment_id: '1_3',
            post_id: '1_2',
            from: { id: '3' },
          },
        },
      ],
    },
  ],
};

describe('a assinatura do webhook (X-Hub-Signature-256)', () => {
  it('confere o HMAC do corpo BRUTO em tempo constante; qualquer byte a mais falha', () => {
    const raw = Buffer.from(JSON.stringify(IG_BODY));
    const header = signMetaBody(raw, SECRET);
    expect(header).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verifyMetaSignature(raw, header, SECRET)).toBe(true);
    expect(verifyMetaSignature(Buffer.concat([raw, Buffer.from(' ')]), header, SECRET)).toBe(false);
    expect(verifyMetaSignature(raw, header, 'outro-segredo')).toBe(false);
    expect(verifyMetaSignature(raw, undefined, SECRET)).toBe(false);
    expect(verifyMetaSignature(raw, header.toUpperCase(), SECRET)).toBe(false);
  });
});

describe('o corpo do webhook vira comentários normalizados', () => {
  it('Instagram: o comentário novo, com o post (media) e a data; a própria conta e outros campos são ignorados', () => {
    expect(parseMetaComments(IG_BODY, NOW)).toEqual([
      {
        platform: 'instagram',
        accountId: '17841400000000001',
        commentId: '17800000000000001',
        postId: '17900000000000001',
        commenterId: '17840000000000777',
        text: 'I WANT!!! 😍',
        commentedAt: new Date(1_797_791_400 * 1000),
      },
    ]);
  });

  it('Página: só comentário NOVO (`item: comment`, `verb: add`); reação e edição são ignoradas; data em segundos ou milissegundos', () => {
    expect(parseMetaComments(PAGE_BODY, NOW)).toEqual([
      {
        platform: 'facebook',
        accountId: '100000000000001',
        commentId: '100000000000009_200000000000001',
        postId: '100000000000001_100000000000009',
        commenterId: '300000000000001',
        text: 'i want it',
        commentedAt: new Date(1_797_791_300 * 1000),
      },
    ]);
  });

  it('id fora da forma não passa (texto de fora, INV-004); corpo que nem é da Meta é erro de forma', () => {
    const evil = structuredClone(IG_BODY);
    (evil.entry[0]!.changes[0]!.value as { id: string }).id = '1; DROP TABLE x';
    expect(parseMetaComments(evil, NOW)).toEqual([]);
    expect(() =>
      parseMetaComments({ object: 'whatsapp_business_account', entry: [] }, NOW),
    ).toThrow(MetaWebhookShapeError);
  });

  it('quem comentou vira um hash com o segredo do app: estável, sem o id em claro', () => {
    const a = commenterHashOf('instagram', '17840000000000777', SECRET);
    expect(a).toMatch(/^h:[0-9a-f]{64}$/);
    expect(a).not.toContain('17840000000000777');
    expect(commenterHashOf('instagram', '17840000000000777', SECRET)).toBe(a);
    expect(commenterHashOf('facebook', '17840000000000777', SECRET)).not.toBe(a);
  });
});

describe('o escritor real (forma fixada; sem rede)', () => {
  const recorder = (status: number, body: unknown) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    };
    return { calls, fetch };
  };

  it('a versão fixada nasce não conferida: o modo real não liga até o T-1612', () => {
    expect(META_SOCIAL_GRAPH_VERSION).toMatch(/^v\d+\.\d+$/);
    expect(META_SOCIAL_CONTRACT_VERIFIED).toBe(false);
  });

  it('a DM é a resposta PRIVADA ao comentário: POST /{versão}/{página}/messages com recipient.comment_id', async () => {
    const { calls, fetch } = recorder(200, { recipient_id: '1', message_id: 'm_abc.123' });
    const writer = createMetaSocialWriter({ pageId: '100000000000001', pageToken: 'tok', fetch });
    await expect(
      writer.sendPrivateReply({
        platform: 'instagram',
        commentId: '17800000000000001',
        text: 'Here you go!',
      }),
    ).resolves.toBe('m_abc.123');
    expect(calls[0]?.url).toBe(
      `https://graph.facebook.com/${META_SOCIAL_GRAPH_VERSION}/100000000000001/messages`,
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      recipient: { comment_id: '17800000000000001' },
      message: { text: 'Here you go!' },
    });
    expect((calls[0]?.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });

  it('a resposta pública: /replies no Instagram, /comments na Página', async () => {
    const { calls, fetch } = recorder(200, { id: '17800000000000099' });
    const writer = createMetaSocialWriter({ pageId: '1', pageToken: 'tok', fetch });
    await writer.postPublicReply({
      platform: 'instagram',
      commentId: '17800000000000001',
      text: 'Sent!',
    });
    await writer.postPublicReply({ platform: 'facebook', commentId: '1_2', text: 'Sent!' });
    expect(calls.map((c) => c.url)).toEqual([
      `https://graph.facebook.com/${META_SOCIAL_GRAPH_VERSION}/17800000000000001/replies`,
      `https://graph.facebook.com/${META_SOCIAL_GRAPH_VERSION}/1_2/comments`,
    ]);
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [400, 'rejected'],
    [429, 'unavailable'],
    [500, 'unavailable'],
  ] as const)('HTTP %i vira %s', async (status, reason) => {
    const { fetch } = recorder(status, { error: { message: 'texto da Meta que não vai ao dono' } });
    const writer = createMetaSocialWriter({ pageId: '1', pageToken: 'tok', fetch });
    await expect(
      writer.sendPrivateReply({ platform: 'instagram', commentId: '1', text: 'x' }),
    ).rejects.toMatchObject({ reason });
  });

  it('resposta 200 fora da forma é `unexpected` (INV-007), nunca um id inventado', async () => {
    const { fetch } = recorder(200, { message_id: '<script>' });
    const writer = createMetaSocialWriter({ pageId: '1', pageToken: 'tok', fetch });
    await expect(
      writer.sendPrivateReply({ platform: 'instagram', commentId: '1', text: 'x' }),
    ).rejects.toBeInstanceOf(MetaSocialWriteError);
  });
});

describe('a Meta falsa (INV-013)', () => {
  it('ids determinísticos, guarda o que enviou e pode falhar uma vez', async () => {
    const fake = createFakeMetaSocialWriter();
    expect(fake.mode).toBe('fake');
    await expect(
      fake.sendPrivateReply({ platform: 'instagram', commentId: '1', text: 'a' }),
    ).resolves.toBe('fake_m_1');
    fake.failNext = new MetaSocialWriteError('rejected', 400);
    await expect(
      fake.sendPrivateReply({ platform: 'instagram', commentId: '2', text: 'b' }),
    ).rejects.toThrow();
    await expect(
      fake.sendPrivateReply({ platform: 'instagram', commentId: '3', text: 'c' }),
    ).resolves.toBe('fake_m_2');
    expect(fake.dms.map((d) => d.commentId)).toEqual(['1', '3']);
  });
});
