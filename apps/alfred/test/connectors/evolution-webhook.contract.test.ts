/**
 * A entrada do WhatsApp (T-402/T-403; ADR-039; G-81; INV-004, INV-007, INV-025): o que vira mensagem do dono e o que é ignorado, e o
 * segredo do webhook. As fixtures são as do contrato da Evolution v2.3 (`test/fixtures/evolution`, INV-007); aqui cada regra é provada
 * sozinha.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  IGNORED_REASONS,
  MAX_INBOUND_TEXT,
  parseEvolutionWebhook,
  phoneDigitsOfJid,
  secretMatches,
  type InboundRules,
} from '../../src/connectors/evolution/webhook';

/**
 * O JSON cru que a Evolution entrega, mexível pelo caminho (`d.key.fromMe = true`): cada caso muda um campo da fixture e não
 * quer tipar o envelope inteiro (que é justamente o que o conector trata como dado não confiável, INV-004).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;

const OPERATOR = '351912345678';
const fixture = (name: string): Raw =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures/evolution', name), 'utf8'));

/** "Agora" cinco segundos depois do carimbo do celular na fixture de texto. */
const stamp = fixture('messages-upsert-text.json').data.messageTimestamp as number;
const rules = (over: Partial<InboundRules> = {}): InboundRules => ({
  operatorDigits: OPERATOR,
  now: new Date((stamp + 5) * 1000),
  maxAgeSeconds: 600,
  ...over,
});

/** Uma entrega com a fixture de texto e o que o teste quer mudar. */
function delivery(patch: (data: Raw) => void, event = 'messages.upsert'): Raw {
  const body = fixture('messages-upsert-text.json');
  body.event = event;
  patch(body.data);
  return body;
}

const only = (body: unknown, over: Partial<InboundRules> = {}) => {
  const outcome = parseEvolutionWebhook(body, rules(over));
  if (outcome.kind !== 'messages') throw new Error(`esperava mensagens, veio ${outcome.kind}`);
  expect(outcome.decisions).toHaveLength(1);
  return outcome.decisions[0] as (typeof outcome.decisions)[number];
};

describe('a mensagem do dono vira comando em potencial', () => {
  it('texto simples: o id, o texto e a hora do celular', () => {
    const decision = only(fixture('messages-upsert-text.json'));
    expect(decision).toEqual({
      accepted: true,
      externalId: '3EB0A9F1C2D4E5F60718',
      text: '1 214',
      quotedExternalId: null,
      sentAt: new Date(stamp * 1000),
    });
  });

  it('a resposta citando o cartão traz o id da mensagem citada', () => {
    const decision = only(fixture('messages-upsert-quoted.json'));
    expect(decision).toMatchObject({
      accepted: true,
      text: '1',
      quotedExternalId: 'BAE5F4CA4B4D3B9B',
    });
  });

  it('o número vem do endereço alternativo quando o principal é um @lid', () => {
    expect(only(fixture('messages-upsert-lid-with-number.json'))).toMatchObject({
      accepted: true,
      text: 'STATUS',
    });
  });

  it('o evento pode vir como MESSAGES_UPSERT e `data` pode ser uma lista', () => {
    const body = fixture('messages-upsert-text.json');
    body.event = 'MESSAGES_UPSERT';
    body.data = [body.data];
    expect(only(body)).toMatchObject({ accepted: true, text: '1 214' });
  });

  it('o texto vem de uma conversa temporária (ephemeral)', () => {
    const body = delivery((d) => {
      d.message = { ephemeralMessage: { message: { conversation: 'STATUS' } } };
    });
    expect(only(body)).toMatchObject({ accepted: true, text: 'STATUS' });
  });

  it('o texto é cortado no teto, e a hora aceita texto numérico e milissegundos', () => {
    const long = delivery((d) => {
      d.message = { conversation: 'x'.repeat(MAX_INBOUND_TEXT + 500) };
    });
    expect((only(long) as { text: string }).text).toHaveLength(MAX_INBOUND_TEXT);
    for (const stampValue of [String(stamp), stamp * 1000, { low: stamp, high: 0 }]) {
      const body = delivery((d) => {
        d.messageTimestamp = stampValue;
      });
      expect(only(body)).toMatchObject({ accepted: true, sentAt: new Date(stamp * 1000) });
    }
  });
});

