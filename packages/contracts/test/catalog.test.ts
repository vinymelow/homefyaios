import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EVENT_EXAMPLES } from '../src/events/examples';
import {
  ACTOR_PATTERN,
  EVENT_TYPES,
  EVENT_TYPE_NAMES,
  EVENTS,
  EventEnvelope,
  isEventType,
  parseEnvelope,
  parsePayload,
  type EventType,
} from '../src';

const SPEC = readFileSync(join(import.meta.dirname, '../../../docs/IMPLEMENTATION.md'), 'utf8');

/**
 * Tipos de evento da tabela §6.3 da Especificação. A primeira célula pode abreviar:
 * "`action.started` / `.succeeded` / `.failed`" vira action.started, action.succeeded, action.failed.
 */
function typesFromSpec(markdown: string): string[] {
  const section = markdown.split('### 6.3 Catálogo de eventos (V1)')[1]?.split('### 6.4')[0] ?? '';
  const out: string[] = [];
  for (const row of section.split('\n').filter((l) => l.startsWith('| `'))) {
    let previous = '';
    for (const m of (row.split('|')[1] ?? '').matchAll(/`([^`]+)`/g)) {
      const token = m[1] as string;
      const full = token.startsWith('.')
        ? previous.slice(0, previous.lastIndexOf('.')) + token
        : token;
      out.push(full);
      previous = full;
    }
  }
  return out;
}

const envelopeFor = (type: EventType, payload: unknown) => ({
  id: '019a0000-0000-7000-8000-0000000000aa',
  ts: '2026-10-10T12:00:00Z',
  type,
  schemaVersion: 1,
  subject: { type: EVENTS[type].subjects[0], id: 'subject-1' },
  actor: EVENTS[type].actors[0],
  correlationId: '019a0000-0000-7000-8000-0000000000bb',
  causationId: null,
  idempotencyKey: null,
  payload,
});

describe('INV-005 — o catálogo de eventos é o contrato do Ledger', () => {
  it('tem os 35 tipos da V1 e os que os marcos acrescentaram (M2: run.control_requested, fact.verified; M4: voice.session.*, limit.changed; M5: creatives.requested, creative.planned, .checked, .audited, .reviewed e .failed; M5a: discovery.batch.opened, discovery.candidate.found, discovery.batch.closed, discovery.candidate.selected; M5b: page.asset.planned, .generated, .failed e page.assets.approved; M6: ads.plan.proposed, ads.shadow.proposed, ads.shadow.answered e ads.account.synced; M7: credential.connected, .rotated, .revoked e .tested, insight.report.created, retention.draft.created e retention.draft.pasted; M11: feedback.reported, lesson.proposed, agent.revision.proposed, .applied e .rejected, agent.created, agent.disabled, agent.enabled, agent.requested e build.requested, system.update_requested, system.updated, system.update_rolled_back, auth.invite_issued, auth.passkey_registered e channel.webhook_registered; M12: voice.wake, delivery.adjusted, store.signal.received, retention.reply.drafted, retention.reply.sent; M13: access.gate.allowed, access.gate.denied, access.allowlist_changed; M14: discovery.research.completed; ADR-071: retention.klaviyo.drafted; M15: social.post.linked, .unlinked, social.comment.received, social.dm.sent, .skipped, social.reply.posted)', () => {
    expect(EVENT_TYPES).toHaveLength(100);
    expect(new Set(EVENT_TYPES).size).toBe(100);
  });

  it('bate, tipo a tipo, com a tabela §6.3 de docs/IMPLEMENTATION.md (código e documento não divergem)', () => {
    const fromSpec = typesFromSpec(SPEC);
    expect(fromSpec.length).toBeGreaterThan(30); // o leitor da tabela achou as linhas
    expect(new Set(fromSpec).size).toBe(fromSpec.length); // nenhum tipo repetido no documento
    expect([...fromSpec].sort()).toEqual([...EVENT_TYPES].sort());
  });

  it('a lista leve que o navegador lê (events/types.ts) diz os mesmos tipos, na mesma ordem, que o catálogo com os esquemas (G-175)', () => {
    expect([...EVENT_TYPE_NAMES]).toEqual([...EVENT_TYPES]);
  });

  it('isEventType reconhece só os tipos do catálogo', () => {
    expect(isEventType('page.published')).toBe(true);
    expect(isEventType('ninguem.conhece')).toBe(false);
    expect(isEventType('toString')).toBe(false); // nada vindo do protótipo do Object
  });

  it.each(EVENT_TYPES)('%s: o exemplo é válido e sobrevive à ida e volta em JSON', (type) => {
    const def = EVENTS[type];
    const parsed = def.payload.parse(EVENT_EXAMPLES[type]);
    const wire = JSON.parse(JSON.stringify(parsed));
    expect(def.payload.parse(wire)).toEqual(parsed);
    expect(parsePayload(type, wire)).toEqual(parsed);
  });

  it.each(EVENT_TYPES)('%s: o schema é estrito (campo desconhecido é erro)', (type) => {
    const result = EVENTS[type].payload.safeParse({
      ...(EVENT_EXAMPLES[type] as object),
      campoIntruso: 1,
    });
    expect(result.success).toBe(false);
  });

  it.each(EVENT_TYPES)('%s: todo campo do exemplo é obrigatório', (type) => {
    const example = EVENT_EXAMPLES[type] as Record<string, unknown>;
    for (const key of Object.keys(example)) {
      const { [key]: _removed, ...rest } = example;
      expect(EVENTS[type].payload.safeParse(rest).success, `${type} sem "${key}"`).toBe(false);
    }
  });

  it.each(EVENT_TYPES)(
    '%s: converte para JSON Schema fechado (o que o LLM e o Jarvis leem)',
    (type) => {
      const schema = z.toJSONSchema(EVENTS[type].payload) as {
        type: string;
        additionalProperties?: unknown;
      };
      expect(schema.type).toBe('object');
      expect(schema.additionalProperties).toBe(false);
    },
  );

  it.each(EVENT_TYPES)(
    '%s: declara assunto, ator representativo e consumidores coerentes',
    (type) => {
      const def = EVENTS[type];
      expect(def.subjects.length).toBeGreaterThan(0);
      expect(def.actors.length).toBeGreaterThan(0);
      for (const actor of def.actors) expect(actor).toMatch(new RegExp(ACTOR_PATTERN));
    },
  );

  it('IDs e instantes inválidos são recusados', () => {
    expect(
      EVENTS['shopify.order.paid'].payload.safeParse({
        ...EVENT_EXAMPLES['shopify.order.paid'],
        orderGid: 'gid://shopify/Product/1',
      }).success,
    ).toBe(false);
    expect(
      EVENTS['approval.requested'].payload.safeParse({
        ...EVENT_EXAMPLES['approval.requested'],
        expiresAt: 'amanhã',
      }).success,
    ).toBe(false);
    expect(
      EVENTS['creative.ready'].payload.safeParse({
        ...EVENT_EXAMPLES['creative.ready'],
        costCents: 1.5,
      }).success,
    ).toBe(false);
    expect(
      EVENTS['agent.task.finished'].payload.safeParse({
        ...EVENT_EXAMPLES['agent.task.finished'],
        agent: 'A12',
      }).success,
    ).toBe(false);
  });

  it('dinheiro no payload é inteiro seguro: float e NaN são recusados (INV-010)', () => {
    const schema = EVENTS['shopify.refund.created'].payload;
    for (const bad of [1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60, '15']) {
      expect(
        schema.safeParse({ orderGid: 'gid://shopify/Order/1', amountCents: bad }).success,
        String(bad),
      ).toBe(false);
    }
  });
});

describe('product.submitted em dois modos (M5a, ADR-044)', () => {
  const payload = EVENTS['product.submitted'].payload;

  it('modo link: owner_submission com discovery null (o emissor informa o modo; obrigatório)', () => {
    const parsed = payload.parse({
      sourceUrl: 'https://supplier.example/item/1',
      supplier: 'cj',
      market: 'US',
      notes: '',
      unitCostCents: 620,
      sourceMode: 'owner_submission',
      discovery: null,
    });
    expect(parsed.sourceMode).toBe('owner_submission');
    expect(parsed.discovery).toBeNull();
    // Obrigatório: o modo não é adivinhado. Um evento sem sourceMode é recusado (todo emissor o grava).
    expect(
      payload.safeParse({
        sourceUrl: 'https://supplier.example/item/1',
        supplier: 'cj',
        market: 'US',
        notes: '',
        unitCostCents: 620,
      }).success,
    ).toBe(false);
  });

  it('modo descoberta: proactive_discovery com a fonte, as URLs e a data', () => {
    const parsed = payload.parse({
      sourceUrl: 'https://supplier.example/item/9',
      supplier: 'cj',
      market: 'US',
      notes: '',
      unitCostCents: null,
      sourceMode: 'proactive_discovery',
      discovery: {
        source: 'winninghunter',
        sourceUrls: ['https://winninghunter.example/ad/1'],
        retrievedAt: '2026-10-21T00:00:00.000Z',
      },
    });
    expect(parsed.sourceMode).toBe('proactive_discovery');
    expect(parsed.discovery?.source).toBe('winninghunter');
    expect(parsed.discovery?.sourceUrls).toHaveLength(1);
  });

  it('recusa um sourceMode inventado e uma fonte de descoberta desconhecida', () => {
    expect(
      payload.safeParse({
        sourceUrl: 'https://x.example/1',
        supplier: 'cj',
        market: 'US',
        notes: '',
        unitCostCents: null,
        sourceMode: 'guessing',
      }).success,
    ).toBe(false);
    expect(
      payload.safeParse({
        sourceUrl: 'https://x.example/1',
        supplier: 'cj',
        market: 'US',
        notes: '',
        unitCostCents: null,
        sourceMode: 'proactive_discovery',
        discovery: {
          source: 'tiktok',
          sourceUrls: ['https://x.example/a'],
          retrievedAt: '2026-10-21T00:00:00.000Z',
        },
      }).success,
    ).toBe(false);
  });

  it('o ator system pode emitir product.submitted (a descoberta é do sistema)', () => {
    expect(EVENTS['product.submitted'].actors).toContain('system');
    expect(EVENTS['product.submitted'].actors).toContain('operator');
  });
});

describe('INV-005 — envelope do evento', () => {
  const type: EventType = 'page.published';
  const good = () => envelopeFor(type, EVENT_EXAMPLES[type]);

  it('aceita um envelope completo e válido', () => {
    expect(parseEnvelope(good()).type).toBe(type);
    expect(EventEnvelope.safeParse({ ...good(), seq: 42 }).success).toBe(true);
  });

  it.each([
    ['ator desconhecido', { actor: 'hacker' }],
    ['ator agent:A12 (o Research é o A11; não há A12)', { actor: 'agent:A12' }],
    ['ator agent:A01', { actor: 'agent:A01' }],
    ['tipo fora do catálogo', { type: 'ninguem.conhece' }],
    ['id que não é UUID', { id: 'abc' }],
    ['instante sem fuso', { ts: '2026-10-10T12:00:00' }],
    ['schemaVersion zero', { schemaVersion: 0 }],
    ['chave de idempotência gigante', { idempotencyKey: 'k'.repeat(201) }],
    ['campo extra', { extra: true }],
  ])('recusa %s', (_nome, patch) => {
    expect(() => parseEnvelope({ ...good(), ...patch })).toThrow();
  });

  it('recusa um assunto que o tipo não aceita', () => {
    const e = { ...good(), subject: { type: 'order', id: 'o-1' } };
    let issue: string | undefined;
    try {
      parseEnvelope(e);
    } catch (err) {
      issue = (err as z.ZodError).issues[0]?.message; // ZodError.message serializa em JSON; a issue é o que importa
    }
    expect(issue).toContain('page.published não aceita assunto "order" (aceita: product)');
  });

  it('recusa payload que não bate com o schema do tipo', () => {
    expect(() => parseEnvelope(envelopeFor(type, { productId: 'não-uuid' }))).toThrow();
  });

  it('todo tipo do catálogo produz um envelope válido com o seu exemplo', () => {
    for (const t of EVENT_TYPES)
      expect(() => parseEnvelope(envelopeFor(t, EVENT_EXAMPLES[t])), t).not.toThrow();
  });
});
