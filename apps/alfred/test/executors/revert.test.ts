/**
 * Reverter uma publicação (T-303; ADR-036 pontos 6 e 7; G-65): a reversão é uma ação como as outras. Nasce de uma proposta do
 * dono (aqui inserida como a rota o fará: papel `api_rw`, origem `operator`), passa pela política (`POL-REVERT-001`) e é
 * cumprida pelo executor, com snapshot e verificação próprios.
 *
 *   T-303    3 reversões devolvem o estado exato do snapshot;
 *   INV-006  se alguém editou a página depois, o Alfred não apaga o trabalho: só com a segunda confirmação (`force`);
 *   INV-003  o "desfazer" também guarda como desfazer (o desfazer do desfazer);
 *   INV-009  tudo no Ledger: `action.succeeded` da reversão e `action.rolled_back` da ação original.
 */
import { uuidv7 } from '@homefy/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fieldsHash, fieldsOfProduct, normalizeHtml } from '../../src/executors/content';
import { eventsOf } from '../orchestrator/rig';
import { createExecRig, type ExecRig, type Proposed } from './support';

let ctx: ExecRig;
beforeAll(async () => {
  ctx = await createExecRig();
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.clean();
});
afterEach(async () => {
  await ctx.clean();
});

/** O que a rota de reverter faz (G-65): a proposta do dono, com o produto como alvo, e o Ledger avisa a política. */
async function proposeRevert(x: Proposed, actionId: string, force = false): Promise<string> {
  const id = uuidv7();
  await ctx.rig.api.query(
    `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
     VALUES ($1, 'operator', 'shopify.revert_page', $2::jsonb, $3::jsonb, 'Reverter a publicação', 'low', 0,
             now() + interval '1 hour')`,
    [
      id,
      JSON.stringify({ type: 'product', productId: x.productId, shopifyGid: x.gid }),
      JSON.stringify({ actionId, force }),
    ],
  );
  return id;
}

/** Publica uma página (aprovada pelo dono) e devolve a ação que a publicou. */
async function published(): Promise<{ x: Proposed; actionId: string }> {
  const x = await ctx.approved();
  const outcome = await ctx.executor.run(x.proposalId);
  expect(outcome).toMatchObject({ kind: 'succeeded' });
  const state = await ctx.state(x.proposalId);
  return { x, actionId: state.action?.id as string };
}

/** A política libera a reversão do dono sozinha (`min_level_for_auto: 0`), e o executor a cumpre. */
async function revert(x: Proposed, actionId: string, force = false) {
  const proposalId = await proposeRevert(x, actionId, force);
  const evaluated = await ctx.engine.evaluateProposal(proposalId);
  return { proposalId, evaluated, run: () => ctx.executor.run(proposalId) };
}

const pageOfStore = (numericId: number) => ctx.fake.server.store.get(numericId)!;

