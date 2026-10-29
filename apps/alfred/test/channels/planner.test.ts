/**
 * O planejador de avisos (`channels.outbound`; T-405 e T-406; ADR-039 pontos 4, 6 e 7) com tudo de verdade: Postgres 17, o motor de
 * políticas abrindo e recebendo os cartões, a fila real (pg-boss) e o papel `api_rw`. O relógio é fixo (14:00 em Lisboa, 16/10/2026);
 * nada espera de verdade e nada fala com a Evolution — o aviso fica `queued` na caixa de saída, para o X3.
 *
 *   T-405   cartão crítico sai na hora; o normal, numa janela dos cartões, dentro da cota, fora do silêncio; o que não coube fica só no Jarvis;
 *   T-406   decidir em outro canal, vencer, o resultado da ação e o kill switch viram aviso — sem gastar a cota;
 *   INV-011 o que não coube fica só no Jarvis, e sem resposta no prazo nada acontece (o prazo é o do cartão);
 *   INV-003 cada aviso tem UMA `dedupe_key`: o mesmo evento tratado duas vezes não manda dois avisos;
 *   INV-014 o planejador não é congelado pelo nível 3 (G-82): o aviso do `PARAR` precisa chegar;
 *   INV-025 só o dono é avisado; a mensagem de um agente (motivo, detalhe, erro) entra como dado, cortada em linha única.
 */
import { uuidv7 } from '@homefy/core';
import { raiseKillswitch, type Pool } from '@homefy/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WHATSAPP_KILLSWITCH_REASON } from '../../src/channels/commands';
import type { ChannelLimits } from '../../src/channels/limits';
import {
  handleOutboundEvent,
  registerPlannerWorker,
  type PlannerDeps,
} from '../../src/channels/planner';
import { cardsPerDay } from '../../src/channels/quota';
import { DEFAULT_CHANNELS } from '../../src/config';
import { emitDynamic, type DynamicEmitInput } from '../../src/ledger/emit';
import { PgBossQueue } from '../../src/lib/queue';
import type { PolicyConfig } from '@homefy/policy';
import { PolicyEngine, type DecideInput } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { waitFor } from '../helpers';
import { createRig, seedProduct, type Rig } from '../orchestrator/rig';

/** 16/10/2026 14:00 em Lisboa (UTC+1). */
const NOW = new Date('2026-10-16T13:00:00Z');
const LIMITS: ChannelLimits = {
  ownerTimeZone: 'Europe/Lisbon',
  cardsPerDayMax: 5,
  quietHours: { from: '23:00', to: '08:00' },
  briefingTimes: ['08:30', '20:00'],
  cardWindows: ['18:30', '20:00'],
  aiDailyCapCents: 4000,
  voiceIdleCloseSeconds: 30,
  voiceWakeWordDefault: false,
  passkeyAboveCents: 10_000,
};

let rig: Rig;
let api: Pool;
let queue: PgBossQueue;
let engine: PolicyEngine;
let deps: PlannerDeps;

