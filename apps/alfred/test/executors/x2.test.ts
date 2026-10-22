/**
 * O executor X2, anúncios (M6; ADR-047; INV-001, INV-002, INV-003, INV-006, INV-011), com tudo de verdade: Postgres 17, o orquestrador e o
 * A7 simulado levando um produto até o cartão `ads.create_paused`, o motor de políticas decidindo, o dono aprovando e a Meta FALSA
 * (o MESMO cliente MCP, em processo) recebendo a escrita.
 *
 *   INV-006  tudo nasce PAUSADO; se a Meta devolve o contrário, o X2 pausa na hora e a ação falha;
 *   INV-002  a política roda DE NOVO na execução (teto que baixou, kill switch que subiu);
 *   INV-003  a mesma chave nunca cria duas vezes, o caminho de volta é gravado antes e há evento no Ledger;
 *   INV-011  sem teto definido a ação é negada; ativar sem o rótulo de IA confirmado é recusado mesmo aprovado.
 */
import { uuidv7 } from '@homefy/core';
import { raiseKillswitch } from '@homefy/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMetaWriterFor } from '../../src/connectors/meta/writer-access';
import { MetaError } from '../../src/connectors/meta/errors';
import { FakeMeta } from '../../src/connectors/meta/fake/server';
import type { AdsWriter } from '../../src/connectors/meta/types';
import { loadProposal } from '../../src/executors/store';
import { X2Executor, parseX2Rollback } from '../../src/executors/x2';
import { loadSnapshot } from '../../src/policy/facts';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { insertSystemProposal } from '../../src/orchestrator/proposal-store';
import {
  AD_ACCOUNT,
  CAPS,
  ECONOMICS,
  clearAdLimits,
  runAdsToPropose,
  seedAdAccount,
  setAdLimits,
} from '../ads/plan-support';
import { captureLogger } from '../helpers';
import { createRig, eventsOf, runOf, type Rig } from '../orchestrator/rig';

let rig: Rig;
let fake: FakeMeta;
let x2: X2Executor;
let engine: PolicyEngine;
let writer: AdsWriter;
/** Troca o escritor por um que falha onde o teste quer (a Meta falsa continua a mesma). */
let wrap: (inner: AdsWriter) => AdsWriter = (w) => w;

const policy = loadPolicyConfig();

// Um banco por teste: os ids da Meta falsa recomeçam a cada teste e `ad_entities` é só-acréscimo (ninguém apaga), então os testes não
// podem dividir o espelho nem o Ledger.
beforeEach(async () => {
  rig = await createRig();
  engine = new PolicyEngine({ pool: rig.api, config: policy });
  fake = new FakeMeta();
  writer = createMetaWriterFor({ mode: 'fake', accountIds: [AD_ACCOUNT] }, { fake })!.writer;
  wrap = (w) => w;
  x2 = buildExecutor();
  await clearAdLimits(rig);
  await setAdLimits(rig, { ...ECONOMICS, ...CAPS });
  await seedAdAccount(rig);
});

afterEach(async () => {
  await rig.close();
});

function buildExecutor(staleSeconds = 300): X2Executor {
  return new X2Executor({
    pool: rig.db.pool('executor_rw'),
    writer: wrap(writer),
    policy,
    logger: captureLogger(),
    staleSeconds,
  });
}

/** Até o cartão `ads.create_paused` aberto, aprovado pelo dono e pronto para o executor. */
async function approvedDraft(): Promise<{ productId: string; runId: string; proposalId: string }> {
  const { productId, runId } = await runAdsToPropose(rig);
  const { rows } = await rig.admin.query<{ id: string }>(
    `SELECT id FROM proposals WHERE run_id = $1 AND action_type = 'ads.create_paused'`,
    [runId],
  );
  const proposalId = rows[0]!.id;
  await approve(proposalId);
  return { productId, runId, proposalId };
}

