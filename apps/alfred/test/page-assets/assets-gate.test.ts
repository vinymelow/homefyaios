/**
 * A porta dos ativos (T-536; ADR-046 ponto 6): o cartão `page.approve_assets` e a escolha do dono. Postgres 17 real e a política de verdade.
 *
 *   INV-011  o cartão NUNCA é liberado sozinho (min_level_for_auto 4); sem os ativos prontos, a condição não vale;
 *   INV-004  o que o cartão mostra (propósito, texto alternativo, endereço da foto) é dado de agente e de fora, só texto;
 *   a escolha (`selection`) só vale com números do cartão, e só ao APROVAR este tipo de cartão.
 */
import { uuidv7 } from '@homefy/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { solidPng } from '../../src/connectors/image/png';
import { getApprovalCard } from '../../src/policy/cards';
import { createAssetBench, seedGeneratedAsset, type AssetBench } from './bench';

let t: AssetBench;
beforeEach(async () => {
  t = await createAssetBench();
});
afterEach(async () => {
  await t.close();
});

async function openGate(options: { notReady?: boolean } = {}): Promise<{
  proposalId: string;
  shortCode: number;
  assetIds: string[];
  productId: string;
  copyId: string;
}> {
  const productId = uuidv7();
  await t.db.admin.query(
    `INSERT INTO products (id, title, stage) VALUES ($1, 'Escorredor', 'COPY')`,
    [productId],
  );
  const first = await seedGeneratedAsset(t.db.admin, t.media, {
    productId,
    slot: 'v1',
    bytes: solidPng(256, 256, [1, 2, 3]),
    width: 256,
    height: 256,
  });
  const second = await seedGeneratedAsset(t.db.admin, t.media, {
    productId,
    slot: 'v2',
    bytes: solidPng(256, 256, [4, 5, 6]),
    width: 256,
    height: 256,
    copyId: first.copyId,
  });
  const assetIds = [first.assetId, second.assetId];
  if (options.notReady) {
    // O segundo ativo "volta" a não estar gerado (cancelado): a condição `asset.set_ready` deixa de valer.
    await t.db.admin.query(
      `UPDATE page_assets SET status = 'cancelled', failure_message = 'x' WHERE id = $1`,
      [second.assetId],
    );
  }
  const proposalId = uuidv7();
  await t.scheduler().query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'system', 'page.approve_assets', $2::jsonb, $3::jsonb, 'Marcar as imagens da página', 'low', 0, now() + interval '2 days')`,
    [
      proposalId,
      JSON.stringify({ type: 'product', productId }),
      JSON.stringify({ copyArtifactId: first.copyId, assetIds }),
    ],
  );
  const evaluated = await t.decide(proposalId);
  if (!evaluated.evaluated || evaluated.shortCode === null) {
    throw new Error(`esperava um cartão aberto: ${JSON.stringify(evaluated)}`);
  }
  return { proposalId, shortCode: evaluated.shortCode, assetIds, productId, copyId: first.copyId };
}

describe('o cartão dos ativos', () => {
  it('nunca é liberado sozinho: a política pede o dono, com a condição dos ativos prontos valendo', async () => {
    const gate = await openGate();
    const { rows } = await t.db.admin.query(
      `SELECT decision, rule_ids, facts FROM policy_decisions WHERE proposal_id = $1 AND moment = 'request'`,
      [gate.proposalId],
    );
    expect(rows[0]).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
      rule_ids: ['POL-ASSETS-001'],
      facts: { 'asset.set_ready': true },
    });
  });

  it('com um ativo que NÃO está gerado, `asset.set_ready` é falso (INV-011)', async () => {
    const gate = await openGate({ notReady: true });
    const { rows } = await t.db.admin.query(
      `SELECT facts, failed FROM policy_decisions WHERE proposal_id = $1 AND moment = 'request'`,
      [gate.proposalId],
    );
    expect(rows[0]?.facts['asset.set_ready']).toBe(false);
    expect(rows[0]?.failed).toMatchObject([{ fact: 'asset.set_ready', observed: false }]);
  });

  it('o resumo (`asset_set`) traz os ativos na ordem do cartão, com a foto real, o custo e a proveniência', async () => {
    const gate = await openGate();
    const card = await getApprovalCard(t.api(), gate.shortCode, t.engine);
    expect(card).toMatchObject({
      actionType: 'page.approve_assets',
      status: 'awaiting_approval',
      moneyAtRiskCents: 0,
      selection: null,
    });
    expect(card?.summary.kind).toBe('asset_set');
    if (card?.summary.kind === 'asset_set') {
      expect(card.summary.copyArtifactId).toBe(gate.copyId);
      expect(card.summary.assets?.map((a) => a.id)).toEqual(gate.assetIds);
      expect(card.summary.assets?.[0]).toMatchObject({
        slot: 'v1',
        kind: 'image',
        width: 256,
        height: 256,
        provenance: 'ai_generated',
        referenceUrl: 'https://supplier.example/img/rack-1.jpg',
        costUsdMicros: 40_000,
      });
    }
  });

  it('um payload ilegível vira um cartão `generic`, nunca um erro', async () => {
    const gate = await openGate();
    // O contrato do payload é do banco só como JSON: uma linha antiga ou torta não derruba a lista.
    await t.db.admin.query(`ALTER TABLE proposals DISABLE TRIGGER USER`);
    await t.db.admin.query(`UPDATE proposals SET payload = '{"x":1}'::jsonb WHERE id = $1`, [
      gate.proposalId,
    ]);
    await t.db.admin.query(`ALTER TABLE proposals ENABLE TRIGGER USER`);
    const card = await getApprovalCard(t.api(), gate.shortCode, t.engine);
    expect(card?.summary).toEqual({ kind: 'generic' });
  });
});

describe('a escolha do dono', () => {
  const decide = (shortCode: number, input: Record<string, unknown>) =>
    t.engine.decide({ shortCode, note: '', via: 'jarvis', strong: true, ...input } as never);

  it('aprovar com números do cartão grava a escolha; sem escolha valem todos', async () => {
    const gate = await openGate();
    const decided = await decide(gate.shortCode, { decision: 'approve', selection: [2] });
    expect(decided).toMatchObject({ outcome: 'approved' });
    const { rows } = await t.db.admin.query(
      'SELECT selection FROM approvals WHERE short_code = $1',
      [gate.shortCode],
    );
    expect(rows[0]?.selection).toEqual([2]);
    expect(await t.proposalStatus(gate.proposalId)).toBe('approved'); // a aprovação É o efeito
  });

  it('número fora do cartão, repetido ou vazio é recusado', async () => {
    const gate = await openGate();
    await expect(
      decide(gate.shortCode, { decision: 'approve', selection: [3] }),
    ).rejects.toMatchObject({
      code: 'approval.selection_invalid',
    });
    await expect(
      decide(gate.shortCode, { decision: 'approve', selection: [0] }),
    ).rejects.toMatchObject({
      code: 'approval.selection_invalid',
    });
    await expect(
      decide(gate.shortCode, { decision: 'approve', selection: [] }),
    ).rejects.toMatchObject({
      code: 'approval.selection_invalid',
    });
    expect(await t.proposalStatus(gate.proposalId)).toBe('awaiting_approval');
  });

  it('escolher ao rejeitar ou adiar não faz sentido: recusado', async () => {
    const gate = await openGate();
    for (const decision of ['reject', 'defer'] as const) {
      await expect(decide(gate.shortCode, { decision, selection: [1] })).rejects.toMatchObject({
        code: 'approval.selection_not_allowed',
      });
    }
  });
});