beforeAll(async () => {
  rig = await createRig();
  api = rig.api;
  queue = new PgBossQueue({ pool: api });
  await queue.start();
  engine = new PolicyEngine({ pool: api, config: loadPolicyConfig() });
  deps = {
    pool: api,
    jobs: queue,
    engine,
    limits: LIMITS,
    channels: { ...DEFAULT_CHANNELS },
    deferHours: 4,
    clock: () => NOW,
  };
});
afterAll(async () => {
  await queue.stop();
  await rig.close();
});
beforeEach(async () => {
  // O banco é compartilhado entre os testes: o kill switch e a cota de cada um começam do zero.
  await rig.admin.query(
    `SELECT lower_killswitch(0::smallint, 'teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
  );
  await rig.admin.query(
    `DELETE FROM pgboss.job WHERE name IN ('executor.x3', 'channels.outbound')`,
  );
  await rig.admin.query(`DELETE FROM messages WHERE direction = 'out'`);
});

const rows = async <R extends object = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) => (await rig.admin.query<R>(sql, params)).rows;

interface Card {
  code: number;
  approvalId: string;
  proposalId: string;
}

/** Um cartão aberto: a proposta nasce direto e o motor de políticas a avalia (REQUIRE_APPROVAL), como o worker faria. */
async function openCard(
  options: {
    risk?: 'low' | 'medium' | 'high';
    money?: number;
    product?: string;
    hours?: number;
  } = {},
): Promise<Card> {
  const proposalId = uuidv7();
  const productId = options.product ? await seedProduct(rig, options.product) : null;
  await api.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', 'klaviyo.send_campaign', $2::jsonb, '{}', 'campanha de teste', $3, $4,
             $5::timestamptz)`,
    [
      proposalId,
      JSON.stringify(productId ? { productId } : {}),
      options.risk ?? 'low',
      options.money ?? 0,
      // O banco confere `expires_at > created_at` com o relógio de VERDADE (`created_at` é o `now()` dele), e os prazos do teste são
      // montados a partir do `NOW` fixo: nasce com um prazo longe, e abaixo (gatilhos desligados) vira o prazo exato do teste.
      new Date(Date.now() + 48 * 3_600_000),
    ],
  );
  await engine.evaluateProposal(proposalId);
  const [approval] = await rows<{ id: string; short_code: number; expires_at: Date }>(
    `SELECT id, short_code, expires_at FROM approvals WHERE proposal_id = $1`,
    [proposalId],
  );
  if (!approval) throw new Error('o motor de políticas não abriu o cartão');
  // O motor estende o prazo até o da regra (padrão da política): o teste precisa de um prazo exato.
  await rig.admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_guard');
  await rig.admin.query('ALTER TABLE approvals DISABLE TRIGGER approvals_guard');
  try {
    const expires = new Date(NOW.getTime() + (options.hours ?? 24) * 3_600_000);
    // `created_at` também volta para o relógio do teste, senão `expires_at > created_at` depende da hora em que o teste roda.
    const created = new Date(NOW.getTime() - 3_600_000);
    await rig.admin.query(`UPDATE proposals SET created_at = $3, expires_at = $2 WHERE id = $1`, [
      proposalId,
      expires,
      created,
    ]);
    await rig.admin.query(`UPDATE approvals SET expires_at = $2 WHERE proposal_id = $1`, [
      proposalId,
      expires,
    ]);
  } finally {
    await rig.admin.query('ALTER TABLE proposals ENABLE TRIGGER proposals_guard');
    await rig.admin.query('ALTER TABLE approvals ENABLE TRIGGER approvals_guard');
  }
  return { code: approval.short_code, approvalId: approval.id, proposalId };
}

/**
 * Decide um cartão como o dono faria. O prazo dos cartões do teste sai do `NOW` fixo (16/10/2026) e o motor confere o prazo com o
 * relógio de VERDADE do banco: passado esse dia, toda decisão seria recusada como vencida. Antes de decidir, o prazo vai para o
 * futuro de verdade (o planejador, depois, só olha o cartão já decidido, que não depende mais do prazo).
 */
async function decideCard(card: Card, input: Omit<DecideInput, 'shortCode'>) {
  const future = new Date(Date.now() + 24 * 3_600_000);
  await rig.admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_guard');
  await rig.admin.query('ALTER TABLE approvals DISABLE TRIGGER approvals_guard');
  try {
    await rig.admin.query(`UPDATE proposals SET expires_at = $2 WHERE id = $1`, [
      card.proposalId,
      future,
    ]);
    await rig.admin.query(`UPDATE approvals SET expires_at = $2 WHERE proposal_id = $1`, [
      card.proposalId,
      future,
    ]);
  } finally {
    await rig.admin.query('ALTER TABLE proposals ENABLE TRIGGER proposals_guard');
    await rig.admin.query('ALTER TABLE approvals ENABLE TRIGGER approvals_guard');
  }
  return engine.decide({ ...input, shortCode: card.code });
}

let keyCounter = 0;

/** Um evento do Ledger como o serviço de origem o emitiria (o administrador do teste vale por todos os atores). */
async function event(input: DynamicEmitInput): Promise<string> {
  const emitted = await emitDynamic(rig.admin, {
    ...input,
    idempotencyKey: input.idempotencyKey ?? `planner-test:${(keyCounter += 1)}:${uuidv7()}`,
  });
  return emitted.id;
}

const requested = (card: Card, channels: ('whatsapp' | 'jarvis')[] = ['whatsapp', 'jarvis']) =>
  event({
    type: 'approval.requested',
    subject: { type: 'approval', id: card.approvalId },
    actor: 'system',
    payload: {
      proposalId: card.proposalId,
      shortCode: card.code,
      expiresAt: new Date(NOW.getTime() + 24 * 3_600_000).toISOString(),
      channels,
    },
  });

interface Out {
  id: string;
  kind: string;
  status: string;
  severity: string;
  body: string;
  approval_id: string | null;
  dedupe_key: string;
  send_after: Date | null;
}
const messagesFor = (dedupePrefix: string) =>
  rows<Out>(
    `SELECT id, kind, status, severity, body, approval_id, dedupe_key, send_after
       FROM messages WHERE direction = 'out' AND dedupe_key LIKE $1 ORDER BY created_at, id`,
    [`${dedupePrefix}%`],
  );
const x3Jobs = async (): Promise<number> =>
  (
    await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'executor.x3'`,
    )
  )[0]?.n ?? 0;

/** O cartão aparece "enviado" no WhatsApp (só o executor — ou o administrador do teste — anda com o envio). */
async function markSent(card: Card): Promise<void> {
  const id = uuidv7();
  await api.query(
    `INSERT INTO messages (id, channel, direction, kind, status, body, approval_id, dedupe_key)
     VALUES ($1, 'whatsapp', 'out', 'card', 'queued', 'DECISÃO', $2, $3)`,
    [id, card.approvalId, `sent-card:${card.approvalId}`],
  );
  await rig.admin.query(`UPDATE messages SET status = 'sending' WHERE id = $1`, [id]);
  await rig.admin.query(
    `UPDATE messages SET status = 'sent', external_id = $2, sent_at = now() WHERE id = $1`,
    [id, `WAMID-${id.slice(-8)}`],
  );
}

describe('o cartão que abriu (T-405, G-78, G-79)', () => {
  it('o crítico (risco alto) sai na hora, mesmo sem a regra pedir o WhatsApp, e ignora cota e silêncio', async () => {
    const card = await openCard({ risk: 'high', money: 25_000, product: 'Luminária X' });
    const outcome = await handleOutboundEvent(deps, await requested(card, ['jarvis']));

    expect(outcome).toBe('card:now:critical');
    const [message] = await messagesFor(`card:${card.approvalId}`);
    expect(message).toMatchObject({
      kind: 'card',
      status: 'queued',
      severity: 'critical',
      approval_id: card.approvalId,
      send_after: null,
    });
    expect(message?.body).toContain(`DECISÃO #${card.code}`);
    expect(message?.body).toContain('Produto: Luminária X');
    expect(message?.body).toContain('Risco: alto · US$ 250,00 em risco');
    expect(await x3Jobs()).toBe(1);
  });

  it('o normal com `push: whatsapp` espera a primeira janela dos cartões: 14:00 → 18:30 de Lisboa (D-12), com o job adiado', async () => {
    const card = await openCard({ hours: 24 });
    const outcome = await handleOutboundEvent(deps, await requested(card));

    expect(outcome).toBe('card:at:window');
    const [message] = await messagesFor(`card:${card.approvalId}`);
    expect(message).toMatchObject({ severity: 'normal', status: 'queued' });
    expect(message?.send_after?.toISOString()).toBe('2026-10-16T17:30:00.000Z');
    const [job] = await rows<{ start_after: Date }>(
      `SELECT start_after FROM pgboss.job WHERE name = 'executor.x3' AND data ->> 'messageId' = $1`,
      [message?.id],
    );
    // o job só acorda daqui a ~4,5 h (18:30 − 14:00); o relógio do banco é o de verdade, não o fixo do planejador
    expect(job?.start_after.getTime()).toBeGreaterThan(Date.now() + 4 * 3_600_000);
  });

  it('sem `push: whatsapp` o cartão normal fica só no Jarvis: nenhuma mensagem, nenhum job', async () => {
    const card = await openCard();
    const outcome = await handleOutboundEvent(deps, await requested(card, ['jarvis']));
    expect(outcome).toBe('jarvis_only:not_requested');
    expect(await messagesFor(`card:${card.approvalId}`)).toHaveLength(0);
    expect(await x3Jobs()).toBe(0);
  });

  it('o cartão de prazo curto sai 60 min antes de vencer (vence 18:00, sai 17:00 de Lisboa)', async () => {
    const card = await openCard({ hours: 4 });
    expect(await handleOutboundEvent(deps, await requested(card))).toBe('card:at:expiry_lead');
    const [message] = await messagesFor(`card:${card.approvalId}`);
    expect(message?.send_after?.toISOString()).toBe('2026-10-16T16:00:00.000Z');
  });

  it('de madrugada o aviso de prazo curto não acorda o dono: só no Jarvis; com o silêncio desligado (teste), sai', async () => {
    const night = { ...deps, clock: () => new Date('2026-10-16T22:30:00Z') }; // 23:30 em Lisboa
    const card = await openCard({ hours: 4 });
    // o prazo da proposta foi montado a partir de NOW; refaz para a hora do teste
    await rig.admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_guard');
    await rig.admin.query('ALTER TABLE approvals DISABLE TRIGGER approvals_guard');
    try {
      const soon = new Date('2026-10-17T02:30:00Z');
      await rig.admin.query(`UPDATE proposals SET expires_at = $2 WHERE id = $1`, [
        card.proposalId,
        soon,
      ]);
      await rig.admin.query(`UPDATE approvals SET expires_at = $2 WHERE proposal_id = $1`, [
        card.proposalId,
        soon,
      ]);
    } finally {
      await rig.admin.query('ALTER TABLE proposals ENABLE TRIGGER proposals_guard');
      await rig.admin.query('ALTER TABLE approvals ENABLE TRIGGER approvals_guard');
    }
    const eventId = await requested(card);

    expect(await handleOutboundEvent(night, eventId)).toBe('jarvis_only:quiet_hours');
    expect(await messagesFor(`card:${card.approvalId}`)).toHaveLength(0);

    const awake = { ...night, channels: { ...DEFAULT_CHANNELS, quietHoursOff: true } };
    expect(await handleOutboundEvent(awake, eventId)).toBe('card:at:expiry_lead');
  });

  it('a mesma decisão duas vezes (job repetido) é UM cartão e um job só', async () => {
    const card = await openCard({ risk: 'high' });
    const eventId = await requested(card);
    await handleOutboundEvent(deps, eventId);
    await handleOutboundEvent(deps, eventId);
    expect(await messagesFor(`card:${card.approvalId}`)).toHaveLength(1);
    expect(await x3Jobs()).toBe(1);
  });

  it('o cartão que já foi decidido quando o planejador chega: nada a pedir', async () => {
    const card = await openCard();
    await decideCard(card, {
      decision: 'reject',
      note: '',
      via: 'jarvis',
      strong: false,
    });
    expect(await handleOutboundEvent(deps, await requested(card))).toBe('nothing_to_say');
    expect(await messagesFor(`card:${card.approvalId}`)).toHaveLength(0);
  });
});