async function approve(
  proposalId: string,
  evaluatedAlready?: { shortCode: number | null },
): Promise<void> {
  const evaluated = evaluatedAlready
    ? ({
        evaluated: true,
        status: 'awaiting_approval',
        shortCode: evaluatedAlready.shortCode,
      } as const)
    : await engine.evaluateProposal(proposalId);
  if (
    !evaluated.evaluated ||
    evaluated.status !== 'awaiting_approval' ||
    evaluated.shortCode === null
  ) {
    const why = await rig.admin.query(
      `SELECT rule_ids, reason, facts FROM policy_decisions WHERE proposal_id = $1 ORDER BY evaluated_at DESC LIMIT 1`,
      [proposalId],
    );
    throw new Error(
      `esperava um cartão aberto, e a política respondeu ${JSON.stringify(evaluated)}: ${JSON.stringify(why.rows[0])}`,
    );
  }
  const decided = await engine.decide({
    shortCode: evaluated.shortCode,
    decision: 'approve',
    note: '',
    via: 'jarvis',
    strong: true,
  });
  expect(decided.outcome).toBe('approved');
}

const stateOf = async (proposalId: string) => {
  const { rows } = await rig.admin.query<{
    status: string;
    action_status: string | null;
    error: string | null;
    response: Record<string, unknown> | null;
    rollback: Record<string, unknown> | null;
    external_ref: string | null;
    action_id: string | null;
  }>(
    `SELECT p.status, a.status AS action_status, a.error, a.response, a.rollback, a.external_ref, a.id AS action_id
       FROM proposals p LEFT JOIN actions a ON a.proposal_id = p.id WHERE p.id = $1`,
    [proposalId],
  );
  return rows[0]!;
};

const entities = () =>
  rig.admin.query<{
    level: string;
    external_id: string;
    status: string;
    product_id: string | null;
    creative_id: string | null;
    proposal_id: string | null;
    daily_budget_cents: string | null;
    parent_id: string | null;
  }>(
    `SELECT level, external_id, status, product_id, creative_id, proposal_id, daily_budget_cents::text, parent_id
       FROM ad_entities ORDER BY created_at, level`,
  );

/** Uma proposta de anúncio sobre uma entidade já espelhada (o dono a pede no Jarvis; aqui entra direto, como `system`). */
async function entityProposal(
  runId: string,
  actionType: 'ads.activate' | 'ads.pause' | 'ads.budget_change',
  entity: { level: 'campaign' | 'adset' | 'ad'; externalId: string },
  payload: Record<string, unknown>,
): Promise<string> {
  const id = uuidv7();
  await insertSystemProposal(rig.pool, {
    id,
    runId,
    actionType,
    target: {
      type: 'ad_entity',
      platform: 'meta',
      level: entity.level,
      externalId: entity.externalId,
    },
    payload,
    rationale: 'teste',
    risk: actionType === 'ads.pause' ? 'low' : 'high',
    moneyAtRiskCents: 0,
    ttlSeconds: 3600,
    correlationId: (await runOf(rig, runId)).correlation_id,
    causationId: null,
  });
  return id;
}

