/**
 * O laço do executor X1 (T-301, T-302; ADR-036), com tudo de verdade: Postgres 17, orquestrador e agentes em modo falso levando
 * um produto até a proposta, o motor de políticas decidindo, o dono aprovando e a Shopify FALSA recebendo a escrita.
 *
 *   INV-002  só o que está liberado executa, e a política roda DE NOVO no instante da execução;
 *   INV-003  a ação nasce `started`, guarda como desfazer ANTES de escrever e deixa evento no Ledger;
 *   INV-004  o HTML que sai é o que o Auditor viu;
 *   INV-006  nada é apagado: a página de antes fica num snapshot imutável;
 *   INV-011  na dúvida, não escreve (kill switch, política que mudou, loja que mudou).
 *   T-301    a mesma chave nunca escreve duas vezes.
 */
import { ShopifyError } from '../../src/connectors/shopify/errors';
import type { ShopifyReader } from '../../src/connectors/shopify/reader';
import type { ShopifyWriter } from '../../src/connectors/shopify/writer';
import { fieldsHash, fieldsOfProduct, normalizeHtml } from '../../src/executors/content';
import { X1Executor } from '../../src/executors/x1';
import { loadSnapshot } from '../../src/policy/facts';
import { loadPolicyConfig } from '../../src/policy/loader';
import { raiseKillswitch } from '@homefy/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eventsOf } from '../orchestrator/rig';
import { createExecRig, type ExecRig } from './support';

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

/** O HTML do artefato aprovado e o SEO da copy de onde ele saiu. */
async function pageOf(
  productId: string,
): Promise<{ html: string; seoTitle: string; seoDescription: string }> {
  const artifacts = await ctx.p.artifactsOf(productId);
  const html = artifacts.filter((a) => a.kind === 'html').at(-1);
  const copy = artifacts.filter((a) => a.kind === 'copy').at(-1);
  const seo = (copy?.content as { seo: { title_tag: string; meta_description: string } }).seo;
  return {
    html: (html?.content as { html: string }).html,
    seoTitle: seo.title_tag,
    seoDescription: seo.meta_description,
  };
}

const snapshotsOf = (productId: string) =>
  ctx.p.rows<{
    id: string;
    reason: string;
    payload: { descriptionHtml: string };
    content_hash: string;
  }>(
    'SELECT id, reason, payload, content_hash FROM shopify_snapshots WHERE product_id = $1 ORDER BY taken_at, id',
    [productId],
  );

