/**
 * A tela Agentes pela API (M11; ADR-049 §6 e §7; ROADMAP T-1108, T-1109). Postgres real, o mesmo `buildServer` de produção.
 *   - `GET /api/agents` e `GET /api/agents/:id`: a ficha lida do código (ferramentas do registro, o que não tem, conhecimento) e do banco.
 *   - "Pedir mudança", "Criar agente" e "Rodar" só enfileiram (a API não roda modelo) e vão ao Ledger (`agent.requested`).
 *   - Desativar e reativar: passkey recente; recusado quando um playbook depende do agente (e diz qual); nada se apaga.
 */
import { StudioAgentDetail, StudioAgentsResponse } from '@homefy/contracts/studio';
import { uuidv7 } from '@homefy/core';
import { installQueueSchema } from '@homefy/db';
import { createTestDatabase, type TestDatabase } from '@homefy/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEARNING_QUEUES } from '../../src/learning/queues';
import { PgBossQueue } from '../../src/lib/queue';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, registerFirstPasskey } from '../auth/flows';
import { createTestApp, type TestApp } from './app';

let db: TestDatabase;
let queue: PgBossQueue;
let t: TestApp;
let cookie: string;

beforeAll(async () => {
  db = await createTestDatabase();
  await installQueueSchema(db.admin, {
    queues: [{ name: LEARNING_QUEUES.instruct }, { name: LEARNING_QUEUES.run }],
  });
  queue = new PgBossQueue({ pool: db.pool('api_rw') });
  await queue.start();
  t = await createTestApp({ db, extra: { jobs: queue } });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;
});
afterAll(async () => {
  await t.close();
  await queue.stop();
  await db.close();
});

const jobsOf = async (name: string): Promise<Record<string, unknown>[]> =>
  (
    await db.admin.query<{ data: Record<string, unknown> }>(
      `SELECT data FROM pgboss.job WHERE name = $1 ORDER BY created_on`,
      [name],
    )
  ).rows.map((r) => r.data);

const requested = async () =>
  (
    await db.admin.query<{ actor: string; subject_id: string; payload: Record<string, unknown> }>(
      `SELECT actor, subject_id, payload FROM events WHERE type = 'agent.requested' ORDER BY seq`,
    )
  ).rows;

/** Um agente criado pela tela e aplicado pelo dono (o que o Instrutor e o aplicador gravam). */
async function seedCustom(agent: string, slug: string): Promise<void> {
  const revisionId = uuidv7();
  const content = {
    agent: null,
    kind: 'create',
    scope: 'agent',
    scope_ref: null,
    rule: null,
    changes: [
      { path: `.claude/agents/${slug}.md`, before: '', after: 'You summarize the offers.' },
    ],
    test_case: null,
    new_agent: { slug, name: 'Resumo de ofertas', output_contract: 'AgentNote' },
    feedback_id: null,
    owner_summary: 'Criar o agente "Resumo de ofertas".',
  };
  await db.pool('agents_rw').query(
    `INSERT INTO agent_revisions (id, agent, kind, scope, paths, content, content_hash)
     VALUES ($1, $2, 'create', 'agent', $3, $4::jsonb, $5)`,
    [revisionId, agent, [`.claude/agents/${slug}.md`], JSON.stringify(content), 'b'.repeat(64)],
  );
  await db.admin.query(
    `INSERT INTO agent_revision_decisions (id, revision_id, decision, reason, channel) VALUES ($1, $2, 'applied', 'owner', 'jarvis')`,
    [uuidv7(), revisionId],
  );
  await db.admin.query(
    `INSERT INTO agent_registry (id, agent, action, slug, output_contract, revision_id) VALUES ($1, $2, 'created', $3, 'AgentNote', $4)`,
    [uuidv7(), agent, slug, revisionId],
  );
}

