/**
 * O X1 cria o produto na loja como RASCUNHO (`shopify.create_draft_product`; ADR-059, RECONCILIATION G-202), contra Postgres real
 * e a Shopify FALSA. Um produto que só existe no Alfred (descoberta ou link) deixa de terminar em `no_gid`.
 *
 *   INV-002  só executa com a aprovação do dono, e a política roda de novo no instante da execução;
 *   INV-003  idempotente pela proposta (a etiqueta `alfred-proposal-<id>`), `rollback_ref` com o GID, evento no Ledger;
 *   INV-006  nasce em RASCUNHO e nada é apagado: desfazer é manual;
 *   INV-011  kill switch, política que mudou, loja que nega: nada é criado.
 */
import { raiseKillswitch } from '@homefy/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ShopifyError } from '../../src/connectors/shopify/errors';
import { WRITE_APP_SCOPES } from '../../src/connectors/shopify/fake/store';
import type { ShopifyWriter } from '../../src/connectors/shopify/writer';
import { draftTag } from '../../src/executors/records';
import { insertSystemProposal } from '../../src/orchestrator/proposal-store';
import { uuidv7 } from '@homefy/core';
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
  ctx.fake.server.store.writeScopes = [...WRITE_APP_SCOPES];
  await ctx.clean();
});

/** Os produtos da loja falsa que carregam a etiqueta da proposta. */
const draftsOf = (rig: ExecRig, proposalId: string) =>
  rig.fake.server.store.list().filter((p) => p.tags.includes(draftTag(proposalId)));

const creations = (rig: ExecRig): number =>
  rig.fake.server.requests.filter((r) => r.fields.includes('productCreate')).length;

const mirrorOf = async (rig: ExecRig, productId: string) =>
  (
    await rig.p.rows<{ shopify_gid: string | null; title: string }>(
      'SELECT shopify_gid, title FROM products WHERE id = $1',
      [productId],
    )
  )[0];

async function expectDraftProposal(rig: ExecRig, x: Proposed): Promise<void> {
  const rows = await rig.p.rows<{ action_type: string; target: { shopifyGid: string | null } }>(
    'SELECT action_type, target FROM proposals WHERE id = $1',
    [x.proposalId],
  );
  expect(rows[0]?.action_type).toBe('shopify.create_draft_product');
  expect(rows[0]?.target.shopifyGid).toBeNull();
}

