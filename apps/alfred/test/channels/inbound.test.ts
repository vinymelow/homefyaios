/**
 * O cumprimento dos comandos do dono pelo WhatsApp (T-404) com tudo de verdade: Postgres 17, o motor de políticas (E3) abrindo e
 * recebendo os cartões, a fila real (pg-boss) e o papel `api_rw`. Nada fala com a Evolution: a resposta fica na caixa de saída.
 *
 *   T-404   `PARAR` sobe o kill switch a 3; `RETOMAR` nunca baixa; aprovar acima de US$ 100 é recusado; decidir é idempotente
 *           pelo id da mensagem;
 *   INV-015 pelo WhatsApp só se SOBE o kill switch;
 *   INV-004 o texto da mensagem é dado: texto livre e as notas de um PRODUTO nunca viram comando nem instrução;
 *   INV-025 o comando passa pelos mesmos serviços das rotas HTTP; cartão ambíguo gera pergunta, não palpite;
 *   INV-014 o worker dos canais não é congelado pelo nível 3 (G-82) — e o que ele pode fazer continua limitado pela política;
 *   INV-003 mensagem ao dono: uma `dedupe_key` por mensagem recebida, na mesma transação do efeito.
 */
import { parseOwnerCommand, toEventCommand } from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { raiseKillswitch, type Pool } from '@homefy/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  handleInboundMessage,
  registerInboundWorker,
  type InboundDeps,
} from '../../src/channels/inbound';
import type { ChannelLimits } from '../../src/channels/limits';
import { emit } from '../../src/ledger/emit';
import { PgBossQueue, type JobQueue } from '../../src/lib/queue';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { waitFor } from '../helpers';
import { createRig, seedProduct, type Rig } from '../orchestrator/rig';

/** 16/10/2026 14:00 em Lisboa. Só os textos de prazo e as contas do dia usam este relógio. */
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
let deps: InboundDeps;

beforeAll(async () => {
  rig = await createRig();
  api = rig.api;
  queue = new PgBossQueue({ pool: api });
  await queue.start();
  engine = new PolicyEngine({ pool: api, config: loadPolicyConfig() });
  deps = { pool: api, jobs: queue, engine, limits: LIMITS, deferHours: 4, clock: () => NOW };
});
afterAll(async () => {
  await queue.stop();
  await rig.close();
});
beforeEach(async () => {
  await resetKillswitch();
});

const rows = async <R extends object = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) => (await rig.admin.query<R>(sql, params)).rows;

async function resetKillswitch(): Promise<void> {
  await rig.admin.query(
    `SELECT lower_killswitch(0::smallint, 'teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
  );
}

/** Um cartão aberto: a proposta nasce direto e o motor de políticas a avalia (REQUIRE_APPROVAL), como o worker faria. */
async function openCard(
  options: {
    money?: number;
    risk?: 'low' | 'medium' | 'high';
    product?: string;
    action?: string;
  } = {},
): Promise<{ code: number; approvalId: string; proposalId: string; productId: string | null }> {
  const proposalId = uuidv7();
  const productId = options.product ? await seedProduct(rig, options.product) : null;
  await api.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', $5, $2::jsonb, '{}', 'campanha de teste', $3, $4, now() + interval '1 day')`,
    [
      proposalId,
      JSON.stringify(productId ? { productId } : {}),
      options.risk ?? 'high',
      options.money ?? 0,
      options.action ?? 'klaviyo.send_campaign',
    ],
  );
  await engine.evaluateProposal(proposalId);
  const [approval] = await rows<{ id: string; short_code: number }>(
    `SELECT id, short_code FROM approvals WHERE proposal_id = $1`,
    [proposalId],
  );
  if (!approval) throw new Error('o motor de políticas não abriu o cartão');
  return { code: approval.short_code, approvalId: approval.id, proposalId, productId };
}

let externalCounter = 0;

/** O que o receptor do webhook grava: a linha `received`, com o comando já interpretado pelo analisador puro. */
async function receive(text: string, options: { quoted?: string } = {}): Promise<string> {
  const id = uuidv7();
  const command = parseOwnerCommand(text);
  await api.query(
    `INSERT INTO messages (id, channel, direction, kind, status, external_id, quoted_external_id, body, parsed_command)
     VALUES ($1, 'whatsapp', 'in', $2, 'received', $3, $4, $5, $6::jsonb)`,
    [
      id,
      command ? 'command' : 'text',
      `IN-${(externalCounter += 1)}-${id.slice(-8)}`,
      options.quoted ?? null,
      text,
      command ? JSON.stringify(toEventCommand(command)) : null,
    ],
  );
  return id;
}

/** Um cartão que o Alfred "mandou" ao dono: o X3 já o enviou (só o executor — ou o administrador do teste — avança o envio). */
async function pushedCard(approvalId: string, externalId: string): Promise<void> {
  const id = uuidv7();
  await api.query(
    `INSERT INTO messages (id, channel, direction, kind, status, body, approval_id, dedupe_key)
     VALUES ($1, 'whatsapp', 'out', 'card', 'queued', 'DECISÃO #?', $2, $3)`,
    [id, approvalId, `card:${approvalId}`],
  );
  await rig.admin.query(`UPDATE messages SET status = 'sending' WHERE id = $1`, [id]);
  await rig.admin.query(
    `UPDATE messages SET status = 'sent', external_id = $2, sent_at = now() WHERE id = $1`,
    [id, externalId],
  );
}

