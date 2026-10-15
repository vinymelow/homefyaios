/**
 * O que o orquestrador faz com o executor (M3; G-69, G-70): escolhe a ação certa pelo estado do produto na loja, e acorda quando a
 * escrita termina, falha ou é revertida. O executor e o orquestrador não se conhecem: conversam pelo banco e pelo Ledger.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEvent } from '../../src/ledger/event-job';
import { eventsOf, runOf, stageOf, stepsOf } from '../orchestrator/rig';
import { createExecRig, type ExecRig, type Proposed } from './support';

let ctx: ExecRig;
beforeAll(async () => {
  ctx = await createExecRig();
});
afterAll(async () => {
  await ctx.close();
});

/** Entrega ao orquestrador o evento que o despachante lhe entregaria. */
async function deliver(
  type: 'action.succeeded' | 'action.failed' | 'action.rolled_back',
  actionId: string,
): Promise<void> {
  const found = (await eventsOf(ctx.rig, type)).filter((e) => e.payload.actionId === actionId);
  const event = found.at(-1);
  if (!event) throw new Error(`não há ${type} para a ação ${actionId}`);
  await ctx.rig.orchestrator.handleEvent(await loadEvent(ctx.rig.pool, event.id));
}

const actionOf = async (x: Proposed): Promise<string> =>
  (await ctx.state(x.proposalId)).action?.id as string;
const publishStep = async (x: Proposed) =>
  (await stepsOf(ctx.rig, x.runId)).find((s) => s.key === 'publish');

describe('o orquestrador escolhe a ação pelo estado do produto na loja (G-69)', () => {
  it('produto ativo: shopify.publish_page; produto em rascunho: shopify.update_description', async () => {
    const active = await ctx.propose({ status: 'ACTIVE' });
    const draft = await ctx.propose({ status: 'DRAFT' });
    const types = await ctx.p.rows<{ id: string; action_type: string }>(
      'SELECT id, action_type FROM proposals WHERE id = ANY($1::uuid[])',
      [[active.proposalId, draft.proposalId]],
    );
    expect(types.find((t) => t.id === active.proposalId)?.action_type).toBe('shopify.publish_page');
    expect(types.find((t) => t.id === draft.proposalId)?.action_type).toBe(
      'shopify.update_description',
    );
    // O evento diz a ação escolhida, e a política que vale é a dela (POL-PAGE-002, nível inicial 2).
    const created = (await eventsOf(ctx.rig, 'proposal.created')).filter(
      (e) => e.payload.proposalId === draft.proposalId,
    );
    expect(created[0]?.payload).toMatchObject({ actionType: 'shopify.update_description' });
    expect(await ctx.engine.evaluateProposal(draft.proposalId)).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
    });
    const decisions = await ctx.p.rows<{ rule_ids: string[] }>(
      'SELECT rule_ids FROM policy_decisions WHERE proposal_id = $1',
      [draft.proposalId],
    );
    expect(decisions[0]?.rule_ids).toEqual(['POL-PAGE-002']);
  });

  it('o produto em rascunho recebe a descrição e CONTINUA em rascunho (nada vai ao ar)', async () => {
    const x = await ctx.approved({ status: 'DRAFT' });
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
    const live = ctx.fake.server.store.get(x.numericId);
    expect(live?.status).toBe('DRAFT');
    expect(live?.descriptionHtml).not.toBe(x.before.descriptionHtml);
    expect(await eventsOf(ctx.rig, 'page.published', x.productId)).toHaveLength(1);
  });

  it('uma proposta de rascunho não vale para um produto que já está à venda: failed, sem escrever', async () => {
    const x = await ctx.approved({ status: 'DRAFT' });
    ctx.fake.server.store.update(x.numericId, { status: 'ACTIVE' }); // alguém o ativou depois da proposta
    const writes = ctx.writes();
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({
      kind: 'failed',
      code: 'state_mismatch',
    });
    expect(ctx.writes()).toBe(writes);
  });
});