describe('o caminho feliz', () => {
  it('cria UM produto em rascunho com título, página auditada e etiqueta; registra GID, rollback e Ledger; não toca no espelho', async () => {
    const x = await ctx.approved({ noGid: true });
    await expectDraftProposal(ctx, x);
    const totalBefore = ctx.fake.server.store.counts();

    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'succeeded' });

    // A loja: um produto novo, em RASCUNHO, sem preço, com a etiqueta da proposta.
    const drafts = draftsOf(ctx, x.proposalId);
    expect(drafts).toHaveLength(1);
    const draft = drafts[0]!;
    const html = (await ctx.p.artifactsOf(x.productId)).filter((a) => a.kind === 'html').at(-1);
    expect(draft).toMatchObject({
      status: 'DRAFT',
      title: 'Fridge Storage Rack',
      tags: [draftTag(x.proposalId)],
      mediaCount: 0,
    });
    expect(draft.descriptionHtml.length).toBeGreaterThan(100);
    expect(draft.descriptionHtml).toContain(
      (html?.content as { html: string }).html.trim().slice(0, 40),
    );
    expect(draft.variants.map((v) => v.price)).toEqual(['0.00']);
    expect(ctx.fake.server.store.counts()).toMatchObject({
      total: totalBefore.total + 1,
      active: totalBefore.active,
      draft: totalBefore.draft + 1,
    });
    // Uma escrita só, e ela é a criação (nenhum productUpdate, nenhuma outra mutação).
    expect(ctx.writes()).toBe(1);
    expect(creations(ctx)).toBe(1);

    // O banco: a ação concluída com o endereço novo e como desfazer (manual).
    const gid = `gid://shopify/Product/${draft.numericId}`;
    const state = await ctx.state(x.proposalId);
    expect(state.status).toBe('executed');
    expect(state.action).toMatchObject({ status: 'succeeded', external_ref: gid, error: null });
    expect(state.action?.rollback).toEqual({
      kind: 'shopify.draft_product',
      tag: draftTag(x.proposalId),
      productGid: gid,
      removal: 'manual',
    });
    expect(state.action?.response).toMatchObject({
      productGid: gid,
      status: 'DRAFT',
      created: true,
      handle: draft.handle,
      reevaluation: { valid: true, ruleIds: ['POL-DRAFT-001'] },
    });

    // O Ledger: começou e terminou; nada foi "publicado" e nenhum snapshot (não havia estado de antes).
    const actionId = state.action?.id as string;
    expect(await ctx.eventsOfAction('action.started', actionId)).toHaveLength(1);
    const succeeded = await ctx.eventsOfAction('action.succeeded', actionId);
    expect(succeeded).toHaveLength(1);
    expect(succeeded[0]).toMatchObject({ actor: 'executor:X1', payload: { externalRef: gid } });
    expect(await eventsOf(ctx.rig, 'page.published', x.productId)).toHaveLength(0);
    expect(
      await ctx.p.rows('SELECT id FROM shopify_snapshots WHERE product_id = $1', [x.productId]),
    ).toHaveLength(0);

    // O executor NÃO escreve em `products`: quem liga o endereço é o orquestrador (ou o sincronizador).
    expect((await mirrorOf(ctx, x.productId))?.shopify_gid).toBeNull();
  });

  it('a mesma proposta de novo não cria outro produto (idempotente pela proposta)', async () => {
    const x = await ctx.approved({ noGid: true });
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(await ctx.executor.run(x.proposalId)).toEqual({
      kind: 'ignored',
      reason: 'already_done',
    });
    expect(draftsOf(ctx, x.proposalId)).toHaveLength(1);
    expect(creations(ctx)).toBe(1);
  });

  it('o fornecedor vem da configuração (`draftVendor`); sem ela, a loja usa o nome dela', async () => {
    const branded = await createExecRig({ executor: { draftVendor: 'Homefy' } });
    try {
      const x = await branded.approved({ noGid: true });
      expect(await branded.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
      expect(draftsOf(branded, x.proposalId)[0]?.vendor).toBe('Homefy');
    } finally {
      await branded.close();
    }
  });
});