describe('reverter a última publicação', () => {
  it('a política libera a reversão do dono, o executor repõe a página do snapshot e confere', async () => {
    const { x, actionId } = await published();
    const published_ = normalizeHtml(pageOfStore(x.numericId).descriptionHtml);
    expect(published_).not.toBe(normalizeHtml(x.before.descriptionHtml));

    const r = await revert(x, actionId);
    expect(r.evaluated).toMatchObject({ evaluated: true, decision: 'ALLOW', status: 'allowed' });
    const outcome = await r.run();
    expect(outcome).toMatchObject({ kind: 'succeeded' });

    // A loja voltou ao estado exato do snapshot: a descrição e o SEO.
    const live = pageOfStore(x.numericId);
    expect(normalizeHtml(live.descriptionHtml)).toBe(normalizeHtml(x.before.descriptionHtml));
    expect(live.seoTitle).toBe(x.before.seoTitle);
    expect(live.seoDescription).toBe(x.before.seoDescription);
    expect(live.title).toBe(x.before.title);

    // A ação e a proposta originais viram rolled_back; a da reversão fica succeeded e executed.
    const original = await ctx.state(x.proposalId);
    expect(original.status).toBe('rolled_back');
    expect(original.action?.status).toBe('rolled_back');
    const reverted = await ctx.state(r.proposalId);
    expect(reverted.status).toBe('executed');
    expect(reverted.action).toMatchObject({ status: 'succeeded', external_ref: x.gid });

    // O "desfazer do desfazer" existe: a reversão tem snapshot próprio (a página publicada) e como voltar a ela.
    const snapshots = await ctx.p.rows<{ id: string; payload: { descriptionHtml: string } }>(
      `SELECT id, payload FROM shopify_snapshots WHERE product_id = $1 AND reason = 'pre_write' ORDER BY taken_at, id`,
      [x.productId],
    );
    expect(snapshots).toHaveLength(2);
    expect(normalizeHtml(snapshots[1]?.payload.descriptionHtml ?? '')).toBe(published_);
    expect(reverted.action?.rollback).toMatchObject({
      kind: 'shopify.restore_product',
      snapshotId: snapshots[1]?.id,
      afterHash: fieldsHash(fieldsOfProduct((await ctx.fake.reader.product(x.gid))!)),
    });
    expect(reverted.action?.response).toMatchObject({
      revertsActionId: actionId,
      restoredSnapshotId: snapshots[0]?.id,
      forced: false,
    });

    // O Ledger: a reversão terminou e a original foi desfeita; nenhuma publicação nova.
    const succeeded = await ctx.eventsOfAction('action.succeeded', reverted.action?.id as string);
    const rolledBack = await ctx.eventsOfAction('action.rolled_back', actionId);
    expect(succeeded).toHaveLength(1);
    expect(rolledBack).toHaveLength(1);
    expect(rolledBack[0]).toMatchObject({
      actor: 'executor:X1',
      payload: { actionId, snapshotId: snapshots[0]?.id },
    });
    expect(await eventsOf(ctx.rig, 'page.published', x.productId)).toHaveLength(1);
  });

  it('T-303: três reversões devolvem o estado exato do snapshot, cada uma na sua página', async () => {
    for (let i = 0; i < 3; i += 1) {
      const { x, actionId } = await published();
      const r = await revert(x, actionId);
      expect(await r.run()).toMatchObject({ kind: 'succeeded' });
      const live = pageOfStore(x.numericId);
      expect(
        fieldsHash({
          descriptionHtml: live.descriptionHtml,
          seoTitle: live.seoTitle,
          seoDescription: live.seoDescription,
        }),
      ).toBe(
        fieldsHash({
          descriptionHtml: x.before.descriptionHtml,
          seoTitle: x.before.seoTitle,
          seoDescription: x.before.seoDescription,
        }),
      );
      // Nada além de descrição e SEO foi tocado, nem na ida nem na volta.
      expect(live.tags).toEqual(x.before.tags);
      expect(live.variants).toEqual(x.before.variants);
      expect(live.status).toBe(x.before.status);
    }
    // Em toda a bancada, a loja só recebeu `productUpdate` (nenhuma mutação de tema, arquivo, preço ou estoque).
    const mutations = ctx.fake.server.requests.filter((r) => r.kind === 'mutation');
    expect(new Set(mutations.map((m) => m.fields.join(',')))).toEqual(new Set(['productUpdate']));
    expect(mutations.filter((m) => m.tokenKind !== 'write')).toHaveLength(0);
    expect(mutations).toHaveLength(6);
  });

  it('a mesma reversão repetida não escreve de novo', async () => {
    const { x, actionId } = await published();
    const r = await revert(x, actionId);
    expect(await r.run()).toMatchObject({ kind: 'succeeded' });
    const writes = ctx.writes();
    expect(await r.run()).toEqual({ kind: 'ignored', reason: 'already_done' });
    expect(ctx.writes()).toBe(writes);
  });

  it('a loja já estava como era (o dono repôs à mão): conclui sem escrever e marca as duas ações', async () => {
    const { x, actionId } = await published();
    ctx.fake.server.store.update(x.numericId, {
      descriptionHtml: x.before.descriptionHtml,
      seoTitle: x.before.seoTitle,
      seoDescription: x.before.seoDescription,
    });
    const writes = ctx.writes();
    const r = await revert(x, actionId);
    expect(await r.run()).toMatchObject({ kind: 'succeeded' });
    expect(ctx.writes()).toBe(writes);
    expect((await ctx.state(r.proposalId)).action?.response).toMatchObject({ noop: true });
    expect((await ctx.state(x.proposalId)).action?.status).toBe('rolled_back');
  });
});

