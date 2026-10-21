/**
 * O motor de políticas (E3) com tudo de verdade: o orquestrador leva um produto até a proposta de publicação (agentes em modo
 * falso, Postgres 17 real), e o `PolicyEngine` do `alfred-api` decide, abre o cartão, recebe a resposta do dono e vence o prazo.
 *
 *   T-212  100% das decisões gravadas com os números exatos; reavaliação na aprovação coberta (§9.4);
 *   INV-002 só `allowed`/`approved` chegam ao executor; uma negativa posterior (DENY) trava o `mark_proposal`;
 *   INV-009 cada passo deixa evento no Ledger (`policy.decided`, `approval.requested`, `approval.decided`, `approval.expired`);
 *   INV-011 o prazo passou, nada acontece; sem dado, a condição não vale.
 */
import { markProposal } from '@homefy/db';
import { type FactSnapshot, type PolicyConfig } from '@homefy/policy';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { NOW, pipelineFor } from '../agents/support';
import { createRig, eventsOf, runOf, type Rig } from '../orchestrator/rig';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
let engine: PolicyEngine;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
  engine = new PolicyEngine({ pool: rig.api, config: loadPolicyConfig(), clock: () => NOW });
});
afterAll(async () => {
  await rig.close();
});

interface Pending {
  productId: string;
  runId: string;
  proposalId: string;
}

/** Um produto leva o pipeline inteiro (em modo falso) até a proposta de publicação, esperando a política. */
async function toProposal(): Promise<Pending> {
  const { productId, runId } = await p.submitRack();
  await p.drive(runId);
  const proposal = await p.rows<{ id: string; status: string }>(
    "SELECT id, status FROM proposals WHERE run_id = $1 AND action_type <> 'research.approve_competitors'",
    [runId],
  );
  expect(proposal).toHaveLength(1);
  expect(proposal[0]?.status).toBe('pending_policy');
  return { productId, runId, proposalId: proposal[0]?.id as string };
}

const statusOf = async (proposalId: string): Promise<string> =>
  (await p.rows<{ status: string }>('SELECT status FROM proposals WHERE id = $1', [proposalId]))[0]
    ?.status as string;

interface DecisionRow {
  moment: string;
  decision: string;
  rule_ids: string[];
  reason: string;
  facts: Record<string, unknown>;
  failed: { fact: string; op: string; expected: unknown; observed: unknown }[];
  policy_version: string;
}

const decisionsOf = (proposalId: string): Promise<DecisionRow[]> =>
  p.rows<DecisionRow>(
    `SELECT moment, decision, rule_ids, reason, facts, failed, policy_version
       FROM policy_decisions WHERE proposal_id = $1 ORDER BY evaluated_at, id`,
    [proposalId],
  );

const approvalOf = async (proposalId: string) =>
  (
    await p.rows<{
      id: string;
      short_code: number;
      decision: string | null;
      decided_via: string | null;
      note: string | null;
      expires_at: Date;
    }>(
      `SELECT id, short_code, decision, decided_via, note, expires_at FROM approvals WHERE proposal_id = $1`,
      [proposalId],
    )
  )[0];

/** Os eventos de um tipo cujo payload cita a proposta (o banco é compartilhado entre os testes deste arquivo). */
const eventsFor = async (type: string, proposalId: string) =>
  (await eventsOf(rig, type)).filter((e) => e.payload.proposalId === proposalId);

/**
 * Faz o prazo de uma proposta já ter passado. O banco não deixa o prazo encolher (`PROPOSAL_EXPIRY_CANNOT_SHRINK`), então o
 * teste desliga a trava só para voltar o relógio da proposta, como se o tempo tivesse andado.
 */
async function letTimePass(proposalId: string): Promise<void> {
  await rig.admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_guard');
  try {
    // A proposta inteira anda para trás (o prazo precisa continuar depois da criação, `CHECK (expires_at > created_at)`).
    await rig.admin.query(
      `UPDATE proposals SET created_at = now() - interval '10 days', expires_at = now() - interval '1 second'
        WHERE id = $1`,
      [proposalId],
    );
  } finally {
    await rig.admin.query('ALTER TABLE proposals ENABLE TRIGGER proposals_guard');
  }
}