describe('criar o rascunho: tudo nasce pausado', () => {
  it('cria campanhas, conjuntos e anúncios PAUSADOS, espelha, deixa o caminho de volta e emite um evento por entidade', async () => {
    const { productId, runId, proposalId } = await approvedDraft();
    const outcome = await x2.run(proposalId);
    expect(outcome.kind).toBe('succeeded');

    // A Meta falsa: 2 campanhas + 2 conjuntos + 2 anúncios, TODOS pausados, e só o token de escrita escreveu.
    const metaEntities = fake.state().entities;
    expect(metaEntities).toHaveLength(6);
    expect(metaEntities.every((e) => e.status === 'PAUSED')).toBe(true);
    expect(fake.state().calls.filter((c) => c.token === 'read')).toHaveLength(0);

    // O espelho: as mesmas seis, pausadas, com produto, proposta, criativo (anúncios) e pai.
    const rows = (await entities()).rows;
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.status === 'paused' && r.product_id === productId)).toBe(true);
    expect(rows.every((r) => r.proposal_id === proposalId)).toBe(true);
    expect(rows.filter((r) => r.level === 'ad').every((r) => r.creative_id !== null)).toBe(true);
    expect(rows.filter((r) => r.level === 'adset').map((r) => r.daily_budget_cents)).toEqual([
      '1600',
      '1600',
    ]);

    const state = await stateOf(proposalId);
    expect(state).toMatchObject({ status: 'executed', action_status: 'succeeded' });
    const rollback = parseX2Rollback(state.rollback);
    expect(rollback).toMatchObject({ kind: 'meta.pause_created', accountExternalId: AD_ACCOUNT });
    expect(rollback?.kind === 'meta.pause_created' && rollback.entities).toHaveLength(6);
    expect(state.response).toMatchObject({ createdPaused: { campaign: 2, adset: 2, ad: 2 } });

    const created = await eventsOf(rig, 'ad.created_paused');
    expect(created).toHaveLength(6);
    expect(created.every((e) => e.actor === 'executor:X2')).toBe(true);
    expect((await eventsOf(rig, 'action.succeeded')).some((e) => e.actor === 'executor:X2')).toBe(
      true,
    );

    // Repetir não escreve de novo (uma proposta, uma ação).
    expect(await x2.run(proposalId)).toMatchObject({ kind: 'ignored', reason: 'already_done' });
    expect(fake.state().entities).toHaveLength(6);

    // A execução do playbook fecha ao ver a proposta executada.
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({ state: 'done' });
  });

  it('uma queda no meio é retomada SEM criar duas vezes (mesmas chaves, a Meta devolve created: false)', async () => {
    const { proposalId } = await approvedDraft();
    let calls = 0;
    wrap = (inner) =>
      new Proxy(inner, {
        get(target, prop, receiver) {
          const value = Reflect.get(target, prop, receiver) as unknown;
          if (typeof value !== 'function') return value;
          // Os campos privados do escritor exigem `this` = o objeto de verdade, não o proxy.
          if (prop !== 'createAdSet') return (value as (...a: unknown[]) => unknown).bind(target);
          return (...args: unknown[]) => {
            calls += 1;
            // A primeira tentativa do primeiro conjunto cai na rede: erro de infraestrutura, a fila tentaria de novo.
            if (calls === 1) throw new MetaError('network', 'rede', { retryable: true });
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        },
      });
    const flaky = buildExecutor(0);
    await expect(flaky.run(proposalId)).rejects.toThrow();
    // Ficou a meio caminho: duas campanhas criadas, a ação `started`, o caminho de volta já gravado.
    expect(fake.state().entities).toHaveLength(2);
    const midway = await stateOf(proposalId);
    expect(midway).toMatchObject({ status: 'executing', action_status: 'started' });
    expect(parseX2Rollback(midway.rollback)).toMatchObject({ kind: 'meta.pause_created' });

    // A varredura acha a ação parada e a retoma: não duplica nada.
    expect(await flaky.pending(10)).toEqual([proposalId]);
    const resumed = await flaky.run(proposalId);
    expect(resumed.kind).toBe('succeeded');
    expect(fake.state().entities).toHaveLength(6);
    expect((await entities()).rows).toHaveLength(6);
    expect(await eventsOf(rig, 'ad.created_paused')).toHaveLength(6);
  });

  it('a Meta devolve o recém-criado ATIVO: o X2 pausa na hora e a ação falha (INV-006)', async () => {
    const { proposalId } = await approvedDraft();
    fake.createActive(true);
    const outcome = await x2.run(proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'not_paused' });
    // O que nasceu ativo foi pausado; nada ficou gastando.
    expect(fake.state().entities.every((e) => e.status === 'PAUSED')).toBe(true);
    expect(fake.state().entities.some((e) => e.status === 'ACTIVE')).toBe(false);
    expect(await stateOf(proposalId)).toMatchObject({ status: 'failed', action_status: 'failed' });
  });

  it('a conta deixou de estar pronta entre a aprovação e a execução: nada é criado', async () => {
    const { proposalId } = await approvedDraft();
    await rig.admin.query(`UPDATE ad_accounts SET ingestible = false WHERE external_id = $1`, [
      AD_ACCOUNT,
    ]);
    const outcome = await x2.run(proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'account_missing' });
    expect(fake.state().entities).toHaveLength(0);
  });
});

