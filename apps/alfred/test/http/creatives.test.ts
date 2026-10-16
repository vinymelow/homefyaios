/**
 * M5 · T-508 · `POST /api/products/:id/creatives`: o pedido de uma rodada de criativos pela API. É um PEDIDO (um evento no Ledger,
 * `creatives.requested`), como cancelar e repetir uma execução: a rota confere AGORA, em português, o que impediria a rodada (nada é
 * gasto à toa), e o orquestrador abre a execução ao receber o evento. Postgres 17 real, o mesmo `buildServer` de produção.
 *
 * INV-011: sem os três tetos do dono, sem a licença comercial do provedor (P3) ou sem página no ar, a resposta é 409 e nenhum evento
 * nasce. INV-013: o provedor falso só existe com conectores falsos.
 */
import { CreativesRequestResponse } from '@homefy/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseVideoProviders } from '../../src/creatives/video-providers';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { loadEvent } from '../../src/ledger/event-job';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, newKey, registerFirstPasskey } from '../auth/flows';
import { pipelineFor } from '../agents/support';
import { GENEROUS, clearCaps, publishedProduct, setCaps } from '../creatives/run-support';
import { createRig, eventsOf, runOf, type Rig } from '../orchestrator/rig';
import { readFileSync } from 'node:fs';
import { knowledgePath } from '../../src/lib/resources';
import { createTestApp, type TestApp } from './app';

let rig: Rig;
let t: TestApp;
let p: ReturnType<typeof pipelineFor>;
let cookie: string;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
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

const ask = (productId: string, body: unknown = { providers: ['fake'] }, key?: string) =>
  apiPost(t, `/api/products/${productId}/creatives`, body, { cookie, key });

const problem = (res: { json(): unknown }): { code: string; detail: string } =>
  res.json() as { code: string; detail: string };

describe('autenticação e forma do pedido', () => {
  it('exige sessão, CSRF e Idempotency-Key', async () => {
    const id = '0190a7b0-0000-7000-8000-000000000000';
    const noSession = await apiPost(t, `/api/products/${id}/creatives`, {}, {});
    expect(noSession.statusCode).toBe(401);
    const noKey = await t.app.inject({
      method: 'POST',
      url: `/api/products/${id}/creatives`,
      headers: {
        origin: t.config.jarvisOrigin,
        'content-type': 'application/json',
        cookie: `hfy_session=${cookie}`,
      },
      payload: '{}',
    });
    expect([400, 403]).toContain(noKey.statusCode);
  });

  it('produto que não existe é 404; corpo com campo a mais ou nota vazia é recusado', async () => {
    const missing = await ask('0190a7b0-0000-7000-8000-000000000000');
    expect(missing.statusCode).toBe(404);
    expect(problem(missing).code).toBe('product.not_found');
    const { productId } = await publishedProduct(rig, p);
    await setCaps(rig, GENEROUS);
    expect((await ask(productId, { providers: ['fake'], extra: 1 })).statusCode).toBe(400);
    expect((await ask(productId, { providers: ['fake'], note: '' })).statusCode).toBe(400);
    expect((await ask(productId, { providers: [] })).statusCode).toBe(400);
    expect((await ask(productId, { providers: ['fake', 'kling', 'veo'] })).statusCode).toBe(400);
    expect(await eventsOf(rig, 'creatives.requested', productId)).toEqual([]);
  });
});

describe('o pedido que faz sentido', () => {
  it('um produto no ar, com os tetos definidos: 202, o evento do dono no Ledger e o orquestrador abre a rodada', async () => {
    const { productId } = await publishedProduct(rig, p);
    await setCaps(rig, GENEROUS);
    const res = await ask(productId, { providers: ['fake'], note: 'mais calor nas falas' });
    expect(res.statusCode, res.body).toBe(202);
    const accepted = CreativesRequestResponse.parse(res.json());
    expect(accepted).toMatchObject({ productId, providers: ['fake'] });

    const [event] = await eventsOf(rig, 'creatives.requested', productId);
    expect(event).toMatchObject({
      id: accepted.eventId,
      actor: 'operator',
      payload: { source: 'owner', providers: ['fake'], note: 'mais calor nas falas' },
    });
    const started = await rig.orchestrator.startFromEvent(
      await loadEvent(rig.pool, accepted.eventId),
    );
    expect(started.started).toBe(true);
    const run = await runOf(rig, (started as { runId: string }).runId);
    expect(run).toMatchObject({ state: 'running', current_step: 'brief' });
  });

  it('Idempotency-Key: o mesmo pedido devolve a mesma resposta sem novo evento; a mesma chave com outro pedido é recusada', async () => {
    const { productId } = await publishedProduct(rig, p);
    await setCaps(rig, GENEROUS);
    const key = newKey();
    const first = await ask(productId, { providers: ['fake'] }, key);
    const again = await ask(productId, { providers: ['fake'] }, key);
    expect(first.statusCode).toBe(202);
    expect(again.statusCode).toBe(202);
    expect(again.json()).toEqual(first.json());
    expect(await eventsOf(rig, 'creatives.requested', productId)).toHaveLength(1);
    const other = await ask(productId, { providers: ['fake'], note: 'outro pedido' }, key);
    expect(other.statusCode).toBe(409);
    expect(await eventsOf(rig, 'creatives.requested', productId)).toHaveLength(1);
  });

  it('sem `providers` vale o padrão de creatives.yaml (o Kling), que nasce sem a licença: 409 dizendo qual (P3)', async () => {
    const { productId } = await publishedProduct(rig, p);
    await setCaps(rig, GENEROUS);
    const res = await ask(productId, {});
    expect(res.statusCode).toBe(409);
    expect(problem(res)).toMatchObject({ code: 'creatives.provider_not_licensed' });
    expect(problem(res).detail).toMatch(
      /O provedor kling ainda não tem o uso comercial confirmado/,
    );
    expect(await eventsOf(rig, 'creatives.requested', productId)).toEqual([]);
  });
});