const approve = (shortCode: number, over: Partial<Parameters<PolicyEngine['decide']>[0]> = {}) =>
  engine.decide({
    shortCode,
    decision: 'approve',
    note: '',
    via: 'jarvis',
    strong: false,
    ...over,
  });

describe('a proposta de publicação da página chega e a política decide', () => {
  it('REQUIRE_APPROVAL pelo nível de autonomia: abre o cartão, grava os números exatos e avisa o Ledger', async () => {
    const { proposalId, runId } = await toProposal();
    const result = await engine.evaluateProposal(proposalId);
    expect(result).toMatchObject({
      evaluated: true,
      decision: 'REQUIRE_APPROVAL',
      status: 'awaiting_approval',
    });
    expect(await statusOf(proposalId)).toBe('awaiting_approval');

    const [decision] = await decisionsOf(proposalId);
    expect(decision).toMatchObject({
      moment: 'request',
      decision: 'REQUIRE_APPROVAL',
      rule_ids: ['POL-PAGE-001'],
      policy_version: engine.policyVersion,
    });
    expect(decision?.reason).toContain('nível 0 de autonomia');
    // Os números que a política viu, os mesmos que o cartão mostra (§13.3):
    expect(decision?.facts).toMatchObject({
      'killswitch.level': 0,
      'autonomy.level': 0,
      'audit.verdict': 'PASS',
      'audit.issue_count': 0,
      'audit.claims_ok': true,
      'audit.html_valid': true,
      'audit.legal_review_suggested': false,
      'product.regulated': false,
    });
    expect(Number(decision?.facts['audit.html_bytes'])).toBeGreaterThan(500);
    // Produto novo: ainda não está na Shopify, então não há preço para conferir e a condição não vale (INV-011).
    expect(decision?.facts).not.toHaveProperty('product.page_matches_shopify');
    expect(decision?.failed).toEqual([
      { fact: 'product.page_matches_shopify', op: 'eq', expected: true, observed: null },
    ]);

    const approval = await approvalOf(proposalId);
    expect(approval?.short_code).toBeGreaterThanOrEqual(100);
    expect(approval?.decision).toBeNull();
    // O prazo da regra (2 dias) estende o da proposta (24 h), nunca o encurta.
    const [proposal] = await p.rows<{ expires_at: Date; created_at: Date }>(
      'SELECT expires_at, created_at FROM proposals WHERE id = $1',
      [proposalId],
    );
    expect(approval?.expires_at.getTime()).toBe(proposal?.expires_at.getTime());
    expect(approval!.expires_at.getTime() - proposal!.created_at.getTime()).toBeGreaterThan(
      47 * 3_600_000,
    );

    const [decided] = await eventsOf(rig, 'policy.decided', proposalId);
    expect(decided).toMatchObject({
      actor: 'engine:E3',
      payload: { proposalId, decision: 'REQUIRE_APPROVAL', ruleIds: ['POL-PAGE-001'] },
    });
    const [requested] = await eventsOf(rig, 'approval.requested', approval?.id);
    expect(requested).toMatchObject({
      actor: 'system',
      // G-84: a página pede o WhatsApp (janela do briefing e cota de 5 por dia); o Jarvis sempre mostra
      payload: { proposalId, shortCode: approval?.short_code, channels: ['whatsapp', 'jarvis'] },
    });
    // O fluxo é o da execução que pediu a proposta (INV-009: um Ledger só conta a história inteira).
    expect(decided?.correlation_id).toBe((await runOf(rig, runId)).correlation_id);
  });

  it('é idempotente: avaliar de novo não cria segunda decisão, segundo cartão nem segundo evento', async () => {
    const { proposalId } = await toProposal();
    await engine.evaluateProposal(proposalId);
    expect(await engine.evaluateProposal(proposalId)).toEqual({
      evaluated: false,
      reason: 'already_evaluated',
    });
    expect(await decisionsOf(proposalId)).toHaveLength(1);
    expect(await eventsOf(rig, 'policy.decided', proposalId)).toHaveLength(1);
    expect(
      await p.rows('SELECT 1 FROM approvals WHERE proposal_id = $1', [proposalId]),
    ).toHaveLength(1);
  });

  it('dois workers ao mesmo tempo: só um decide', async () => {
    const { proposalId } = await toProposal();
    const results = await Promise.all([
      engine.evaluateProposal(proposalId),
      engine.evaluateProposal(proposalId),
      engine.evaluateProposal(proposalId),
    ]);
    expect(results.filter((r) => r.evaluated)).toHaveLength(1);
    expect(await decisionsOf(proposalId)).toHaveLength(1);
  });

  it('uma proposta que não existe é defeito (o job tenta de novo), não "avaliada"', async () => {
    await expect(engine.evaluateProposal('0190a7b0-0000-7000-8000-000000000000')).rejects.toThrow(
      /não existe/,
    );
  });

  it('kill switch no nível 3: a política nega (KILL-3) e a proposta vira denied', async () => {
    const { proposalId } = await toProposal();
    await rig.admin.query(`UPDATE killswitch SET level = 3 WHERE id = 1`);
    try {
      const result = await engine.evaluateProposal(proposalId);
      expect(result).toMatchObject({ decision: 'DENY', status: 'denied', shortCode: null });
      expect((await decisionsOf(proposalId))[0]).toMatchObject({
        decision: 'DENY',
        rule_ids: ['KILL-3'],
      });
      expect(await approvalOf(proposalId)).toBeUndefined();
    } finally {
      await rig.admin.query(`UPDATE killswitch SET level = 0 WHERE id = 1`);
    }
  });
});