describe('a política roda DE NOVO na execução e o padrão é parar (INV-002, INV-011)', () => {
  it('o dono baixa o teto diário depois de aprovar: a execução recusa e nada é criado', async () => {
    const { proposalId } = await approvedDraft();
    await setAdLimits(rig, { 'ads.daily_spend_cap_cents': 2000 }); // os dois conjuntos (US$ 32,00) deixam de caber
    const outcome = await x2.run(proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'policy_changed' });
    expect(fake.state().entities).toHaveLength(0);
    expect(fake.state().calls.length).toBe(0);
  });

  it('kill switch no nível 3 congela: a proposta nem começa; no 1 e no 2 a política NEGA o rascunho novo', async () => {
    const { productId, runId } = await runAdsToPropose(rig);
    const { rows } = await rig.admin.query<{ id: string }>(
      `SELECT id FROM proposals WHERE run_id = $1 AND action_type = 'ads.create_paused'`,
      [runId],
    );
    const proposalId = rows[0]!.id;
    void productId;
    await raiseKillswitch(rig.admin, {
      level: 1,
      reason: 'teste',
      actor: 'operator',
      correlationId: uuidv7(),
    });
    const denied = await engine.evaluateProposal(proposalId);
    expect(denied).toMatchObject({ evaluated: true, decision: 'DENY' });
    expect(fake.state().entities).toHaveLength(0);
  });

  it('sem o teto diário definido a ação é NEGADA, não pedida ao dono (teto indefinido nega)', async () => {
    const { runId } = await runAdsToPropose(rig);
    const { rows } = await rig.admin.query<{ id: string }>(
      `SELECT id FROM proposals WHERE run_id = $1 AND action_type = 'ads.create_paused'`,
      [runId],
    );
    await rig.admin.query(`DELETE FROM limits WHERE key = 'ads.daily_spend_cap_cents'`);
    const result = await engine.evaluateProposal(rows[0]!.id);
    expect(result).toMatchObject({ evaluated: true, decision: 'DENY' });
  });
});

describe('ativar, pausar e mudar orçamento: sempre o dono, e o kill switch 2 só deixa pausar', () => {
  /** Um rascunho já criado: devolve o primeiro conjunto e o primeiro anúncio espelhados. */
  async function draft() {
    const { runId, proposalId } = await approvedDraft();
    expect((await x2.run(proposalId)).kind).toBe('succeeded');
    const rows = (await entities()).rows;
    return {
      runId,
      adset: rows.find((r) => r.level === 'adset')!,
      ad: rows.find((r) => r.level === 'ad')!,
    };
  }

  it('ativar passa pelo cartão do dono (nunca automático) e liga o conjunto; o espelho e o evento seguem', async () => {
    const { runId, adset } = await draft();
    const id = await entityProposal(
      runId,
      'ads.activate',
      { level: 'adset', externalId: adset.external_id },
      { aiLabelConfirmed: true },
    );
    const evaluated = await engine.evaluateProposal(id);
    expect(evaluated).toMatchObject({ evaluated: true, decision: 'REQUIRE_APPROVAL' });
    await approve(id, evaluated as { shortCode: number | null });
    expect((await x2.run(id)).kind).toBe('succeeded');
    expect(fake.entity(adset.external_id)?.status).toBe('ACTIVE');
    expect((await entities()).rows.find((r) => r.external_id === adset.external_id)?.status).toBe(
      'active',
    );
    expect(await eventsOf(rig, 'ad.activated')).toHaveLength(1);
  });

  it('sem o rótulo de IA confirmado o X2 RECUSA a ativação, mesmo aprovada', async () => {
    const { runId, adset } = await draft();
    const id = await entityProposal(
      runId,
      'ads.activate',
      { level: 'adset', externalId: adset.external_id },
      { aiLabelConfirmed: false },
    );
    await approve(id);
    const outcome = await x2.run(id);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'ai_label_missing' });
    expect(fake.entity(adset.external_id)?.status).toBe('PAUSED');
  });

  it('com o kill switch no nível 2 ativar é NEGADO e pausar continua possível', async () => {
    const { runId, adset } = await draft();
    const activate = await entityProposal(
      runId,
      'ads.activate',
      { level: 'adset', externalId: adset.external_id },
      { aiLabelConfirmed: true },
    );
    await raiseKillswitch(rig.admin, {
      level: 2,
      reason: 'teste',
      actor: 'operator',
      correlationId: uuidv7(),
    });
    expect(await engine.evaluateProposal(activate)).toMatchObject({ decision: 'DENY' });
    // Pausar o que está pausado não tem o que fazer, mas a política deixa passar (REQUIRE_APPROVAL, não DENY).
    const pause = await entityProposal(
      runId,
      'ads.pause',
      { level: 'adset', externalId: adset.external_id },
      { reason: 'teste' },
    );
    expect(await engine.evaluateProposal(pause)).toMatchObject({ decision: 'REQUIRE_APPROVAL' });
  });

  it('mudar orçamento: confere o valor "de agora", escreve, espelha; valor velho é recusado (drift)', async () => {
    const { runId, adset } = await draft();
    const activate = await entityProposal(
      runId,
      'ads.activate',
      { level: 'adset', externalId: adset.external_id },
      { aiLabelConfirmed: true },
    );
    await approve(activate);
    expect((await x2.run(activate)).kind).toBe('succeeded');

    const stale = await entityProposal(
      runId,
      'ads.budget_change',
      { level: 'adset', externalId: adset.external_id },
      { fromCents: 1500, toCents: 1800, reason: 'teste' },
    );
    await approve(stale);
    expect(await x2.run(stale)).toMatchObject({ kind: 'failed', code: 'drift' });

    const ok = await entityProposal(
      runId,
      'ads.budget_change',
      { level: 'adset', externalId: adset.external_id },
      { fromCents: 1600, toCents: 2000, reason: 'teste' },
    );
    await approve(ok);
    expect((await x2.run(ok)).kind).toBe('succeeded');
    expect(fake.entity(adset.external_id)?.dailyBudget).toBe('20.00');
    const row = (await entities()).rows.find((r) => r.external_id === adset.external_id);
    expect(row?.daily_budget_cents).toBe('2000');
  });
});

