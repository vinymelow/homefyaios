/**
 * A porta dos concorrentes (M5a, T-524; ADR-044 §5; D-20), de ponta a ponta no nível das rotas e do orquestrador: o A2 LISTA quem anuncia
 * o produto (nenhuma página de concorrente é lida), o dono vê a lista num cartão e MARCA quais seguir, e a extração roda SÓ nos marcados.
 * Postgres e fila reais; o modelo é o dos roteiros.
 *   INV-002  o efeito É a aprovação: sem ela, nenhuma página de concorrente é lida; a escolha fica no registro do cartão;
 *   INV-004  os endereços são dado; a ferramenta recusa o que o dono não marcou, qualquer que seja o pedido do modelo;
 *   INV-009  a decisão e a escolha ficam no banco e no Ledger;
 *   INV-011  sem resposta, rejeitada ou com escolha inválida, nada é extraído.
 */
import { ApprovalCard, ApprovalDecisionResponse, ProductSubmitResponse } from '@homefy/contracts';
import { AgentJob, EvidencePack } from '@homefy/contracts/agents';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEvent } from '../../src/ledger/event-job';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { NOW, pipelineFor, RACK } from '../agents/support';
import { createTestApp, type TestApp } from '../http/app';
import { agentJobs, createRig, lastStep, runOf, type Rig } from '../orchestrator/rig';