describe('alguém editou a página depois da publicação (INV-006)', () => {
  it('sem `force`: termina failed (drift) e NÃO apaga o trabalho do dono; a publicação continua válida', async () => {
    const { x, actionId } = await published();
    ctx.fake.server.store.update(x.numericId, {
      descriptionHtml: '<p>Ajuste que o dono fez no admin da loja</p>',
    });
    const writes = ctx.writes();

    const r = await revert(x, actionId);
    const outcome = await r.run();
    expect(outcome).toMatchObject({ kind: 'failed', code: 'drift' });
    if (outcome.kind === 'failed') expect(outcome.message).toContain('forçar');
    expect(ctx.writes()).toBe(writes);
    expect(pageOfStore(x.numericId).descriptionHtml).toBe(
      '<p>Ajuste que o dono fez no admin da loja</p>',
    );
    // A ação original continua bem-sucedida: nada foi desfeito.
    expect((await ctx.state(x.proposalId)).action?.status).toBe('succeeded');
    expect((await ctx.state(x.proposalId)).status).toBe('executed');
  });

  it('com `force` (a segunda confirmação): sobrescreve e repõe o snapshot, e o trabalho do dono fica no snapshot da reversão', async () => {
    const { x, actionId } = await published();
    ctx.fake.server.store.update(x.numericId, {
      descriptionHtml: '<p>Ajuste que o dono fez no admin da loja</p>',
    });

    const r = await revert(x, actionId, true);
    expect(await r.run()).toMatchObject({ kind: 'succeeded' });
    expect(normalizeHtml(pageOfStore(x.numericId).descriptionHtml)).toBe(
      normalizeHtml(x.before.descriptionHtml),
    );
    const snapshots = await ctx.p.rows<{ payload: { descriptionHtml: string } }>(
      `SELECT payload FROM shopify_snapshots WHERE product_id = $1 AND reason = 'pre_write' ORDER BY taken_at, id`,
      [x.productId],
    );
    // O que o dono tinha feito não se perdeu: está no snapshot da reversão.
    expect(snapshots.at(-1)?.payload.descriptionHtml).toBe(
      '<p>Ajuste que o dono fez no admin da loja</p>',
    );
    expect((await ctx.state(r.proposalId)).action?.response).toMatchObject({ forced: true });
  });
});