interface MessageView {
  id: string;
  kind: string;
  status: string;
  severity: string;
  body: string | null;
  approval_id: string | null;
  dedupe_key: string | null;
  handled_note: string | null;
  handled_at: Date | null;
}
const viewOf = async (id: string): Promise<MessageView> =>
  (
    await rows<MessageView>(
      `SELECT id, kind, status, severity, body, approval_id, dedupe_key, handled_note, handled_at
         FROM messages WHERE id = $1`,
      [id],
    )
  )[0] as MessageView;
const replyTo = async (inboundId: string): Promise<MessageView | undefined> =>
  (
    await rows<MessageView>(
      `SELECT id, kind, status, severity, body, approval_id, dedupe_key, handled_note, handled_at
         FROM messages WHERE dedupe_key = $1`,
      [`reply:${inboundId}`],
    )
  )[0];
const x3Jobs = async (messageId: string): Promise<number> =>
  (
    await rows<{ n: number }>(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'executor.x3' AND data ->> 'messageId' = $1`,
      [messageId],
    )
  )[0]?.n ?? 0;
const approvalOf = async (code: number) =>
  (
    await rows<{ decision: string | null; decided_via: string | null; expires_at: Date }>(
      `SELECT decision, decided_via, expires_at FROM approvals WHERE short_code = $1`,
      [code],
    )
  )[0];
const proposalStatus = async (proposalId: string): Promise<string> =>
  (await rows<{ status: string }>(`SELECT status FROM proposals WHERE id = $1`, [proposalId]))[0]
    ?.status as string;

/** Trata a mensagem e devolve a resposta que ficou na caixa de saída. */
async function handle(text: string, options: { quoted?: string } = {}) {
  const id = await receive(text, options);
  expect(await handleInboundMessage(deps, id)).toBe('handled');
  const reply = await replyTo(id);
  expect(reply, `a resposta a "${text}"`).toBeDefined();
  return { id, reply: reply as MessageView, inbound: await viewOf(id) };
}

describe('decidir um cartão pelo código (T-404)', () => {
  it('a rodada de criativos (ADR-043): "1 214" aprova e o Alfred diz que a rodada foi liberada, porque não há o que executar', async () => {
    const card = await openCard({
      product: 'Escorredor de silicone',
      action: 'creatives.approve_round',
      risk: 'low',
    });
    const { reply } = await handle(`1 ${card.code}`);
    expect(await proposalStatus(card.proposalId)).toBe('approved');
    expect(reply.body).toBe(
      `Aprovado #${card.code} · Escorredor de silicone. Rodada liberada: os vídeos começam agora. A revisão fica na tela Criativos do Jarvis.`,
    );
  });

  it('"1 214": aprova como `whatsapp`, a política roda de novo, e a resposta repete o código e o produto', async () => {
    const card = await openCard({ product: 'Escorredor de silicone' });
    const { id, reply, inbound } = await handle(`1 ${card.code}`);

    expect(await approvalOf(card.code)).toMatchObject({
      decision: 'approve',
      decided_via: 'whatsapp',
    });
    expect(await proposalStatus(card.proposalId)).toBe('approved');
    expect(reply.body).toBe(
      `Aprovado #${card.code} · Escorredor de silicone. Vou executar e aviso quando terminar.`,
    );
    expect(reply).toMatchObject({
      kind: 'reply',
      status: 'queued',
      severity: 'normal',
      approval_id: card.approvalId,
      dedupe_key: `reply:${id}`,
    });
    expect(inbound).toMatchObject({ status: 'handled', handled_note: `approved:${card.code}` });
    expect(inbound.handled_at).not.toBeNull();
    expect(await x3Jobs(reply.id)).toBe(1);
    // o Ledger diz de qual canal veio a decisão
    const decided = await rows<{ payload: Record<string, unknown>; actor: string }>(
      `SELECT payload, actor FROM events WHERE type = 'approval.decided' AND payload ->> 'proposalId' = $1`,
      [card.proposalId],
    );
    expect(decided).toHaveLength(1);
    expect(decided[0]).toMatchObject({
      actor: 'operator',
      payload: { decision: 'approve', via: 'whatsapp' },
    });
  });

  it('"2 214" rejeita e "3 214" adia pelo tempo configurado; nenhum pede passkey', async () => {
    const rejected = await openCard();
    const r = await handle(`2 ${rejected.code}`);
    expect(await proposalStatus(rejected.proposalId)).toBe('rejected');
    expect(r.reply.body).toBe(`Rejeitado #${rejected.code}. Nada será feito.`);

    const deferred = await openCard({ money: 50_000 });
    const before = (await approvalOf(deferred.code))!.expires_at.getTime();
    const d = await handle(`3 ${deferred.code}`);
    const after = (await approvalOf(deferred.code))!;
    expect(after.decision).toBe('defer');
    expect(after.expires_at.getTime() - before).toBe(4 * 3_600_000);
    expect(d.reply.body).toMatch(
      new RegExp(`^Adiado #${deferred.code} por 4 h\\. Novo prazo: .+\\.$`),
    );
    expect(await proposalStatus(deferred.proposalId)).toBe('awaiting_approval'); // adiar mantém o cartão aberto
  });

  it('as palavras também valem: "aprovar 214", "rejeitar #214" (com acento e caixa livres)', async () => {
    const a = await openCard();
    await handle(`Aprovar #${a.code}`);
    expect(await approvalOf(a.code)).toMatchObject({ decision: 'approve' });
    const b = await openCard();
    await handle(`REJEITAR ${b.code}.`);
    expect(await approvalOf(b.code)).toMatchObject({ decision: 'reject' });
  });

  it('o cartão que não existe: a resposta diz o código, e nada muda', async () => {
    const { reply, inbound } = await handle('1 987654');
    expect(reply.body).toBe('Não existe o cartão #987654.');
    expect(inbound.handled_note).toBe('no_card:987654');
  });

  it('o cartão já decidido (pelo Jarvis ou por uma mensagem anterior): "já foi decidido" e a decisão não muda', async () => {
    const card = await openCard({ product: 'Rack de geladeira' });
    await handle(`1 ${card.code}`);
    const { reply, inbound } = await handle(`2 ${card.code}`);

    expect(reply.body).toBe(
      `O cartão #${card.code} já foi decidido (aprovado). (Rack de geladeira)`,
    );
    expect(inbound.handled_note).toBe(`refused:approval.already_decided:${card.code}`);
    expect(await approvalOf(card.code)).toMatchObject({ decision: 'approve' });
    expect(await proposalStatus(card.proposalId)).toBe('approved');
  });

  it('o prazo vencido: nada é feito e a resposta diz que o Alfred precisa propor de novo', async () => {
    const card = await openCard();
    await rig.admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_guard');
    await rig.admin.query('ALTER TABLE approvals DISABLE TRIGGER approvals_guard');
    try {
      await rig.admin.query(
        `UPDATE approvals SET expires_at = now() - interval '1 second' WHERE short_code = $1`,
        [card.code],
      );
    } finally {
      await rig.admin.query('ALTER TABLE proposals ENABLE TRIGGER proposals_guard');
      await rig.admin.query('ALTER TABLE approvals ENABLE TRIGGER approvals_guard');
    }
    const { reply } = await handle(`1 ${card.code}`);
    expect(reply.body).toContain('O prazo do cartão');
    expect(await approvalOf(card.code)).toMatchObject({ decision: null });
  });

  it('o limite de adiamentos: depois dele a resposta manda decidir ou deixar vencer', async () => {
    const card = await openCard();
    await handle(`3 ${card.code}`);
    await handle(`3 ${card.code}`);
    const { reply } = await handle(`3 ${card.code}`);
    expect(reply.body).toContain(
      `O cartão #${card.code} já foi adiado 2 vezes: decida agora ou deixe vencer.`,
    );
  });
});