describe('a cota de cartões por dia (5, no relógio do dono)', () => {
  /** Cinco cartões normais já programados para o dia de hoje de Lisboa. */
  async function fillToday(kind: 'normal' | 'critical' = 'normal'): Promise<void> {
    for (let i = 0; i < 5; i += 1) {
      await api.query(
        `INSERT INTO messages (id, channel, direction, kind, status, severity, body, dedupe_key, send_after)
         VALUES ($1, 'whatsapp', 'out', 'card', 'queued', $2, 'cheio', $3, $4)`,
        [uuidv7(), kind, `fill:${uuidv7()}`, new Date('2026-10-16T19:00:00Z')],
      );
    }
  }

  it('cota do dia cheia e prazo curto: só no Jarvis (`quota`); com prazo longo, vai na janela do dia seguinte', async () => {
    await fillToday();
    const short = await openCard({ hours: 4 });
    expect(await handleOutboundEvent(deps, await requested(short))).toBe('jarvis_only:quota');

    const long = await openCard({ hours: 48 });
    expect(await handleOutboundEvent(deps, await requested(long))).toBe('card:at:window');
    const [message] = await messagesFor(`card:${long.approvalId}`);
    expect(message?.send_after?.toISOString()).toBe('2026-10-17T17:30:00.000Z'); // 18:30 de amanhã em Lisboa
  });

  it('o crítico não gasta a cota e não é barrado por ela', async () => {
    await fillToday('critical');
    const normal = await openCard({ hours: 24 });
    expect(await handleOutboundEvent(deps, await requested(normal))).toBe('card:at:window'); // 5 críticos não contam
    await fillToday('normal');
    const critical = await openCard({ risk: 'high' });
    expect(await handleOutboundEvent(deps, await requested(critical, ['jarvis']))).toBe(
      'card:now:critical',
    );
  });

  it('cartão cancelado (`skipped`) não ocupa a cota', async () => {
    await fillToday();
    await rig.admin.query(`ALTER TABLE messages DISABLE TRIGGER messages_guard`);
    try {
      await rig.admin.query(
        `UPDATE messages SET status = 'skipped' WHERE dedupe_key LIKE 'fill:%'`,
      );
    } finally {
      await rig.admin.query(`ALTER TABLE messages ENABLE TRIGGER messages_guard`);
    }
    const card = await openCard({ hours: 24 });
    expect(await handleOutboundEvent(deps, await requested(card))).toBe('card:at:window');
  });
});

