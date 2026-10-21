/**
 * Publicações e reversão pela API (M3; IMPLEMENTATION.md §11.2; RECONCILIATION G-63, G-65): o Jarvis LÊ o que o executor fez
 * (`GET /api/products/:id/actions`), pede a reversão (`POST /api/actions/:id/rollback`, passkey recente) e reescreve a página de um
 * produto que já está na loja (`POST /api/products/:id/rewrite`). A API nunca escreve na loja (INV-001): reverter cria a proposta
 * do dono, a política a libera e o executor a cumpre.
 *
 *   T-303    reverter pelo Jarvis devolve a página do snapshot, com a passkey recente e uma segunda confirmação se houve deriva;
 *   T-305    um produto do catálogo em INTAKE percorre o playbook até o cartão; o mesmo produto não entra duas vezes;
 *   INV-009  cada pedido deixa evento no Ledger; INV-006 nada é apagado sem o dono saber.
 */
import {
  ActionRollbackResponse,
  ProductActions,
  ProductRewriteResponse,
  ProductStorePage,
} from '@homefy/contracts';
import { uuidv7 } from '@homefy/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { normalizeHtml } from '../../src/executors/content';
import { loadEvent } from '../../src/ledger/event-job';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, newKey, reauth, registerFirstPasskey } from '../auth/flows';
import { RACK } from '../agents/support';
import { createExecRig, type ExecRig, type Proposed } from '../executors/support';
import { eventsOf } from '../orchestrator/rig';
import { createTestApp, type TestApp } from './app';

let ctx: ExecRig;
let t: TestApp;
let phone: SoftwareAuthenticator;
let cookie: string;

beforeAll(async () => {
  ctx = await createExecRig();
  t = await createTestApp({ db: ctx.rig.db, extra: { engine: ctx.engine } });
  phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterAll(async () => {
  await t.close();
  await ctx.close();
});
afterEach(async () => {
  await ctx.clean();
});

const strong = async (): Promise<void> => {
  expect((await reauth(t, cookie, phone)).statusCode).toBe(200);
};
const weaken = (): Promise<unknown> =>
  ctx.rig.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);

/** Publica uma página (aprovada pelo dono, executada pelo X1) e devolve a ação. */
async function published(): Promise<{ x: Proposed; actionId: string }> {
  const x = await ctx.approved();
  expect(await ctx.executor.run(x.proposalId)).toMatchObject({ kind: 'succeeded' });
  return { x, actionId: (await ctx.state(x.proposalId)).action?.id as string };
}

const actionsOf = async (productId: string): Promise<ProductActions> => {
  const res = await get(t, `/api/products/${productId}/actions`, cookie);
  if (res.statusCode === 500)
    console.log(
      t.log
        .text()
        .split('\n')
        .filter((l) => l.includes('"level":50'))
        .slice(-1)
        .join('\n'),
    );
  expect(res.statusCode, res.body).toBe(200);
  return ProductActions.parse(res.json());
};

describe('autenticação', () => {
  it.each([
    ['GET', `/api/products/${uuidv7()}/actions`],
    ['POST', `/api/actions/${uuidv7()}/rollback`],
    ['POST', `/api/products/${uuidv7()}/rewrite`],
  ])('%s %s exige sessão', async (method, url) => {
    const res = method === 'GET' ? await get(t, url) : await apiPost(t, url, {});
    expect(res.statusCode).toBe(401);
  });
});

describe('a aba Publicações: o que o executor fez', () => {
  it('lista a ação com o snapshot de antes, o cartão que aprovou e se dá para reverter', async () => {
    const { x, actionId } = await published();
    const list = await actionsOf(x.productId);
    expect(list.items).toHaveLength(1);
    const action = list.items[0];
    expect(action).toMatchObject({
      id: actionId,
      kind: 'publish_page',
      status: 'succeeded',
      error: null,
      failureCode: null,
      revertsActionId: null,
      canRevert: true,
      cannotRevertReason: null,
    });
    expect(action?.approvalCode).toBeGreaterThan(0);
    expect(action?.snapshot).toMatchObject({ hash: expect.stringMatching(/./) });
    const snapshot = await ctx.p.rows<{ id: string; content_hash: string }>(
      `SELECT id, content_hash FROM shopify_snapshots WHERE product_id = $1 AND reason = 'pre_write'`,
      [x.productId],
    );
    expect(action?.snapshot).toMatchObject({
      id: snapshot[0]?.id,
      hash: snapshot[0]?.content_hash,
    });
  });

  it('uma ação que falhou aparece com o motivo em português e o código, e não se reverte', async () => {
    const x = await ctx.approved();
    await ctx.rig.admin.query('UPDATE products SET regulated = true WHERE id = $1', [x.productId]);
    await ctx.executor.run(x.proposalId);
    const [action] = (await actionsOf(x.productId)).items;
    expect(action).toMatchObject({
      status: 'failed',
      failureCode: 'policy_changed',
      canRevert: false,
      cannotRevertReason: 'not_succeeded',
      snapshot: null,
    });
    expect(action?.error).toContain('Nada foi escrito');
  });

  it('produto sem nenhuma ação: lista vazia; produto que não existe: 404', async () => {
    const x = await ctx.propose();
    expect((await actionsOf(x.productId)).items).toEqual([]);
    const res = await get(t, `/api/products/${uuidv7()}/actions`, cookie);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ code: 'product.not_found' });
  });
});

