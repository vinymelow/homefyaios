/**
 * M6 · T-608 · `POST /api/products/:id/ads/plan`: o pedido do plano de teste de anúncios pela API. É um PEDIDO (um evento no Ledger,
 * `ads.plan.requested`): a rota confere AGORA, em português, o que impediria o plano (INV-011: sem taxas e tetos do dono, sem criativo
 * aprovado, fora de AD_TEST_READY ou com plano já andando, a resposta é 409 e nenhum evento nasce) e o orquestrador abre a execução ao
 * receber o evento. Postgres 17 real, o mesmo `buildServer` de produção. Nada é criado na Meta.
 */
import { AdsPlanRequestResponse } from '@homefy/contracts/ads';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEvent } from '../../src/ledger/event-job';
import {
  CAPS,
  ECONOMICS,
  clearAdLimits,
  readyForAds,
  seedAdAccount,
  setAdLimits,
} from '../ads/plan-support';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, registerFirstPasskey } from '../auth/flows';
import { createRig, eventsOf, runOf, seedProduct, submit, type Rig } from '../orchestrator/rig';
import { createTestApp, type TestApp } from './app';

let rig: Rig;
let t: TestApp;
let cookie: string;

beforeAll(async () => {
  rig = await createRig();
  t = await createTestApp({ db: rig.db });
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
beforeEach(async () => {
  await clearAdLimits(rig);
  await setAdLimits(rig, { ...ECONOMICS, ...CAPS });
  await seedAdAccount(rig);
});

const ask = (productId: string, body: unknown = {}, key?: string) =>
  apiPost(t, `/api/products/${productId}/ads/plan`, body, { cookie, key });
const problem = (res: { json(): unknown }): { code: string; detail: string } =>
  res.json() as { code: string; detail: string };

describe('autenticação e forma do pedido', () => {
  it('exige sessão; produto inexistente é 404; corpo com campo a mais ou nota vazia é recusado', async () => {
    const id = '0190a7b0-0000-7000-8000-000000000000';
    expect((await apiPost(t, `/api/products/${id}/ads/plan`, {}, {})).statusCode).toBe(401);
    const missing = await ask(id);
    expect(missing.statusCode).toBe(404);
    expect(problem(missing).code).toBe('product.not_found');
    const { productId } = await readyForAds(rig);
    expect((await ask(productId, { account: 'act_1' })).statusCode).toBe(400);
    expect((await ask(productId, { note: '' })).statusCode).toBe(400);
    expect(await eventsOf(rig, 'ads.plan.requested', productId)).toEqual([]);
  });
});

describe('recusas em português, sem evento (INV-011)', () => {
  it('sem as taxas e os tetos do dono: 409 com o nome do que falta', async () => {
    const { productId } = await readyForAds(rig);
    await clearAdLimits(rig);
    const res = await ask(productId);
    expect(res.statusCode).toBe(409);
    expect(problem(res).code).toBe('ads.not_ready');
    expect(problem(res).detail).toContain('ads.economics.payment_fee_bps');
    expect(await eventsOf(rig, 'ads.plan.requested', productId)).toEqual([]);
  });

  it('sem criativo aprovado, ou fora de AD_TEST_READY', async () => {
    const { productId } = await readyForAds(rig, { creatives: false });
    const noCreative = await ask(productId);
    expect(noCreative.statusCode).toBe(409);
    expect(problem(noCreative).detail).toContain('criativo aprovado');

    const early = await seedProduct(rig);
    await submit(rig, early);
    const res = await ask(early);
    expect(res.statusCode).toBe(409);
    expect(problem(res).code).toBe('ads.bad_stage');
  });
});

describe('o pedido válido', () => {
  it('responde 202 com o evento, e o orquestrador abre a execução PLB-ADS-001 ao recebê-lo', async () => {
    const { productId } = await readyForAds(rig);
    const res = await ask(productId, { note: 'só o conceito 1 por enquanto' });
    expect(res.statusCode).toBe(202);
    const body = AdsPlanRequestResponse.parse(res.json());
    expect(body.productId).toBe(productId);

    const events = await eventsOf(rig, 'ads.plan.requested', productId);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toEqual({ source: 'owner', note: 'só o conceito 1 por enquanto' });
    expect(events[0]!.actor).toBe('operator');

    const started = await rig.orchestrator.startFromEvent(await loadEvent(rig.pool, body.eventId));
    expect(started.started).toBe(true);
    if (started.started) {
      expect(await runOf(rig, started.runId)).toMatchObject({ state: 'running' });
    }

    // Com o plano andando, outro pedido é recusado com a frase certa.
    const again = await ask(productId);
    expect(again.statusCode).toBe(409);
    expect(problem(again).code).toBe('ads.plan_already_in_progress');
  });

  it('o mesmo Idempotency-Key devolve a mesma resposta e não emite outro evento', async () => {
    const { productId } = await readyForAds(rig);
    const key = '0190a7b0-aaaa-7000-8000-000000000001';
    const first = await ask(productId, {}, key);
    const second = await ask(productId, {}, key);
    expect(first.statusCode).toBe(202);
    expect(second.json()).toEqual(first.json());
    expect(await eventsOf(rig, 'ads.plan.requested', productId)).toHaveLength(1);
  });
});