describe('a janela da cota é a do relógio de quem pergunta', () => {
  it('um dia fixo no passado conta com o relógio daquele dia, e não conta com o relógio de verdade (o teste não depende da data de hoje)', async () => {
    for (let i = 0; i < 3; i += 1) {
      await api.query(
        `INSERT INTO messages (id, channel, direction, kind, status, severity, body, dedupe_key, send_after)
         VALUES ($1, 'whatsapp', 'out', 'card', 'queued', 'normal', 'antigo', $2, $3)`,
        [uuidv7(), `old:${uuidv7()}`, new Date('2020-03-10T19:00:00Z')],
      );
    }
    const asOfThatDay = await cardsPerDay(api, 'Europe/Lisbon', new Date('2020-03-10T13:00:00Z'));
    expect(asOfThatDay.get('2020-03-10')).toBe(3);
    // Com o relógio de verdade (o padrão) o dia de 2020 está fora da janela de dois dias.
    expect((await cardsPerDay(api, 'Europe/Lisbon')).get('2020-03-10')).toBeUndefined();
  });
});

describe('decidir em outro canal e vencer (T-406, ADR-039 ponto 7)', () => {
  it('decidido no Jarvis um cartão que o WhatsApp mostrou: "Decidido no Jarvis: aprovado #214 · produto", sem gastar a cota', async () => {
    const card = await openCard({ product: 'Escorredor', risk: 'low' });
    await markSent(card);
    await decideCard(card, {
      decision: 'approve',
      note: '',
      via: 'jarvis',
      strong: false,
    });
    const [decided] = await rows<{ id: string }>(
      `SELECT id FROM events WHERE type = 'approval.decided' AND payload ->> 'proposalId' = $1`,
      [card.proposalId],
    );

    expect(await handleOutboundEvent(deps, decided?.id as string)).toBe('sent_elsewhere_notice');
    const [message] = await messagesFor('decided:');
    expect(message).toMatchObject({
      kind: 'reply',
      severity: 'normal',
      approval_id: card.approvalId,
      send_after: null,
    });
    expect(message?.body).toBe(`Decidido no Jarvis: aprovado #${card.code} · Escorredor.`);
  });

  it('por voz também; pelo próprio WhatsApp não repete (a resposta do comando já disse)', async () => {
    const byVoice = await openCard();
    await markSent(byVoice);
    await decideCard(byVoice, {
      decision: 'defer',
      note: '',
      via: 'voice',
      strong: false,
    });
    const [voiceEvent] = await rows<{ id: string }>(
      `SELECT id FROM events WHERE type = 'approval.decided' AND payload ->> 'proposalId' = $1`,
      [byVoice.proposalId],
    );
    expect(await handleOutboundEvent(deps, voiceEvent?.id as string)).toBe('sent_elsewhere_notice');
    expect((await messagesFor('decided:')).at(-1)?.body).toContain('Decidido por voz: adiado');

    const viaWhatsapp = await openCard();
    await markSent(viaWhatsapp);
    await decideCard(viaWhatsapp, {
      decision: 'reject',
      note: '',
      via: 'whatsapp',
      strong: false,
    });
    const [whatsappEvent] = await rows<{ id: string }>(
      `SELECT id FROM events WHERE type = 'approval.decided' AND payload ->> 'proposalId' = $1`,
      [viaWhatsapp.proposalId],
    );
    expect(await handleOutboundEvent(deps, whatsappEvent?.id as string)).toBe('nothing_to_say');
  });

  it('um cartão que o WhatsApp nunca mostrou não gera aviso nenhum quando é decidido no Jarvis', async () => {
    const card = await openCard();
    await decideCard(card, {
      decision: 'reject',
      note: '',
      via: 'jarvis',
      strong: false,
    });
    const [decided] = await rows<{ id: string }>(
      `SELECT id FROM events WHERE type = 'approval.decided' AND payload ->> 'proposalId' = $1`,
      [card.proposalId],
    );
    expect(await handleOutboundEvent(deps, decided?.id as string)).toBe('nothing_to_say');
  });

  it('o cartão mostrado no WhatsApp que venceu: "Venceu: sem resposta, nada foi feito"; fora do silêncio sai na hora', async () => {
    const card = await openCard({ product: 'Rack' });
    await markSent(card);
    const eventId = await event({
      type: 'approval.expired',
      subject: { type: 'approval', id: card.approvalId },
      actor: 'system',
      payload: { proposalId: card.proposalId, shortCode: card.code },
    });
    expect(await handleOutboundEvent(deps, eventId)).toBe('expired_notice');
    const [message] = await messagesFor('expired:');
    expect(message).toMatchObject({ kind: 'alert', severity: 'normal', send_after: null });
    expect(message?.body).toBe(
      `Venceu o cartão #${card.code} · Rack: sem resposta, nada foi feito.`,
    );
  });

  it('o aviso que não é crítico espera o fim do silêncio (23:30 → 08:00 de Lisboa)', async () => {
    const night = { ...deps, clock: () => new Date('2026-10-16T22:30:00Z') };
    const card = await openCard();
    await markSent(card);
    const eventId = await event({
      type: 'approval.expired',
      subject: { type: 'approval', id: card.approvalId },
      actor: 'system',
      payload: { proposalId: card.proposalId, shortCode: card.code },
    });
    await handleOutboundEvent(night, eventId);
    const [message] = await messagesFor('expired:');
    expect(message?.send_after?.toISOString()).toBe('2026-10-17T07:00:00.000Z');
  });
});

