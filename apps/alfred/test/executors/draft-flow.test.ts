/**
 * O fluxo inteiro de um produto que AINDA NÃO existe na loja (ADR-059, RECONCILIATION G-202): o motor propõe criar o rascunho
 * PRIMEIRO, o dono aprova, o X1 cria, o orquestrador liga o endereço novo ao produto e, no MESMO passo `publish`, nasce a
 * proposta da página, que segue o caminho de sempre. Antes, esta cadeia (A1 a A5 e a aprovação do dono) terminava em BLOCKED.
 *
 * Também: o sincronizador do catálogo, ao ver o rascunho chegar da loja com a etiqueta da proposta, liga-o ao produto que o
 * pediu em vez de criar uma segunda linha (a ordem entre webhook e orquestrador não importa).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { draftTag } from '../../src/executors/records';
import { CatalogSync } from '../../src/jobs/catalog/sync';
import { loadEvent } from '../../src/ledger/event-job';
import { listActions } from '../../src/products/actions';
import { eventsOf, runOf, stageOf, stepsOf } from '../orchestrator/rig';
import { createExecRig, type ExecRig, type Proposed } from './support';

let ctx: ExecRig;
let sync: CatalogSync;
beforeAll(async () => {
  ctx = await createExecRig();
  sync = new CatalogSync({ pool: ctx.rig.pool, reader: ctx.fake.reader });
});
afterAll(async () => {
  await ctx.close();
});

async function deliver(type: 'action.succeeded' | 'action.failed', actionId: string) {
  const event = (await eventsOf(ctx.rig, type))
    .filter((e) => e.payload.actionId === actionId)
    .at(-1);
  if (!event) throw new Error(`não há ${type} para a ação ${actionId}`);
  await ctx.rig.orchestrator.handleEvent(await loadEvent(ctx.rig.pool, event.id));
}

const proposalsOf = (runId: string) =>
  ctx.p.rows<{
    id: string;
    action_type: string;
    status: string;
    rationale: string;
    target: { productId: string; shopifyGid: string | null };
    payload: { htmlArtifactId: string };
  }>(
    `SELECT id, action_type, status, rationale, target, payload FROM proposals
      WHERE run_id = $1 AND action_type LIKE 'shopify.%' ORDER BY created_at, id`,
    [runId],
  );

const mirrorOf = async (productId: string) =>
  (
    await ctx.p.rows<{
      shopify_gid: string | null;
      shopify_status: string | null;
      stage: string;
      has_html: boolean;
    }>('SELECT shopify_gid, shopify_status, stage, has_html FROM products WHERE id = $1', [
      productId,
    ])
  )[0];

const publishStep = async (runId: string) =>
  (await stepsOf(ctx.rig, runId)).find((s) => s.key === 'publish');

const draftOf = (proposalId: string) =>
  ctx.fake.server.store.list().filter((p) => p.tags.includes(draftTag(proposalId)));

/** O dono aprova o cartão aberto da proposta. */
async function approve(proposalId: string): Promise<void> {
  const evaluated = await ctx.engine.evaluateProposal(proposalId);
  if (!evaluated.evaluated || evaluated.shortCode === null) {
    throw new Error(`esperava um cartão aberto: ${JSON.stringify(evaluated)}`);
  }
  const decided = await ctx.engine.decide({
    shortCode: evaluated.shortCode,
    decision: 'approve',
    note: '',
    via: 'jarvis',
    strong: true,
  });
  expect(decided.outcome).toBe('approved');
}

/** Até o rascunho criado na loja e a ação concluída (o orquestrador ainda não soube). */
async function createDraft(): Promise<Proposed & { draftActionId: string; draftGid: string }> {
  const x = await ctx.approved({ noGid: true });
  expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
  const action = (await ctx.state(x.proposalId)).action;
  return { ...x, draftActionId: action?.id as string, draftGid: action?.external_ref as string };
}