describe('publicar uma página aprovada pelo dono', () => {
  it('reavalia, fotografa o antes, escreve uma vez, confere e deixa tudo no Ledger', async () => {
    const x = await ctx.approved();
    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'succeeded' });

    const state = await ctx.state(x.proposalId);
    expect(state.status).toBe('executed');
    expect(state.action).toMatchObject({ status: 'succeeded', external_ref: x.gid, error: null });

    // A loja ficou com a página que o Auditor viu e com o SEO da copy aprovada.
    const page = await pageOf(x.productId);
    const live = ctx.fake.server.store.get(x.numericId);
    expect(normalizeHtml(live?.descriptionHtml ?? '')).toBe(normalizeHtml(page.html));
    expect(live?.seoTitle).toBe(page.seoTitle);
    expect(live?.seoDescription).toBe(page.seoDescription);
    // O que não é do X1 não mudou (G-66: nem as tags).
    expect(live?.title).toBe(x.before.title);
    expect(live?.tags).toEqual(x.before.tags);
    expect(live?.variants).toEqual(x.before.variants);

    // O snapshot do antes é imutável e é a página que estava na loja.
    const snapshots = await snapshotsOf(x.productId);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({ reason: 'pre_write' });
    expect(snapshots[0]?.payload.descriptionHtml).toBe(x.before.descriptionHtml);

    // Como desfazer (INV-003): gravado, com o snapshot e a impressão do que ficou na loja.
    expect(state.action?.rollback).toEqual({
      kind: 'shopify.restore_product',
      snapshotId: snapshots[0]?.id,
      productGid: x.gid,
      fields: ['descriptionHtml', 'seo'],
      afterHash: fieldsHash(fieldsOfProduct((await ctx.fake.reader.product(x.gid))!)),
    });
    expect(state.action?.response).toMatchObject({
      snapshotId: snapshots[0]?.id,
      noop: false,
      reevaluation: { decision: 'REQUIRE_APPROVAL', valid: true },
    });

    // A única escrita foi `productUpdate`, com o token de ESCRITA; o resto foram leituras com o de leitura.
    const mutations = ctx.fake.server.requests.filter((r) => r.kind === 'mutation');
    expect(mutations.map((m) => [m.fields, m.tokenKind])).toEqual([[['productUpdate'], 'write']]);
    for (const read of ctx.fake.server.requests.filter(
      (r) => r.kind === 'query' && r.tokenKind === 'write',
    )) {
      // A única consulta que o escritor faz é a conferência de loja e escopos.
      expect(read.fields).toContain('shop');
    }

    // O Ledger: o que aconteceu, na ordem, com o executor X1 e o fluxo do playbook.
    const actionId = state.action?.id as string;
    const started = await ctx.eventsOfAction('action.started', actionId);
    const succeeded = await ctx.eventsOfAction('action.succeeded', actionId);
    const published = await eventsOf(ctx.rig, 'page.published', x.productId);
    expect(started).toHaveLength(1);
    expect(succeeded).toHaveLength(1);
    expect(published).toHaveLength(1);
    expect(started[0]).toMatchObject({ actor: 'executor:X1' });
    expect(succeeded[0]?.payload).toEqual({ actionId, externalRef: x.gid });
    expect(published[0]?.payload).toMatchObject({
      productId: x.productId,
      snapshotId: snapshots[0]?.id,
    });
    const run = await ctx.p.rows<{ correlation_id: string }>(
      'SELECT correlation_id FROM workflow_runs WHERE id = $1',
      [x.runId],
    );
    expect(started[0]?.correlation_id).toBe(run[0]?.correlation_id);
    expect(published[0]?.correlation_id).toBe(run[0]?.correlation_id);
  });

  it('a mesma proposta nunca escreve duas vezes (T-301): repetir não faz nada, e duas ao mesmo tempo só uma executa', async () => {
    const x = await ctx.approved();
    const outcomes = await Promise.all([
      ctx.executor.run(x.proposalId),
      ctx.executor.run(x.proposalId),
      ctx.executor.run(x.proposalId),
    ]);
    expect(outcomes.filter((o) => o.kind === 'succeeded')).toHaveLength(1);
    expect(outcomes.filter((o) => o.kind === 'failed')).toHaveLength(0);
    expect(await ctx.executor.run(x.proposalId)).toEqual({
      kind: 'ignored',
      reason: 'already_done',
    });
    expect(
      ctx.fake.server.requests
        .filter((r) => r.kind === 'mutation' && r.variables.product)
        .filter((r) => (r.variables.product as { id: string }).id === x.gid),
    ).toHaveLength(1);
    const actions = await ctx.p.rows('SELECT id FROM actions WHERE proposal_id = $1', [
      x.proposalId,
    ]);
    expect(actions).toHaveLength(1);
  });

  it('proposta que o dono rejeitou, que venceu ou que ninguém liberou não executa e não cria ação', async () => {
    const pending = await ctx.propose(); // pending_policy
    expect(await ctx.executor.run(pending.proposalId)).toEqual({
      kind: 'ignored',
      reason: 'not_released',
    });

    const waiting = await ctx.propose();
    await ctx.engine.evaluateProposal(waiting.proposalId); // awaiting_approval
    expect(await ctx.executor.run(waiting.proposalId)).toEqual({
      kind: 'ignored',
      reason: 'not_released',
    });

    expect(await ctx.executor.run('00000000-0000-7000-8000-000000000000')).toEqual({
      kind: 'ignored',
      reason: 'not_found',
    });
    for (const proposalId of [pending.proposalId, waiting.proposalId]) {
      expect(
        await ctx.p.rows('SELECT id FROM actions WHERE proposal_id = $1', [proposalId]),
      ).toHaveLength(0);
    }
    expect(ctx.writes()).toBe(0);
  });
});

describe('publicar uma página que a própria política liberou', () => {
  it('com autonomia 3 a política libera sozinha, e o executor reavalia e escreve', async () => {
    const x = await ctx.allowed();
    expect((await ctx.state(x.proposalId)).status).toBe('allowed');
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
    const state = await ctx.state(x.proposalId);
    expect(state.status).toBe('executed');
    expect(state.action?.response).toMatchObject({
      reevaluation: { decision: 'ALLOW', valid: true },
    });
    const request = await ctx.p.rows<{ request: Record<string, unknown> }>(
      'SELECT request FROM actions WHERE proposal_id = $1',
      [x.proposalId],
    );
    expect(request[0]?.request).toMatchObject({
      releasedBy: 'allowed',
      actionType: 'shopify.publish_page',
    });
  });
});