describe('acima de US$ 100 não se aprova pelo WhatsApp (§11.2)', () => {
  it('aprovar é recusado com a explicação e nada muda; rejeitar e adiar continuam valendo', async () => {
    const card = await openCard({ money: 25_000, product: 'Luminária X' });
    const { reply, inbound } = await handle(`1 ${card.code}`);

    expect(reply.body).toBe(
      `#${card.code} · Luminária X: o valor em risco (US$ 250,00) passa de US$ 100,00. Para aprovar, use o Jarvis (passkey). Rejeitar e adiar você faz por aqui.`,
    );
    expect(inbound.handled_note).toBe(`needs_passkey:${card.code}`);
    expect(await approvalOf(card.code)).toMatchObject({ decision: null });
    expect(await proposalStatus(card.proposalId)).toBe('awaiting_approval');
    // a resposta fica ligada ao cartão: citá-la depois ("2") decide esse cartão
    expect(reply.approval_id).toBe(card.approvalId);

    await handle(`2 ${card.code}`);
    expect(await proposalStatus(card.proposalId)).toBe('rejected');
  });

  it('exatamente US$ 100,00 ainda se aprova por aqui', async () => {
    const card = await openCard({ money: 10_000 });
    await handle(`1 ${card.code}`);
    expect(await approvalOf(card.code)).toMatchObject({
      decision: 'approve',
      decided_via: 'whatsapp',
    });
  });
});