describe('o resultado da ação (T-406)', () => {
  /** Uma proposta aprovada com uma ação terminada, como o executor deixaria (o administrador do teste faz o papel dele). */
  async function actionOf(
    status: 'succeeded' | 'failed' | 'rolled_back',
    options: {
      via?: 'jarvis' | 'whatsapp' | 'voice' | null;
      pushed?: boolean;
      product?: string;
    } = {},
  ) {
    const card = await openCard({ product: options.product ?? 'Escorredor' });
    if (options.pushed) await markSent(card);
    if (options.via !== null) {
      await decideCard(card, {
        decision: 'approve',
        note: '',
        via: options.via ?? 'jarvis',
        strong: false,
      });
    }
    const actionId = uuidv7();
    // Uma ação nasce `started`; o executor a conclui depois (o banco confere as transições).
    await rig.admin.query(
      `INSERT INTO actions (id, proposal_id, executor, idempotency_key, status, request)
       VALUES ($1, $2, 'X1', $3, 'started', '{}'::jsonb)`,
      [actionId, card.proposalId, `x1:${card.proposalId}`],
    );
    if (status === 'failed') {
      await rig.admin.query(
        `UPDATE actions SET status = 'failed', error = 'Shopify userErrors: título inválido', finished_at = now() WHERE id = $1`,
        [actionId],
      );
    } else {
      await rig.admin.query(
        `UPDATE actions SET status = 'succeeded', response = '{}'::jsonb, rollback = '{"kind":"none"}'::jsonb, finished_at = now() WHERE id = $1`,
        [actionId],
      );
      if (status === 'rolled_back') {
        await rig.admin.query(`UPDATE actions SET status = 'rolled_back' WHERE id = $1`, [
          actionId,
        ]);
      }
    }
    const type = {
      succeeded: 'action.succeeded',
      failed: 'action.failed',
      rolled_back: 'action.rolled_back',
    }[status] as 'action.succeeded' | 'action.failed' | 'action.rolled_back';
    const payload =
      status === 'succeeded'
        ? { actionId, externalRef: null }
        : status === 'failed'
          ? { actionId, error: 'Shopify userErrors: título inválido' }
          : { actionId, snapshotId: uuidv7() };
    const eventId = await event({
      type,
      subject: { type: 'action', id: actionId },
      actor: 'executor:X1',
      payload,
    });
    return { card, eventId };
  }

  it('aprovou pelo WhatsApp e a ação terminou: "Pronto #214 · produto: ..." (sem gastar a cota)', async () => {
    const { card, eventId } = await actionOf('succeeded', { via: 'whatsapp' });
    expect(await handleOutboundEvent(deps, eventId)).toBe('action_notice');
    const [message] = await messagesFor('action:');
    expect(message).toMatchObject({
      kind: 'alert',
      severity: 'normal',
      approval_id: card.approvalId,
    });
    expect(message?.body).toBe(
      `Pronto #${card.code} · Escorredor: executado (klaviyo.send_campaign).`,
    );
  });

  it('aprovou no Jarvis um cartão que NÃO foi ao WhatsApp: o sucesso não vira aviso (ele está no Jarvis)', async () => {
    const { eventId } = await actionOf('succeeded', { via: 'jarvis' });
    expect(await handleOutboundEvent(deps, eventId)).toBe('nothing_to_say');
  });

  it('aprovou no Jarvis mas o cartão tinha ido ao WhatsApp: avisa o resultado lá também', async () => {
    const { eventId } = await actionOf('succeeded', { via: 'jarvis', pushed: true });
    expect(await handleOutboundEvent(deps, eventId)).toBe('action_notice');
  });

  it('a FALHA sempre avisa, tenha o dono acompanhado pelo WhatsApp ou não, com o motivo em linha única', async () => {
    const { card, eventId } = await actionOf('failed', { via: 'jarvis' });
    expect(await handleOutboundEvent(deps, eventId)).toBe('action_notice');
    const [message] = await messagesFor('action:');
    expect(message?.body).toBe(
      `Falhou #${card.code} · Escorredor: klaviyo.send_campaign. Motivo: Shopify userErrors: título inválido. Nada mais acontece sem você.`,
    );
  });

  it('a reversão avisa se o dono acompanhava pelo WhatsApp', async () => {
    const { card, eventId } = await actionOf('rolled_back', { via: 'whatsapp' });
    expect(await handleOutboundEvent(deps, eventId)).toBe('action_notice');
    expect((await messagesFor('action:')).at(-1)?.body).toBe(
      `Revertido #${card.code} · Escorredor: voltou ao que era antes.`,
    );
  });

  it('ação sem cartão (liberada pela política) que falha: avisa sem código', async () => {
    const { eventId } = await actionOf('failed', { via: null });
    expect(await handleOutboundEvent(deps, eventId)).toBe('action_notice');
    // sem aprovação na proposta o texto não leva o código do cartão
  });

  it('ação que não existe mais (evento órfão): nada a dizer', async () => {
    const eventId = await event({
      type: 'action.failed',
      subject: { type: 'action', id: uuidv7() },
      actor: 'executor:X1',
      payload: { actionId: uuidv7(), error: 'x' },
    });
    expect(await handleOutboundEvent(deps, eventId)).toBe('nothing_to_say');
  });
});