describe('a página como a loja a tinha (G-71)', () => {
  const storePage = async (productId: string, query = '') => {
    const res = await get(t, `/api/products/${productId}/store-page${query}`, cookie);
    return { res, body: res.statusCode === 200 ? ProductStorePage.parse(res.json()) : null };
  };

  it('depois de uma publicação, a foto `pre_write` é o que a loja tinha um instante antes, já sanitizada', async () => {
    const { x } = await published();
    const { body } = await storePage(x.productId);
    expect(body?.page).toMatchObject({ reason: 'pre_write', seoTitle: x.before.seoTitle });
    expect(normalizeHtml(body?.page?.html ?? '')).toBe(normalizeHtml(x.before.descriptionHtml));
    // O que o X1 escreveu NÃO está nesta foto: ela é o antes.
    const actions = await actionsOf(x.productId);
    expect(body?.page?.snapshotId).toBe(actions.items[0]?.snapshot?.id);
    const pinned = await storePage(x.productId, `?snapshot=${body?.page?.snapshotId}`);
    expect(pinned.body?.page?.snapshotId).toBe(body?.page?.snapshotId);
  });

  it('o HTML que veio da loja é dado externo: um script no snapshot nunca chega ao navegador (INV-004)', async () => {
    const x = await ctx.propose();
    await ctx.rig.pool.query(
      `INSERT INTO shopify_snapshots (id, product_id, reason, payload, content_hash)
       VALUES ($1, $2, 'nightly', $3::jsonb, 'h')`,
      [
        uuidv7(),
        x.productId,
        JSON.stringify({
          descriptionHtml: '<p>Antes</p><script>alert(1)</script><img src="x" onerror="alert(2)">',
          seo: { title: '  ', description: null },
        }),
      ],
    );
    const { body } = await storePage(x.productId);
    expect(body?.page?.reason).toBe('nightly');
    expect(body?.page?.html).toContain('Antes');
    expect(body?.page?.html).not.toMatch(/script|onerror|alert/);
    expect(body?.page).toMatchObject({ seoTitle: null, seoDescription: null });
  });

  it('produto sem foto: página nula; produto que não existe: 404; foto de outro produto ou id inválido: não vaza', async () => {
    const x = await ctx.propose();
    expect((await storePage(x.productId)).body).toEqual({ page: null });
    const missing = await get(t, `/api/products/${uuidv7()}/store-page`, cookie);
    expect(missing.statusCode).toBe(404);
    const bad = await get(t, `/api/products/${x.productId}/store-page?snapshot=nao-e-uuid`, cookie);
    expect(bad.statusCode).toBe(400);
    const { x: other } = await published();
    const otherSnapshot = (await storePage(other.productId)).body?.page?.snapshotId;
    // A foto de OUTRO produto não é devolvida por este produto.
    expect((await storePage(x.productId, `?snapshot=${otherSnapshot}`)).body).toEqual({
      page: null,
    });
    expect((await get(t, `/api/products/${x.productId}/store-page`)).statusCode).toBe(401);
  });
});