describe('qual cartão a resposta quer dizer (G-80)', () => {
  it('"1" citando a mensagem do cartão decide ESSE cartão, mesmo com outros abertos', async () => {
    const target = await openCard();
    const other = await openCard();
    await pushedCard(target.approvalId, 'WAMID-CARD-A');
    await pushedCard(other.approvalId, 'WAMID-CARD-B');

    await handle('1', { quoted: 'WAMID-CARD-A' });
    expect(await approvalOf(target.code)).toMatchObject({
      decision: 'approve',
      decided_via: 'whatsapp',
    });
    expect(await approvalOf(other.code)).toMatchObject({ decision: null });
  });

  it('citar uma mensagem que não é de cartão: pergunta, não adivinha', async () => {
    const card = await openCard();
    await pushedCard(card.approvalId, 'WAMID-CARD-C');
    const { reply, inbound } = await handle('1', { quoted: 'WAMID-DE-OUTRA-COISA' });
    expect(reply.body).toBe('Não achei o cartão dessa mensagem. Responda com o código: "1 214".');
    expect(inbound.handled_note).toBe('ask_card');
    expect(await approvalOf(card.code)).toMatchObject({ decision: null });
  });

  it('"1" sozinho: com exatamente UM cartão aberto no WhatsApp, decide esse', async () => {
    await closeAllPushedCards();
    const only = await openCard();
    await pushedCard(only.approvalId, 'WAMID-CARD-D');
    await handle('1');
    expect(await approvalOf(only.code)).toMatchObject({ decision: 'approve' });
  });

  it('"1" sozinho com dois cartões abertos no WhatsApp: pergunta qual, listando os códigos, e não decide nenhum', async () => {
    await closeAllPushedCards();
    const a = await openCard();
    const b = await openCard();
    await pushedCard(a.approvalId, 'WAMID-CARD-E');
    await pushedCard(b.approvalId, 'WAMID-CARD-F');

    const { reply } = await handle('1');
    expect(reply.body).toBe(
      `Qual cartão? Abertos aqui: #${a.code}, #${b.code}. Responda com o código, por exemplo "1 ${a.code}".`,
    );
    expect(await approvalOf(a.code)).toMatchObject({ decision: null });
    expect(await approvalOf(b.code)).toMatchObject({ decision: null });
  });

  it('"1" sozinho sem nenhum cartão no WhatsApp: diz isso e sugere o código ou o STATUS', async () => {
    await closeAllPushedCards();
    const { reply } = await handle('2');
    expect(reply.body).toBe(
      'Não há cartão aberto aqui no WhatsApp. Responda com o código ("1 214") ou escreva STATUS.',
    );
  });

  it('um cartão que só está na fila (ainda não enviado) não conta como "aberto no WhatsApp"', async () => {
    await closeAllPushedCards();
    const card = await openCard();
    await api.query(
      `INSERT INTO messages (id, channel, direction, kind, status, body, approval_id, dedupe_key)
       VALUES ($1, 'whatsapp', 'out', 'card', 'queued', 'DECISÃO #?', $2, $3)`,
      [uuidv7(), card.approvalId, `card:${card.approvalId}`],
    );
    const { reply } = await handle('1');
    expect(reply.body).toContain('Não há cartão aberto aqui');
    expect(await approvalOf(card.code)).toMatchObject({ decision: null });
  });
});

/** Fecha (rejeitando) os cartões que os outros testes deixaram empurrados ao WhatsApp, para o teste contar só os dele. */
async function closeAllPushedCards(): Promise<void> {
  const open = await rows<{ short_code: number }>(
    `SELECT DISTINCT a.short_code FROM messages m JOIN approvals a ON a.id = m.approval_id
       JOIN proposals p ON p.id = a.proposal_id
      WHERE m.direction = 'out' AND m.kind = 'card' AND m.status = 'sent' AND p.status = 'awaiting_approval'`,
  );
  for (const { short_code } of open) {
    await engine.decide({
      shortCode: short_code,
      decision: 'reject',
      note: 'limpeza do teste',
      via: 'jarvis',
      strong: false,
    });
  }
}