describe('o dono responde ao cartão', () => {
  let ctx: Pending & { code: number };
  beforeEach(async () => {
    const pending = await toProposal();
    await engine.evaluateProposal(pending.proposalId);
    ctx = { ...pending, code: (await approvalOf(pending.proposalId))?.short_code as number };
  });

  it('aprovar: a política roda de novo, a proposta vira approved e a execução segue esperando o executor', async () => {
    const result = await approve(ctx.code, { note: 'pode ir' });
    expect(result).toMatchObject({
      outcome: 'approved',
      shortCode: ctx.code,
      proposalStatus: 'approved',
      reason: null,
    });
    expect(await statusOf(ctx.proposalId)).toBe('approved');
    expect(await approvalOf(ctx.proposalId)).toMatchObject({
      decision: 'approve',
      decided_via: 'jarvis',
      note: 'pode ir',
    });
    // Duas decisões gravadas: a do pedido e a da reavaliação com os fatos de agora.
    const decisions = await decisionsOf(ctx.proposalId);
    expect(decisions.map((d) => d.moment)).toEqual(['request', 'approval']);
    expect(decisions[1]?.facts).toMatchObject({ 'audit.verdict': 'PASS', 'killswitch.level': 0 });
    const [event] = await eventsFor('approval.decided', ctx.proposalId);
    expect(event).toMatchObject({
      actor: 'operator',
      payload: {
        proposalId: ctx.proposalId,
        shortCode: ctx.code,
        decision: 'approve',
        via: 'jarvis',
      },
    });
    // O orquestrador não destrava o passo: `approved` ainda espera a execução (M3).
    await rig.orchestrator.advance(ctx.runId);
    expect(await runOf(rig, ctx.runId)).toMatchObject({
      state: 'waiting',
      current_step: 'publish',
    });
  });

  it('a aprovação não executa nada: o executor só age pelo mark_proposal(), que confere o aval no banco', async () => {
    await approve(ctx.code);
    const exec = rig.db.pool('executor_rw');
    expect(await markProposal(exec, ctx.proposalId, 'executing')).toBe('executing');
  });

  it('rejeitar: a proposta vira rejected e a execução para em BLOCKED (proposal_rejected)', async () => {
    const result = await engine.decide({
      shortCode: ctx.code,
      decision: 'reject',
      note: 'o texto está fraco',
      via: 'jarvis',
      strong: false,
    });
    expect(result).toMatchObject({ outcome: 'rejected', proposalStatus: 'rejected' });
    expect(await decisionsOf(ctx.proposalId)).toHaveLength(1); // rejeitar não precisa reavaliar
    await rig.orchestrator.advance(ctx.runId);
    expect(await runOf(rig, ctx.runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_rejected',
    });
  });

  it('a primeira resposta válida vence; as outras recebem "já decidido"', async () => {
    await approve(ctx.code);
    await expect(approve(ctx.code)).rejects.toMatchObject({ code: 'approval.already_decided' });
    await expect(
      engine.decide({
        shortCode: ctx.code,
        decision: 'reject',
        note: '',
        via: 'jarvis',
        strong: false,
      }),
    ).rejects.toMatchObject({ code: 'approval.already_decided' });
    expect(await statusOf(ctx.proposalId)).toBe('approved');
  });

  it('um cartão que não existe é 404', async () => {
    await expect(approve(999_999)).rejects.toMatchObject({ code: 'approval.not_found' });
  });

  it('duas respostas ao mesmo tempo: uma vence, a outra recebe "já decidido"', async () => {
    const results = await Promise.allSettled([approve(ctx.code), approve(ctx.code)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failure = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failure.reason).toMatchObject({ code: 'approval.already_decided' });
  });

  describe('adiar', () => {
    it('empurra o prazo em 4 horas, deixa o cartão aberto e vale no máximo duas vezes', async () => {
      const before = (await approvalOf(ctx.proposalId))!.expires_at.getTime();
      const first = await engine.decide({
        shortCode: ctx.code,
        decision: 'defer',
        note: 'amanhã eu vejo',
        via: 'jarvis',
        strong: false,
      });
      expect(first).toMatchObject({ outcome: 'deferred', proposalStatus: 'awaiting_approval' });
      expect(first.expiresAt.getTime() - before).toBe(4 * 3_600_000);
      const [proposal] = await p.rows<{ expires_at: Date }>(
        'SELECT expires_at FROM proposals WHERE id = $1',
        [ctx.proposalId],
      );
      expect(proposal?.expires_at.getTime()).toBe(first.expiresAt.getTime()); // proposta e cartão andam juntos
      expect(await approvalOf(ctx.proposalId)).toMatchObject({
        decision: 'defer',
        note: 'amanhã eu vejo',
      });
      expect(await statusOf(ctx.proposalId)).toBe('awaiting_approval');

      await engine.decide({
        shortCode: ctx.code,
        decision: 'defer',
        note: '',
        via: 'jarvis',
        strong: false,
      });
      await expect(
        engine.decide({
          shortCode: ctx.code,
          decision: 'defer',
          note: '',
          via: 'jarvis',
          strong: false,
        }),
      ).rejects.toMatchObject({ code: 'approval.defer_limit' });
      // Depois de adiar, ainda dá para decidir.
      expect(await approve(ctx.code)).toMatchObject({ outcome: 'approved' });
      expect(await eventsFor('approval.decided', ctx.proposalId)).toHaveLength(3);
    });
  });

  describe('o prazo', () => {
    it('um cartão vencido não aceita resposta (nada foi feito)', async () => {
      await rig.admin.query(
        `UPDATE approvals SET expires_at = now() - interval '1 minute' WHERE proposal_id = $1`,
        [ctx.proposalId],
      );
      await expect(approve(ctx.code)).rejects.toMatchObject({ code: 'approval.expired' });
      expect(await statusOf(ctx.proposalId)).toBe('awaiting_approval'); // quem vence é a varredura
    });

    it('a varredura vence a proposta, avisa o Ledger e a execução para em BLOCKED (proposal_expired)', async () => {
      await letTimePass(ctx.proposalId);
      expect(await engine.expireDue()).toBe(1);
      expect(await statusOf(ctx.proposalId)).toBe('expired');
      const [event] = await eventsFor('approval.expired', ctx.proposalId);
      expect(event).toMatchObject({ actor: 'system', payload: { proposalId: ctx.proposalId } });
      // Varrer de novo não faz mais nada (idempotente).
      expect(await engine.expireDue()).toBe(0);
      expect(await eventsFor('approval.expired', ctx.proposalId)).toHaveLength(1);

      await rig.orchestrator.advance(ctx.runId);
      expect(await runOf(rig, ctx.runId)).toMatchObject({
        state: 'blocked',
        block_reason: 'proposal_expired',
      });
    });

    it('também vence a que já foi aprovada e não foi executada a tempo', async () => {
      await approve(ctx.code);
      await letTimePass(ctx.proposalId);
      expect(await engine.expireDue()).toBe(1);
      expect(await statusOf(ctx.proposalId)).toBe('expired');
      await expect(
        markProposal(rig.db.pool('executor_rw'), ctx.proposalId, 'executing'),
      ).rejects.toThrow();
    });

    it('não toca no que ainda está no prazo', async () => {
      expect(await engine.expireDue()).toBe(0);
      expect(await statusOf(ctx.proposalId)).toBe('awaiting_approval');
    });
  });
});

describe('a reavaliação no instante da aprovação (§9.4)', () => {
  let ctx: Pending & { code: number };
  beforeEach(async () => {
    const pending = await toProposal();
    await engine.evaluateProposal(pending.proposalId);
    ctx = { ...pending, code: (await approvalOf(pending.proposalId))?.short_code as number };
  });

  it('kill switch no nível 3 depois de o dono ver o cartão: a aprovação é anulada com o motivo, e nada será executado', async () => {
    await rig.admin.query(`UPDATE killswitch SET level = 3 WHERE id = 1`);
    try {
      const result = await approve(ctx.code);
      expect(result).toMatchObject({
        outcome: 'voided',
        proposalStatus: 'denied',
        ruleIds: ['KILL-3'],
      });
      expect(result.reason).toContain('Aprovação anulada');
      expect(result.reason).toContain('nível 3');
    } finally {
      await rig.admin.query(`UPDATE killswitch SET level = 0 WHERE id = 1`);
    }
    expect(await statusOf(ctx.proposalId)).toBe('denied');
    // O que o dono fez e o que a política fez: os dois ficam no Ledger e nas tabelas.
    expect(await approvalOf(ctx.proposalId)).toMatchObject({ decision: 'approve' });
    const decisions = await decisionsOf(ctx.proposalId);
    expect(decisions.map((d) => [d.moment, d.decision])).toEqual([
      ['request', 'REQUIRE_APPROVAL'],
      ['approval', 'DENY'],
    ]);
    expect(decisions[1]?.rule_ids).toEqual(['KILL-3']);
    const decided = await eventsOf(rig, 'policy.decided', ctx.proposalId);
    expect(decided.map((e) => e.payload.decision)).toEqual(['REQUIRE_APPROVAL', 'DENY']);
    expect(
      (await eventsFor('approval.decided', ctx.proposalId)).map((e) => e.payload.decision),
    ).toEqual(['approve']);
    // O executor recusa, em qualquer hipótese.
    await expect(
      markProposal(rig.db.pool('executor_rw'), ctx.proposalId, 'executing'),
    ).rejects.toThrow();

    // Com o kill switch de volta ao normal, o orquestrador conclui a execução em BLOCKED e diz por quê.
    await rig.orchestrator.advance(ctx.runId);
    const run = await runOf(rig, ctx.runId);
    expect(run).toMatchObject({ state: 'blocked', block_reason: 'proposal_denied' });
    const [stage] = (await eventsOf(rig, 'product.stage.changed', ctx.productId)).slice(-1);
    expect(String(stage?.payload.reason)).toContain('Aprovação anulada');
    expect(String(stage?.payload.reason)).toContain('KILL-3');
  });

  it('uma condição nova que passou a falhar depois do cartão (o produto virou "regulado") anula, com APPROVAL-STALE', async () => {
    await rig.api.query(`UPDATE products SET regulated = true WHERE id = $1`, [ctx.productId]);
    const result = await approve(ctx.code);
    expect(result).toMatchObject({ outcome: 'voided', proposalStatus: 'denied' });
    expect(result.ruleIds).toEqual(['APPROVAL-STALE', 'POL-PAGE-001']);
    expect(result.reason).toContain('product.regulated');
    const [, reevaluated] = await decisionsOf(ctx.proposalId);
    expect(reevaluated).toMatchObject({ moment: 'approval', decision: 'DENY' });
    expect(reevaluated?.failed.map((f) => f.fact)).toEqual(
      expect.arrayContaining(['product.regulated', 'product.page_matches_shopify']),
    );
    await rig.orchestrator.advance(ctx.runId);
    expect(await runOf(rig, ctx.runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_denied',
    });
  });

  it('o que o dono já tinha visto no cartão não anula: a falha antiga (preço fora da Shopify) foi aceita por ele', async () => {
    const result = await approve(ctx.code);
    expect(result.outcome).toBe('approved');
  });

  it('um limite aplicado a uma ação que gasta, sem teto definido, nega na reavaliação mesmo com cartão aberto', async () => {
    // A política nega o que gasta sem teto (P-08): simulamos o dono ter definido uma política que passou a se aplicar.
    const config: PolicyConfig = {
      ...loadPolicyConfig(),
      limits: [
        {
          id: 'LIM-TESTE',
          key: 'ai.daily_cap_cents',
          appliesTo: ['shopify.publish_page'],
          observed: 'proposal.money_at_risk_cents',
          whenUndefined: 'deny',
        },
      ],
    };
    const strict = new PolicyEngine({ pool: rig.api, config, clock: () => NOW });
    const result = await strict.decide({
      shortCode: ctx.code,
      decision: 'approve',
      note: '',
      via: 'jarvis',
      strong: false,
    });
    expect(result).toMatchObject({ outcome: 'voided', ruleIds: ['LIM-TESTE'] });
    expect(await statusOf(ctx.proposalId)).toBe('denied');
  });
});

describe('valor em risco e confirmação forte (§11.2)', () => {
  const insertProposal = async (money: number): Promise<string> => {
    const id = (await p.rows<{ id: string }>('SELECT gen_random_uuid() AS id'))[0]?.id as string;
    await rig.api.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'operator', 'klaviyo.send_campaign', '{}', '{}', 'campanha de teste', 'high', $2, now() + interval '1 day')`,
      [id, money],
    );
    return id;
  };

  it('acima de US$ 100, aprovar sem a passkey recente é recusado e nada muda; com ela, vale', async () => {
    const id = await insertProposal(10_001);
    await engine.evaluateProposal(id);
    const code = (await approvalOf(id))!.short_code;
    await expect(approve(code)).rejects.toMatchObject({ code: 'auth.recent_passkey_required' });
    expect(await statusOf(id)).toBe('awaiting_approval');
    expect(await approvalOf(id)).toMatchObject({ decision: null });
    expect(await approve(code, { strong: true })).toMatchObject({ outcome: 'approved' });
  });

  it('exatamente US$ 100 ainda não pede; rejeitar e adiar nunca pedem', async () => {
    const id = await insertProposal(10_000);
    await engine.evaluateProposal(id);
    expect(await approve((await approvalOf(id))!.short_code)).toMatchObject({
      outcome: 'approved',
    });

    const big = await insertProposal(50_000);
    await engine.evaluateProposal(big);
    const code = (await approvalOf(big))!.short_code;
    expect(
      await engine.decide({
        shortCode: code,
        decision: 'defer',
        note: '',
        via: 'jarvis',
        strong: false,
      }),
    ).toMatchObject({ outcome: 'deferred' });
    expect(
      await engine.decide({
        shortCode: code,
        decision: 'reject',
        note: '',
        via: 'jarvis',
        strong: false,
      }),
    ).toMatchObject({ outcome: 'rejected' });
  });

  it('a ação sem regra cai em DEFAULT: exige aprovação, sem prazo próprio (vale o da proposta) e com até 2 adiamentos', async () => {
    const id = await insertProposal(100);
    const result = await engine.evaluateProposal(id);
    expect(result).toMatchObject({ decision: 'REQUIRE_APPROVAL' });
    expect((await decisionsOf(id))[0]).toMatchObject({ rule_ids: ['DEFAULT'], failed: [] });
    const code = (await approvalOf(id))!.short_code;
    for (let i = 0; i < 2; i += 1) {
      await engine.decide({
        shortCode: code,
        decision: 'defer',
        note: '',
        via: 'jarvis',
        strong: false,
      });
    }
    await expect(
      engine.decide({ shortCode: code, decision: 'defer', note: '', via: 'jarvis', strong: false }),
    ).rejects.toMatchObject({ code: 'approval.defer_limit' });
  });
});

describe('os outros desfechos', () => {
  const insert = async (action: string): Promise<string> => {
    const id = (await p.rows<{ id: string }>('SELECT gen_random_uuid() AS id'))[0]?.id as string;
    await rig.api.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, expires_at)
       VALUES ($1, 'operator', $2, '{}', '{}', 'teste', 'low', now() + interval '1 day')`,
      [id, action],
    );
    return id;
  };

  const snapshot = (over: Partial<FactSnapshot> = {}): FactSnapshot => ({
    killswitch: { level: 0 },
    autonomy: {},
    limits: {},
    facts: {},
    ...over,
  });

  it('uma proibição absoluta nega, sem cartão (reembolso automático está fora da V1)', async () => {
    const id = await insert('orders.refund');
    expect(await engine.evaluateProposal(id)).toMatchObject({ decision: 'DENY', status: 'denied' });
    expect((await decisionsOf(id))[0]).toMatchObject({ rule_ids: ['DENY-REFUND'] });
    expect(await approvalOf(id)).toBeUndefined();
    await expect(markProposal(rig.db.pool('executor_rw'), id, 'executing')).rejects.toThrow();
  });

  it('liberada pela política (autonomia suficiente e condições válidas): allowed, sem cartão, e o executor pode agir', async () => {
    const config: PolicyConfig = {
      version: 'v-allow',
      escalationActions: [],
      denyRules: [],
      limits: [],
      rules: [
        {
          id: 'POL-X-001',
          version: '1.0.0',
          action: 'x.safe',
          minLevelForAuto: 2,
          allowIf: [{ fact: 'product.regulated', op: 'eq', value: false }],
          approval: { expiresInMs: 3_600_000, maxDefers: 1, push: 'jarvis' },
        },
      ],
    };
    const lenient = new PolicyEngine({
      pool: rig.api,
      config,
      loadFacts: async () =>
        snapshot({ autonomy: { 'x.safe': 2 }, facts: { 'product.regulated': false } }),
    });
    const id = await insert('x.safe');
    expect(await lenient.evaluateProposal(id)).toMatchObject({
      decision: 'ALLOW',
      status: 'allowed',
      shortCode: null,
    });
    expect(await approvalOf(id)).toBeUndefined();
    expect((await decisionsOf(id))[0]).toMatchObject({
      decision: 'ALLOW',
      rule_ids: ['POL-X-001'],
      policy_version: 'v-allow',
    });
    expect(await markProposal(rig.db.pool('executor_rw'), id, 'executing')).toBe('executing');
    const [decided] = await eventsOf(rig, 'policy.decided', id);
    expect(decided?.payload).toMatchObject({ decision: 'ALLOW' });
    expect(await eventsOf(rig, 'approval.requested', id)).toHaveLength(0);
  });

  it('um teto estourado nega e vai ao Ledger com o limite e o valor observado (limit.breached)', async () => {
    const config: PolicyConfig = {
      version: 'v-limit',
      escalationActions: [],
      denyRules: [],
      limits: [
        {
          id: 'LIM-ADS',
          key: 'ads.daily_spend_cap_cents',
          appliesTo: ['ads.*'],
          observed: 'account.spend_after_cents',
          whenUndefined: 'deny',
        },
      ],
      rules: [],
    };
    const capped = new PolicyEngine({
      pool: rig.api,
      config,
      loadFacts: async () =>
        snapshot({
          limits: { 'ads.daily_spend_cap_cents': 50_000 },
          facts: { 'account.spend_after_cents': 51_200 },
        }),
    });
    const id = await insert('ads.budget_change');
    expect(await capped.evaluateProposal(id)).toMatchObject({ decision: 'DENY' });
    const [event] = await eventsOf(rig, 'limit.breached');
    expect(event).toMatchObject({
      actor: 'engine:E3',
      payload: { limitKey: 'ads.daily_spend_cap_cents', value: 50_000, observed: 51_200 },
    });
  });

  it('teto indefinido nega a ação que gasta, mas não há valor para o HUD comparar: sem evento limit.breached', async () => {
    const before = (await eventsOf(rig, 'limit.breached')).length;
    const id = await insert('ads.budget_change');
    const result = await engine.evaluateProposal(id); // política real: POL-LIMITS-001
    expect(result).toMatchObject({ decision: 'DENY' });
    expect((await decisionsOf(id))[0]?.rule_ids).toEqual(['LIM-ADS-DAILY']);
    expect((await eventsOf(rig, 'limit.breached')).length).toBe(before);
  });
});