describe('reverter pelo Jarvis (T-303, G-65)', () => {
  it('exige a passkey recente; com ela, cria a proposta do dono; a política libera; o executor repõe a página do snapshot', async () => {
    const { x, actionId } = await published();
    const published_ = normalizeHtml(ctx.fake.server.store.get(x.numericId)?.descriptionHtml ?? '');

    await weaken();
    const weak = await apiPost(t, `/api/actions/${actionId}/rollback`, {}, { cookie });
    expect(weak.statusCode).toBe(403);
    expect(weak.json()).toMatchObject({ code: 'auth.recent_passkey_required' });
    expect(
      await ctx.p.rows(`SELECT id FROM proposals WHERE action_type = 'shopify.revert_page'`),
    ).toHaveLength(0);

    await strong();
    const key = newKey();
    const res = await apiPost(t, `/api/actions/${actionId}/rollback`, {}, { cookie, key });
    expect(res.statusCode, res.body).toBe(202);
    const body = ActionRollbackResponse.parse(res.json());
    expect(body).toMatchObject({ actionId, force: false });

    // A proposta é do dono, com o produto como alvo, e a criação está no Ledger (INV-009).
    const [proposal] = await ctx.p.rows<{
      proposed_by: string;
      action_type: string;
      status: string;
      target: Record<string, unknown>;
      payload: Record<string, unknown>;
      run_id: string | null;
      risk: string;
    }>(
      'SELECT proposed_by, action_type, status, target, payload, run_id, risk FROM proposals WHERE id = $1',
      [body.proposalId],
    );
    expect(proposal).toMatchObject({
      proposed_by: 'operator',
      action_type: 'shopify.revert_page',
      status: 'pending_policy',
      run_id: null,
      risk: 'low',
      payload: { actionId, force: false },
      target: { type: 'product', productId: x.productId, shopifyGid: x.gid },
    });
    const created = (await eventsOf(ctx.rig, 'proposal.created')).filter(
      (e) => e.payload.proposalId === body.proposalId,
    );
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ actor: 'operator' });

    // Enquanto a reversão não termina, a lista diz que há uma em andamento.
    expect((await actionsOf(x.productId)).items[0]).toMatchObject({
      canRevert: false,
      cannotRevertReason: 'revert_in_progress',
    });

    // A mesma chave de idempotência devolve a mesma resposta, sem criar outra proposta.
    const replay = await apiPost(t, `/api/actions/${actionId}/rollback`, {}, { cookie, key });
    expect(replay.statusCode).toBe(202);
    expect(ActionRollbackResponse.parse(replay.json()).proposalId).toBe(body.proposalId);
    // Outra chave, com um pedido em aberto: 409.
    const again = await apiPost(t, `/api/actions/${actionId}/rollback`, {}, { cookie });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'action.revert_in_progress' });

    // A política libera sozinha (origem: o dono, ação bem-sucedida e a última do produto) e o executor cumpre.
    expect(await ctx.engine.evaluateProposal(body.proposalId)).toMatchObject({
      decision: 'ALLOW',
      status: 'allowed',
    });
    expect(await ctx.executor.run(body.proposalId)).toMatchObject({ kind: 'succeeded' });
    const live = ctx.fake.server.store.get(x.numericId);
    expect(normalizeHtml(live?.descriptionHtml ?? '')).toBe(
      normalizeHtml(x.before.descriptionHtml),
    );
    expect(normalizeHtml(live?.descriptionHtml ?? '')).not.toBe(published_);

    // Depois: a original aparece revertida, a reversão aparece com o que desfez, e nenhuma das duas se reverte.
    const list = await actionsOf(x.productId);
    expect(list.items.map((i) => [i.kind, i.status, i.canRevert, i.cannotRevertReason])).toEqual([
      ['revert_page', 'succeeded', false, 'is_revert'],
      ['publish_page', 'rolled_back', false, 'already_reverted'],
    ]);
    expect(list.items[0]?.revertsActionId).toBe(actionId);
    const retry = await apiPost(t, `/api/actions/${actionId}/rollback`, {}, { cookie });
    expect(retry.statusCode).toBe(409);
    expect(retry.json()).toMatchObject({ code: 'action.not_revertible' });
  });

  it('a página foi editada depois da publicação: sem `force` o executor recusa (drift); com `force`, a segunda confirmação, repõe', async () => {
    const { x, actionId } = await published();
    ctx.fake.server.store.update(x.numericId, {
      descriptionHtml: '<p>Ajuste do dono no admin da loja</p>',
    });
    await strong();

    const first = ActionRollbackResponse.parse(
      (await apiPost(t, `/api/actions/${actionId}/rollback`, {}, { cookie })).json(),
    );
    await ctx.engine.evaluateProposal(first.proposalId);
    expect(await ctx.executor.run(first.proposalId)).toMatchObject({
      kind: 'failed',
      code: 'drift',
    });
    expect(ctx.fake.server.store.get(x.numericId)?.descriptionHtml).toBe(
      '<p>Ajuste do dono no admin da loja</p>',
    );
    // A publicação continua de pé e dá para tentar de novo, agora com `force`.
    expect((await actionsOf(x.productId)).items.find((i) => i.id === actionId)).toMatchObject({
      canRevert: true,
    });

    const forced = await apiPost(
      t,
      `/api/actions/${actionId}/rollback`,
      { force: true },
      { cookie },
    );
    expect(forced.statusCode, forced.body).toBe(202);
    const second = ActionRollbackResponse.parse(forced.json());
    expect(second).toMatchObject({ force: true });
    await ctx.engine.evaluateProposal(second.proposalId);
    expect(await ctx.executor.run(second.proposalId)).toMatchObject({ kind: 'succeeded' });
    expect(normalizeHtml(ctx.fake.server.store.get(x.numericId)?.descriptionHtml ?? '')).toBe(
      normalizeHtml(x.before.descriptionHtml),
    );
  });

  it('só a última ação do produto se reverte; a antiga fica por baixo (not_latest)', async () => {
    const { x, actionId } = await published();
    // Uma ação mais nova, ainda em andamento, no mesmo produto (simulada no banco).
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
    expect((await actionsOf(x.productId)).items.find((i) => i.id === actionId)).toMatchObject({
      canRevert: false,
      cannotRevertReason: 'not_latest',
    });
    await strong();
    const before = await ctx.p.rows(
      `SELECT id FROM proposals WHERE action_type = 'shopify.revert_page'`,
    );
    const res = await apiPost(t, `/api/actions/${actionId}/rollback`, {}, { cookie });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'action.not_latest' });
    expect(
      await ctx.p.rows(`SELECT id FROM proposals WHERE action_type = 'shopify.revert_page'`),
    ).toHaveLength(before.length);
  });

  it('ação que não existe é 404; corpo inválido é 400; uma ação que falhou não se reverte (409)', async () => {
    await strong();
    const missing = await apiPost(t, `/api/actions/${uuidv7()}/rollback`, {}, { cookie });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: 'action.not_found' });

    const x = await ctx.approved();
    await ctx.rig.admin.query('UPDATE products SET regulated = true WHERE id = $1', [x.productId]);
    await ctx.executor.run(x.proposalId);
    const failedAction = (await ctx.state(x.proposalId)).action?.id as string;
    expect(
      (await apiPost(t, `/api/actions/${failedAction}/rollback`, {}, { cookie })).json(),
    ).toMatchObject({
      code: 'action.not_revertible',
    });
    const bad = await apiPost(
      t,
      `/api/actions/${failedAction}/rollback`,
      { force: 'sim' },
      { cookie },
    );
    expect(bad.statusCode).toBe(400);
    const extra = await apiPost(
      t,
      `/api/actions/${failedAction}/rollback`,
      { force: true, other: 1 },
      { cookie },
    );
    expect(extra.statusCode).toBe(400);
  });
});