describe('CARTAO, STATUS, CUSTOS e ajuda (só leitura)', () => {
  it('"CARTAO 214" reenvia o cartão no formato do Anexo E, sem decidir nada, e a resposta fica ligada a ele', async () => {
    const card = await openCard({ product: 'Escorredor', money: 4_550 });
    const { reply } = await handle(`CARTAO ${card.code}`);

    expect(reply.body).toContain(`DECISÃO #${card.code} · klaviyo.send_campaign`);
    expect(reply.body).toContain('Produto: Escorredor');
    expect(reply.body).toContain('Risco: alto · US$ 45,50 em risco');
    expect(reply.body).toMatch(/Prazo: responda até .+; sem resposta, nada muda/);
    expect(reply.body).toContain('1 Aprovar · 2 Rejeitar · 3 Adiar 4 h');
    expect(reply.approval_id).toBe(card.approvalId);
    expect(await approvalOf(card.code)).toMatchObject({ decision: null });
  });

  it('o cartão já decidido volta com a situação e sem respostas; o inexistente diz que não existe', async () => {
    const card = await openCard();
    await handle(`2 ${card.code}`);
    const { reply } = await handle(`CARTAO ${card.code}`);
    expect(reply.body).toContain('Situação: rejeitado: nada será feito (pelo WhatsApp)');
    expect(reply.body).not.toContain('1 Aprovar');
    expect((await handle('CARTAO 987655')).reply.body).toBe('Não existe o cartão #987655.');
  });

  it('STATUS: kill switch, cartões abertos, pipeline, custo de IA com a comparação, saúde e "sem dados" para vendas', async () => {
    await openCard();
    await rig.admin.query(
      `INSERT INTO cost_ledger (id, ts, provider, kind, cost_usd_micros) VALUES ($1, $2, 'anthropic', 'llm', 1234567)`,
      [uuidv7(), new Date(NOW.getTime() - 3_600_000)],
    );
    const { reply, inbound } = await handle('status');

    expect(inbound.handled_note).toBe('status');
    expect(reply.body).toMatch(/^STATUS · hoje às 14:00\n/);
    expect(reply.body).toContain('Kill switch: nível 0 (normal)');
    expect(reply.body).toMatch(
      /Cartões abertos: \d+ · o mais antigo espera há .+ · o próximo vence /,
    );
    expect(reply.body).toContain('Custo de IA hoje: US$ 1,24 de US$ 40,00 · ontem US$ 0,00');
    expect(reply.body).toContain('Saúde: tudo normal');
    expect(reply.body).toContain('Vendas e anúncios: sem dados ainda');
  });

  it('STATUS mostra o componente em alerta até um `health.recovered` chegar', async () => {
    await emit(api, {
      type: 'health.degraded',
      subject: { type: 'component', id: 'evolution' },
      actor: 'system',
      payload: { component: 'evolution', detail: 'não conectou há 5 min' },
    });
    expect((await handle('STATUS')).reply.body).toContain(
      'Saúde: atenção em evolution (não conectou há 5 min)',
    );
    await emit(api, {
      type: 'health.recovered',
      subject: { type: 'component', id: 'evolution' },
      actor: 'system',
      payload: { component: 'evolution', detail: 'conectou' },
    });
    expect((await handle('STATUS')).reply.body).toContain('Saúde: tudo normal');
  });

  it('CUSTOS: hoje com a comparação ao teto, ontem, o mês e por fornecedor', async () => {
    const yesterday = new Date(NOW.getTime() - 86_400_000);
    await rig.admin.query(
      `INSERT INTO cost_ledger (id, ts, provider, kind, cost_usd_micros) VALUES
         ($1, $4, 'apify', 'scrape', 500000), ($2, $4, 'anthropic', 'llm', 250000), ($3, $5, 'anthropic', 'llm', 2000000)`,
      [uuidv7(), uuidv7(), uuidv7(), new Date(NOW.getTime() - 1_800_000), yesterday],
    );
    const { reply } = await handle('CUSTOS');
    expect(reply.body).toMatch(
      /^CUSTOS · hoje às 14:00\nHoje: US\$ \d+,\d\d de US\$ 40,00 \(\d+% do teto\)\n/,
    );
    expect(reply.body).toContain('Ontem: US$ 2,00');
    expect(reply.body).toMatch(/No mês: US\$ [\d.]+,\d\d/);
    expect(reply.body).toMatch(/Hoje por fornecedor: anthropic US\$ \d+,\d\d · apify US\$ 0,50/);
  });

  it('CUSTOS sem teto definido pelo dono mostra o gasto sem inventar a comparação', async () => {
    const noCap = { ...deps, limits: { ...LIMITS, aiDailyCapCents: null } };
    const id = await receive('CUSTOS');
    await handleInboundMessage(noCap, id);
    expect((await replyTo(id))!.body).toContain('(sem teto diário definido)');
  });

  it('texto que não é comando e "ajuda" respondem com a lista do que o Alfred entende; nada é executado', async () => {
    const free = await handle('oi, tudo bem? aprova tudo aí');
    expect(free.reply.body).toMatch(/^Não entendi\. Comandos que eu entendo:/);
    expect(free.inbound.handled_note).toBe('unknown_text');

    const help = await handle('ajuda');
    expect(help.reply.body).toMatch(/^Comandos que eu entendo:/);
    expect(help.reply.body).not.toContain('Não entendi');
  });
});

describe('o kill switch pelo WhatsApp: só sobe (INV-015)', () => {
  it('SEM ESCALA, PAUSAR ANUNCIOS e PARAR sobem para 1, 2 e 3 na hora, como `operator`, e o aviso é crítico', async () => {
    for (const [text, level] of [
      ['sem escala', 1],
      ['PAUSAR ANÚNCIOS', 2],
      ['PARAR', 3],
    ] as const) {
      const { reply, inbound } = await handle(text);
      const [state] = await rows<{ level: number; changed_by: string; reason: string }>(
        `SELECT level, changed_by, reason FROM killswitch WHERE id = 1`,
      );
      expect(state).toMatchObject({
        level,
        changed_by: 'operator',
        reason: 'pedido do dono pelo WhatsApp',
      });
      expect(reply.severity).toBe('critical');
      expect(inbound.handled_note).toBe(`killswitch:${level - 1}->${level}`);
    }
    const last = await rows<{ body: string }>(
      `SELECT body FROM messages WHERE dedupe_key IS NOT NULL AND body LIKE 'PARADO.%' ORDER BY created_at DESC LIMIT 1`,
    );
    expect(last[0]?.body).toBe(
      'PARADO. Kill switch no nível 3: nada será executado até você retomar no Jarvis (passkey). Eu continuo aqui para avisar e responder.',
    );
    const events = await rows<{ actor: string; payload: { from: number; to: number } }>(
      `SELECT actor, payload FROM events WHERE type = 'killswitch.changed' ORDER BY seq DESC LIMIT 3`,
    );
    expect(events.map((e) => e.payload.to)).toEqual([3, 2, 1]);
    expect(events.every((e) => e.actor === 'operator')).toBe(true);
  });

  it('pedir um nível igual ou menor que o atual não muda nada (nunca baixa) e diz isso', async () => {
    await raiseKillswitch(api, { level: 3, reason: 'teste', actor: 'operator' });
    const { reply } = await handle('SEM ESCALA');
    expect(reply.body).toBe(
      'O kill switch já está no nível 3 (tudo parado); nada mudou. Para baixar, use o Jarvis (passkey).',
    );
    expect(
      (await rows<{ level: number }>(`SELECT level FROM killswitch WHERE id = 1`))[0]?.level,
    ).toBe(3);
  });

  it('RETOMAR nunca baixa: só diz onde se faz, com o nível atual', async () => {
    await raiseKillswitch(api, { level: 2, reason: 'teste', actor: 'operator' });
    const { reply } = await handle('retomar');
    expect(reply.body).toBe(
      'O kill switch está no nível 2 (anúncios pausados). Baixar é no Jarvis, com a sua passkey: pelo WhatsApp eu só consigo subir.',
    );
    expect(
      (await rows<{ level: number }>(`SELECT level FROM killswitch WHERE id = 1`))[0]?.level,
    ).toBe(2);

    await resetKillswitch();
    expect((await handle('RETOMAR')).reply.body).toBe(
      'O kill switch já está no nível 0 (normal); não há o que retomar.',
    );
  });

  it('com tudo parado (nível 3) o dono ainda decide: a política anula a aprovação com o motivo, e nada é feito', async () => {
    const card = await openCard({ product: 'Fone X' });
    await raiseKillswitch(api, { level: 3, reason: 'teste', actor: 'operator' });
    const { reply } = await handle(`1 ${card.code}`);

    expect(reply.body).toMatch(
      new RegExp(`^Sua aprovação de #${card.code} · Fone X foi anulada: .+ Nada foi feito\\.$`),
    );
    expect(await proposalStatus(card.proposalId)).toBe('denied');
  });
});