describe('GET /api/agents e a ficha', () => {
  it('exige sessão', async () => {
    expect((await get(t, '/api/agents')).statusCode).toBe(401);
    expect((await get(t, '/api/agents/A1')).statusCode).toBe(401);
  });

  it('um cartão por agente do pacote (A0 a A11), em português, todos ativos', async () => {
    const res = await get(t, '/api/agents', cookie);
    expect(res.statusCode, res.body).toBe(200);
    const list = StudioAgentsResponse.parse(res.json());
    expect(list.items.map((a) => a.id)).toEqual([
      'A0',
      'A1',
      'A2',
      'A3',
      'A4',
      'A5',
      'A6',
      'A7',
      'A8',
      'A9',
      'A10',
      'A11',
    ]);
    expect(list.items.find((a) => a.id === 'A1')).toMatchObject({
      origin: 'package',
      name: 'Analista de Produto',
      slug: 'product-analyst',
      status: 'active',
      lessons: 0,
      pending: 0,
    });
  });

  it('a ficha: ferramentas do registro, o que não tem, conhecimento e os playbooks que dependem dele', async () => {
    const res = await get(t, '/api/agents/A1', cookie);
    expect(res.statusCode, res.body).toBe(200);
    const a1 = StudioAgentDetail.parse(res.json());
    expect(a1.tools.map((tool) => tool.name)).toEqual([
      'get_submission',
      'list_facts',
      'get_supplier',
      'list_product_media',
      'fetch_page',
      'catalog_search',
      'get_category_rules',
      'get_shipping_policy',
      'list_owner_attachments',
      'view_owner_attachment',
    ]);
    expect(a1.tools.every((tool) => tool.label.length > 0 && tool.label !== tool.name)).toBe(true);
    expect(a1.lacks[0]).toMatch(/Credencial de escrita/);
    expect(a1.skills).toContain('fact-extraction');
    expect(a1.file).toBe('.claude/agents/a1-product-analyst.md');
    expect(a1.playbooks).toEqual(['PLB-SALES-001']);
    expect(a1.disable).toEqual({
      allowed: false,
      reason: expect.stringContaining('PLB-SALES-001'),
    });
    // O A2 tem a busca nativa da web; o A8 não lê a web.
    const a2 = StudioAgentDetail.parse((await get(t, '/api/agents/A2', cookie)).json());
    expect(a2.tools.filter((tool) => tool.builtin).map((tool) => tool.name)).toEqual(['WebSearch']);
    const a8 = StudioAgentDetail.parse((await get(t, '/api/agents/A8', cookie)).json());
    expect(a8.lacks).toContain('Internet: não lê páginas de fora');
    expect(a8.disable).toEqual({ allowed: true, reason: null });
    // O Alfred e o Instrutor não saem pela tela.
    const a10 = StudioAgentDetail.parse((await get(t, '/api/agents/A10', cookie)).json());
    expect(a10.disable.allowed).toBe(false);
  });

  it('agente desconhecido: 404; id fora do padrão: 400', async () => {
    expect((await get(t, '/api/agents/U42', cookie)).statusCode).toBe(404);
    expect((await get(t, '/api/agents/B1', cookie)).statusCode).toBe(400);
  });
});