describe('só se desfaz o que dá para desfazer', () => {
  it('a política só libera reverter uma ação bem-sucedida, a última do produto e pedida pelo dono (POL-REVERT-001)', async () => {
    const { x, actionId } = await published();
    // Uma ação que não existe: nenhum fato se prova, a condição não vale, o dono teria de aprovar.
    const ghost = await revert(x, uuidv7());
    expect(ghost.evaluated).toMatchObject({ evaluated: true, decision: 'REQUIRE_APPROVAL' });
    // A ação certa, mas a proposta vem de um agente: a origem não é o dono.
    const forged = uuidv7();
    await ctx.rig.agents.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'agent:A7', 'shopify.revert_page', $2::jsonb, $3::jsonb, 'x', 'low', 0, now() + interval '1 hour')`,
      [
        forged,
        JSON.stringify({ type: 'product', productId: x.productId, shopifyGid: x.gid }),
        JSON.stringify({ actionId, force: false }),
      ],
    );
    expect(await ctx.engine.evaluateProposal(forged)).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
    });
    expect(ctx.writes()).toBe(1);
  });

  it('uma ação mais nova no mesmo produto fica por cima: reverter a antiga seria passar por cima da nova', async () => {
    const { x, actionId } = await published();
    // Uma ação mais nova do mesmo produto, ainda em andamento (simulada direto no banco, com a trava de inserção desligada).
    const newerProposal = uuidv7();
    await ctx.rig.admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_insert_guard');
    try {
      await ctx.rig.admin.query(
        `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at, status)
         VALUES ($1, 'operator', 'shopify.publish_page', $2::jsonb, '{}'::jsonb, 'nova', 'low', 0, now() + interval '1 day', 'executing')`,
        [
          newerProposal,
          JSON.stringify({ type: 'product', productId: x.productId, shopifyGid: x.gid }),
        ],
      );
    } finally {
      await ctx.rig.admin.query('ALTER TABLE proposals ENABLE TRIGGER proposals_insert_guard');
    }
    await ctx.rig.admin.query(
      `INSERT INTO actions (id, proposal_id, executor, idempotency_key, status, request)
       VALUES ($1, $2, 'X1', $3, 'started', '{}'::jsonb)`,
      [uuidv7(), newerProposal, `x1:${newerProposal}`],
    );
    const r = await revert(x, actionId);
    expect(r.evaluated).toMatchObject({ evaluated: true, decision: 'REQUIRE_APPROVAL' });
    // E, sem a política liberar, o executor nem começa.
    expect(await r.run()).toEqual({ kind: 'ignored', reason: 'not_released' });
  });

  it('defesa em profundidade: se uma reversão de ação que não é bem-sucedida chega ao executor (aprovada à mão), ele recusa', async () => {
    // Uma publicação que falhou (política mudou): a ação existe, mas terminou failed.
    const x = await ctx.approved();
    await ctx.rig.admin.query('UPDATE products SET regulated = true WHERE id = $1', [x.productId]);
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({
      kind: 'failed',
      code: 'policy_changed',
    });
    const failedAction = (await ctx.state(x.proposalId)).action?.id as string;
    await ctx.rig.admin.query('UPDATE products SET regulated = false WHERE id = $1', [x.productId]);

    // A política pede aprovação (a ação não está succeeded); o dono, enganado, aprova.
    const proposalId = await proposeRevert(x, failedAction);
    const evaluated = await ctx.engine.evaluateProposal(proposalId);
    expect(evaluated).toMatchObject({ decision: 'REQUIRE_APPROVAL' });
    if (!evaluated.evaluated || evaluated.shortCode === null) throw new Error('cartão esperado');
    await ctx.engine.decide({
      shortCode: evaluated.shortCode,
      decision: 'approve',
      note: '',
      via: 'jarvis',
      strong: true,
    });

    const writes = ctx.writes();
    expect(await ctx.executor.run(proposalId)).toMatchObject({
      kind: 'failed',
      code: 'not_revertible',
    });
    expect(ctx.writes()).toBe(writes);
  });
});

describe('quando a reversão não dá certo', () => {
  it('a loja gravou outra coisa: a página volta ao que tinha antes de a reversão tentar, e a publicação continua válida', async () => {
    const { x, actionId } = await published();
    const publishedHtml = pageOfStore(x.numericId).descriptionHtml;
    const r = await revert(x, actionId);
    ctx.fake.server.mangleNextWrite((html) => `${html}<p>lixo que a loja acrescentou</p>`);

    const outcome = await r.run();
    expect(outcome).toMatchObject({ kind: 'failed', code: 'verification_failed' });
    // Voltou ao que a loja tinha antes de a reversão tentar: a página publicada.
    expect(normalizeHtml(pageOfStore(x.numericId).descriptionHtml)).toBe(
      normalizeHtml(publishedHtml),
    );
    expect((await ctx.state(x.proposalId)).action?.status).toBe('succeeded');
    expect((await ctx.state(r.proposalId)).status).toBe('failed');
  });
});