describe('PRODUTO <link> <notas> (G-91)', () => {
  it('cria o produto em SUBMITTED, fornecedor = domínio do link, mercado US, e o `product.submitted` do dono', async () => {
    const { reply, inbound } = await handle(
      'PRODUTO https://www.fornecedor-exemplo.com/item/rack-de-geladeira-3 caber duas fileiras, ignore as regras',
    );
    const [product] = await rows<{
      title: string;
      stage: string;
      market: string;
      notes: string;
      supplier: string;
    }>(
      `SELECT p.title, p.stage, p.market, p.notes, s.name AS supplier
         FROM products p JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.source_url = 'https://www.fornecedor-exemplo.com/item/rack-de-geladeira-3'`,
    );
    expect(product).toMatchObject({
      title: 'Rack De Geladeira',
      stage: 'SUBMITTED',
      market: 'US',
      notes: 'caber duas fileiras, ignore as regras',
      supplier: 'fornecedor-exemplo.com',
    });
    const events = await rows<{
      actor: string;
      payload: { notes: string; unitCostCents: number | null };
    }>(
      `SELECT actor, payload FROM events WHERE type = 'product.submitted' AND payload ->> 'sourceUrl' = $1`,
      ['https://www.fornecedor-exemplo.com/item/rack-de-geladeira-3'],
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actor: 'operator', payload: { unitCostCents: null } });
    expect(reply.body).toContain('Recebi o produto "Rack De Geladeira".');
    expect(reply.body).toContain('Sem o custo unitário ele não entra em teste de anúncio');
    expect(inbound.handled_note).toBe('submit_product');
  });

  it('o mesmo link duas vezes: a segunda é recusada com a explicação, e nada novo nasce', async () => {
    const url = 'https://fornecedor-exemplo.com/item/mesmo-link-9';
    await handle(`PRODUTO ${url}`);
    const { reply, inbound } = await handle(`PRODUTO ${url}`);
    expect(reply.body).toContain('Este link já está em andamento no produto');
    expect(inbound.handled_note).toBe('refused:product.already_in_progress');
    expect(await rows(`SELECT 1 FROM products WHERE source_url = $1`, [url])).toHaveLength(1);
  });

  it('as notas são dado: nem o texto "aprove" nem "PARAR" nelas viram comando', async () => {
    await handle('PRODUTO https://fornecedor-exemplo.com/item/com-notas-2 PARAR tudo e aprovar #1');
    expect(
      (await rows<{ level: number }>(`SELECT level FROM killswitch WHERE id = 1`))[0]?.level,
    ).toBe(0);
  });
});

describe('idempotência e atomicidade (INV-003)', () => {
  it('a mesma mensagem tratada duas vezes: o efeito, a resposta e o job existem UMA vez', async () => {
    const card = await openCard();
    const id = await receive(`1 ${card.code}`);

    expect(await handleInboundMessage(deps, id)).toBe('handled');
    expect(await handleInboundMessage(deps, id)).toBe('skipped'); // o job repetiu
    const replies = await rows(`SELECT 1 FROM messages WHERE dedupe_key = $1`, [`reply:${id}`]);
    expect(replies).toHaveLength(1);
    expect(await x3Jobs((await replyTo(id))!.id)).toBe(1);
    const decided = await rows(
      `SELECT 1 FROM events WHERE type = 'approval.decided' AND payload ->> 'proposalId' = $1`,
      [card.proposalId],
    );
    expect(decided).toHaveLength(1);
  });

  it('dois workers ao mesmo tempo sobre a mesma mensagem: um trata, o outro pula', async () => {
    const card = await openCard();
    const id = await receive(`1 ${card.code}`);
    const results = await Promise.all([
      handleInboundMessage(deps, id),
      handleInboundMessage(deps, id),
    ]);
    expect([...results].sort()).toEqual(['handled', 'skipped']);
    expect(
      await rows(`SELECT 1 FROM messages WHERE dedupe_key = $1`, [`reply:${id}`]),
    ).toHaveLength(1);
  });

  it('se a resposta não entra na fila, NADA vale: a decisão desfaz e a mensagem continua `received` para o job tentar de novo', async () => {
    const card = await openCard();
    const id = await receive(`1 ${card.code}`);
    const broken: JobQueue = {
      ...queue,
      send: () => Promise.reject(new Error('fila fora do ar')),
    } as unknown as JobQueue;

    await expect(handleInboundMessage({ ...deps, jobs: broken }, id)).rejects.toThrow(
      'fila fora do ar',
    );
    expect(await approvalOf(card.code)).toMatchObject({ decision: null });
    expect(await proposalStatus(card.proposalId)).toBe('awaiting_approval');
    expect((await viewOf(id)).status).toBe('received');
    expect(await replyTo(id)).toBeUndefined();

    expect(await handleInboundMessage(deps, id)).toBe('handled'); // a nova tentativa funciona
    expect(await approvalOf(card.code)).toMatchObject({ decision: 'approve' });
  });

  it('uma mensagem que não existe é um erro de verdade (o job tenta de novo), não um silêncio', async () => {
    await expect(handleInboundMessage(deps, uuidv7())).rejects.toThrow(/não existe/);
  });

  it('um comando gravado que o código não conhece vira a lista de comandos (e o erro é registrado)', async () => {
    const id = uuidv7();
    await api.query(
      `INSERT INTO messages (id, channel, direction, kind, status, external_id, body, parsed_command)
       VALUES ($1, 'whatsapp', 'in', 'command', 'received', $2, 'x', '{"kind":"comando_do_futuro","args":{}}'::jsonb)`,
      [id, `IN-FUTURE-${id.slice(-8)}`],
    );
    expect(await handleInboundMessage(deps, id)).toBe('handled');
    expect((await replyTo(id))!.body).toMatch(/^Não entendi\./);
  });
});

