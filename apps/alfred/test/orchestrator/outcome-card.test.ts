/**
 * O cartão de um resultado terminal (M12; ADR-054 ponto 6; T-1207; POL-OUTCOME-001) com tudo de verdade: o orquestrador leva um produto até a
 * parada (KIT_ONLY, ASK_OWNER), grava a proposta `product.resolve_outcome`; o motor de políticas abre o cartão (nunca libera sozinho); aprovar pede
 * a repetição da execução pelo mesmo evento do botão Repetir; rejeitar deixa parado.
 *
 *   INV-002  a ação é só de aprovação: nenhum executor; a reavaliação na aprovação confere que a execução ainda está parada;
 *   INV-009  a proposta, a decisão, o cartão, a aprovação e o pedido de repetição ficam no Ledger;
 *   INV-011  sem resposta nada acontece; um resultado que já foi resolvido por fora anula a aprovação.
 */
import { ResolveOutcomePayload } from '@homefy/contracts/proposals';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEvent } from '../../src/ledger/event-job';
import { getApprovalCard } from '../../src/policy/cards';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { NOW, pipelineFor, SUPPLIER } from '../agents/support';
import { createRig, eventsOf, runOf, type Rig } from './rig';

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

interface OutcomeProposal {
  id: string;
  status: string;
  payload: unknown;
  target: { productId: string; runId: string };
}
const outcomeProposals = (runId: string) =>
  p.rows<OutcomeProposal>(
    `SELECT id, status, payload, target FROM proposals
      WHERE run_id = $1 AND action_type = 'product.resolve_outcome' ORDER BY created_at, id`,
    [runId],
  );

const shortCodeOf = async (proposalId: string): Promise<number> =>
  (
    await p.rows<{ short_code: number }>(
      'SELECT short_code FROM approvals WHERE proposal_id = $1',
      [proposalId],
    )
  )[0]?.short_code as number;