describe('criar não é idempotente na loja: a procura pela etiqueta evita o segundo produto (ADR-059 ponto 3)', () => {
  const crash = (): Error => new Error('a conexão caiu');

  it('caiu DEPOIS de a loja criar e ANTES de registrar: a retomada acha o rascunho pela etiqueta e só conclui', async () => {
    let first = true;
    const flaky = await createExecRig({
      executor: { staleSeconds: 0 },
      wrapWriter: (writer): ShopifyWriter => ({
        mode: writer.mode,
        shop: (o) => writer.shop(o),
        updateProductContent: (u, o) => writer.updateProductContent(u, o),
        createDraftProduct: async (d, o) => {
          const created = await writer.createDraftProduct(d, o);
          if (first) {
            first = false;
            throw crash(); // o processo morre com o produto já criado na loja
          }
          return created;
        },
      }),
    });
    try {
      const x = await flaky.approved({ noGid: true });
      await expect(flaky.executor.run(x.proposalId)).rejects.toThrow('a conexão caiu');

      // No meio: a ação ficou `started`, com o caminho de volta gravado ANTES do efeito (a etiqueta; o GID ainda não).
      const mid = await flaky.state(x.proposalId);
      expect(mid.status).toBe('executing');
      expect(mid.action).toMatchObject({ status: 'started' });
      expect(mid.action?.rollback).toEqual({
        kind: 'shopify.draft_product',
        tag: draftTag(x.proposalId),
        productGid: null,
        removal: 'manual',
      });
      expect(draftsOf(flaky, x.proposalId)).toHaveLength(1);

      // A retomada: procura, acha, confere e conclui. Nenhuma criação nova.
      expect(await flaky.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
      expect(draftsOf(flaky, x.proposalId)).toHaveLength(1);
      expect(creations(flaky)).toBe(1);
      const done = await flaky.state(x.proposalId);
      const gid = `gid://shopify/Product/${draftsOf(flaky, x.proposalId)[0]?.numericId}`;
      expect(done.status).toBe('executed');
      expect(done.action).toMatchObject({ status: 'succeeded', external_ref: gid });
      expect(done.action?.response).toMatchObject({ created: false, productGid: gid, resumes: 1 });
      expect(done.action?.rollback).toMatchObject({ productGid: gid });
    } finally {
      await flaky.close();
    }
  });

  it('a resposta da criação se perdeu (erro da loja) mas o produto existe: a MESMA passada o acha e conclui', async () => {
    const lossy = await createExecRig({
      wrapWriter: (writer): ShopifyWriter => ({
        mode: writer.mode,
        shop: (o) => writer.shop(o),
        updateProductContent: (u, o) => writer.updateProductContent(u, o),
        createDraftProduct: async (d, o) => {
          await writer.createDraftProduct(d, o);
          throw new ShopifyError('http_error', 'a loja respondeu 502', { retryable: true });
        },
      }),
    });
    try {
      const x = await lossy.approved({ noGid: true });
      expect(await lossy.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
      expect(draftsOf(lossy, x.proposalId)).toHaveLength(1);
      expect(creations(lossy)).toBe(1);
    } finally {
      await lossy.close();
    }
  });

  it('caiu ANTES de a criação chegar à loja: a retomada não acha nada, reavalia e cria UMA vez', async () => {
    let first = true;
    const flaky = await createExecRig({
      executor: { staleSeconds: 0 },
      wrapWriter: (writer): ShopifyWriter => ({
        mode: writer.mode,
        shop: (o) => writer.shop(o),
        updateProductContent: (u, o) => writer.updateProductContent(u, o),
        createDraftProduct: async (d, o) => {
          if (first) {
            first = false;
            throw crash();
          }
          return writer.createDraftProduct(d, o);
        },
      }),
    });
    try {
      const x = await flaky.approved({ noGid: true });
      await expect(flaky.executor.run(x.proposalId)).rejects.toThrow('a conexão caiu');
      expect(draftsOf(flaky, x.proposalId)).toHaveLength(0);
      expect(await flaky.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
      expect(draftsOf(flaky, x.proposalId)).toHaveLength(1);
      expect(creations(flaky)).toBe(1);
    } finally {
      await flaky.close();
    }
  });

  it('dois produtos com a etiqueta da proposta: não cria um terceiro, termina failed e manda conferir', async () => {
    const x = await ctx.approved({ noGid: true });
    const [a, b] = ctx.fake.server.store.list();
    ctx.fake.server.store.update(a!.numericId, { tags: [draftTag(x.proposalId)] });
    ctx.fake.server.store.update(b!.numericId, { tags: [draftTag(x.proposalId)] });
    try {
      const outcome = await ctx.executor.run(x.proposalId);
      expect(outcome).toMatchObject({ kind: 'failed', code: 'state_mismatch' });
      expect(ctx.writes()).toBe(0);
    } finally {
      ctx.fake.server.store.update(a!.numericId, { tags: [] });
      ctx.fake.server.store.update(b!.numericId, { tags: [] });
    }
  });

  it('um produto com a etiqueta que esta ação não criou (primeira passada): não adota, termina failed', async () => {
    const x = await ctx.approved({ noGid: true });
    const [a] = ctx.fake.server.store.list();
    ctx.fake.server.store.update(a!.numericId, { tags: [draftTag(x.proposalId)] });
    try {
      const outcome = await ctx.executor.run(x.proposalId);
      expect(outcome).toMatchObject({ kind: 'failed', code: 'state_mismatch' });
      expect(ctx.writes()).toBe(0);
      expect((await ctx.state(x.proposalId)).action?.external_ref).toBeNull();
    } finally {
      ctx.fake.server.store.update(a!.numericId, { tags: [] });
    }
  });
});

describe('na dúvida, nada é criado (INV-002, INV-011)', () => {
  it('a política mudou depois da aprovação (o produto virou regulado): failed com policy_changed, loja intacta', async () => {
    const x = await ctx.approved({ noGid: true });
    await ctx.rig.admin.query('UPDATE products SET regulated = true WHERE id = $1', [x.productId]);
    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'policy_changed' });
    expect(ctx.writes()).toBe(0);
    expect(draftsOf(ctx, x.proposalId)).toHaveLength(0);
    const state = await ctx.state(x.proposalId);
    expect(state.status).toBe('failed');
    expect(state.action?.response).toMatchObject({ reevaluation: { valid: false } });
    expect(state.action?.error).toContain('Nada foi escrito na loja');
  });

  it('sem aprovação do dono a proposta não executa: criar o rascunho nunca é liberado sozinho', async () => {
    const x = await ctx.propose({ noGid: true });
    // Mesmo com a autonomia das ações de página no máximo que elas pedem.
    await ctx.rig.admin.query(
      `INSERT INTO autonomy_levels (action_type, level) VALUES ('shopify.publish_page', 3), ('shopify.update_description', 3)
       ON CONFLICT (action_type) DO UPDATE SET level = 3`,
    );
    const evaluated = await ctx.engine.evaluateProposal(x.proposalId);
    expect(evaluated).toMatchObject({
      evaluated: true,
      decision: 'REQUIRE_APPROVAL',
      status: 'awaiting_approval',
    });
    expect(await ctx.executor.run(x.proposalId)).toEqual({
      kind: 'ignored',
      reason: 'not_released',
    });
    expect(ctx.writes()).toBe(0);
  });

  it('kill switch no nível 3: a proposta não começa, nada é criado, e executa quando o dono libera', async () => {
    const x = await ctx.approved({ noGid: true });
    await raiseKillswitch(ctx.pool, { level: 3, reason: 'teste', actor: 'executor:X1' });
    try {
      expect(await ctx.executor.run(x.proposalId)).toEqual({ kind: 'ignored', reason: 'frozen' });
      expect(ctx.writes()).toBe(0);
      expect(draftsOf(ctx, x.proposalId)).toHaveLength(0);
    } finally {
      await ctx.rig.admin.query(
        `SELECT * FROM lower_killswitch(0::smallint, 'fim do teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
      );
    }
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(draftsOf(ctx, x.proposalId)).toHaveLength(1);
  });

  it('o token de escrita sem write_products: a loja nega, a ação termina failed e nada é criado', async () => {
    const x = await ctx.approved({ noGid: true });
    ctx.fake.server.store.writeScopes = ['read_products'];
    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'shopify_error' });
    if (outcome.kind === 'failed') expect(outcome.message).toContain('nada foi criado');
    expect(draftsOf(ctx, x.proposalId)).toHaveLength(0);
    expect((await ctx.state(x.proposalId)).status).toBe('failed');
  });

  it('a loja recusa a entrada (userErrors): failed com shopify_refused, sem repetir', async () => {
    const strict = await createExecRig({ fake: { server: { maxDescriptionChars: 10 } } });
    try {
      const x = await strict.approved({ noGid: true });
      const outcome = await strict.executor.run(x.proposalId);
      expect(outcome).toMatchObject({ kind: 'failed', code: 'shopify_refused' });
      expect(creations(strict)).toBe(1);
      expect(draftsOf(strict, x.proposalId)).toHaveLength(0);
    } finally {
      await strict.close();
    }
  });

  it('o produto ganhou endereço na loja depois da proposta (alguém o criou à mão): failed com target_changed', async () => {
    const x = await ctx.approved({ noGid: true });
    await ctx.rig.admin.query(`UPDATE products SET shopify_gid = $2 WHERE id = $1`, [
      x.productId,
      x.gid,
    ]);
    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'target_changed' });
    expect(ctx.writes()).toBe(0);
  });
});

describe('o caso inesperado continua recusado', () => {
  it('uma proposta de PÁGINA para um produto sem endereço na loja (anterior ao ADR-059): failed com no_gid, sem escrever', async () => {
    const x = await ctx.propose({ noGid: true });
    const [draft] = await ctx.p.rows<{ payload: { productId: string; htmlArtifactId: string } }>(
      'SELECT payload FROM proposals WHERE id = $1',
      [x.proposalId],
    );
    const legacyId = uuidv7();
    await insertSystemProposal(ctx.rig.pool, {
      id: legacyId,
      runId: null,
      actionType: 'shopify.publish_page',
      target: { type: 'product', productId: x.productId, shopifyGid: null },
      payload: draft!.payload,
      rationale: 'proposta antiga de teste',
      risk: 'low',
      moneyAtRiskCents: 0,
      ttlSeconds: 3600,
      correlationId: uuidv7(),
      causationId: null,
    });
    const evaluated = await ctx.engine.evaluateProposal(legacyId);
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

    const outcome = await ctx.executor.run(legacyId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'no_gid' });
    if (outcome.kind === 'failed') expect(outcome.message).toContain('criar o rascunho primeiro');
    expect(ctx.writes()).toBe(0);
    expect(
      await ctx.p.rows('SELECT id FROM shopify_snapshots WHERE product_id = $1', [x.productId]),
    ).toHaveLength(0);
  });
});
