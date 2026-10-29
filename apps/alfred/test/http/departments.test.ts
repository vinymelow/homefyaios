/**
 * `GET /api/departments` e `GET /api/departments/:id` (M12; ADR-054 ponto 2; T-1202) contra o Postgres 17 real: os sete departamentos, os números
 * das tabelas que existem ("sem dados" = null, nunca zero inventado, INV-011), os cartões abertos no departamento certo (o do tipo da ação; o do
 * resultado terminal, o que o resumo gravou), e a sessão obrigatória.
 */
import { DepartmentsResponse, DepartmentView, DEPARTMENT_IDS } from '@homefy/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PolicyEngine } from '../../src/policy/engine';
import { loadPolicyConfig } from '../../src/policy/loader';
import { NOW, pipelineFor, SUPPLIER } from '../agents/support';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { get, registerFirstPasskey } from '../auth/flows';
import { createRig, type Rig } from '../orchestrator/rig';
import { createTestApp, type TestApp } from './app';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
let engine: PolicyEngine;
let t: TestApp;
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

const list = async (): Promise<DepartmentsResponse> => {
  const res = await get(t, '/api/departments', cookie);
  expect(res.statusCode).toBe(200);
  return DepartmentsResponse.parse(res.json());
};
const numberOf = (view: DepartmentView, key: string) => view.numbers.find((n) => n.key === key);

describe('GET /api/departments', () => {
  it('exige sessão', async () => {
    expect((await get(t, '/api/departments')).statusCode).toBe(401);
    expect((await get(t, '/api/departments/research')).statusCode).toBe(401);
  });

  it('devolve os sete departamentos, na ordem, com nome, frase e números; sem dado real o número é null ("sem dados"), nunca zero', async () => {
    const body = await list();
    expect(body.departments.map((d) => d.id)).toEqual([...DEPARTMENT_IDS]);
    for (const d of body.departments) {
      expect(d.name.length).toBeGreaterThan(0);
      expect(d.numbers.length).toBeGreaterThanOrEqual(3);
      expect(d.cards).toEqual([]);
    }
    const ads = body.departments.find((d) => d.id === 'ads_test')!;
    // Nenhuma métrica de anúncio ingerida: gasto, CPA, ROAS, compras e dias de teste são "sem dados".
    for (const key of ['spend', 'cpa', 'roas', 'purchases', 'test_days']) {
      expect(numberOf(ads, key)?.value, key).toBeNull();
      expect(numberOf(ads, key)?.compare, key).toBeUndefined();
    }
    const scale = body.departments.find((d) => d.id === 'ads_scale')!;
    expect(numberOf(scale, 'fatigue')?.value).toBeNull();
    const research = body.departments.find((d) => d.id === 'research')!;
    expect(numberOf(research, 'score')?.value).toBeNull(); // nenhum candidato com nota
    expect(numberOf(research, 'cost_per_product')?.value).toBeNull();
    // Contar é possível: zero candidatos é um dado real (e a comparação vem, porque os dois períodos são contáveis).
    expect(numberOf(research, 'candidates_week')).toMatchObject({
      value: '0',
      compare: { delta: '0' },
    });
    const retention = body.departments.find((d) => d.id === 'retention')!;
    expect(numberOf(retention, 'revenue_by_flow')?.value).toBeNull();
    expect(numberOf(retention, 'drafts')?.value).toBe('0');
  });

  it('os cartões abertos aparecem no departamento certo: a página no Page Builder, o resultado terminal no Research; os números refletem o banco', async () => {
    const happy = await p.submitRack('', { title: 'Fridge Rack' });
    await p.drive(happy.runId);
    const [publish] = await p.rows<{ id: string }>(
      `SELECT id FROM proposals WHERE run_id = $1 AND action_type = 'shopify.publish_page'`,
      [happy.runId],
    );
    await engine.evaluateProposal(publish?.id as string);
    const kit = await p.submitRack('', {
      sourceUrl: `${SUPPLIER}/lint-brush`,
      title: 'Lint Brush',
      unitCostCents: 180,
    });
    await p.drive(kit.runId);
    const [outcome] = await p.rows<{ id: string }>(
      `SELECT id FROM proposals WHERE run_id = $1 AND action_type = 'product.resolve_outcome'`,
      [kit.runId],
    );
    await engine.evaluateProposal(outcome?.id as string);

    const body = await list();
    const pageBuilder = body.departments.find((d) => d.id === 'page_builder')!;
    expect(pageBuilder.cards.map((c) => c.actionType)).toEqual(['shopify.publish_page']);
    expect(pageBuilder.cards[0]?.product?.id).toBe(happy.productId);
    expect(pageBuilder.cards[0]?.summary.kind).toBe('publish_page');
    // A porta 3 unida à porta 4: o cartão de publicar diz quais imagens entram (aqui nenhuma: sem provedor configurado).
    if (pageBuilder.cards[0]?.summary.kind === 'publish_page')
      expect(pageBuilder.cards[0].summary.assets).toEqual([]);
    expect(numberOf(pageBuilder, 'audited')?.value).toBe('1'); // o HTML auditado (PASS) espera a publicação
    expect(numberOf(pageBuilder, 'published')?.value).toBe('0');

    const research = body.departments.find((d) => d.id === 'research')!;
    expect(research.cards.map((c) => c.actionType)).toEqual(['product.resolve_outcome']);
    expect(research.cards[0]?.summary).toMatchObject({
      kind: 'outcome',
      outcome: 'KIT_ONLY',
      department: 'research',
    });
    // Dois produtos entraram no funil; o bloqueado (KIT_ONLY) sai da conta.
    expect(numberOf(research, 'in_funnel')?.value).toBe('1');
    // O custo de IA por produto existe (as tarefas falsas gastam) e sai em dólares arredondados para cima.
    expect(numberOf(research, 'cost_per_product')?.value).toMatch(/^US\$ \d+,\d{2}$/);
    for (const d of body.departments.filter(
      (x) => x.id !== 'page_builder' && x.id !== 'research',
    )) {
      expect(d.cards, d.id).toEqual([]);
    }
  });

  it('GET /api/departments/:id devolve um departamento; um id fora dos sete é 404', async () => {
    const res = await get(t, '/api/departments/research', cookie);
    expect(res.statusCode).toBe(200);
    const view = DepartmentView.parse(res.json());
    expect(view.id).toBe('research');
    expect(view.cards.length).toBeGreaterThanOrEqual(1);
    const missing = await get(t, '/api/departments/paginas', cookie);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: 'department.not_found' });
  });

  it('a resposta é a mesma enquanto o Ledger não anda (cache) e muda assim que um cartão é decidido', async () => {
    const before = await list();
    const research = before.departments.find((d) => d.id === 'research')!;
    const card = research.cards[0]!;
    expect(
      await engine.decide({
        shortCode: card.shortCode,
        decision: 'reject',
        note: 'não',
        via: 'jarvis',
        strong: false,
      }),
    ).toMatchObject({
      outcome: 'rejected',
    });
    const after = await list();
    expect(after.generatedAt).not.toBe(before.generatedAt);
    expect(after.departments.find((d) => d.id === 'research')!.cards).toEqual([]);
  });
});