describe('o cartão do resultado terminal', () => {
  it('KIT_ONLY: a execução para, a proposta nasce com a pergunta e o piso de preço, o cartão abre e nunca é liberado sozinho', async () => {
    const { runId, productId } = await p.submitRack('', {
      sourceUrl: `${SUPPLIER}/lint-brush`,
      title: 'Lint Brush',
      unitCostCents: 180,
    });
    await p.drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'decision_kit_only',
    });

    const [proposal] = await outcomeProposals(runId);
    expect(proposal).toBeDefined();
    expect(proposal?.status).toBe('pending_policy');
    expect(proposal?.target).toEqual({ type: 'product', productId, runId });
    const payload = ResolveOutcomePayload.parse(proposal?.payload);
    expect(payload).toMatchObject({ outcome: 'KIT_ONLY', agent: 'A1', department: 'research' });
    expect(payload.message).toMatch(/Piso de preço: US\$ 8,90/);
    expect(payload.missing[0]).toMatch(/kit com outro produto/);

    const evaluated = await engine.evaluateProposal(proposal?.id as string);
    expect(evaluated).toMatchObject({
      evaluated: true,
      decision: 'REQUIRE_APPROVAL',
      status: 'awaiting_approval',
    });
    const code = await shortCodeOf(proposal?.id as string);
    const card = await getApprovalCard(rig.api, code, engine);
    expect(card?.summary).toMatchObject({
      kind: 'outcome',
      outcome: 'KIT_ONLY',
      agent: 'A1',
      department: 'research',
      runId,
    });
    expect(card?.product?.id).toBe(productId);
    expect(card?.policy[0]).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
      ruleIds: ['POL-OUTCOME-001'],
    });
    expect(card?.policy[0]?.facts['outcome.open']).toBe(true);
    expect(card?.strongRequired).toBe(false); // nada de dinheiro em jogo

    // Um avanço a mais na execução parada não abre um segundo cartão.
    await rig.orchestrator.advance(runId);
    expect(await outcomeProposals(runId)).toHaveLength(1);
  });

  it('aprovar = "já resolvi": a API pede a repetição (run.control_requested, retry) e o orquestrador reabre a execução', async () => {
    const { runId, productId } = await p.submitRack('', {
      unitCostCents: null,
      title: 'Sem custo',
    });
    await p.drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'decision_ask_owner',
    });
    const [proposal] = await outcomeProposals(runId);
    const payload = ResolveOutcomePayload.parse(proposal?.payload);
    expect(payload.outcome).toBe('ASK_OWNER');
    expect(payload.missing.join(' ')).toContain('custo unitário');
    await engine.evaluateProposal(proposal?.id as string);
    const code = await shortCodeOf(proposal?.id as string);

    const decided = await engine.decide({
      shortCode: code,
      decision: 'approve',
      note: 'custo preenchido',
      via: 'jarvis',
      strong: false,
    });
    expect(decided).toMatchObject({ outcome: 'approved', proposalStatus: 'approved' });
    const [request] = await eventsOf(rig, 'run.control_requested', productId);
    expect(request).toBeDefined();
    expect(request?.actor).toBe('operator');
    expect(request?.payload).toMatchObject({ runId, command: 'retry' });

    // O orquestrador cumpre o pedido como cumpre o do botão Repetir: a execução volta a rodar.
    await rig.orchestrator.handleEvent(await loadEvent(rig.pool, (request as { id: string }).id));
    const [resolved] = await eventsOf(rig, 'run.control_resolved', productId);
    expect(resolved?.payload).toMatchObject({ runId, command: 'retry', applied: true });
    expect((await runOf(rig, runId)).state).toBe('running');
    // A ação é só de aprovação: nenhuma proposta vence nem espera executor.
    expect(await engine.expireDue()).toBe(0);
  });

  it('a execução parou de novo depois da repetição (o dado continua faltando): abre OUTRO cartão; o antigo não vale mais', async () => {
    const { runId } = await p.submitRack('', { unitCostCents: null, title: 'Ainda sem custo' });
    await p.drive(runId);
    const [first] = await outcomeProposals(runId);
    await engine.evaluateProposal(first?.id as string);
    const code = await shortCodeOf(first?.id as string);
    await engine.decide({
      shortCode: code,
      decision: 'approve',
      note: '',
      via: 'jarvis',
      strong: false,
    });
    const requests = await eventsOf(rig, 'run.control_requested');
    const mine = requests.find((e) => (e.payload as { runId: string }).runId === runId);
    await rig.orchestrator.handleEvent(await loadEvent(rig.pool, (mine as { id: string }).id));
    await p.drive(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'decision_ask_owner',
    });
    const proposals = await outcomeProposals(runId);
    expect(proposals.map((x) => x.status)).toEqual(['approved', 'pending_policy']);
  });

  it('rejeitar deixa a execução parada; e um cartão de uma execução que já saiu do bloqueio é anulado ao aprovar (INV-011)', async () => {
    const { runId, productId } = await p.submitRack('', {
      unitCostCents: null,
      title: 'Rejeitado',
    });
    await p.drive(runId);
    const [proposal] = await outcomeProposals(runId);
    await engine.evaluateProposal(proposal?.id as string);
    const code = await shortCodeOf(proposal?.id as string);
    const rejected = await engine.decide({
      shortCode: code,
      decision: 'reject',
      note: 'não vale',
      via: 'jarvis',
      strong: false,
    });
    expect(rejected.outcome).toBe('rejected');
    expect((await runOf(rig, runId)).state).toBe('blocked');
    expect((await eventsOf(rig, 'run.control_requested', productId)).length).toBe(0);

    // Outro produto: o dono repetiu pelo botão ANTES de responder o cartão; a aprovação então não vale (a execução não está mais parada).
    const other = await p.submitRack('', { unitCostCents: null, title: 'Repetido por fora' });
    await p.drive(other.runId);
    const [stale] = await outcomeProposals(other.runId);
    await engine.evaluateProposal(stale?.id as string);
    const staleCode = await shortCodeOf(stale?.id as string);
    await rig.admin.query(
      `UPDATE workflow_runs SET state = 'running', block_reason = NULL WHERE id = $1`,
      [other.runId],
    );
    const voided = await engine.decide({
      shortCode: staleCode,
      decision: 'approve',
      note: '',
      via: 'jarvis',
      strong: false,
    });
    expect(voided).toMatchObject({ outcome: 'voided', proposalStatus: 'denied' });
    expect((await eventsOf(rig, 'run.control_requested', other.productId)).length).toBe(0);
  });
});