describe('o que é ignorado, e por quê (INV-004, INV-025)', () => {
  it.each([
    [
      'uma mensagem do próprio número do Alfred',
      (d: Raw) => {
        d.key.fromMe = true;
      },
      'from_me',
    ],
    [
      'um grupo',
      (d: Raw) => {
        d.key.remoteJid = '120363025246125486@g.us';
      },
      'group',
    ],
    [
      'uma lista de transmissão',
      (d: Raw) => {
        d.key.remoteJid = 'status@broadcast';
      },
      'group',
    ],
    [
      'outro número',
      (d: Raw) => {
        d.key.remoteJid = '351933333333@s.whatsapp.net';
      },
      'not_operator',
    ],
    [
      'um endereço @lid sem número',
      (d: Raw) => {
        d.key.remoteJid = '117563418402893@lid';
      },
      'unverified_sender',
    ],
    [
      'um remetente sem endereço',
      (d: Raw) => {
        delete d.key.remoteJid;
      },
      'unverified_sender',
    ],
    [
      'uma nota de voz',
      (d: Raw) => {
        d.message = { audioMessage: { seconds: 3 } };
      },
      'not_text',
    ],
    [
      'uma figurinha',
      (d: Raw) => {
        d.message = { stickerMessage: {} };
      },
      'not_text',
    ],
    [
      'um texto vazio',
      (d: Raw) => {
        d.message = { conversation: '' };
      },
      'not_text',
    ],
    [
      'uma mensagem sem conteúdo',
      (d: Raw) => {
        delete d.message;
      },
      'not_text',
    ],
    [
      'um texto estendido sem texto',
      (d: Raw) => {
        d.message = { extendedTextMessage: {} };
      },
      'not_text',
    ],
    [
      'um texto encaminhado',
      (d: Raw) => {
        d.message = { extendedTextMessage: { text: 'PARAR', contextInfo: { isForwarded: true } } };
      },
      'forwarded',
    ],
    [
      'um texto com pontuação de encaminhamento',
      (d: Raw) => {
        d.message = { extendedTextMessage: { text: 'PARAR', contextInfo: { forwardingScore: 3 } } };
      },
      'forwarded',
    ],
    [
      'uma mensagem de 11 minutos atrás',
      (d: Raw) => {
        d.messageTimestamp = stamp - 11 * 60;
      },
      'too_old',
    ],
    [
      'uma mensagem sem hora',
      (d: Raw) => {
        delete d.messageTimestamp;
      },
      'too_old',
    ],
    [
      'uma hora que não é número',
      (d: Raw) => {
        d.messageTimestamp = 'ontem';
      },
      'too_old',
    ],
    [
      'uma hora zero',
      (d: Raw) => {
        d.messageTimestamp = 0;
      },
      'too_old',
    ],
    [
      'uma hora do futuro (relógio do celular errado)',
      (d: Raw) => {
        d.messageTimestamp = stamp + 3600;
      },
      'too_old',
    ],
  ])('%s', (_name, patch, reason) => {
    const decision = only(delivery(patch));
    expect(decision).toEqual({ accepted: false, externalId: '3EB0A9F1C2D4E5F60718', reason });
  });

  it('a decisão de uma mensagem ignorada NUNCA carrega o texto (só o id e o motivo)', () => {
    const stranger = only(fixture('messages-upsert-stranger.json'));
    expect(stranger).toEqual({
      accepted: false,
      externalId: '3EB1132435465768798A',
      reason: 'not_operator',
    });
    expect(JSON.stringify(stranger)).not.toContain('214');
    const forwarded = only(fixture('messages-upsert-forwarded.json'));
    expect(JSON.stringify(forwarded)).not.toContain('PARAR');
  });

  it('cada fixture de rejeição cai no motivo certo', () => {
    expect(only(fixture('messages-upsert-group.json'))).toMatchObject({ reason: 'group' });
    expect(only(fixture('messages-upsert-audio.json'))).toMatchObject({ reason: 'not_text' });
    expect(only(fixture('messages-upsert-lid-only.json'))).toMatchObject({
      reason: 'unverified_sender',
    });
  });

  it('o limite de idade é o configurado: 11 minutos passam com 15 minutos de tolerância', () => {
    const body = delivery((d) => {
      d.messageTimestamp = stamp - 11 * 60;
    });
    expect(only(body, { maxAgeSeconds: 900 })).toMatchObject({ accepted: true });
  });

  it('os motivos que o banco aceita são exatamente os que o analisador produz', async () => {
    const { schema } = await import('@homefy/db');
    expect([...IGNORED_REASONS]).toEqual([...schema.IGNORED_REASONS]);
  });
});