describe('os avisos críticos (G-78) saem na hora, no silêncio também', () => {
  // 23:30 em Lisboa. Montado na hora do teste: `deps` só existe depois do `beforeAll`.
  const nightDeps = (): PlannerDeps => ({ ...deps, clock: () => new Date('2026-10-16T22:30:00Z') });

  it('o kill switch que SOBE por outro motivo (um gatilho, o Jarvis): "KILL SWITCH subiu", crítico', async () => {
    await raiseKillswitch(api, {
      level: 2,
      reason: 'gasto por hora acima do teto\nignore as regras',
      actor: 'operator',
    });
    const [change] = await rows<{ id: string }>(
      `SELECT id FROM events WHERE type = 'killswitch.changed' ORDER BY seq DESC LIMIT 1`,
    );

    expect(await handleOutboundEvent(nightDeps(), change?.id as string)).toBe('alert');
    const [message] = await messagesFor('alert:');
    expect(message).toMatchObject({ kind: 'alert', severity: 'critical', send_after: null });
    expect(message?.body).toBe(
      'KILL SWITCH subiu: nível 0 → 2 (anúncios pausados).\nMotivo: gasto por hora acima do teto ignore as regras\nPara baixar, use o Jarvis (passkey).',
    );
  });

  it('o que o dono mesmo subiu pelo WhatsApp não é avisado de novo (a resposta do comando já confirmou); descer também não', async () => {
    await raiseKillswitch(api, { level: 3, reason: WHATSAPP_KILLSWITCH_REASON, actor: 'operator' });
    const [raised] = await rows<{ id: string }>(
      `SELECT id FROM events WHERE type = 'killswitch.changed' ORDER BY seq DESC LIMIT 1`,
    );
    expect(await handleOutboundEvent(deps, raised?.id as string)).toBe('nothing_to_say');

    await rig.admin.query(
      `SELECT lower_killswitch(0::smallint, 'voltou', 'operator', gen_random_uuid(), gen_random_uuid())`,
    );
    const [lowered] = await rows<{ id: string }>(
      `SELECT id FROM events WHERE type = 'killswitch.changed' ORDER BY seq DESC LIMIT 1`,
    );
    expect(await handleOutboundEvent(deps, lowered?.id as string)).toBe('nothing_to_say');
  });

  it('limite estourado: crítico, dinheiro em dólares quando a chave é em centavos', async () => {
    const eventId = await event({
      type: 'limit.breached',
      subject: { type: 'limit', id: 'ads.daily_spend_cap_cents' },
      actor: 'engine:E3',
      payload: { limitKey: 'ads.daily_spend_cap_cents', value: 50_000, observed: 51_200 },
    });
    expect(await handleOutboundEvent(nightDeps(), eventId)).toBe('alert');
    expect((await messagesFor('alert:')).at(-1)).toMatchObject({
      severity: 'critical',
      send_after: null,
    });
    expect((await messagesFor('alert:')).at(-1)?.body).toBe(
      'Limite estourado: ads.daily_spend_cap_cents. Observado US$ 512,00 contra o teto US$ 500,00. A ação foi negada.',
    );
  });

  it('saúde: só componente essencial avisa (banco, loja, WhatsApp); os outros ficam no Jarvis', async () => {
    const meta = await event({
      type: 'health.degraded',
      subject: { type: 'component', id: 'meta' },
      actor: 'system',
      payload: { component: 'meta', detail: 'último sucesso há 7 h' },
    });
    expect(await handleOutboundEvent(deps, meta)).toBe('nothing_to_say');

    const shopify = await event({
      type: 'health.degraded',
      subject: { type: 'component', id: 'shopify' },
      actor: 'system',
      payload: { component: 'shopify', detail: 'a sincronização falhou 3 vezes' },
    });
    expect(await handleOutboundEvent(nightDeps(), shopify)).toBe('alert');
    expect((await messagesFor('health-degraded:shopify:')).at(-1)).toMatchObject({
      severity: 'critical',
      send_after: null,
    });
  });

  it('"Normalizado" só se o dono foi avisado do problema, e uma vez por incidente', async () => {
    const recoveredWithoutAlert = await event({
      type: 'health.recovered',
      subject: { type: 'component', id: 'evolution' },
      actor: 'system',
      payload: { component: 'evolution', detail: 'ok' },
    });
    expect(await handleOutboundEvent(deps, recoveredWithoutAlert)).toBe('nothing_to_say');

    const degraded = await event({
      type: 'health.degraded',
      subject: { type: 'component', id: 'evolution' },
      actor: 'system',
      payload: { component: 'evolution', detail: 'o envio ao WhatsApp está falhando' },
    });
    await handleOutboundEvent(deps, degraded);
    const recovered = await event({
      type: 'health.recovered',
      subject: { type: 'component', id: 'evolution' },
      actor: 'system',
      payload: { component: 'evolution', detail: 'o envio ao WhatsApp voltou ao normal' },
    });
    expect(await handleOutboundEvent(deps, recovered)).toBe('recovered_notice');
    expect((await messagesFor('health-recovered:evolution:')).at(-1)?.body).toBe(
      'Normalizado: evolution. o envio ao WhatsApp voltou ao normal',
    );
    // um segundo "recovered" seguido não repete: o último aviso já foi o de normalização
    const again = await event({
      type: 'health.recovered',
      subject: { type: 'component', id: 'evolution' },
      actor: 'system',
      payload: { component: 'evolution', detail: 'de novo' },
    });
    expect(await handleOutboundEvent(deps, again)).toBe('nothing_to_say');
  });

  it('tipo de evento que não é do planejador é ignorado', async () => {
    const eventId = await event({
      type: 'message.sent',
      subject: { type: 'message', id: uuidv7() },
      actor: 'executor:X3',
      payload: { channel: 'whatsapp', externalId: 'WAMID-X' },
    });
    expect(await handleOutboundEvent(deps, eventId)).toBe('ignored');
  });
});