describe('o que impede a rodada (409, em português, sem evento e sem gasto)', () => {
  it('a rodada que já anda: não abre outra, mesmo com o estágio já em CREATIVE_BRIEF', async () => {
    const { productId } = await publishedProduct(rig, p);
    await setCaps(rig, GENEROUS);
    const first = await ask(productId);
    await rig.orchestrator.startFromEvent(
      await loadEvent(rig.pool, CreativesRequestResponse.parse(first.json()).eventId),
    );
    const second = await ask(productId);
    expect(second.statusCode).toBe(409);
    expect(problem(second).code).toBe('creatives.already_in_progress');
    expect(await eventsOf(rig, 'creatives.requested', productId)).toHaveLength(1);
  });

  it('a página ainda não está no ar (STAGED)', async () => {
    const staged = await p.submitRack();
    await p.drive(staged.runId);
    await setCaps(rig, GENEROUS);
    const res = await ask(staged.productId);
    expect(res.statusCode).toBe(409);
    expect(problem(res)).toMatchObject({ code: 'creatives.bad_stage' });
    expect(problem(res).detail).toContain('criativos só depois de a página estar no ar');
  });

  it('faltam os tetos do dono: diz quais e nenhum evento nasce', async () => {
    const { productId } = await publishedProduct(rig, p);
    await clearCaps(rig);
    await setCaps(rig, { video: 600 });
    const res = await ask(productId);
    expect(res.statusCode).toBe(409);
    expect(problem(res)).toMatchObject({ code: 'creatives.caps_missing' });
    expect(problem(res).detail).toContain('o teto de IA do dia, o teto de IA por produto');
    expect(await eventsOf(rig, 'creatives.requested', productId)).toEqual([]);
    await setCaps(rig, GENEROUS);
  });

  it('dois provedores sem nenhuma duração em comum (Kling 5 ou 10 s, Veo 4, 6 ou 8 s): o bake-off não tem o que pedir', async () => {
    const licensed = readFileSync(knowledgePath('ops', 'video-providers.yaml'), 'utf8')
      .replace(/(\n {2}kling:\n {4}commercial_use_ok:) false/, '$1 true')
      .replace(/(\n {2}veo:\n {4}commercial_use_ok:) false/, '$1 true');
    const local = await createTestApp({
      db: rig.db,
      extra: { videoProviders: parseVideoProviders(licensed) },
    });
    try {
      const { productId } = await publishedProduct(rig, p);
      await setCaps(rig, GENEROUS);
      const res = await apiPost(
        local,
        `/api/products/${productId}/creatives`,
        { providers: ['kling', 'veo'] },
        { cookie },
      );
      // o cookie vale para o outro servidor: a sessão está no mesmo banco
      expect(res.statusCode, res.body).toBe(409);
      expect(problem(res)).toMatchObject({ code: 'creatives.no_common_length' });
      expect(await eventsOf(rig, 'creatives.requested', productId)).toEqual([]);
    } finally {
      await local.close();
    }
  });

  it('o mesmo provedor duas vezes não é bake-off', async () => {
    const { productId } = await publishedProduct(rig, p);
    await setCaps(rig, GENEROUS);
    const res = await ask(productId, { providers: ['fake', 'fake'] });
    expect(res.statusCode).toBe(400);
    expect(problem(res).code).toBe('creatives.providers_repeated');
  });
});

describe('INV-013 · o provedor falso só existe com conectores falsos', () => {
  it('com conectores reais o pedido do provedor falso é recusado (e o do padrão segue as regras de licença)', async () => {
    const real = await createTestApp({ db: rig.db, config: { connectorsMode: 'real' } });
    try {
      const { productId } = await publishedProduct(rig, p);
      await setCaps(rig, GENEROUS);
      const res = await apiPost(
        real,
        `/api/products/${productId}/creatives`,
        { providers: ['fake'] },
        { cookie },
      );
      expect(res.statusCode, res.body).toBe(400);
      expect(problem(res).code).toBe('creatives.provider_not_allowed');
      expect(await eventsOf(rig, 'creatives.requested', productId)).toEqual([]);
    } finally {
      await real.close();
    }
    expect(loadVideoProviders().get('fake').commercial_use_ok).toBe(true); // o arquivo existe, mas só vale com conectores falsos
  });
});

describe('o produto sem o que o Diretor de Criação lê', () => {
  it('no ar mas sem o Intel Brief, ou sem nenhum envio: 409 com o motivo, sem evento', async () => {
    const bare = await rig.admin.query<{ id: string }>(
      `INSERT INTO products (id, title, stage) VALUES (gen_random_uuid(), 'Sem envio', 'PUBLISHED') RETURNING id`,
    );
    const id = bare.rows[0]!.id;
    await setCaps(rig, GENEROUS);
    const res = await ask(id);
    expect(res.statusCode).toBe(409);
    expect(problem(res).code).toBe('creatives.no_intake');
    expect((await get(t, `/api/products/${id}/runs`, cookie)).statusCode).toBe(200);
  });
});