describe('produto que não existe na loja: rascunho primeiro, página depois (ADR-059)', () => {
  it('o motor propõe criar o rascunho, com o cartão em português dizendo que clientes não veem', async () => {
    const x = await ctx.propose({ noGid: true });
    const proposals = await proposalsOf(x.runId);
    expect(proposals.map((p) => p.action_type)).toEqual(['shopify.create_draft_product']);
    expect(proposals[0]?.target).toEqual({
      type: 'product',
      productId: x.productId,
      shopifyGid: null,
    });
    expect(proposals[0]?.rationale).toContain('Criar o rascunho de "Fridge Storage Rack" na loja');
    expect(proposals[0]?.rationale).toContain('não fica visível para clientes');
    expect(await stageOf(ctx.rig, x.productId)).toBe('STAGED');

    // A política: SEMPRE o cartão do dono, pela regra do rascunho.
    expect(await ctx.engine.evaluateProposal(x.proposalId)).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
      status: 'awaiting_approval',
    });
    const decisions = await ctx.p.rows<{ rule_ids: string[] }>(
      'SELECT rule_ids FROM policy_decisions WHERE proposal_id = $1',
      [x.proposalId],
    );
    expect(decisions[0]?.rule_ids).toEqual(['POL-DRAFT-001']);
  });

  it('aprovado e criado: o produto ganha o endereço, a proposta da página nasce no MESMO passo e a execução continua esperando', async () => {
    const x = await createDraft();
    expect((await mirrorOf(x.productId))?.shopify_gid).toBeNull();

    await deliver('action.succeeded', x.draftActionId);

    // O espelho: ligado ao rascunho, em DRAFT. O estágio não mudou (nada foi publicado).
    expect(await mirrorOf(x.productId)).toMatchObject({
      shopify_gid: x.draftGid,
      shopify_status: 'DRAFT',
      stage: 'STAGED',
    });
    // O passo: o mesmo, ainda em espera, agora com a proposta da página (a do rascunho fica registrada).
    const proposals = await proposalsOf(x.runId);
    expect(proposals.map((p) => [p.action_type, p.status])).toEqual([
      ['shopify.create_draft_product', 'executed'],
      ['shopify.update_description', 'pending_policy'],
    ]);
    const page = proposals[1]!;
    expect(page.target).toEqual({
      type: 'product',
      productId: x.productId,
      shopifyGid: x.draftGid,
    });
    expect(page.payload.htmlArtifactId).toBe(proposals[0]?.payload.htmlArtifactId);
    const step = await publishStep(x.runId);
    expect(step?.status).toBe('waiting');
    expect(step?.outcome).toMatchObject({ proposalId: page.id, draftProposalId: x.proposalId });
    expect((await runOf(ctx.rig, x.runId)).state).toBe('waiting');
    expect(await stepsOf(ctx.rig, x.runId)).toHaveLength(
      (await stepsOf(ctx.rig, x.runId)).filter((s) => s.key !== 'publish').length + 1,
    );

    // O mesmo aviso entregue de novo não cria outra proposta de página.
    await deliver('action.succeeded', x.draftActionId);
    expect(await proposalsOf(x.runId)).toHaveLength(2);
  });

  it('a cadeia inteira: rascunho, depois a descrição no rascunho, e o produto chega a PUBLISHED sem nunca ficar ativo na loja', async () => {
    const x = await createDraft();
    await deliver('action.succeeded', x.draftActionId);
    const page = (await proposalsOf(x.runId))[1]!;

    // A proposta da página segue o caminho de sempre: política, cartão, executor (releitura, snapshot, verificação).
    await approve(page.id);
    expect(await ctx.executor.run(page.id)).toMatchObject({ kind: 'succeeded' });
    const pageAction = (await ctx.state(page.id)).action;
    expect(pageAction).toMatchObject({ status: 'succeeded', external_ref: x.draftGid });
    await deliver('action.succeeded', pageAction?.id as string);

    expect((await publishStep(x.runId))?.status).toBe('succeeded');
    expect((await runOf(ctx.rig, x.runId)).state).toBe('done');
    expect(await stageOf(ctx.rig, x.productId)).toBe('PUBLISHED');
    expect(await eventsOf(ctx.rig, 'page.published', x.productId)).toHaveLength(1);

    // A loja: UM produto, ainda em RASCUNHO (ativar é do dono), com a página.
    const drafts = draftOf(x.proposalId);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ status: 'DRAFT' });
    expect(drafts[0]?.descriptionHtml.length).toBeGreaterThan(100);
    // Duas ações do X1 neste produto: a criação (não se desfaz pelo Alfred) e a descrição (reverte como sempre).
    const actions = (await listActions(ctx.rig.api, x.productId)).items;
    expect(actions.map((a) => [a.kind, a.status, a.canRevert, a.cannotRevertReason])).toEqual([
      ['update_description', 'succeeded', true, null],
      ['create_draft_product', 'succeeded', false, 'manual_only'],
    ]);
  });

  it('só o rascunho criado: a aba Publicações não oferece Reverter (remoção manual, INV-006)', async () => {
    const x = await createDraft();
    const actions = (await listActions(ctx.rig.api, x.productId)).items;
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      kind: 'create_draft_product',
      status: 'succeeded',
      canRevert: false,
      cannotRevertReason: 'manual_only',
      snapshot: null,
    });
  });

  it('o dono rejeita o rascunho: nada é criado e a execução para (INV-011)', async () => {
    const x = await ctx.propose({ noGid: true });
    const evaluated = await ctx.engine.evaluateProposal(x.proposalId);
    if (!evaluated.evaluated || evaluated.shortCode === null) throw new Error('sem cartão');
    await ctx.engine.decide({
      shortCode: evaluated.shortCode,
      decision: 'reject',
      note: 'ainda não',
      via: 'jarvis',
      strong: true,
    });
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'ignored' });
    await ctx.rig.orchestrator.advance(x.runId);
    expect(await runOf(ctx.rig, x.runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_rejected',
    });
    expect(draftOf(x.proposalId)).toHaveLength(0);
    expect(await proposalsOf(x.runId)).toHaveLength(1);
  });

  it('a criação falha (a política mudou): a execução bloqueia com o motivo e nenhuma proposta de página nasce', async () => {
    const x = await ctx.approved({ noGid: true });
    await ctx.rig.admin.query('UPDATE products SET regulated = true WHERE id = $1', [x.productId]);
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({
      kind: 'failed',
      code: 'policy_changed',
    });
    await deliver('action.failed', (await ctx.state(x.proposalId)).action?.id as string);
    expect(await runOf(ctx.rig, x.runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_failed',
    });
    expect(await proposalsOf(x.runId)).toHaveLength(1);
    expect((await mirrorOf(x.productId))?.shopify_gid).toBeNull();
    await ctx.rig.admin.query('UPDATE products SET regulated = false WHERE id = $1', [x.productId]);
  });
});

