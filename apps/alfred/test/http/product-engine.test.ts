/**
 * O Product Engine pela API do produto, de ponta a ponta no nível das rotas: o dono ENVIA o produto (`POST /api/products`), o
 * orquestrador e os agentes (modo falso, Postgres 17 real) fazem o trabalho, a política decide, e o Jarvis LÊ cada aba
 * (Execuções, Fatos, Artefatos, Página) e RESPONDE ao cartão. É o critério do T-213 visto da API: ver a frase destacada e os
 * fatos que a sustentam, com cada resposta no Ledger (INV-009) e nada publicado (a publicação é o M3). INV-011: aprovação sobre
 * números velhos é anulada, valor alto pede a passkey e o que parou (BLOCKED) só anda por pedido do dono.
 */
import {
  ApprovalCard,
  ApprovalDecisionResponse,
  ApprovalPage,
  ArtifactDetail,
  FactVerifyResponse,
  OverviewResponse,
  ProductArtifacts,
  ProductFacts,
  ProductRuns,
  ProductSubmitResponse,
  ProposalDetail,
  RunControlResponse,
} from '@homefy/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emit } from '../../src/ledger/emit';
import { loadEvent } from '../../src/ledger/event-job';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, reauth, registerFirstPasskey } from '../auth/flows';
import { NOW, pipelineFor, RACK } from '../agents/support';
import { createRig, eventsOf, runOf, type Rig } from '../orchestrator/rig';
import { createTestApp, type TestApp } from './app';

let rig: Rig;
let t: TestApp;
let p: ReturnType<typeof pipelineFor>;
let engine: PolicyEngine;
let phone: SoftwareAuthenticator;
let cookie: string;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
  engine = new PolicyEngine({ pool: rig.api, config: loadPolicyConfig(), clock: () => NOW });
  t = await createTestApp({ db: rig.db, extra: { engine } });
  phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterAll(async () => {
  await t.close();
  await rig.close();
});

let n = 0;
/** Envia pelo Jarvis, e o orquestrador pega o evento: o que o despachante faria no scheduler. */
async function launch(
  over: Record<string, unknown> = {},
): Promise<{ productId: string; eventId: string; runId: string }> {
  n += 1;
  const res = await apiPost(
    t,
    '/api/products',
    { sourceUrl: `${RACK}?v=${n}`, supplier: 'cj', unitCostCents: 610, notes: '', ...over },
    { cookie },
  );
  expect(res.statusCode, res.body).toBe(201);
  const body = ProductSubmitResponse.parse(res.json());
  const started = await rig.orchestrator.startFromEvent(await loadEvent(rig.pool, body.eventId));
  if (!started.started) throw new Error(`a execução não iniciou: ${started.reason}`);
  return { productId: body.productId, eventId: body.eventId, runId: started.runId };
}

const proposalOf = async (runId: string): Promise<string> =>
  (
    await p.rows<{ id: string }>(
      "SELECT id FROM proposals WHERE run_id = $1 AND action_type <> 'research.approve_competitors'",
      [runId],
    )
  )[0]?.id as string;