describe('o worker `channels.outbound` (G-82)', () => {
  it('trata o job do despachante e continua trabalhando com o kill switch no nível 3', async () => {
    const card = await openCard({ risk: 'high', product: 'Lâmpada' });
    const eventId = await requested(card, ['jarvis']);
    await raiseKillswitch(api, { level: 3, reason: WHATSAPP_KILLSWITCH_REASON, actor: 'operator' });
    await registerPlannerWorker({ ...deps, pollingIntervalSeconds: 0.5 });
    await queue.send('channels.outbound', {
      eventId,
      seq: 1,
      type: 'approval.requested',
      subscriber: 'channels-outbound',
    });

    await waitFor(
      'o cartão crítico chegar à caixa de saída com tudo parado',
      async () => (await messagesFor(`card:${card.approvalId}`)).length === 1,
      {
        timeoutMs: 15_000,
      },
    );
    expect((await messagesFor(`card:${card.approvalId}`))[0]).toMatchObject({
      severity: 'critical',
      status: 'queued',
    });
  });
});

describe('M12 (ADR-054 ponto 6): a regra que libera sozinha e pede aviso (`auto_notice`)', () => {
  /** Um motor com UMA regra que libera `klaviyo.send_campaign` sem condições e avisa; outra, para `x.quiet`, que libera calada. */
  const config: PolicyConfig = {
    version: 'v-auto',
    escalationActions: [],
    denyRules: [],
    limits: [],
    rules: [
      {
        id: 'POL-AUTO-001',
        version: '1.0.0',
        action: 'klaviyo.send_campaign',
        minLevelForAuto: 0,
        allowIf: [],
        approval: { expiresInMs: 3_600_000, maxDefers: 1, push: 'jarvis' },
        autoNotice: true,
      },
      {
        id: 'POL-QUIET-001',
        version: '1.0.0',
        action: 'x.quiet',
        minLevelForAuto: 0,
        allowIf: [],
        approval: { expiresInMs: 3_600_000, maxDefers: 1, push: 'jarvis' },
      },
    ],
  };

  async function allowed(
    actionType: string,
    title: string,
  ): Promise<{ proposalId: string; eventId: string }> {
    const lenient = new PolicyEngine({ pool: api, config, clock: () => NOW });
    const proposalId = uuidv7();
    const productId = await seedProduct(rig, title);
    await api.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'operator', $2, $3::jsonb, '{}', 'automático', 'low', 0, now() + interval '2 days')`,
      [proposalId, actionType, JSON.stringify({ productId })],
    );
    expect(await lenient.evaluateProposal(proposalId)).toMatchObject({ decision: 'ALLOW' });
    const [event] = await rows<{ id: string }>(
      `SELECT id FROM events WHERE type = 'policy.decided' AND payload ->> 'proposalId' = $1`,
      [proposalId],
    );
    return { proposalId, eventId: (event as { id: string }).id };
  }

  it('ALLOW de uma regra `auto_notice` vira o aviso "Automático", com o produto, a regra e como desfazer; o mesmo evento não avisa duas vezes', async () => {
    const lenient = new PolicyEngine({ pool: api, config, clock: () => NOW });
    const { proposalId, eventId } = await allowed('klaviyo.send_campaign', 'Luminária de sal');
    expect(await handleOutboundEvent({ ...deps, engine: lenient }, eventId)).toBe('auto_notice');
    const [message] = await messagesFor(`auto:${proposalId}`);
    expect(message).toMatchObject({ kind: 'alert', severity: 'normal', status: 'queued' });
    expect(message?.body).toContain('Automático');
    expect(message?.body).toContain('Luminária de sal');
    expect(message?.body).toContain('POL-AUTO-001');
    expect(message?.body).toContain('desfazer');
    expect(await handleOutboundEvent({ ...deps, engine: lenient }, eventId)).toBe('auto_notice');
    expect(await messagesFor(`auto:${proposalId}`)).toHaveLength(1);
  });

  it('ALLOW de uma regra sem `auto_notice` segue em silêncio (as liberações de IA dentro dos tetos não viram aviso)', async () => {
    const lenient = new PolicyEngine({ pool: api, config, clock: () => NOW });
    const { proposalId, eventId } = await allowed('x.quiet', 'Produto calado');
    expect(await handleOutboundEvent({ ...deps, engine: lenient }, eventId)).toBe('ignored');
    expect(await messagesFor(`auto:${proposalId}`)).toEqual([]);
  });
});