describe('o sincronizador liga o rascunho ao produto que o pediu (a etiqueta da proposta)', () => {
  it('o webhook chega ANTES do orquestrador: uma linha só, ligada; depois o orquestrador segue normalmente', async () => {
    const x = await createDraft();
    const before = await ctx.p.rows<{ n: number }>('SELECT count(*)::int AS n FROM products');

    // O que o webhook `products/update` dispara.
    const synced = await sync.syncProduct(x.draftGid);
    expect(synced).toMatchObject({ outcome: 'updated', productId: x.productId });
    expect(await ctx.p.rows<{ n: number }>('SELECT count(*)::int AS n FROM products')).toEqual(
      before,
    );
    expect(await mirrorOf(x.productId)).toMatchObject({
      shopify_gid: x.draftGid,
      shopify_status: 'DRAFT',
      has_html: true,
      stage: 'STAGED', // o estágio é do orquestrador: o sincronizador não o toca
    });

    // O orquestrador, depois: acha o endereço já ligado e cria a proposta da página.
    await deliver('action.succeeded', x.draftActionId);
    expect((await proposalsOf(x.runId)).map((p) => p.action_type)).toEqual([
      'shopify.create_draft_product',
      'shopify.update_description',
    ]);
  });

  it('o orquestrador liga primeiro e o webhook chega depois: o espelho só é atualizado', async () => {
    const x = await createDraft();
    await deliver('action.succeeded', x.draftActionId);
    const before = await ctx.p.rows<{ n: number }>('SELECT count(*)::int AS n FROM products');
    expect(await sync.syncProduct(x.draftGid)).toMatchObject({ productId: x.productId });
    expect(await ctx.p.rows<{ n: number }>('SELECT count(*)::int AS n FROM products')).toEqual(
      before,
    );
  });

  it('a etiqueta é dado da loja (INV-004): sem uma proposta NOSSA de rascunho em execução, o produto entra como um produto novo', async () => {
    // Uma proposta de rascunho ainda só aprovada (nada foi criado por nós): alguém põe a etiqueta dela num produto da loja.
    const x = await ctx.approved({ noGid: true });
    // Os últimos produtos ativos da fixture: a bancada entrega os primeiros às propostas, então estes não têm linha no espelho.
    const spare = ctx.fake.server.store.list().filter((p) => p.status === 'ACTIVE');
    const stranger = spare.at(-1)!;
    const strangerTags = [...stranger.tags];
    ctx.fake.server.store.update(stranger.numericId, {
      tags: [...strangerTags, draftTag(x.proposalId)],
    });
    try {
      const gid = `gid://shopify/Product/${stranger.numericId}`;
      const synced = await sync.syncProduct(gid);
      expect(synced.outcome).toBe('created');
      expect(synced.productId).not.toBe(x.productId);
      expect((await mirrorOf(x.productId))?.shopify_gid).toBeNull();
    } finally {
      ctx.fake.server.store.update(stranger.numericId, { tags: strangerTags });
    }

    // Uma etiqueta com o id de uma proposta de OUTRO tipo (a de página) também não liga nada.
    const y = await ctx.approved();
    const other = spare.at(-2)!;
    const otherTags = [...other.tags];
    ctx.fake.server.store.update(other.numericId, { tags: [...otherTags, draftTag(y.proposalId)] });
    try {
      const synced = await sync.syncProduct(`gid://shopify/Product/${other.numericId}`);
      expect(synced.outcome).toBe('created');
      expect(synced.productId).not.toBe(y.productId);
    } finally {
      ctx.fake.server.store.update(other.numericId, { tags: otherTags });
    }
  });
});