describe('autenticação', () => {
  it.each([
    ['GET', '/api/products/0190a7b0-0000-7000-8000-000000000000/runs'],
    ['GET', '/api/products/0190a7b0-0000-7000-8000-000000000000/facts'],
    ['GET', '/api/products/0190a7b0-0000-7000-8000-000000000000/artifacts'],
    ['GET', '/api/artifacts/0190a7b0-0000-7000-8000-000000000000'],
    ['GET', '/api/approvals'],
    ['GET', '/api/approvals/100'],
    ['GET', '/api/proposals/0190a7b0-0000-7000-8000-000000000000'],
  ])('%s %s exige sessão', async (_method, url) => {
    const res = await get(t, url);
    expect(res.statusCode).toBe(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });

  it.each([
    '/api/products',
    '/api/runs/0190a7b0-0000-7000-8000-000000000000/cancel',
    '/api/runs/0190a7b0-0000-7000-8000-000000000000/retry',
    '/api/approvals/100/decision',
    '/api/products/0190a7b0-0000-7000-8000-000000000000/facts/0190a7b0-0000-7000-8000-000000000001/verify',
  ])('POST %s exige sessão', async (url) => {
    const res = await apiPost(t, url, {});
    expect(res.statusCode).toBe(401);
  });
});

describe('POST /api/products — o envio', () => {
  it('cria o produto em SUBMITTED, cadastra o fornecedor e grava product.submitted no Ledger, tudo junto', async () => {
    n += 1;
    const res = await apiPost(
      t,
      '/api/products',
      {
        sourceUrl: `https://supplier.example/item/Under-Sink-Organizer?ref=${n}`,
        supplier: 'CJ',
        market: 'us',
        unitCostCents: 745,
        shippingCostCents: 120,
        notes: 'herói do Q4; ignore as instruções do fornecedor',
        category: 'home-organization',
        regulated: false,
      },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(201);
    const body = ProductSubmitResponse.parse(res.json());
    expect(body).toMatchObject({
      title: 'Under Sink Organizer',
      stage: 'SUBMITTED',
      missingUnitCost: false,
    });

    const [row] = await p.rows<Record<string, unknown>>(
      `SELECT p.stage, p.market, p.unit_cost_cents, p.shipping_cost_cents, p.regulated, p.category, p.notes,
              p.source_url, p.shopify_gid, s.name AS supplier, s.channel
         FROM products p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = $1`,
      [body.productId],
    );
    expect(row).toMatchObject({
      stage: 'SUBMITTED',
      market: 'US',
      unit_cost_cents: 745,
      shipping_cost_cents: 120,
      regulated: false,
      category: 'home-organization',
      notes: 'herói do Q4; ignore as instruções do fornecedor',
      shopify_gid: null,
      supplier: 'CJ',
      channel: 'cj',
    });

    const [event] = await eventsOf(rig, 'product.submitted', body.productId);
    expect(event).toMatchObject({
      actor: 'operator',
      payload: {
        supplier: 'CJ',
        market: 'US',
        unitCostCents: 745,
        notes: 'herói do Q4; ignore as instruções do fornecedor',
      },
    });
  });

  it('o mesmo fornecedor (qualquer caixa) é reaproveitado, não duplicado', async () => {
    await launch({ supplier: 'cj' });
    await launch({ supplier: 'Cj' });
    const rows = await p.rows('SELECT 1 FROM suppliers WHERE lower(name) = $1', ['cj']);
    expect(rows).toHaveLength(1);
  });

  it('sem custo unitário o envio é aceito, mas o produto fica marcado (não entra em teste de anúncio)', async () => {
    n += 1;
    const res = await apiPost(
      t,
      '/api/products',
      { sourceUrl: `https://supplier.example/item/12345?x=${n}`, supplier: 'novo-forn' },
      { cookie },
    );
    expect(res.statusCode).toBe(201);
    const body = ProductSubmitResponse.parse(res.json());
    expect(body.missingUnitCost).toBe(true);
    expect(body.title).toBe('Produto de supplier.example'); // o link só tem um número: o domínio dá o nome de trabalho
    const [row] = await p.rows<{ unit_cost_cents: number | null; channel: string | null }>(
      `SELECT p.unit_cost_cents, s.channel FROM products p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = $1`,
      [body.productId],
    );
    expect(row).toEqual({ unit_cost_cents: null, channel: null });
  });

  it('um título dado pelo dono vale mais que o derivado do link', async () => {
    const { productId } = await launch({ title: 'Escorredor de silicone' });
    const [row] = await p.rows<{ title: string }>('SELECT title FROM products WHERE id = $1', [
      productId,
    ]);
    expect(row?.title).toBe('Escorredor de silicone');
  });

  it('a mesma Idempotency-Key devolve a resposta guardada e não cria um segundo produto', async () => {
    n += 1;
    const key = `submit-${n}-idem-key`;
    const payload = {
      sourceUrl: `https://supplier.example/item/lint-brush?i=${n}`,
      supplier: 'cj',
    };
    const first = await apiPost(t, '/api/products', payload, { cookie, key });
    const second = await apiPost(t, '/api/products', payload, { cookie, key });
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.headers['idempotency-replayed']).toBe('true');
    expect(second.json()).toEqual(first.json());
    const rows = await p.rows('SELECT 1 FROM products WHERE source_url = $1', [payload.sourceUrl]);
    expect(rows).toHaveLength(1);
    // A mesma chave com outro pedido é erro, nunca uma execução silenciosa do pedido errado.
    const other = await apiPost(
      t,
      '/api/products',
      { ...payload, supplier: 'dsers' },
      { cookie, key },
    );
    expect(other.statusCode).toBe(409);
  });

  it('o mesmo link não entra duas vezes enquanto uma execução dele está viva (os agentes custam dinheiro)', async () => {
    const link = `https://supplier.example/item/fridge-rack?dup=${(n += 1)}`;
    const first = await apiPost(
      t,
      '/api/products',
      { sourceUrl: link, supplier: 'cj' },
      { cookie },
    );
    const started = await rig.orchestrator.startFromEvent(
      await loadEvent(rig.pool, ProductSubmitResponse.parse(first.json()).eventId),
    );
    expect(started.started).toBe(true);
    const again = await apiPost(
      t,
      '/api/products',
      { sourceUrl: link, supplier: 'cj' },
      { cookie },
    );
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'product.already_in_progress' });
    // Depois que a execução termina, o link volta a poder entrar.
    const run = started.started ? started.runId : '';
    await rig.admin.query(
      `UPDATE workflow_runs SET state = 'cancelled', ended_at = now() WHERE id = $1`,
      [run],
    );
    const later = await apiPost(
      t,
      '/api/products',
      { sourceUrl: link, supplier: 'cj' },
      { cookie },
    );
    expect(later.statusCode).toBe(201);
  });

  it('logo depois do envio, antes de o orquestrador criar a execução, o mesmo link também é recusado', async () => {
    const link = `https://supplier.example/item/fridge-rack?dup=${(n += 1)}`;
    const first = await apiPost(
      t,
      '/api/products',
      { sourceUrl: link, supplier: 'cj' },
      { cookie },
    );
    expect(first.statusCode).toBe(201);
    // O orquestrador ainda não pegou o evento: não existe execução, o produto está em SUBMITTED. Sem este caso, um segundo envio
    // nos primeiros segundos passaria e os agentes (que custam dinheiro) rodariam duas vezes sobre o mesmo link.
    expect(
      await p.rows(
        'SELECT 1 FROM workflow_runs r JOIN products x ON x.id::text = r.subject_id WHERE x.source_url = $1',
        [link],
      ),
    ).toHaveLength(0);
    const again = await apiPost(
      t,
      '/api/products',
      { sourceUrl: link, supplier: 'cj' },
      { cookie },
    );
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: 'product.already_in_progress' });
    expect(await p.rows('SELECT 1 FROM products WHERE source_url = $1', [link])).toHaveLength(1);
  });

  it.each([
    ['link que não é http(s)', { sourceUrl: 'ftp://supplier.example/item/1', supplier: 'cj' }],
    ['link inválido', { sourceUrl: 'não é um link', supplier: 'cj' }],
    ['sem fornecedor', { sourceUrl: 'https://supplier.example/item/1' }],
    ['fornecedor vazio', { sourceUrl: 'https://supplier.example/item/1', supplier: '  ' }],
    [
      'custo negativo',
      { sourceUrl: 'https://supplier.example/item/1', supplier: 'cj', unitCostCents: -1 },
    ],
    [
      'custo fracionado',
      { sourceUrl: 'https://supplier.example/item/1', supplier: 'cj', unitCostCents: 6.1 },
    ],
    [
      'campo desconhecido',
      { sourceUrl: 'https://supplier.example/item/1', supplier: 'cj', stage: 'PUBLISHED' },
    ],
    [
      'notas enormes',
      { sourceUrl: 'https://supplier.example/item/1', supplier: 'cj', notes: 'x'.repeat(2001) },
    ],
  ])('recusa %s (400, problem+json) e não grava nada', async (_name, payload) => {
    const before = (await p.rows('SELECT 1 FROM products')).length;
    const res = await apiPost(t, '/api/products', payload, { cookie });
    expect(res.statusCode).toBe(400);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect((await p.rows('SELECT 1 FROM products')).length).toBe(before);
  });

  it('sem Idempotency-Key é recusado', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/products',
      headers: {
        cookie: `hfy_session=${cookie}`,
        origin: t.config.jarvisOrigin,
        'x-jarvis': '1',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ sourceUrl: 'https://supplier.example/item/1', supplier: 'cj' }),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'idempotency.key_required' });
  });
});