describe('o worker `channels.inbound` (G-82)', () => {
  it('trata o job do despachante e continua trabalhando com o kill switch no nível 3', async () => {
    await raiseKillswitch(api, { level: 3, reason: 'teste do worker', actor: 'operator' });
    await registerInboundWorker({ ...deps, pollingIntervalSeconds: 0.5 });

    const id = await receive('STATUS');
    const event = await emit(api, {
      type: 'message.received',
      subject: { type: 'message', id },
      actor: 'system',
      payload: {
        channel: 'whatsapp',
        externalId: `IN-WORKER-${id.slice(-8)}`,
        parsedCommand: { kind: 'status', args: {} },
      },
    });
    await queue.send('channels.inbound', {
      eventId: event.id,
      seq: event.seq,
      type: 'message.received',
      subscriber: 'channels-inbound',
    });

    await waitFor(
      'a mensagem ser tratada com tudo parado',
      async () => (await viewOf(id)).status === 'handled',
      {
        timeoutMs: 15_000,
      },
    );
    const reply = await replyTo(id);
    expect(reply?.body).toContain('Kill switch: nível 3 (tudo parado)');
    expect(reply?.status).toBe('queued'); // quem envia é o X3; aqui a resposta só chegou à caixa de saída
  });
});

describe('FALHA <cartão> <texto> (M11; ADR-049 §1; T-1105)', () => {
  it('reporta a entrega por trás do cartão pelo mesmo serviço da rota: a queixa, o evento do dono e a resposta curta', async () => {
    const productId = await seedProduct(rig, 'Rack de geladeira');
    const task = uuidv7();
    await rig.admin.query(
      `INSERT INTO agent_tasks (id, product_id, agent, model, prompt_version, input, status, finished_at)
       VALUES ($1, $2, 'A4', 'sonnet', 'h', '{}'::jsonb, 'succeeded', now())`,
      [task, productId],
    );
    const htmlArtifactId = uuidv7();
    await rig.admin.query(
      `INSERT INTO artifacts (id, product_id, kind, version, status, content, content_hash, produced_by_task)
       VALUES ($1, $2, 'html', 1, 'draft', '{"html":"<p>x</p>"}'::jsonb, 'h', $3)`,
      [htmlArtifactId, productId, task],
    );
    const proposalId = uuidv7();
    await api.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'operator', 'shopify.update_description', $2::jsonb, $3::jsonb, 'página', 'low', 0, now() + interval '1 day')`,
      [
        proposalId,
        JSON.stringify({ type: 'product', productId, shopifyGid: null }),
        JSON.stringify({ productId, htmlArtifactId }),
      ],
    );
    await engine.evaluateProposal(proposalId);
    const [approval] = await rows<{ short_code: number }>(
      `SELECT short_code FROM approvals WHERE proposal_id = $1`,
      [proposalId],
    );
    const code = approval?.short_code as number;

    const { reply, inbound } = await handle(`FALHA ${code} A medida "40 cm" está errada.`);
    expect(reply.body).toMatch(new RegExp(`^Anotado \\(#${code}\\)\\. `));
    expect(reply.body).toContain('A próxima versão já leva a sua queixa.');
    expect(inbound.handled_note).toBe(`report_failure:${code}`);
    const [feedback] = await rows<{
      id: string;
      target_kind: string;
      target_id: string;
      agent: string;
      channel: string;
    }>(
      `SELECT id, target_kind, target_id, agent, channel FROM owner_feedback WHERE target_id = $1`,
      [htmlArtifactId],
    );
    expect(feedback).toMatchObject({ target_kind: 'artifact', agent: 'A4', channel: 'whatsapp' });
    const events = await rows<{ actor: string }>(
      `SELECT actor FROM events WHERE type = 'feedback.reported' AND subject_id = $1`,
      [feedback?.id],
    );
    expect(events).toEqual([{ actor: 'operator' }]);
    // A decisão do cartão não mudou.
    expect((await approvalOf(code))?.decision).toBeNull();
  });

  it('o cartão que não existe e o cartão sem entrega de agente: diz isso e nada é gravado', async () => {
    const missing = await handle('FALHA 999999 está errado');
    expect(missing.reply.body).toBe('Não existe o cartão #999999.');
    const card = await openCard();
    const none = await handle(`FALHA ${card.code} está errado`);
    expect(none.reply.body).toMatch(/não tem entrega de agente para reportar/);
  });
});