describe('reescrever a página de um produto que já está na loja (G-63, T-305)', () => {
  /** Um produto do catálogo como o sincronizador o deixa: na fila de entrada (INTAKE), com o endereço na loja. */
  async function catalogProduct(
    over: { stage?: string; gid?: string | null; removed?: boolean } = {},
  ): Promise<string> {
    const id = uuidv7();
    const gid =
      over.gid === undefined
        ? `gid://shopify/Product/${8_000_000 + Math.floor(Math.random() * 1_000_000)}`
        : over.gid;
    await ctx.rig.pool.query(
      `INSERT INTO products (id, title, stage, shopify_gid, shopify_status, has_html, removed_at)
       VALUES ($1, 'Produto do catálogo', $2::product_stage, $3, 'ACTIVE', false, $4)`,
      [id, over.stage ?? 'INTAKE', gid, over.removed ? new Date() : null],
    );
    return id;
  }
  const body = (over: Record<string, unknown> = {}) => ({
    sourceUrl: `${RACK}?v=${uuidv7()}`,
    supplier: 'cj',
    unitCostCents: 610,
    notes: 'herói do Q4',
    ...over,
  });

  it('preenche os campos do dono no produto existente, grava product.submitted com ele como assunto e o orquestrador o leva até o cartão', async () => {
    const productId = await catalogProduct();
    const payload = body({
      shippingCostCents: 450,
      category: 'home-organization',
      regulated: false,
    });
    const res = await apiPost(t, `/api/products/${productId}/rewrite`, payload, { cookie });
    expect(res.statusCode, res.body).toBe(202);
    const out = ProductRewriteResponse.parse(res.json());
    expect(out).toMatchObject({ productId, stage: 'INTAKE', missingUnitCost: false });

    const [row] = await ctx.p.rows<{
      source_url: string;
      unit_cost_cents: string;
      shipping_cost_cents: string;
      category: string;
      title: string;
      supplier: string;
    }>(
      `SELECT p.source_url, p.unit_cost_cents, p.shipping_cost_cents, p.category, p.title, s.name AS supplier
         FROM products p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = $1`,
      [productId],
    );
    expect(row).toMatchObject({
      source_url: payload.sourceUrl,
      category: 'home-organization',
      supplier: 'cj',
      title: 'Produto do catálogo',
    });
    expect(Number(row?.unit_cost_cents)).toBe(610);
    expect(Number(row?.shipping_cost_cents)).toBe(450);

    // O evento tem o produto existente como assunto (INV-009) e dá partida ao playbook.
    const events = await eventsOf(ctx.rig, 'product.submitted', productId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actor: 'operator' });
    const started = await ctx.rig.orchestrator.startFromEvent(
      await loadEvent(ctx.rig.pool, out.eventId),
    );
    if (!started.started) throw new Error(`a execução não iniciou: ${started.reason}`);
    await ctx.p.drive(started.runId);
    const proposals = await ctx.p.rows<{ action_type: string; status: string }>(
      "SELECT action_type, status FROM proposals WHERE run_id = $1 AND action_type <> 'research.approve_competitors'",
      [started.runId],
    );
    // ACTIVE na loja: a proposta é de publicar a página (o cartão chega ao dono).
    expect(proposals).toEqual([{ action_type: 'shopify.publish_page', status: 'pending_policy' }]);
    // O mesmo produto não entra duas vezes enquanto a execução vive.
    const twice = await apiPost(t, `/api/products/${productId}/rewrite`, body(), { cookie });
    expect(twice.statusCode).toBe(409);
    expect(twice.json()).toMatchObject({ code: 'product.already_in_progress' });
  });

  it('um segundo pedido ANTES de o orquestrador criar a execução é recusado e não sobrescreve o primeiro', async () => {
    const productId = await catalogProduct();
    const first = body({ unitCostCents: 610, notes: 'primeiro pedido' });
    const res = await apiPost(t, `/api/products/${productId}/rewrite`, first, { cookie });
    expect(res.statusCode, res.body).toBe(202);
    // O orquestrador ainda não consumiu o evento: não há execução. Mesmo assim o produto já tem um pedido na fila.
    expect(
      await ctx.p.rows('SELECT 1 FROM workflow_runs WHERE subject_id = $1', [productId]),
    ).toHaveLength(0);

    const second = await apiPost(
      t,
      `/api/products/${productId}/rewrite`,
      body({ unitCostCents: 999, notes: 'segundo pedido' }),
      { cookie },
    );
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ code: 'product.already_in_progress' });
    expect(second.json().detail).toContain('espera o orquestrador');
    // O que o primeiro pedido gravou no produto continua como estava, e só há UM `product.submitted`.
    const [row] = await ctx.p.rows<{ source_url: string; unit_cost_cents: string; notes: string }>(
      'SELECT source_url, unit_cost_cents, notes FROM products WHERE id = $1',
      [productId],
    );
    expect(row).toMatchObject({ source_url: first.sourceUrl, notes: 'primeiro pedido' });
    expect(Number(row?.unit_cost_cents)).toBe(610);
    expect(await eventsOf(ctx.rig, 'product.submitted', productId)).toHaveLength(1);

    // Quando o orquestrador consome o evento, a execução existe e o produto continua protegido (agora pela execução viva).
    const out = ProductRewriteResponse.parse(res.json());
    const started = await ctx.rig.orchestrator.startFromEvent(
      await loadEvent(ctx.rig.pool, out.eventId),
    );
    expect(started.started).toBe(true);
    const third = await apiPost(t, `/api/products/${productId}/rewrite`, body(), { cookie });
    expect(third.statusCode).toBe(409);
  });

  it('terminada a execução, o produto pode ser reescrito de novo (o pedido anterior já iniciou a sua execução)', async () => {
    const productId = await catalogProduct();
    const res = await apiPost(t, `/api/products/${productId}/rewrite`, body(), { cookie });
    const out = ProductRewriteResponse.parse(res.json());
    const started = await ctx.rig.orchestrator.startFromEvent(
      await loadEvent(ctx.rig.pool, out.eventId),
    );
    if (!started.started) throw new Error(`a execução não iniciou: ${started.reason}`);
    // A execução foi bloqueada e o dono a cancelou: o produto fica em BLOCKED, sem execução viva.
    await ctx.rig.admin.query(
      `UPDATE workflow_runs SET state = 'cancelled', ended_at = now() WHERE id = $1`,
      [started.runId],
    );
    await ctx.rig.admin.query(`UPDATE products SET stage = 'BLOCKED' WHERE id = $1`, [productId]);
    const again = await apiPost(t, `/api/products/${productId}/rewrite`, body(), { cookie });
    expect(again.statusCode, again.body).toBe(202);
  });

  it('o mesmo pedido repetido com a mesma Idempotency-Key devolve a mesma resposta, sem outro evento', async () => {
    const productId = await catalogProduct();
    const key = newKey();
    const payload = body();
    const first = await apiPost(t, `/api/products/${productId}/rewrite`, payload, { cookie, key });
    const second = await apiPost(t, `/api/products/${productId}/rewrite`, payload, { cookie, key });
    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(202);
    expect(second.json()).toEqual(first.json());
    expect(await eventsOf(ctx.rig, 'product.submitted', productId)).toHaveLength(1);
  });

  it('só vale para produto da loja em INTAKE ou BLOCKED, sem execução viva e não removido (409 product.not_rewritable)', async () => {
    for (const [label, id] of [
      ['produto em outro estágio', await catalogProduct({ stage: 'STAGED' })],
      ['produto que ainda não está na loja (envio novo)', await catalogProduct({ gid: null })],
      ['produto removido da loja', await catalogProduct({ removed: true })],
    ] as const) {
      const res = await apiPost(t, `/api/products/${id}/rewrite`, body(), { cookie });
      expect(res.statusCode, label).toBe(409);
      expect(res.json(), label).toMatchObject({ code: 'product.not_rewritable' });
    }
    // BLOCKED sem execução viva (o dono cancelou a anterior) pode.
    const blocked = await catalogProduct({ stage: 'BLOCKED' });
    expect(
      (await apiPost(t, `/api/products/${blocked}/rewrite`, body(), { cookie })).statusCode,
    ).toBe(202);
  });

  it('produto que não existe é 404; sem o link, 400; o nome não se muda (strict); o mesmo link em outro produto vivo é 409', async () => {
    expect(
      (await apiPost(t, `/api/products/${uuidv7()}/rewrite`, body(), { cookie })).statusCode,
    ).toBe(404);
    const productId = await catalogProduct();
    const noLink = await apiPost(
      t,
      `/api/products/${productId}/rewrite`,
      { supplier: 'cj' },
      { cookie },
    );
    expect(noLink.statusCode).toBe(400);
    const withTitle = await apiPost(
      t,
      `/api/products/${productId}/rewrite`,
      body({ title: 'Outro nome' }),
      { cookie },
    );
    expect(withTitle.statusCode).toBe(400);

    // O mesmo link já está em andamento em outro produto.
    const link = `https://supplier.example/item/same-${uuidv7()}`;
    const a = await catalogProduct();
    const b = await catalogProduct();
    const first = await apiPost(t, `/api/products/${a}/rewrite`, body({ sourceUrl: link }), {
      cookie,
    });
    expect(first.statusCode, first.body).toBe(202);
    await ctx.rig.orchestrator.startFromEvent(
      await loadEvent(ctx.rig.pool, ProductRewriteResponse.parse(first.json()).eventId),
    );
    const clash = await apiPost(t, `/api/products/${b}/rewrite`, body({ sourceUrl: link }), {
      cookie,
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({ code: 'product.already_in_progress' });
  });

  it('um produto em RASCUNHO na loja recebe a descrição pela ação própria: a proposta é shopify.update_description (G-69)', async () => {
    const productId = await catalogProduct();
    await ctx.rig.admin.query(`UPDATE products SET shopify_status = 'DRAFT' WHERE id = $1`, [
      productId,
    ]);
    const res = await apiPost(t, `/api/products/${productId}/rewrite`, body(), { cookie });
    const out = ProductRewriteResponse.parse(res.json());
    const started = await ctx.rig.orchestrator.startFromEvent(
      await loadEvent(ctx.rig.pool, out.eventId),
    );
    if (!started.started) throw new Error('a execução não iniciou');
    await ctx.p.drive(started.runId);
    const proposals = await ctx.p.rows<{ action_type: string }>(
      "SELECT action_type FROM proposals WHERE run_id = $1 AND action_type <> 'research.approve_competitors'",
      [started.runId],
    );
    expect(proposals).toEqual([{ action_type: 'shopify.update_description' }]);
  });
});