let rig: Rig;
let t: TestApp;
let p: ReturnType<typeof pipelineFor>;
let engine: PolicyEngine;
let cookie: string;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
  engine = new PolicyEngine({ pool: rig.api, config: loadPolicyConfig(), clock: () => NOW });
  t = await createTestApp({ db: rig.db, extra: { engine } });
  const phone = new SoftwareAuthenticator({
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
/** O dono envia o produto e o A2 LISTA: a execução para no cartão dos concorrentes, esperando o dono. */
async function listed(): Promise<{
  productId: string;
  runId: string;
  shortCode: number;
  urls: string[];
}> {
  n += 1;
  const res = await apiPost(
    t,
    '/api/products',
    { sourceUrl: `${RACK}?gate=${n}`, supplier: 'cj', unitCostCents: 610, notes: '' },
    { cookie },
  );
  expect(res.statusCode, res.body).toBe(201);
  const body = ProductSubmitResponse.parse(res.json());
  const started = await rig.orchestrator.startFromEvent(await loadEvent(rig.pool, body.eventId));
  if (!started.started) throw new Error(`a execução não iniciou: ${started.reason}`);
  const { runId } = started;
  await p.driveTo(runId, 'competitors');
  await p.step(runId); // o A2 lista; o orquestrador abre o passo da porta
  const proposal = (
    await p.rows<{ id: string; payload: { urls: string[] } }>(
      `SELECT id, payload FROM proposals WHERE run_id = $1 AND action_type = 'research.approve_competitors'`,
      [runId],
    )
  )[0];
  if (!proposal) throw new Error('a porta não abriu o cartão');
  await engine.evaluateProposal(proposal.id);
  const card = (
    await p.rows<{ short_code: number }>(
      'SELECT short_code FROM approvals WHERE proposal_id = $1',
      [proposal.id],
    )
  )[0];
  return {
    productId: body.productId,
    runId,
    shortCode: card?.short_code as number,
    urls: proposal.payload.urls,
  };
}

/** O prazo já passou (o banco não deixa ENCURTAR um prazo: só o administrador, num teste, desliga o gatilho por um instante). */
async function pastDue(runId: string): Promise<void> {
  await rig.admin.query('ALTER TABLE proposals DISABLE TRIGGER proposals_guard');
  try {
    await rig.admin.query(
      `UPDATE proposals SET created_at = now() - interval '2 minutes', expires_at = now() - interval '1 minute'
        WHERE run_id = $1 AND action_type = 'research.approve_competitors'`,
      [runId],
    );
  } finally {
    await rig.admin.query('ALTER TABLE proposals ENABLE TRIGGER proposals_guard');
  }
}

const decide = (shortCode: number, body: Record<string, unknown>) =>
  apiPost(t, `/api/approvals/${shortCode}/decision`, body, { cookie });

const competitorEvidence = async (productId: string): Promise<string[]> =>
  (
    await p.rows<{ url: string }>(
      `SELECT url FROM evidence WHERE product_id = $1 AND kind = 'competitor'`,
      [productId],
    )
  ).map((r) => r.url);

describe('o A2 lista e o dono vê o cartão, antes de qualquer página ser lida', () => {
  it('a lista é a versão 1 do pacote (fase `candidates`), nenhuma página de concorrente foi lida, e a execução espera o dono', async () => {
    const { productId, runId, urls } = await listed();
    const packs = (await p.artifactsOf(productId)).filter((a) => a.kind === 'evidence_pack');
    expect(packs).toHaveLength(1);
    const pack = EvidencePack.parse(packs[0]?.content);
    expect(pack).toMatchObject({ phase: 'candidates', competitors: [] });
    expect(pack.candidates.map((c) => c.url)).toEqual(urls);
    expect(await competitorEvidence(productId)).toEqual([]); // D-20: nada foi extraído
    expect(await lastStep(rig, runId)).toMatchObject({
      key: 'approve_competitors',
      status: 'waiting',
    });
    expect((await runOf(rig, runId)).state).toBe('waiting');
  });

  it('o cartão (`competitor_set`) traz a lista na ordem do cartão e a política pede o dono', async () => {
    const { shortCode, urls } = await listed();
    const res = await get(t, `/api/approvals/${shortCode}`, cookie);
    expect(res.statusCode, res.body).toBe(200);
    const card = ApprovalCard.parse(res.json());
    expect(card).toMatchObject({
      actionType: 'research.approve_competitors',
      status: 'awaiting_approval',
      moneyAtRiskCents: 0,
      decision: null,
      selection: null,
      strongRequired: false,
    });
    expect(card.policy[0]).toMatchObject({
      decision: 'REQUIRE_APPROVAL',
      ruleIds: ['POL-COMPETITORS-001'],
    });
    expect(card.summary.kind).toBe('competitor_set');
    if (card.summary.kind === 'competitor_set') {
      expect(card.summary.competitors?.map((c) => c.url)).toEqual(urls);
    }
  });
});

describe('o dono marca quais seguir', () => {
  it('só o marcado: a escolha fica no cartão, o job do A2 leva SÓ esse endereço e só essa página é lida', async () => {
    const { productId, runId, shortCode, urls } = await listed();
    expect(urls.length).toBeGreaterThanOrEqual(2);
    const res = await decide(shortCode, { decision: 'approve', selection: [2] });
    expect(res.statusCode, res.body).toBe(200);
    expect(ApprovalDecisionResponse.parse(res.json()).outcome).toBe('approved');
    expect(
      (
        await p.rows<{ selection: number[] }>(
          'SELECT selection FROM approvals WHERE short_code = $1',
          [shortCode],
        )
      )[0]?.selection,
    ).toEqual([2]);

    await rig.orchestrator.advance(runId);
    const step = await lastStep(rig, runId);
    expect(step).toMatchObject({ key: 'research', status: 'queued' });
    const job = AgentJob.parse(
      (await agentJobs(rig)).find((j) => j.singleton_key === step.id)?.data,
    );
    expect(job.competitorSelection).toEqual({ urls: [urls[1]] });

    await p.step(runId); // o A2 extrai
    expect(await competitorEvidence(productId)).toHaveLength(1);
    const extracted = (await p.artifactsOf(productId))
      .filter((a) => a.kind === 'evidence_pack')
      .sort((a, b) => b.version - a.version)[0];
    const pack = EvidencePack.parse(extracted?.content);
    expect(pack.phase).toBe('extracted');
    expect(pack.competitors).toHaveLength(1);
    expect(pack.competitors[0]?.url).toContain('stackable-fridge-shelf');
    expect(pack.candidates).toEqual([]);
  });

  it('sem escolha, valem todos os listados', async () => {
    const { runId, shortCode, urls } = await listed();
    expect((await decide(shortCode, { decision: 'approve' })).statusCode).toBe(200);
    await rig.orchestrator.advance(runId);
    const step = await lastStep(rig, runId);
    const job = AgentJob.parse(
      (await agentJobs(rig)).find((j) => j.singleton_key === step.id)?.data,
    );
    expect(job.competitorSelection?.urls).toEqual(urls);
  });

  it('número fora do cartão, ou escolha em quem rejeita, é recusado e o cartão continua aberto', async () => {
    const { shortCode, urls } = await listed();
    const tooBig = await decide(shortCode, { decision: 'approve', selection: [urls.length + 1] });
    expect(tooBig.statusCode, tooBig.body).toBe(400);
    expect(tooBig.json()).toMatchObject({ code: 'approval.selection_invalid' });
    const onReject = await decide(shortCode, { decision: 'reject', selection: [1] });
    expect(onReject.statusCode).toBe(400);
    expect(onReject.json()).toMatchObject({ code: 'approval.selection_not_allowed' });
    const card = ApprovalCard.parse((await get(t, `/api/approvals/${shortCode}`, cookie)).json());
    expect(card).toMatchObject({ status: 'awaiting_approval', decision: null, selection: null });
  });
});

describe('sem aprovação nada é extraído (INV-011)', () => {
  it('rejeitado: a execução para em BLOCKED com o motivo e nenhuma página de concorrente é lida', async () => {
    const { productId, runId, shortCode } = await listed();
    expect(
      (await decide(shortCode, { decision: 'reject', note: 'são todos marketplaces' })).statusCode,
    ).toBe(200);
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_rejected',
    });
    expect((await lastStep(rig, runId)).key).not.toBe('research');
    expect(await competitorEvidence(productId)).toEqual([]);
  });

  it('o prazo vence sem resposta: a execução para e nada é extraído', async () => {
    const { productId, runId } = await listed();
    await pastDue(runId);
    expect(await engine.expireDue()).toBeGreaterThanOrEqual(1);
    await rig.orchestrator.advance(runId);
    expect(await runOf(rig, runId)).toMatchObject({
      state: 'blocked',
      block_reason: 'proposal_expired',
    });
    expect(await competitorEvidence(productId)).toEqual([]);
  });

  it('a aprovação decidida não vira "venceu sem resposta" (o efeito É a aprovação)', async () => {
    const { runId, shortCode } = await listed();
    await decide(shortCode, { decision: 'approve' });
    await pastDue(runId);
    await engine.expireDue();
    const status = (
      await p.rows<{ status: string }>(
        `SELECT status FROM proposals WHERE run_id = $1 AND action_type = 'research.approve_competitors'`,
        [runId],
      )
    )[0]?.status;
    expect(status).toBe('approved');
  });
});