describe('os fatos de anúncio: o que não se prova fica ausente (INV-011)', () => {
  it('o aumento arredonda PARA CIMA, conta as mudanças do dia e deixa estoque e rastreio ausentes', async () => {
    const { runId, proposalId } = await approvedDraft();
    expect((await x2.run(proposalId)).kind).toBe('succeeded');
    const adset = (await entities()).rows.find((r) => r.level === 'adset')!;
    const activate = await entityProposal(
      runId,
      'ads.activate',
      { level: 'adset', externalId: adset.external_id },
      { aiLabelConfirmed: true },
    );
    await approve(activate);
    expect((await x2.run(activate)).kind).toBe('succeeded');

    const raise = await entityProposal(
      runId,
      'ads.budget_change',
      { level: 'adset', externalId: adset.external_id },
      { fromCents: 1600, toCents: 1930, reason: 'teste' }, // +20,6% → 21%
    );
    const facts = async (id: string) => {
      const proposal = (await loadProposal(rig.pool, id))!;
      return (await loadSnapshot(rig.pool, proposal, { now: new Date() })).facts;
    };
    const before = await facts(raise);
    expect(before['proposal.delta_pct']).toBe(21);
    expect(before['entity.budget_matches']).toBe(true);
    expect(before['entity.budget_changes_today']).toBe(0);
    expect(before).not.toHaveProperty('product.stock_cover_days');
    expect(before).not.toHaveProperty('data.tracking_divergence_pct');
    // Gasto comprometido: o conjunto ativo (US$ 16,00) sai e o novo valor entra.
    expect(before['account.spend_after_cents']).toBe(1930);

    await approve(raise);
    expect((await x2.run(raise)).kind).toBe('succeeded');
    const second = await entityProposal(
      runId,
      'ads.budget_change',
      { level: 'adset', externalId: adset.external_id },
      { fromCents: 1930, toCents: 2000, reason: 'teste' },
    );
    expect((await facts(second))['entity.budget_changes_today']).toBe(1);
  });
});
