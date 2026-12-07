/**
 * Contrato do escritor de RASCUNHOS do Klaviyo (T-730; ADR-071; INV-007): a revisão FIXADA no cabeçalho, o corpo de criar template e campanha na
 * forma da revisão 2026-10-15 (lida no esquema do conector do Klaviyo em 07/12/2026: `definition`, `audiences` com `temporary_id`, `messages` com
 * `variations`), a resposta fixada (só o `id`) contra fixtures, e o que o escritor faz com 401, 400, 5xx e uma resposta fora da forma. Sem rede.
 * A primeira conferência real é do dono (o rascunho aparece no Klaviyo).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createKlaviyoDraftWriter,
  KLAVIYO_WRITE_REVISION,
  KlaviyoCreatedCampaign,
  KlaviyoCreatedTemplate,
  KlaviyoWriteError,
} from '../../src/connectors/klaviyo/drafts';

const fixture = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`../fixtures/${path}`, import.meta.url), 'utf8'));

interface Seen {
  url?: string;
  init?: RequestInit;
}
const respond =
  (status: number, body: unknown, seen: Seen = {}) =>
  async (url: string, init: RequestInit): Promise<Response> => {
    seen.url = url;
    seen.init = init;
    return new Response(JSON.stringify(body), { status });
  };

const CAMPAIGN = {
  name: 'Draft',
  templateId: 'RipRmi',
  subject: 'Your fridge, finally organized',
  previewText: 'Stackable boxes.',
  fromEmail: 'hello@send.homefyshop.online',
  fromLabel: 'Homefy',
  replyToEmail: 'send@homefyshop.online',
  audience: { included: ['R2U8Rx'], excluded: ['UHNUk4'] },
};

describe('Klaviyo POST /api/templates/ e /api/campaigns/ (T-730)', () => {
  it('as fixtures cabem na forma fixada', () => {
    expect(KlaviyoCreatedTemplate.safeParse(fixture('klaviyo/template-created.json')).success).toBe(
      true,
    );
    expect(KlaviyoCreatedCampaign.safeParse(fixture('klaviyo/campaign-created.json')).success).toBe(
      true,
    );
  });

  it('template: editor de código, chave privada e a revisão FIXADA, só para a.klaviyo.com', async () => {
    const seen: Seen = {};
    const writer = createKlaviyoDraftWriter({
      key: 'pk_x',
      fetch: respond(201, fixture('klaviyo/template-created.json'), seen),
    });
    expect(await writer.createTemplate({ name: 'T', html: '<html></html>', text: 't' })).toBe(
      'RipRmi',
    );
    expect(seen.url).toBe('https://a.klaviyo.com/api/templates/');
    expect(seen.init?.method).toBe('POST');
    expect(seen.init?.headers).toMatchObject({
      authorization: 'Klaviyo-API-Key pk_x',
      revision: KLAVIYO_WRITE_REVISION,
    });
    expect(KLAVIYO_WRITE_REVISION).toBe('2026-10-15');
    expect(JSON.parse(String(seen.init?.body))).toEqual({
      data: {
        type: 'template',
        attributes: { name: 'T', editor_type: 'CODE', html: '<html></html>', text: 't' },
      },
    });
  });

  it('campanha: um público e uma mensagem de e-mail com o template; SEM agenda nem envio', async () => {
    const seen: Seen = {};
    const writer = createKlaviyoDraftWriter({
      key: 'pk_x',
      fetch: respond(201, fixture('klaviyo/campaign-created.json'), seen),
    });
    expect(await writer.createCampaignDraft(CAMPAIGN)).toBe('01KCAMPAIGNDRAFT000000000');
    expect(seen.url).toBe('https://a.klaviyo.com/api/campaigns/');
    const body = JSON.parse(String(seen.init?.body)) as {
      data: { attributes: Record<string, unknown> };
    };
    expect(body.data.attributes).toEqual({
      definition: { name: 'Draft' },
      audiences: [{ temporary_id: 'aud_1', included: ['R2U8Rx'], excluded: ['UHNUk4'] }],
      messages: [
        {
          audience_temporary_id: 'aud_1',
          name: 'Draft',
          variations: [
            {
              definition: {
                details: {
                  channel: 'email',
                  subject: 'Your fridge, finally organized',
                  preview_text: 'Stackable boxes.',
                  from_email: 'hello@send.homefyshop.online',
                  from_label: 'Homefy',
                  reply_to_email: 'send@homefyshop.online',
                  template_id: 'RipRmi',
                },
              },
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(body)).not.toMatch(/send_strategy|schedule|send_time/);
  });

  it('401 é chave recusada; 400 é rascunho recusado; 5xx/429 é indisponível; fora da forma é inesperado', async () => {
    const reason = async (status: number, body: unknown = {}): Promise<string> => {
      const writer = createKlaviyoDraftWriter({ key: 'x', fetch: respond(status, body) });
      try {
        await writer.createTemplate({ name: 'T', html: 'h', text: 't' });
        return 'ok';
      } catch (error) {
        return error instanceof KlaviyoWriteError ? error.reason : 'other';
      }
    };
    expect(await reason(401)).toBe('unauthorized');
    expect(await reason(403)).toBe('unauthorized');
    expect(await reason(400)).toBe('rejected');
    expect(await reason(500)).toBe('unavailable');
    expect(await reason(429)).toBe('unavailable');
    expect(await reason(201, { data: { type: 'campaign', id: 'x' } })).toBe('unexpected');
  });

  it('sem rede: o erro é "indisponível", sem o corpo de ninguém', async () => {
    const writer = createKlaviyoDraftWriter({
      key: 'x',
      fetch: () => Promise.reject(new Error('ECONNRESET')),
    });
    await expect(writer.createTemplate({ name: 'T', html: 'h', text: 't' })).rejects.toMatchObject({
      reason: 'unavailable',
      status: null,
    });
  });
});