describe('o orquestrador acorda quando o executor termina (G-70)', () => {
  it('escrita concluída: o passo `publish` fecha, a execução termina, o produto vai a PUBLISHED e o HTML a published', async () => {
    const x = await ctx.approved();
    expect((await runOf(ctx.rig, x.runId)).state).toBe('waiting');
    expect(await stageOf(ctx.rig, x.productId)).toBe('STAGED');

    expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
    await deliver('action.succeeded', await actionOf(x));

    expect((await publishStep(x))?.status).toBe('succeeded');
    expect((await runOf(ctx.rig, x.runId)).state).toBe('done');
    expect(await stageOf(ctx.rig, x.productId)).toBe('PUBLISHED');
    const artifacts = await ctx.p.artifactsOf(x.productId);
    expect(artifacts.filter((a) => a.kind === 'html').map((a) => a.status)).toEqual(['published']);
    // O produto passou por PUBLISHED com o motivo escrito (o Jarvis o mostra).
    const stage = (await eventsOf(ctx.rig, 'product.stage.changed', x.productId)).at(-1);
    expect(stage?.payload).toMatchObject({ from: 'STAGED', to: 'PUBLISHED' });
  });

  it('o mesmo evento entregue duas vezes não muda nada (o orquestrador relê o estado)', async () => {
    const x = await ctx.approved();
    await ctx.executor.run(x.proposalId);
    const actionId = await actionOf(x);
    await deliver('action.succeeded', actionId);
    const changes = (await eventsOf(ctx.rig, 'product.stage.changed', x.productId)).length;
    await deliver('action.succeeded', actionId);
    expect((await eventsOf(ctx.rig, 'product.stage.changed', x.productId)).length).toBe(changes);
    expect(await stageOf(ctx.rig, x.productId)).toBe('PUBLISHED');
  });

  it('escrita que falhou: a execução bloqueia com o motivo que o executor registrou, em português', async () => {
    const x = await ctx.approved();
    await ctx.rig.admin.query('UPDATE products SET regulated = true WHERE id = $1', [x.productId]);
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({
      kind: 'failed',
      code: 'policy_changed',
    });
    await deliver('action.failed', await actionOf(x));

    const run = await runOf(ctx.rig, x.runId);
    expect(run.state).toBe('blocked');
    expect(run.block_reason).toBe('proposal_failed');
    expect(String((run.context as { blockMessage?: string }).blockMessage)).toContain(
      'A publicação não foi concluída',
    );
    expect(String((run.context as { blockMessage?: string }).blockMessage)).toContain(
      'product.regulated',
    );
    expect(await stageOf(ctx.rig, x.productId)).toBe('BLOCKED');
    await ctx.rig.admin.query('UPDATE products SET regulated = false WHERE id = $1', [x.productId]);
  });

  it('a reposição AUTOMÁTICA depois de uma verificação que falhou não tira o produto de lugar: ele nunca esteve no ar', async () => {
    const x = await ctx.approved();
    ctx.fake.server.mangleNextWrite((html) => `${html}<p>adulterado</p>`);
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({
      kind: 'failed',
      code: 'verification_failed',
    });
    const actionId = await actionOf(x);
    await deliver('action.failed', actionId);
    await deliver('action.rolled_back', actionId);
    expect(await stageOf(ctx.rig, x.productId)).toBe('BLOCKED');
    expect((await runOf(ctx.rig, x.runId)).state).toBe('blocked');
  });
});

describe('reverter devolve o produto a STAGED (G-70)', () => {
  it('publicado e revertido: a página continua pronta e auditada, e o produto deixa de estar PUBLISHED', async () => {
    const x = await ctx.approved();
    await ctx.executor.run(x.proposalId);
    const actionId = await actionOf(x);
    await deliver('action.succeeded', actionId);
    expect(await stageOf(ctx.rig, x.productId)).toBe('PUBLISHED');

    // A reversão do dono (como a rota a cria) e o executor a cumpre.
    const proposalId = await createRevert(x, actionId);
    await ctx.engine.evaluateProposal(proposalId);
    expect(await ctx.executor.run(proposalId)).toMatchObject({ kind: 'succeeded' });
    // A reversão não tem execução de playbook: `action.succeeded` dela não anda nada...
    const revertActionId = (await ctx.state(proposalId)).action?.id as string;
    await deliver('action.succeeded', revertActionId);
    expect(await stageOf(ctx.rig, x.productId)).toBe('PUBLISHED');
    // ...e `action.rolled_back` da publicação devolve o produto a STAGED.
    await deliver('action.rolled_back', actionId);
    expect(await stageOf(ctx.rig, x.productId)).toBe('STAGED');
    const stage = (await eventsOf(ctx.rig, 'product.stage.changed', x.productId)).at(-1);
    expect(stage?.payload).toMatchObject({ from: 'PUBLISHED', to: 'STAGED' });
    // O HTML aprovado continua o mesmo artefato (published: a máquina do artefato não volta atrás).
    expect((await ctx.p.artifactsOf(x.productId)).filter((a) => a.kind === 'html')).toHaveLength(1);
  });
});

async function createRevert(x: Proposed, actionId: string): Promise<string> {
  const id = uuidv7();
  await ctx.rig.api.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', 'shopify.revert_page', $2::jsonb, $3::jsonb, 'Reverter', 'low', 0, now() + interval '1 hour')`,
    [
      id,
      JSON.stringify({ type: 'product', productId: x.productId, shopifyGid: x.gid }),
      JSON.stringify({ actionId, force: false }),
    ],
  );
  return id;
}