describe('a política roda de novo no instante da execução (INV-002)', () => {
  it('aprovada, mas o mundo piorou depois do cartão: a ação termina failed e NADA é escrito', async () => {
    const x = await ctx.approved();
    // Depois de o dono aprovar, o produto passa a ser marcado como regulado.
    await ctx.rig.admin.query('UPDATE products SET regulated = true WHERE id = $1', [x.productId]);

    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'policy_changed' });
    const state = await ctx.state(x.proposalId);
    expect(state.status).toBe('failed');
    expect(state.action).toMatchObject({ status: 'failed' });
    expect(state.action?.error).toContain('product.regulated');
    expect(state.action?.error).toContain('Nada foi escrito');
    expect(state.action?.response).toMatchObject({
      failure: { code: 'policy_changed' },
      reevaluation: { valid: false },
    });
    expect(ctx.writes()).toBe(0);
    expect(ctx.fake.server.store.get(x.numericId)?.descriptionHtml).toBe(x.before.descriptionHtml);
    expect(await snapshotsOf(x.productId)).toHaveLength(0);

    const failed = await ctx.eventsOfAction('action.failed', state.action?.id as string);
    expect(failed).toHaveLength(1);
    expect(await ctx.eventsOfAction('action.succeeded', state.action?.id as string)).toHaveLength(
      0,
    );
  });

  it('liberada pela política, que deixou de liberar (o dono baixou a autonomia): não executa, com o motivo EXECUTION-STALE', async () => {
    const x = await ctx.allowed();
    await ctx.rig.admin.query(
      `UPDATE autonomy_levels SET level = 1 WHERE action_type = 'shopify.publish_page'`,
    );

    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'policy_changed' });
    const state = await ctx.state(x.proposalId);
    expect(state.action?.response).toMatchObject({
      reevaluation: {
        decision: 'REQUIRE_APPROVAL',
        valid: false,
        ruleIds: expect.arrayContaining(['EXECUTION-STALE']),
      },
    });
    expect(ctx.writes()).toBe(0);
  });
});