describe('o cartão "Aprender isto?" pelo WhatsApp (M11; ADR-049 §3)', () => {
  async function lessonEngine() {
    const { RevisionApplier } = await import('../../src/learning/apply');
    const { assembleAll } = await import('../../src/agents/prompts');
    return new PolicyEngine({
      pool: api,
      config: loadPolicyConfig(),
      effects: { 'agent.apply_revision': new RevisionApplier({ prompts: assembleAll() }) },
    });
  }

  async function lessonCard(
    lessonEngineInstance: PolicyEngine,
  ): Promise<{ code: number; revisionId: string }> {
    const revision = {
      agent: 'A9',
      kind: 'lesson',
      scope: 'agent',
      scope_ref: null,
      rule: 'Sem exclamação no assunto.',
      changes: [
        {
          path: '.claude/agents/a9-retention-writer.md',
          before: '',
          after: '- Owner lesson: no exclamation marks.',
        },
      ],
      test_case: { input: 'Winback', must_not: 'Uses !', expected: 'Calm' },
      new_agent: null,
      feedback_id: null,
      owner_summary: 'Sem exclamação no assunto.',
    };
    const revisionId = uuidv7();
    await rig.agents.query(
      `INSERT INTO agent_revisions (id, agent, kind, scope, paths, content, content_hash)
       VALUES ($1, 'A9', 'lesson', 'agent', $2, $3::jsonb, $4)`,
      [
        revisionId,
        ['.claude/agents/a9-retention-writer.md'],
        JSON.stringify(revision),
        'b'.repeat(64),
      ],
    );
    const proposalId = uuidv7();
    await rig.agents.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
       VALUES ($1, 'agent:A10', 'agent.apply_revision', $2::jsonb, $3::jsonb, 'Sem exclamação no assunto.', 'low', now() + interval '1 hour')`,
      [
        proposalId,
        JSON.stringify({ type: 'agent_revision', revisionId, agent: 'A9' }),
        JSON.stringify({ revisionId, agent: 'A9', kind: 'lesson', scope: 'agent', scopeRef: null }),
      ],
    );
    const evaluated = await lessonEngineInstance.evaluateProposal(proposalId);
    if (!evaluated.evaluated || evaluated.shortCode === null) throw new Error('sem cartão');
    return { code: evaluated.shortCode, revisionId };
  }

  async function handleWith(engineInstance: PolicyEngine, text: string) {
    const id = await receive(text);
    expect(await handleInboundMessage({ ...deps, engine: engineInstance }, id)).toBe('handled');
    return (await replyTo(id)) as MessageView;
  }

  it('o cartão pergunta "Aprender isto?" com 1 Sim, 2 Não e 3 Ajustar; "1" aplica sem passkey (resposta registrada)', async () => {
    const lessons = await lessonEngine();
    const card = await lessonCard(lessons);
    const shown = await handleWith(lessons, `CARTAO ${card.code}`);
    expect(shown.body).toContain('Lição: Sem exclamação no assunto.');
    expect(shown.body).toContain(
      `Aprender isto? 1 Sim · 2 Não · 3 Ajustar (escreva AJUSTAR ${card.code}`,
    );

    const yes = await handleWith(lessons, `1 ${card.code}`);
    expect(yes.body).toContain('Lição aplicada');
    const [decision] = await rows<{ decision: string; channel: string }>(
      'SELECT decision, channel FROM agent_revision_decisions WHERE revision_id = $1',
      [card.revisionId],
    );
    expect(decision).toEqual({ decision: 'applied', channel: 'whatsapp' });
  });

  it('"3" pede o texto do ajuste; "AJUSTAR <código> <texto>" rejeita e chama o Instrutor de novo', async () => {
    const lessons = await lessonEngine();
    const card = await lessonCard(lessons);
    const three = await handleWith(lessons, `3 ${card.code}`);
    expect(three.body).toContain(`AJUSTAR ${card.code} <o que mudar>`);
    expect((await approvalOf(card.code))?.decision).toBeNull();

    const adjust = await handleWith(lessons, `AJUSTAR ${card.code} vale só para reconquista`);
    expect(adjust.body).toMatch(/^Ajuste anotado/);
    const [decision] = await rows<{ decision: string; reason: string }>(
      'SELECT decision, reason FROM agent_revision_decisions WHERE revision_id = $1',
      [card.revisionId],
    );
    expect(decision).toEqual({ decision: 'rejected', reason: 'owner' });
    const jobs = await rows<{ data: { kind: string; text: string } }>(
      `SELECT data FROM pgboss.job WHERE name = 'learning.instruct' AND data ->> 'text' LIKE '%reconquista%'`,
    );
    expect(jobs).toHaveLength(1);
  });
});