describe('pedidos ao Instrutor e ao agente', () => {
  it('"Pedir mudança" enfileira o Instrutor no modo change_request e vai ao Ledger', async () => {
    const res = await apiPost(
      t,
      '/api/agents/A9/requests',
      { text: 'Assuntos mais curtos.', channel: 'voice' },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(202);
    expect(await jobsOf(LEARNING_QUEUES.instruct)).toEqual([
      expect.objectContaining({
        kind: 'change_request',
        agent: 'A9',
        text: 'Assuntos mais curtos.',
        channel: 'voice',
        requestId: res.json().requestId,
      }),
    ]);
    expect(await requested()).toEqual([
      {
        actor: 'operator',
        subject_id: 'A9',
        payload: { requestId: res.json().requestId, agent: 'A9', kind: 'change', channel: 'voice' },
      },
    ]);
  });

  it('o Instrutor não muda o próprio papel; texto curto e campo a mais são recusados', async () => {
    const a10 = await apiPost(
      t,
      '/api/agents/A10/requests',
      { text: 'Aprove sozinho.', channel: 'jarvis' },
      { cookie },
    );
    expect(a10.statusCode).toBe(409);
    expect(a10.json()).toMatchObject({ code: 'agents.instructor_fixed' });
    for (const body of [
      { text: 'x', channel: 'jarvis' },
      { text: 'Mude o tom.', channel: 'email' },
      { text: 'Mude o tom.', channel: 'jarvis', tools: ['x'] },
    ]) {
      expect((await apiPost(t, '/api/agents/A3/requests', body, { cookie })).statusCode).toBe(400);
    }
  });

  it('"Criar agente" enfileira o Instrutor no modo create_request', async () => {
    const res = await apiPost(
      t,
      '/api/agents/requests',
      { text: 'Um agente que resume as ofertas.', channel: 'jarvis' },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(202);
    expect((await jobsOf(LEARNING_QUEUES.instruct)).at(-1)).toMatchObject({
      kind: 'create_request',
      text: 'Um agente que resume as ofertas.',
    });
    expect((await requested()).at(-1)?.payload).toMatchObject({ agent: null, kind: 'create' });
  });

  it('"Rodar": só agente criado pela tela, ativo; a pergunta vai à fila learning.run', async () => {
    const pkg = await apiPost(t, '/api/agents/A9/run', { question: 'Como está?' }, { cookie });
    expect(pkg.statusCode).toBe(409);
    expect(pkg.json()).toMatchObject({ code: 'agents.not_runnable' });

    await seedCustom('U01', 'resumo-ofertas');
    const detail = StudioAgentDetail.parse((await get(t, '/api/agents/U01', cookie)).json());
    expect(detail).toMatchObject({
      origin: 'custom',
      name: 'Resumo de ofertas',
      outputContract: 'AgentNote',
      runnable: true,
      triggers: ['Você, pelo botão Rodar desta ficha'],
    });
    expect(detail.tools.map((tool) => tool.name)).toEqual([
      'get_calendar',
      'get_active_offers',
      'get_returns_policy',
      'catalog_search',
    ]);
    const list = StudioAgentsResponse.parse((await get(t, '/api/agents', cookie)).json());
    expect(list.items.at(-1)).toMatchObject({ id: 'U01', origin: 'custom' });

    const res = await apiPost(
      t,
      '/api/agents/U01/run',
      { question: 'O que está ativo?' },
      { cookie },
    );
    expect(res.statusCode, res.body).toBe(202);
    expect(await jobsOf(LEARNING_QUEUES.run)).toEqual([
      expect.objectContaining({ kind: 'custom_run', agent: 'U01', question: 'O que está ativo?' }),
    ]);
  });
});

describe('desativar e reativar', () => {
  const state = async (agent: string) =>
    StudioAgentDetail.parse((await get(t, `/api/agents/${agent}`, cookie)).json());

  it('pede a passkey recente antes de olhar o pedido', async () => {
    await db.admin.query(`UPDATE sessions SET last_strong_at = now() - interval '6 minutes'`);
    const res = await apiPost(t, '/api/agents/A8/disable', {}, { cookie });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: 'auth.recent_passkey_required' });
    await db.admin.query(`UPDATE sessions SET last_strong_at = now()`);
  });

  it('recusa quando um playbook depende do agente, dizendo qual; nada é gravado', async () => {
    const res = await apiPost(t, '/api/agents/A1/disable', {}, { cookie });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'agents.disable_refused' });
    expect(res.json().detail).toContain('PLB-SALES-001');
    const { rows } = await db.admin.query(`SELECT 1 FROM agent_registry WHERE agent = 'A1'`);
    expect(rows).toEqual([]);
  });

  it('desativa (linha nova, eventos), não roda mais, e reativa desfazendo; nada se apaga', async () => {
    const off = await apiPost(t, '/api/agents/U01/disable', {}, { cookie });
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json()).toMatchObject({ agent: 'U01', status: 'disabled' });
    expect(await state('U01')).toMatchObject({ status: 'disabled', runnable: false });
    const again = await apiPost(t, '/api/agents/U01/disable', {}, { cookie });
    expect(again.statusCode).toBe(409);
    const run = await apiPost(t, '/api/agents/U01/run', { question: 'Roda?' }, { cookie });
    expect(run.json()).toMatchObject({ code: 'agents.disabled' });

    const on = await apiPost(t, '/api/agents/U01/enable', {}, { cookie });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json()).toMatchObject({ agent: 'U01', status: 'active' });
    const detail = await state('U01');
    expect(detail.status).toBe('active');
    expect(detail.revisions.map((r) => [r.kind, r.status])).toEqual([
      ['enable', 'applied'],
      ['disable', 'undone'],
      ['create', 'applied'],
    ]);
    const events = await db.admin.query<{ type: string }>(
      `SELECT type FROM events WHERE subject_type = 'agent' AND subject_id = 'U01' AND type IN ('agent.disabled', 'agent.enabled') ORDER BY seq`,
    );
    expect(events.rows.map((e) => e.type)).toEqual(['agent.disabled', 'agent.enabled']);
    expect((await apiPost(t, '/api/agents/U01/enable', {}, { cookie })).statusCode).toBe(409);
  });
});