describe('o kill switch', () => {
  it('no nível 3 a proposta não começa: fica liberada, sem ação, e executa quando o dono libera', async () => {
    const x = await ctx.approved();
    await raiseKillswitch(ctx.pool, { level: 3, reason: 'teste', actor: 'executor:X1' });
    try {
      expect(await ctx.executor.run(x.proposalId)).toEqual({ kind: 'ignored', reason: 'frozen' });
      expect((await ctx.state(x.proposalId)).status).toBe('approved');
      expect(
        await ctx.p.rows('SELECT id FROM actions WHERE proposal_id = $1', [x.proposalId]),
      ).toHaveLength(0);
      expect(ctx.writes()).toBe(0);
    } finally {
      await ctx.rig.admin.query(
        `SELECT * FROM lower_killswitch(0::smallint, 'fim do teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
      );
    }
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
  });

  it('subiu ao nível 3 DEPOIS da reavaliação e antes da escrita: a ação termina failed com killswitch', async () => {
    const racy = await createExecRig({
      executor: {
        // O kill switch sobe logo depois de os fatos serem lidos: a reavaliação ainda viu o nível 0.
        loadFacts: async (db, proposal, deps) => {
          const snapshot = await loadSnapshot(db, proposal, deps);
          await raiseKillswitch(racy.pool, {
            level: 3,
            reason: 'corrida de teste',
            actor: 'executor:X1',
          });
          return snapshot;
        },
      },
    });
    try {
      const x = await racy.approved();
      const outcome = await racy.executor.run(x.proposalId);
      expect(outcome).toMatchObject({ kind: 'failed', code: 'killswitch' });
      expect(racy.writes()).toBe(0);
      expect((await racy.state(x.proposalId)).status).toBe('failed');
    } finally {
      await racy.close();
    }
  });
});

describe('o que a loja diz agora (ADR-036 ponto 4)', () => {
  it('produto sem endereço na Shopify (envio novo): a ação termina failed, sem escrever e sem snapshot', async () => {
    const x = await ctx.approved({ noGid: true });
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'failed', code: 'no_gid' });
    expect(ctx.writes()).toBe(0);
    expect(await snapshotsOf(x.productId)).toHaveLength(0);
  });

  it('o produto saiu da loja depois da aprovação: failed, sem escrever', async () => {
    const x = await ctx.approved();
    ctx.fake.server.store.remove(x.numericId);
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({
      kind: 'failed',
      code: 'product_missing',
    });
    expect(ctx.writes()).toBe(0);
  });

  it('o produto virou rascunho na loja, mas a proposta é de publicar: failed, sem escrever', async () => {
    const x = await ctx.approved();
    ctx.fake.server.store.update(x.numericId, { status: 'DRAFT' });
    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'state_mismatch' });
    if (outcome.kind === 'failed') expect(outcome.message).toContain('em rascunho');
    expect(ctx.writes()).toBe(0);
  });

  it('o endereço do produto mudou no espelho depois da proposta: failed (target_changed)', async () => {
    const x = await ctx.approved();
    await ctx.rig.admin.query(
      `UPDATE products SET shopify_gid = 'gid://shopify/Product/424242' WHERE id = $1`,
      [x.productId],
    );
    expect(await ctx.executor.run(x.proposalId)).toMatchObject({
      kind: 'failed',
      code: 'target_changed',
    });
    expect(ctx.writes()).toBe(0);
  });

  it('o preço que a página cita não é o da loja agora: a aprovação do dono é anulada (page_matches_shopify vem da loja ao vivo)', async () => {
    const x = await ctx.approved();
    // O mesmo texto com um preço escrito: a loja só cobra outro valor.
    const { rows } = await ctx.rig.admin.query<{ id: string; content: { html: string } }>(
      `SELECT id, content FROM artifacts WHERE product_id = $1 AND kind = 'html' ORDER BY version DESC LIMIT 1`,
      [x.productId],
    );
    await ctx.rig.admin.query('ALTER TABLE artifacts DISABLE TRIGGER artifacts_guard');
    try {
      await ctx.rig.admin.query(
        `UPDATE artifacts SET content = jsonb_set(content, '{html}', to_jsonb(($2::text) || '<p>Only $0.01 today</p>')) WHERE id = $1`,
        [rows[0]?.id, rows[0]?.content.html],
      );
    } finally {
      await ctx.rig.admin.query('ALTER TABLE artifacts ENABLE TRIGGER artifacts_guard');
    }
    // Esse HTML passa pelo sanitizador (é só um parágrafo), então quem barra é a política com o preço de agora.
    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'policy_changed' });
    if (outcome.kind === 'failed')
      expect(outcome.message).toContain('product.page_matches_shopify');
    expect(ctx.writes()).toBe(0);
  });
});

describe('o HTML que sai é o que o Auditor viu (INV-004)', () => {
  it('um HTML que o sanitizador mudaria não sai, mesmo aprovado: failed (html_changed), sem escrever', async () => {
    const x = await ctx.approved();
    const { rows } = await ctx.rig.admin.query<{ id: string; content: { html: string } }>(
      `SELECT id, content FROM artifacts WHERE product_id = $1 AND kind = 'html' ORDER BY version DESC LIMIT 1`,
      [x.productId],
    );
    await ctx.rig.admin.query('ALTER TABLE artifacts DISABLE TRIGGER artifacts_guard');
    try {
      await ctx.rig.admin.query(
        `UPDATE artifacts SET content = jsonb_set(content, '{html}', to_jsonb(($2::text) || '<script>alert(1)</script>')) WHERE id = $1`,
        [rows[0]?.id, rows[0]?.content.html],
      );
    } finally {
      await ctx.rig.admin.query('ALTER TABLE artifacts ENABLE TRIGGER artifacts_guard');
    }
    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'html_changed' });
    expect(ctx.writes()).toBe(0);
    expect(ctx.fake.server.store.get(x.numericId)?.descriptionHtml).toBe(x.before.descriptionHtml);
  });
});

describe('quando a escrita não dá certo', () => {
  it('a Shopify recusa (userErrors): failed com o motivo, a loja continua como estava', async () => {
    const strict = await createExecRig({ fake: { server: { maxDescriptionChars: 40 } } });
    try {
      const x = await strict.approved();
      const outcome = await strict.executor.run(x.proposalId);
      expect(outcome).toMatchObject({ kind: 'failed', code: 'shopify_refused' });
      if (outcome.kind === 'failed') {
        expect(outcome.message).toContain('Nada mudou na loja');
        expect(outcome.message).toContain('descriptionHtml');
      }
      expect(strict.fake.server.store.get(x.numericId)?.descriptionHtml).toBe(
        x.before.descriptionHtml,
      );
      expect((await strict.state(x.proposalId)).status).toBe('failed');
    } finally {
      await strict.close();
    }
  });

  it('a loja gravou outra coisa: a verificação pega, o snapshot é reposto e a ação termina failed com action.rolled_back', async () => {
    const x = await ctx.approved();
    ctx.fake.server.mangleNextWrite((html) => `${html}<p>texto que ninguém aprovou</p>`);

    const outcome = await ctx.executor.run(x.proposalId);
    expect(outcome).toMatchObject({ kind: 'failed', code: 'verification_failed' });
    if (outcome.kind === 'failed') expect(outcome.message).toContain('a descrição');
    const state = await ctx.state(x.proposalId);
    expect(state.status).toBe('failed');
    expect(state.action?.status).toBe('failed');

    // A loja voltou ao que era: a mesma página e o mesmo SEO.
    const live = ctx.fake.server.store.get(x.numericId);
    expect(normalizeHtml(live?.descriptionHtml ?? '')).toBe(
      normalizeHtml(x.before.descriptionHtml),
    );
    expect(live?.seoTitle).toBe(x.before.seoTitle);
    expect(live?.seoDescription).toBe(x.before.seoDescription);
    expect(ctx.writes()).toBe(2); // a escrita e a reposição

    const snapshots = await snapshotsOf(x.productId);
    const actionId = state.action?.id as string;
    expect(await ctx.eventsOfAction('action.failed', actionId)).toHaveLength(1);
    const rolledBack = await ctx.eventsOfAction('action.rolled_back', actionId);
    expect(rolledBack).toHaveLength(1);
    expect(rolledBack[0]?.payload).toEqual({ actionId, snapshotId: snapshots[0]?.id });
    expect(await ctx.eventsOfAction('action.succeeded', actionId)).toHaveLength(0);
    expect(await eventsOf(ctx.rig, 'page.published', x.productId)).toHaveLength(0);
  });

  it('a verificação falha e a reposição também: o kill switch sobe ao nível 3 e o dono é avisado', async () => {
    let writes = 0;
    const broken = await createExecRig({
      wrapWriter: (writer): ShopifyWriter => ({
        mode: writer.mode,
        shop: (o) => writer.shop(o),
        createDraftProduct: (d, o) => writer.createDraftProduct(d, o),
        updateProductContent: async (update, o) => {
          writes += 1;
          if (writes > 1) throw new ShopifyError('bad_token', 'a loja recusou o token');
          return writer.updateProductContent(update, o);
        },
      }),
    });
    try {
      const x = await broken.approved();
      broken.fake.server.mangleNextWrite((html) => `${html}<p>adulterado</p>`);
      const outcome = await broken.executor.run(x.proposalId);
      expect(outcome).toMatchObject({ kind: 'failed', code: 'rollback_failed' });
      if (outcome.kind === 'failed') expect(outcome.message).toContain('nível 3');
      const level = await broken.rig.admin.query<{ level: number; changed_by: string }>(
        'SELECT level, changed_by FROM killswitch WHERE id = 1',
      );
      expect(level.rows[0]).toEqual({ level: 3, changed_by: 'executor:X1' });
      expect(
        await broken.rig.admin.query(
          `SELECT 1 FROM events WHERE type = 'killswitch.changed' AND actor = 'executor:X1'`,
        ),
      ).toHaveProperty('rowCount', 1);
    } finally {
      await broken.rig.admin.query(
        `SELECT * FROM lower_killswitch(0::smallint, 'fim do teste', 'operator', gen_random_uuid(), gen_random_uuid())`,
      );
      await broken.close();
    }
  });
});

describe('uma queda no meio não escreve duas vezes (T-301)', () => {
  const crash = (): Error => new Error('a conexão caiu');

  it('caiu ANTES de a escrita chegar à loja: a ação fica started, e a retomada reaproveita o snapshot e escreve uma vez', async () => {
    let first = true;
    const flaky = await createExecRig({
      executor: { staleSeconds: 0 },
      wrapWriter: (writer): ShopifyWriter => ({
        mode: writer.mode,
        shop: (o) => writer.shop(o),
        createDraftProduct: (d, o) => writer.createDraftProduct(d, o),
        updateProductContent: async (update, o) => {
          if (first) {
            first = false;
            throw crash();
          }
          return writer.updateProductContent(update, o);
        },
      }),
    });
    try {
      const x = await flaky.approved();
      await expect(flaky.executor.run(x.proposalId)).rejects.toThrow('a conexão caiu');
      const stuck = await flaky.state(x.proposalId);
      expect(stuck.status).toBe('executing');
      expect(stuck.action?.status).toBe('started');
      expect(stuck.action?.rollback).toMatchObject({
        kind: 'shopify.restore_product',
        afterHash: null,
      });
      expect(flaky.writes()).toBe(0);

      const outcome = await flaky.executor.run(x.proposalId); // a varredura a pegou parada (staleSeconds: 0)
      expect(outcome).toMatchObject({ kind: 'succeeded' });
      expect(flaky.writes()).toBe(1);
      const done = await flaky.state(x.proposalId);
      expect(done.status).toBe('executed');
      expect(done.action?.response).toMatchObject({ resumes: 1, noop: false });
      // O snapshot da primeira tentativa foi o usado: não há um segundo.
      const snapshots = await flaky.p.rows(
        'SELECT id FROM shopify_snapshots WHERE product_id = $1',
        [x.productId],
      );
      expect(snapshots).toHaveLength(1);
    } finally {
      await flaky.close();
    }
  });

  it('caiu DEPOIS de a loja gravar e antes de concluir: a retomada vê a página já lá, confere e conclui SEM escrever de novo', async () => {
    let reads = 0;
    const flaky = await createExecRig({
      executor: { staleSeconds: 0 },
      wrapReader: (reader): ShopifyReader => ({
        ...reader,
        mode: reader.mode,
        product: async (gid, o) => {
          reads += 1;
          if (reads === 2) throw crash(); // a releitura que confere a escrita
          return reader.product(gid, o);
        },
      }),
    });
    try {
      const x = await flaky.approved();
      await expect(flaky.executor.run(x.proposalId)).rejects.toThrow('a conexão caiu');
      expect(flaky.writes()).toBe(1);
      expect((await flaky.state(x.proposalId)).action?.status).toBe('started');

      expect(await flaky.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
      expect(flaky.writes()).toBe(1); // nenhuma escrita nova
      const done = await flaky.state(x.proposalId);
      expect(done.status).toBe('executed');
      expect(done.action?.response).toMatchObject({ resumes: 1 });
      expect(await eventsOf(flaky.rig, 'page.published', x.productId)).toHaveLength(1);
    } finally {
      await flaky.close();
    }
  });

  it('uma ação ainda recente não é retomada (outro processo pode estar nela): ignorada como busy', async () => {
    let crashed = false;
    const slow = await createExecRig({
      wrapWriter: (writer): ShopifyWriter => ({
        mode: writer.mode,
        shop: (o) => writer.shop(o),
        createDraftProduct: (d, o) => writer.createDraftProduct(d, o),
        updateProductContent: async (update, o) => {
          if (!crashed) {
            crashed = true;
            throw crash();
          }
          return writer.updateProductContent(update, o);
        },
      }),
    });
    try {
      const x = await slow.approved();
      await expect(slow.executor.run(x.proposalId)).rejects.toThrow();
      expect(await slow.executor.run(x.proposalId)).toEqual({ kind: 'ignored', reason: 'busy' });
      expect(slow.writes()).toBe(0);
    } finally {
      await slow.close();
    }
  });

  it('uma ação que trava sempre no mesmo ponto não é retomada para sempre: depois do limite termina failed (stuck)', async () => {
    const hopeless = await createExecRig({
      executor: { staleSeconds: 0, maxResumes: 1 },
      wrapWriter: (writer): ShopifyWriter => ({
        mode: writer.mode,
        shop: (o) => writer.shop(o),
        createDraftProduct: (d, o) => writer.createDraftProduct(d, o),
        updateProductContent: async () => {
          throw crash();
        },
      }),
    });
    try {
      const x = await hopeless.approved();
      await expect(hopeless.executor.run(x.proposalId)).rejects.toThrow(); // começou
      await expect(hopeless.executor.run(x.proposalId)).rejects.toThrow(); // 1ª retomada
      const outcome = await hopeless.executor.run(x.proposalId); // 2ª: passou do limite
      expect(outcome).toMatchObject({ kind: 'failed', code: 'stuck' });
      const state = await hopeless.state(x.proposalId);
      expect(state.status).toBe('failed');
      expect(state.action?.response).toMatchObject({ failure: { code: 'stuck' }, resumes: 2 });
    } finally {
      await hopeless.close();
    }
  });

  it('a página mudou na loja entre a queda e a retomada (nem a de antes nem a pedida): não escreve por cima (drift)', async () => {
    let crashed = false;
    const flaky = await createExecRig({
      executor: { staleSeconds: 0 },
      wrapWriter: (writer): ShopifyWriter => ({
        mode: writer.mode,
        shop: (o) => writer.shop(o),
        createDraftProduct: (d, o) => writer.createDraftProduct(d, o),
        updateProductContent: async (update, o) => {
          if (!crashed) {
            crashed = true;
            throw crash();
          }
          return writer.updateProductContent(update, o);
        },
      }),
    });
    try {
      const x = await flaky.approved();
      await expect(flaky.executor.run(x.proposalId)).rejects.toThrow();
      flaky.fake.server.store.update(x.numericId, {
        descriptionHtml: '<p>o dono editou à mão</p>',
      });
      expect(await flaky.executor.run(x.proposalId)).toMatchObject({
        kind: 'failed',
        code: 'drift',
      });
      expect(flaky.writes()).toBe(0);
      expect(flaky.fake.server.store.get(x.numericId)?.descriptionHtml).toBe(
        '<p>o dono editou à mão</p>',
      );
    } finally {
      await flaky.close();
    }
  });
});

describe('o que a varredura enfileira', () => {
  it('propostas liberadas sem ação, e só elas; depois de executar, não aparecem mais', async () => {
    const x = await ctx.approved();
    const waiting = await ctx.propose(); // ainda sem decisão: não é do executor
    const found = await ctx.executor.pending(50);
    expect(found).toContain(x.proposalId);
    expect(found).not.toContain(waiting.proposalId);

    await ctx.executor.run(x.proposalId);
    expect(await ctx.executor.pending(50)).not.toContain(x.proposalId);
  });

  it('ação started parada além do prazo volta a aparecer; a recente, não', async () => {
    let crashed = false;
    const flaky = await createExecRig({
      wrapWriter: (writer): ShopifyWriter => ({
        mode: writer.mode,
        shop: (o) => writer.shop(o),
        createDraftProduct: (d, o) => writer.createDraftProduct(d, o),
        updateProductContent: async (update, o) => {
          if (!crashed) {
            crashed = true;
            throw new Error('caiu');
          }
          return writer.updateProductContent(update, o);
        },
      }),
    });
    try {
      const x = await flaky.approved();
      await expect(flaky.executor.run(x.proposalId)).rejects.toThrow();
      expect(await flaky.executor.pending(50)).not.toContain(x.proposalId); // recente (300 s)
      const impatient = new X1Executor({
        pool: flaky.pool,
        reader: flaky.fake.reader,
        writer: flaky.fake.writer,
        policy: loadPolicyConfig(),
        staleSeconds: 0,
      });
      expect(await impatient.pending(50)).toContain(x.proposalId);
    } finally {
      await flaky.close();
    }
  });
});

describe('as peças puras do que se escreve', () => {
  it('a impressão ignora o espaçamento que a loja reformata e enxerga o que é conteúdo', () => {
    const a = {
      descriptionHtml: '<section>\n  <p>Olá</p>\n</section>\n',
      seoTitle: ' Título ',
      seoDescription: '',
    };
    const b = {
      descriptionHtml: '<section><p>Olá</p></section>',
      seoTitle: 'Título',
      seoDescription: null,
    };
    expect(fieldsHash(a)).toBe(fieldsHash(b));
    expect(fieldsHash({ ...b, descriptionHtml: '<section><p>Olá!</p></section>' })).not.toBe(
      fieldsHash(b),
    );
    expect(fieldsHash({ ...b, seoTitle: 'Outro' })).not.toBe(fieldsHash(b));
  });
});