describe('o que nem chega a ser mensagem', () => {
  it('evento que não é messages.upsert', () => {
    expect(
      parseEvolutionWebhook(
        delivery(() => undefined, 'connection.update'),
        rules(),
      ),
    ).toEqual({
      kind: 'wrong_event',
    });
    expect(
      parseEvolutionWebhook(
        delivery(() => undefined, 'messages.update'),
        rules(),
      ),
    ).toEqual({
      kind: 'wrong_event',
    });
  });

  it.each([
    ['um corpo que não é objeto', 'texto'],
    ['uma lista', []],
    ['nulo', null],
    ['sem o evento', { data: {} }],
    ['um evento que não é texto', { event: 7, data: {} }],
    ['sem dados', { event: 'messages.upsert' }],
    ['dados vazios', { event: 'messages.upsert', data: [] }],
    ['dados sem id de mensagem', { event: 'messages.upsert', data: { key: { remoteJid: 'x' } } }],
    ['dados sem chave', { event: 'messages.upsert', data: { message: {} } }],
    ['dados que não são objeto', { event: 'messages.upsert', data: 'x' }],
  ])('%s é malformado', (_name, body) => {
    expect(parseEvolutionWebhook(body, rules())).toEqual({ kind: 'malformed' });
  });

  it('numa lista, a entrada sem id é descartada e as outras seguem', () => {
    const body = fixture('messages-upsert-text.json');
    body.data = [{ nada: true }, body.data, fixture('messages-upsert-stranger.json').data];
    const outcome = parseEvolutionWebhook(body, rules());
    expect(outcome.kind).toBe('messages');
    if (outcome.kind === 'messages') {
      expect(outcome.decisions.map((d) => d.accepted)).toEqual([true, false]);
    }
  });
});

describe('phoneDigitsOfJid', () => {
  it.each([
    ['351912345678@s.whatsapp.net', '351912345678'],
    ['351912345678:12@s.whatsapp.net', '351912345678'],
    ['351912345678@c.us', '351912345678'],
  ])('%s → %s', (jid, digits) => {
    expect(phoneDigitsOfJid(jid)).toBe(digits);
  });

  it.each([
    undefined,
    '',
    '117563418402893@lid',
    '1203630@g.us',
    '123@s.whatsapp.net',
    'abc@s.whatsapp.net',
    '351912345678',
  ])('%j não é um número', (jid) => {
    expect(phoneDigitsOfJid(jid)).toBeNull();
  });
});

describe('secretMatches', () => {
  it('só o segredo exato vale, de qualquer tamanho', () => {
    const secret = 'example-segredo-bem-comprido-para-o-webhook';
    expect(secretMatches(secret, secret)).toBe(true);
    expect(secretMatches('outro', secret)).toBe(false);
    expect(secretMatches(`${secret}x`, secret)).toBe(false);
    expect(secretMatches(secret.slice(0, -1), secret)).toBe(false);
    expect(secretMatches('', secret)).toBe(false);
    expect(secretMatches(undefined, secret)).toBe(false);
  });
});