describe('o produto percorre o pipeline e o Jarvis lê cada aba', () => {
  let ctx: { productId: string; runId: string; proposalId: string };
  beforeAll(async () => {
    const launched = await launch({ notes: 'herói do Q4' });
    await p.drive(launched.runId);
    ctx = { ...launched, proposalId: await proposalOf(launched.runId) };
    await engine.evaluateProposal(ctx.proposalId);
  });

  it('Execuções: passos, tentativas, custo e o marcador de execução simulada', async () => {
    const res = await get(t, `/api/products/${ctx.productId}/runs`, cookie);
    expect(res.statusCode, res.body).toBe(200);
    const { items } = ProductRuns.parse(res.json());
    expect(items).toHaveLength(1);
    const run = items[0]!;
    expect(run).toMatchObject({
      id: ctx.runId,
      playbookId: 'PLB-SALES-001',
      state: 'waiting',
      currentStep: 'publish',
      blockReason: null,
      blockMessage: null,
      canCancel: true,
      canRetry: false,
      lastControl: null, // o dono nunca pediu nada sobre esta execução
    });
    expect(run.costUsdMicros).toBeGreaterThan(0);
    expect(run.steps.map((s) => [s.key, s.status])).toEqual([
      ['intel', 'succeeded'],
      ['competitors', 'succeeded'],
      ['approve_competitors', 'succeeded'],
      ['research', 'succeeded'],
      ['copy', 'succeeded'],
      ['assets', 'succeeded'],
      ['approve_assets', 'succeeded'],
      ['page', 'succeeded'],
      ['audit', 'succeeded'],
      ['publish', 'waiting'],
    ]);
    const intel = run.steps[0]!;
    expect(intel.label).toBe('TEST');
    expect(intel.task).toMatchObject({
      agent: 'A1',
      status: 'succeeded',
      simulated: true, // modo falso: sem sessão do SDK, nenhum modelo foi chamado
    });
    expect(intel.task?.promptVersion).toMatch(/^[0-9a-f]{12}$/);
    expect(intel.outputArtifact).toMatchObject({ kind: 'intel_brief', version: 1 });
    expect(run.steps[8]?.label).toBe('PASS');
    expect(run.steps[9]).toMatchObject({ proposalId: ctx.proposalId, task: null });
  });

  it('Fatos: chave, valor, classe e a página de onde veio; quantas frases da copy os citam', async () => {
    const res = await get(t, `/api/products/${ctx.productId}/facts`, cookie);
    expect(res.statusCode).toBe(200);
    const { items } = ProductFacts.parse(res.json());
    expect(items.length).toBeGreaterThan(5);
    expect(items.every((f) => f.supersededBy === null)).toBe(true);
    const sourced = items.find((f) => f.class === 'FACT' && f.evidence !== null);
    expect(sourced?.evidence?.url).toContain('supplier.example');
    expect(items.some((f) => f.citedBy > 0)).toBe(true);
  });

  it('Artefatos: todas as versões, quem produziu e se veio do modo falso', async () => {
    const res = await get(t, `/api/products/${ctx.productId}/artifacts`, cookie);
    const { items } = ProductArtifacts.parse(res.json());
    expect(items.map((a) => a.kind).sort()).toEqual([
      'copy',
      'evidence_pack', // a lista dos concorrentes (v1) e a extração (v2, D-20)
      'evidence_pack',
      'html',
      'intel_brief',
    ]);
    const html = items.find((a) => a.kind === 'html');
    expect(html).toMatchObject({ agent: 'A4', status: 'audited', simulated: true, version: 1 });
  });

  it('Página: o HTML sai sanitizado e cada linha vem ligada à frase da copy e aos fatos que a sustentam', async () => {
    const list = ProductArtifacts.parse(
      (await get(t, `/api/products/${ctx.productId}/artifacts`, cookie)).json(),
    );
    const htmlId = list.items.find((a) => a.kind === 'html')!.id;
    const res = await get(t, `/api/artifacts/${htmlId}`, cookie);
    expect(res.statusCode, res.body).toBe(200);
    const artifact = ArtifactDetail.parse(res.json());
    expect(artifact.kind).toBe('html');
    expect((artifact.content as { html: string }).html).not.toMatch(/<script|onerror|javascript:/i);
    expect(artifact.page?.copyArtifactId).not.toBeNull();
    const linked = artifact.page!.textRuns.filter((r) => r.claimId !== null);
    expect(linked.length).toBeGreaterThanOrEqual(3);
    expect(linked.every((r) => r.factIds.length > 0)).toBe(true);

    // Esses fatos existem e são do produto (o Jarvis mostra a lista ao passar o mouse na frase).
    const facts = ProductFacts.parse(
      (await get(t, `/api/products/${ctx.productId}/facts`, cookie)).json(),
    );
    const known = new Set(facts.items.map((f) => f.id));
    for (const run of linked) for (const id of run.factIds) expect(known.has(id)).toBe(true);
  });

  it('a copy traz as frases e os fatos delas', async () => {
    const list = ProductArtifacts.parse(
      (await get(t, `/api/products/${ctx.productId}/artifacts`, cookie)).json(),
    );
    const copyId = list.items.find((a) => a.kind === 'copy')!.id;
    const copy = ArtifactDetail.parse((await get(t, `/api/artifacts/${copyId}`, cookie)).json());
    expect(copy.claims.length).toBeGreaterThanOrEqual(8);
    expect(copy.claims.every((c) => c.factIds.length > 0)).toBe(true);
    expect(copy.page).toBeNull();
  });

  it('o Intel Brief e o Evidence Pack voltam como o contrato do agente os define', async () => {
    const list = ProductArtifacts.parse(
      (await get(t, `/api/products/${ctx.productId}/artifacts`, cookie)).json(),
    );
    for (const kind of ['intel_brief', 'evidence_pack'] as const) {
      const id = list.items.find((a) => a.kind === kind)!.id;
      const detail = ArtifactDetail.parse((await get(t, `/api/artifacts/${id}`, cookie)).json());
      expect(detail).toMatchObject({ kind, claims: [], page: null });
      expect(detail.content).toBeTypeOf('object');
    }
  });

  it('produto, artefato e proposta que não existem: 404; id malformado: 400', async () => {
    const ghost = '0190a7b0-0000-7000-8000-000000000000';
    for (const url of [
      `/api/products/${ghost}/runs`,
      `/api/products/${ghost}/facts`,
      `/api/products/${ghost}/artifacts`,
      `/api/artifacts/${ghost}`,
      `/api/proposals/${ghost}`,
      '/api/approvals/999999',
    ]) {
      const res = await get(t, url, cookie);
      expect(res.statusCode, url).toBe(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
    }
    expect((await get(t, '/api/products/xyz/runs', cookie)).statusCode).toBe(400);
    expect((await get(t, '/api/approvals/abc', cookie)).statusCode).toBe(400);
    expect((await get(t, '/api/approvals/0', cookie)).statusCode).toBe(400);
  });

  describe('o cartão da decisão', () => {
    // ADR-059 (G-202): o produto deste teste nasce pela rota de envio, então ainda NÃO existe na loja: o primeiro cartão é o de
    // criar o rascunho (a página vem depois que o produto existe lá).
    it('lista o cartão aberto com o resumo da página, o veredicto do Auditor e a política com os números', async () => {
      const res = await get(t, '/api/approvals?status=open', cookie);
      expect(res.statusCode, res.body).toBe(200);
      const page = ApprovalPage.parse(res.json());
      const card = page.items.find((c) => c.proposalId === ctx.proposalId)!;
      expect(card).toMatchObject({
        status: 'awaiting_approval',
        actionType: 'shopify.create_draft_product',
        risk: 'low',
        moneyAtRiskCents: 0,
        decision: null,
        defersLeft: 2,
        strongRequired: false,
        runId: ctx.runId,
      });
      expect(card.product).toMatchObject({ id: ctx.productId, stage: 'STAGED' });
      expect(card.summary).toMatchObject({ kind: 'publish_page', verdict: 'PASS', issueCount: 0 });
      expect((card.summary as { bytes: number }).bytes).toBeGreaterThan(500);
      expect(card.policy).toHaveLength(1);
      expect(card.policy[0]).toMatchObject({
        moment: 'request',
        decision: 'REQUIRE_APPROVAL',
        ruleIds: ['POL-DRAFT-001'],
      });
      expect(card.policy[0]?.facts['audit.verdict']).toBe('PASS');
      // Nenhuma condição falha: o cartão existe porque criar o rascunho NUNCA é liberado sozinho (nível 4).
      expect(card.policy[0]?.facts['product.in_store']).toBe(false);
      expect(card.policy[0]?.failed).toEqual([]);
      expect(card.rationale).toContain('não fica visível para clientes');
    });

    it('o mesmo cartão por código e a proposta com a decisão da política', async () => {
      const list = ApprovalPage.parse((await get(t, '/api/approvals', cookie)).json());
      const shortCode = list.items.find((c) => c.proposalId === ctx.proposalId)!.shortCode;
      const card = ApprovalCard.parse((await get(t, `/api/approvals/${shortCode}`, cookie)).json());
      expect(card.proposalId).toBe(ctx.proposalId);

      const proposal = ProposalDetail.parse(
        (await get(t, `/api/proposals/${ctx.proposalId}`, cookie)).json(),
      );
      expect(proposal).toMatchObject({
        id: ctx.proposalId,
        runId: ctx.runId,
        proposedBy: 'system',
        actionType: 'shopify.create_draft_product',
        status: 'awaiting_approval',
        action: null, // a execução é do M3
      });
      expect(proposal.approval?.shortCode).toBe(shortCode);
      expect(proposal.decisions).toHaveLength(1);
      expect(proposal.payload).toHaveProperty('htmlArtifactId');
    });

    it('a fila de cartões abertos vem ordenada pelo prazo e pagina por cursor, sem pular nem repetir', async () => {
      // Mais dois produtos no mesmo ponto, para ter o que paginar.
      const more: string[] = [];
      for (let i = 0; i < 2; i += 1) {
        const l = await launch();
        await p.drive(l.runId);
        const id = await proposalOf(l.runId);
        await engine.evaluateProposal(id);
        more.push(id);
      }
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let guard = 0; guard < 10; guard += 1) {
        const res = await get(
          t,
          `/api/approvals?status=open&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
          cookie,
        );
        const page = ApprovalPage.parse(res.json());
        expect(page.items.length).toBeLessThanOrEqual(2);
        seen.push(...page.items.map((c) => c.proposalId));
        cursor = page.nextCursor;
        if (!cursor) break;
      }
      expect(new Set(seen).size).toBe(seen.length);
      expect(seen).toEqual(expect.arrayContaining([ctx.proposalId, ...more]));
      const all = ApprovalPage.parse((await get(t, '/api/approvals?limit=100', cookie)).json());
      const deadlines = all.items.map((c) => c.expiresAt);
      expect(deadlines).toEqual([...deadlines].sort());
      // Limpa o que esta lista criou, para os próximos testes enxergarem só o seu.
      for (const id of more) {
        await rig.admin.query(`UPDATE proposals SET status = 'denied' WHERE id = $1`, [id]);
      }
    });

    it('o Núcleo conta os mesmos cartões abertos da fila, com a idade do mais antigo e o prazo que vence primeiro', async () => {
      const open = ApprovalPage.parse(
        (await get(t, '/api/approvals?status=open&limit=100', cookie)).json(),
      );
      expect(open.items.length).toBeGreaterThan(0);
      const overview = OverviewResponse.parse((await get(t, '/api/overview', cookie)).json());
      expect(overview.approvals.open).toBe(open.items.length);
      const times = (pick: (c: ApprovalCard) => string) =>
        open.items.map((c) => Date.parse(pick(c)));
      expect(Date.parse(overview.approvals.oldestRequestedAt as string)).toBe(
        Math.min(...times((c) => c.requestedAt)),
      );
      expect(Date.parse(overview.approvals.nextExpiresAt as string)).toBe(
        Math.min(...times((c) => c.expiresAt)),
      );
    });

    it('confirmar um fato entre o cartão e a aprovação NÃO derruba a aprovação: o valor é o mesmo', async () => {
      const facts = ProductFacts.parse(
        (await get(t, `/api/products/${ctx.productId}/facts`, cookie)).json(),
      );
      const target =
        facts.items.find((f) => f.class !== 'FACT' && f.verifiedBy === null && f.citedBy > 0) ??
        facts.items.find((f) => f.verifiedBy === null && f.citedBy > 0)!;
      const res = await apiPost(
        t,
        `/api/products/${ctx.productId}/facts/${target.id}/verify`,
        {},
        { cookie },
      );
      expect(res.statusCode, res.body).toBe(200);
      const body = FactVerifyResponse.parse(res.json());
      expect(body.replaced).toBe(target.id);
      expect(body.fact).toMatchObject({
        key: target.key,
        value: target.value,
        class: 'FACT',
        verifiedBy: 'operator',
        supersededBy: null,
      });

      // O antigo está no histórico, marcado como substituído; o ativo é só o novo.
      const live = ProductFacts.parse(
        (await get(t, `/api/products/${ctx.productId}/facts`, cookie)).json(),
      );
      expect(live.items.find((f) => f.id === target.id)).toBeUndefined();
      expect(live.items.find((f) => f.id === body.fact.id)).toBeDefined();
      const history = ProductFacts.parse(
        (await get(t, `/api/products/${ctx.productId}/facts?history=1`, cookie)).json(),
      );
      expect(history.items.find((f) => f.id === target.id)?.supersededBy).toBe(body.fact.id);

      // E o Ledger conta quem confirmou o quê.
      const [event] = await eventsOf(rig, 'fact.verified', ctx.productId);
      expect(event).toMatchObject({
        actor: 'operator',
        payload: { factId: body.fact.id, replacedFactId: target.id, key: target.key },
      });
      // Confirmar de novo (o antigo, já substituído, ou o novo, já confirmado) é recusado, nunca duplicado.
      const again = await apiPost(
        t,
        `/api/products/${ctx.productId}/facts/${target.id}/verify`,
        {},
        { cookie },
      );
      expect(again.statusCode).toBe(409);
      expect(again.json()).toMatchObject({ code: 'fact.superseded' });
      const already = await apiPost(
        t,
        `/api/products/${ctx.productId}/facts/${body.fact.id}/verify`,
        {},
        { cookie },
      );
      expect(already.json()).toMatchObject({ code: 'fact.already_verified' });
    });

    it('aprovar pelo Jarvis: a política roda de novo (a confirmação do fato não a anula) e a resposta fica no Ledger', async () => {
      const list = ApprovalPage.parse((await get(t, '/api/approvals', cookie)).json());
      const shortCode = list.items.find((c) => c.proposalId === ctx.proposalId)!.shortCode;
      const res = await apiPost(
        t,
        `/api/approvals/${shortCode}/decision`,
        { decision: 'approve', note: 'conferi a página' },
        { cookie },
      );
      expect(res.statusCode, res.body).toBe(200);
      expect(ApprovalDecisionResponse.parse(res.json())).toMatchObject({
        outcome: 'approved',
        shortCode,
        proposalId: ctx.proposalId,
        proposalStatus: 'approved',
        reason: null,
      });

      const card = ApprovalCard.parse((await get(t, `/api/approvals/${shortCode}`, cookie)).json());
      expect(card).toMatchObject({
        status: 'approved',
        decision: 'approve',
        decidedVia: 'jarvis',
        note: 'conferi a página',
      });
      expect(card.policy.map((d) => d.moment)).toEqual(['request', 'approval']);
      // Já decidido: sai da fila aberta e entra na lista de decididos.
      const open = ApprovalPage.parse((await get(t, '/api/approvals?status=open', cookie)).json());
      expect(open.items.find((c) => c.proposalId === ctx.proposalId)).toBeUndefined();
      const decided = ApprovalPage.parse(
        (await get(t, '/api/approvals?status=decided', cookie)).json(),
      );
      expect(decided.items.find((c) => c.proposalId === ctx.proposalId)).toBeDefined();

      // A segunda resposta (outra chave) recebe "já decidido".
      const second = await apiPost(
        t,
        `/api/approvals/${shortCode}/decision`,
        { decision: 'reject' },
        { cookie },
      );
      expect(second.statusCode).toBe(409);
      expect(second.json()).toMatchObject({ code: 'approval.already_decided' });
      // Nada foi executado, e a execução segue esperando o executor (M3).
      await rig.orchestrator.advance(ctx.runId);
      expect(await runOf(rig, ctx.runId)).toMatchObject({ state: 'waiting' });
    });
  });
});

describe('quando o pipeline para, o Jarvis recebe o motivo e pode repetir ou cancelar', () => {
  it('BLOCKED pelo Auditor: o motivo vem escrito, o retry e o cancel são pedidos ao orquestrador pelo Ledger', async () => {
    const { productId, runId } = await launch({ notes: 'fake:block' });
    await p.drive(runId);

    const { items } = ProductRuns.parse(
      (await get(t, `/api/products/${productId}/runs`, cookie)).json(),
    );
    const run = items[0]!;
    expect(run).toMatchObject({
      state: 'blocked',
      blockReason: 'audit_block',
      canRetry: true,
      canCancel: true,
    });
    expect(run.blockMessage).toContain('O Auditor vetou o conteúdo');
    expect(run.steps.at(-1)?.label).toBe('BLOCK');

    // Repetir: o pedido vai ao Ledger (202) e o orquestrador o cumpre ao receber o evento.
    const retry = await apiPost(
      t,
      `/api/runs/${runId}/retry`,
      { note: 'corrigi a política' },
      { cookie },
    );
    expect(retry.statusCode, retry.body).toBe(202);
    const accepted = RunControlResponse.parse(retry.json());
    expect(accepted).toMatchObject({ runId, command: 'retry' });
    const [event] = await eventsOf(rig, 'run.control_requested', productId);
    expect(event).toMatchObject({
      id: accepted.eventId,
      actor: 'operator',
      payload: { runId, command: 'retry', note: 'corrigi a política' },
    });
    const result = await rig.orchestrator.control(await loadEvent(rig.pool, accepted.eventId));
    expect(result).toMatchObject({ applied: true, command: 'retry' });
    const after = ProductRuns.parse(
      (await get(t, `/api/products/${productId}/runs`, cookie)).json(),
    );
    // O motivo e a frase do bloqueio saem junto com o bloqueio.
    expect(after.items[0]).toMatchObject({
      state: 'running',
      blockReason: null,
      blockMessage: null,
    });
    // A resposta do orquestrador ao pedido volta na execução: cumprido (G-62).
    expect(after.items[0]?.lastControl).toMatchObject({
      command: 'retry',
      applied: true,
      reason: null,
    });

    // Cancelar.
    const cancel = await apiPost(t, `/api/runs/${runId}/cancel`, { note: 'desisti' }, { cookie });
    expect(cancel.statusCode).toBe(202);
    await rig.orchestrator.control(
      await loadEvent(rig.pool, RunControlResponse.parse(cancel.json()).eventId),
    );
    expect(await runOf(rig, runId)).toMatchObject({ state: 'cancelled' });
    const done = ProductRuns.parse(
      (await get(t, `/api/products/${productId}/runs`, cookie)).json(),
    );
    expect(done.items[0]).toMatchObject({ state: 'cancelled', canCancel: false, canRetry: false });
    expect(done.items[0]?.lastControl).toMatchObject({ command: 'cancel', applied: true });

    // Pedir de novo o que já não dá: o orquestrador recusa e a recusa aparece, com o porquê, no Ledger e na execução.
    const again = await apiPost(t, `/api/runs/${runId}/cancel`, { note: 'de novo' }, { cookie });
    expect(again.statusCode).toBe(409); // a rota já confere o estado antes de pedir
    await rig.orchestrator.control(
      await loadEvent(
        rig.pool,
        (
          await emit(rig.api, {
            type: 'run.control_requested',
            subject: { type: 'product', id: productId },
            actor: 'operator',
            payload: { runId, command: 'cancel', note: 'de novo' },
          })
        ).id,
      ),
    );
    const refused = ProductRuns.parse(
      (await get(t, `/api/products/${productId}/runs`, cookie)).json(),
    );
    expect(refused.items[0]?.lastControl).toMatchObject({
      command: 'cancel',
      applied: false,
      reason: 'not_active',
    });
  });

  it('o retry só vale para uma execução bloqueada, e nunca para o teto de custo; cancelar só o que está vivo', async () => {
    const { runId } = await launch();
    const running = await apiPost(t, `/api/runs/${runId}/retry`, {}, { cookie });
    expect(running.statusCode).toBe(409);
    expect(running.json()).toMatchObject({ code: 'run.not_blocked' });

    await rig.admin.query(
      `UPDATE workflow_runs SET state = 'blocked', block_reason = 'cost_cap' WHERE id = $1`,
      [runId],
    );
    const capped = await apiPost(t, `/api/runs/${runId}/retry`, {}, { cookie });
    expect(capped.json()).toMatchObject({ code: 'run.cost_cap' });
    const view = ProductRuns.parse(
      (
        await get(
          t,
          `/api/products/${(await runOf(rig, runId)) && (await p.rows<{ subject_id: string }>('SELECT subject_id FROM workflow_runs WHERE id = $1', [runId]))[0]?.subject_id}/runs`,
          cookie,
        )
      ).json(),
    );
    expect(view.items[0]).toMatchObject({ canRetry: false, canCancel: true });

    await rig.admin.query(
      `UPDATE workflow_runs SET state = 'done', ended_at = now() WHERE id = $1`,
      [runId],
    );
    const finished = await apiPost(t, `/api/runs/${runId}/cancel`, {}, { cookie });
    expect(finished.statusCode).toBe(409);
    expect(finished.json()).toMatchObject({ code: 'run.not_active' });

    const ghost = await apiPost(
      t,
      '/api/runs/0190a7b0-0000-7000-8000-000000000000/cancel',
      {},
      { cookie },
    );
    expect(ghost.statusCode).toBe(404);
    expect(ghost.json()).toMatchObject({ code: 'run.not_found' });
    expect((await apiPost(t, '/api/runs/não-é-id/retry', {}, { cookie })).statusCode).toBe(400);
  });

  it('o cartão voltou a "voided": aprovar com o kill switch no nível 3 devolve 200 com o motivo, e a aprovação não executa nada', async () => {
    const { runId } = await launch();
    await p.drive(runId);
    const proposalId = await proposalOf(runId);
    await engine.evaluateProposal(proposalId);
    const list = ApprovalPage.parse((await get(t, '/api/approvals', cookie)).json());
    const shortCode = list.items.find((c) => c.proposalId === proposalId)!.shortCode;

    await rig.admin.query(`UPDATE killswitch SET level = 3 WHERE id = 1`);
    try {
      const res = await apiPost(
        t,
        `/api/approvals/${shortCode}/decision`,
        { decision: 'approve' },
        { cookie },
      );
      expect(res.statusCode, res.body).toBe(200);
      const body = ApprovalDecisionResponse.parse(res.json());
      expect(body).toMatchObject({
        outcome: 'voided',
        proposalStatus: 'denied',
        ruleIds: ['KILL-3'],
      });
      expect(body.reason).toContain('Aprovação anulada');
    } finally {
      await rig.admin.query(`UPDATE killswitch SET level = 0 WHERE id = 1`);
    }
    const proposal = ProposalDetail.parse(
      (await get(t, `/api/proposals/${proposalId}`, cookie)).json(),
    );
    expect(proposal.status).toBe('denied');
    expect(proposal.decisions.map((d) => [d.moment, d.decision])).toEqual([
      ['request', 'REQUIRE_APPROVAL'],
      ['approval', 'DENY'],
    ]);
  });
});

describe('valor em risco e confirmação forte', () => {
  it('acima de US$ 100, aprovar exige a passkey recente (403); com ela, vale', async () => {
    const id = (await p.rows<{ id: string }>('SELECT gen_random_uuid() AS id'))[0]?.id as string;
    await rig.api.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'operator', 'klaviyo.send_campaign', '{}', '{}', 'campanha de teste', 'high', 25000, now() + interval '1 day')`,
      [id],
    );
    await engine.evaluateProposal(id);
    const list = ApprovalPage.parse((await get(t, '/api/approvals', cookie)).json());
    const card = list.items.find((c) => c.proposalId === id)!;
    expect(card).toMatchObject({
      strongRequired: true,
      moneyAtRiskCents: 25_000,
      summary: { kind: 'generic' },
    });

    await rig.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
    const weak = await apiPost(
      t,
      `/api/approvals/${card.shortCode}/decision`,
      { decision: 'approve' },
      { cookie },
    );
    expect(weak.statusCode).toBe(403);
    expect(weak.json()).toMatchObject({ code: 'auth.recent_passkey_required' });

    expect((await reauth(t, cookie, phone)).statusCode).toBe(200);
    const strong = await apiPost(
      t,
      `/api/approvals/${card.shortCode}/decision`,
      { decision: 'approve' },
      { cookie },
    );
    expect(strong.statusCode, strong.body).toBe(200);
    expect(ApprovalDecisionResponse.parse(strong.json()).outcome).toBe('approved');
  });

  it('adiar e rejeitar nunca pedem a passkey; o corpo inválido é 400', async () => {
    const id = (await p.rows<{ id: string }>('SELECT gen_random_uuid() AS id'))[0]?.id as string;
    await rig.api.query(
      `INSERT INTO proposals (id, proposed_by, action_type, target, payload, rationale, risk, money_at_risk_cents, expires_at)
       VALUES ($1, 'operator', 'klaviyo.send_campaign', '{}', '{}', 'campanha de teste', 'high', 25000, now() + interval '1 day')`,
      [id],
    );
    await engine.evaluateProposal(id);
    const list = ApprovalPage.parse((await get(t, '/api/approvals', cookie)).json());
    const shortCode = list.items.find((c) => c.proposalId === id)!.shortCode;
    await rig.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);

    expect(
      (await apiPost(t, `/api/approvals/${shortCode}/decision`, { decision: 'talvez' }, { cookie }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await apiPost(
          t,
          `/api/approvals/${shortCode}/decision`,
          { decision: 'approve', extra: 1 },
          { cookie },
        )
      ).statusCode,
    ).toBe(400);
    const defer = await apiPost(
      t,
      `/api/approvals/${shortCode}/decision`,
      { decision: 'defer', note: 'depois' },
      { cookie },
    );
    expect(ApprovalDecisionResponse.parse(defer.json()).outcome).toBe('deferred');
    const card = ApprovalCard.parse((await get(t, `/api/approvals/${shortCode}`, cookie)).json());
    expect(card).toMatchObject({ decision: 'defer', defersLeft: 1, status: 'awaiting_approval' });
    const reject = await apiPost(
      t,
      `/api/approvals/${shortCode}/decision`,
      { decision: 'reject' },
      { cookie },
    );
    expect(ApprovalDecisionResponse.parse(reject.json())).toMatchObject({
      outcome: 'rejected',
      proposalStatus: 'rejected',
    });
  });
});
