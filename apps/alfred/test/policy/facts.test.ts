/**
 * O adaptador de fatos do motor de políticas (G-50). Os fatos que a política lê são provados com o que existe no banco; o que
 * não se consegue provar fica AUSENTE e a condição que depende dele não vale (INV-011). O preço da página é conferido contra o
 * espelho da Shopify em centavos inteiros (INV-010).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PolicyEngine } from '../../src/policy/engine';
import { loadSnapshot, moneyCentsIn, pageMatchesShopify } from '../../src/policy/facts';
import { loadPolicyConfig } from '../../src/policy/loader';
import { NOW, pipelineFor } from '../agents/support';
import { createRig, type Rig } from '../orchestrator/rig';

describe('moneyCentsIn', () => {
  it('lê dólares em centavos inteiros, com milhar e com uma ou duas casas', () => {
    expect(
      moneyCentsIn('Just $12.99 today, was $1,299 (or $15 or $5.5 or $ 7.05 or US$20)'),
    ).toEqual([1299, 129_900, 1500, 550, 705, 2000]);
  });
  it('texto sem dinheiro, ou com outra moeda, não tem valor', () => {
    expect(moneyCentsIn('A 12 cm rack, 30 days of use, R$ 40 ou €9,99')).toEqual([]);
  });
});

describe('pageMatchesShopify', () => {
  const live = { shopifyGid: 'gid://shopify/Product/1', removed: false, prices: [2899, 3499] };
  it('sem o que comparar, não afirma nada (null): produto novo, removido da loja ou espelho sem preço', () => {
    expect(pageMatchesShopify(['$28.99'], { ...live, shopifyGid: null })).toBeNull();
    expect(pageMatchesShopify(['$28.99'], { ...live, removed: true })).toBeNull();
    expect(pageMatchesShopify(['$28.99'], { ...live, prices: [] })).toBeNull();
  });
  it('todo valor escrito na página é o preço de uma variante: vale', () => {
    expect(pageMatchesShopify(['From $28.99', 'or $34.99'], live)).toBe(true);
  });
  it('uma página sem preço nenhum não contradiz a loja: vale', () => {
    expect(pageMatchesShopify(['Fits most shelves'], live)).toBe(true);
  });
  it('um valor que a loja não cobra não vale (preço desatualizado ou inventado)', () => {
    expect(pageMatchesShopify(['Now only $24.99'], live)).toBe(false);
    expect(pageMatchesShopify(['$28.99', 'Free shipping over $50'], live)).toBe(false);
  });
});

describe('loadSnapshot', () => {
  let rig: Rig;
  let p: ReturnType<typeof pipelineFor>;
  beforeAll(async () => {
    rig = await createRig();
    p = pipelineFor(rig);
  });
  afterAll(async () => {
    await rig.close();
  });

  const toProposal = async () => {
    const { productId, runId } = await p.submitRack();
    await p.drive(runId);
    const [row] = await p.rows<{ id: string }>(
      "SELECT id FROM proposals WHERE run_id = $1 AND action_type <> 'research.approve_competitors'",
      [runId],
    );
    return { productId, proposalId: row?.id as string };
  };
  const stored = async (proposalId: string) => {
    const [r] = await p.rows<{
      id: string;
      run_id: string;
      proposed_by: string;
      action_type: string;
      target: Record<string, unknown>;
      payload: Record<string, unknown>;
      rationale: string;
      risk: 'low';
      money_at_risk_cents: number;
      status: string;
      expires_at: Date;
      created_at: Date;
    }>('SELECT * FROM proposals WHERE id = $1', [proposalId]);
    return {
      id: r!.id,
      runId: r!.run_id,
      proposedBy: r!.proposed_by,
      actionType: r!.action_type,
      target: r!.target,
      payload: r!.payload,
      rationale: r!.rationale,
      risk: r!.risk,
      moneyAtRiskCents: r!.money_at_risk_cents,
      status: r!.status,
      expiresAt: r!.expires_at,
      createdAt: r!.created_at,
    };
  };

  it('o retrato traz o kill switch, a autonomia (ausente = 0), os tetos e os fatos da página', async () => {
    const { productId, proposalId } = await toProposal();
    await rig.api.query('UPDATE products SET unit_cost_cents = 610 WHERE id = $1', [productId]);
    const snapshot = await loadSnapshot(rig.api, await stored(proposalId), { now: NOW });
    expect(snapshot.killswitch).toEqual({ level: 0 });
    expect(snapshot.autonomy).toEqual({});
    expect(snapshot.limits).toEqual({});
    expect(snapshot.facts).toMatchObject({
      'proposal.action_type': 'shopify.publish_page',
      'proposal.risk': 'low',
      'proposal.money_at_risk_cents': 0,
      'product.stage': 'STAGED',
      'product.regulated': false,
      'product.has_unit_cost': true,
      'audit.verdict': 'PASS',
      'audit.issue_count': 0,
      'audit.blocking_issue_count': 0,
      'audit.claims_ok': true,
      'audit.html_valid': true,
      'audit.legal_review_suggested': false,
    });
    expect(snapshot.facts['audit.html_bytes']).toBeGreaterThan(500);
    expect(snapshot.facts).not.toHaveProperty('product.page_matches_shopify');
  });

  it('autonomia e tetos vêm das tabelas do dono, como números', async () => {
    const { proposalId } = await toProposal();
    await rig.api.query(
      `INSERT INTO autonomy_levels (action_type, level) VALUES ('shopify.publish_page', 2)`,
    );
    await rig.api.query(
      `INSERT INTO limits (key, value, updated_by) VALUES ('ads.daily_spend_cap_cents', 50000, 'operator')`,
    );
    const snapshot = await loadSnapshot(rig.api, await stored(proposalId), { now: NOW });
    expect(snapshot.autonomy).toEqual({ 'shopify.publish_page': 2 });
    expect(snapshot.limits).toEqual({ 'ads.daily_spend_cap_cents': 50_000 });
    await rig.admin.query('DELETE FROM autonomy_levels');
    await rig.admin.query('DELETE FROM limits');
  });

  it('produto que já está na Shopify e página sem preço: o preço bate (a condição passa a valer)', async () => {
    const { productId, proposalId } = await toProposal();
    await rig.admin.query(
      `UPDATE products SET shopify_gid = 'gid://shopify/Product/9001', price_cents = 2899 WHERE id = $1`,
      [productId],
    );
    const snapshot = await loadSnapshot(rig.api, await stored(proposalId), { now: NOW });
    expect(snapshot.facts['product.page_matches_shopify']).toBe(true);

    // Sem falhas, o cartão do dono não lista nenhuma condição e a decisão só depende do nível de autonomia.
    const engine = new PolicyEngine({
      pool: rig.api,
      config: loadPolicyConfig(),
      clock: () => NOW,
    });
    await engine.evaluateProposal(proposalId);
    const [decision] = await p.rows<{ failed: unknown[]; reason: string }>(
      `SELECT failed, reason FROM policy_decisions WHERE proposal_id = $1`,
      [proposalId],
    );
    expect(decision?.failed).toEqual([]);
    expect(decision?.reason).not.toContain('condição');
  });

  it('a proposta com payload ilegível não ganha nenhum fato da página (nenhuma condição vale)', async () => {
    const { proposalId } = await toProposal();
    const proposal = { ...(await stored(proposalId)), payload: { lixo: true } };
    const snapshot = await loadSnapshot(rig.api, proposal, { now: NOW });
    expect(Object.keys(snapshot.facts).sort()).toEqual([
      // M12 (ADR-054 ponto 6): o portão dos 14 dias de sombra é fato de toda proposta; sem a chave em `limits` é `false`.
      'gate.ads_shadow_passed',
      'proposal.action_type',
      'proposal.money_at_risk_cents',
      'proposal.origin',
      'proposal.risk',
    ]);
    expect(snapshot.facts['gate.ads_shadow_passed']).toBe(false);
  });

  it('um HTML que não existe vira audit.verdict = NONE, sem inventar contagens', async () => {
    const { productId, proposalId } = await toProposal();
    const proposal = {
      ...(await stored(proposalId)),
      payload: { productId, htmlArtifactId: '0190a7b0-0000-7000-8000-000000000000' },
    };
    const snapshot = await loadSnapshot(rig.api, proposal, { now: NOW });
    expect(snapshot.facts['audit.verdict']).toBe('NONE');
    expect(snapshot.facts).not.toHaveProperty('audit.issue_count');
  });

  it('um produto que não existe não tem fatos da página', async () => {
    const { proposalId } = await toProposal();
    const proposal = {
      ...(await stored(proposalId)),
      payload: {
        productId: '0190a7b0-0000-7000-8000-000000000001',
        htmlArtifactId: '0190a7b0-0000-7000-8000-000000000000',
      },
    };
    const snapshot = await loadSnapshot(rig.api, proposal, { now: NOW });
    expect(snapshot.facts).not.toHaveProperty('audit.verdict');
  });

  it('sem veredicto do Auditor para este HTML, o veredicto é NONE mesmo que o código ache a página limpa', async () => {
    const { productId, proposalId } = await toProposal();
    // Esvazia as tarefas do A5 deste produto da vista: o veredicto aponta para outro alvo.
    await rig.admin.query('ALTER TABLE agent_tasks DISABLE TRIGGER agent_tasks_guard');
    await rig.admin.query(
      `UPDATE agent_tasks SET output = jsonb_set(output, '{target,ref}', '"outro"')
        WHERE product_id = $1 AND agent = 'A5'`,
      [productId],
    );
    await rig.admin.query('ALTER TABLE agent_tasks ENABLE TRIGGER agent_tasks_guard');
    const snapshot = await loadSnapshot(rig.api, await stored(proposalId), { now: NOW });
    expect(snapshot.facts['audit.verdict']).toBe('NONE');
    expect(snapshot.facts['audit.issue_count']).toBe(0); // o código ainda conta o que acha
  });
});
