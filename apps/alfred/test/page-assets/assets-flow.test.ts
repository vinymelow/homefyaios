/**
 * O fluxo dos ativos da página dentro do playbook de venda (T-534 e T-536; ADR-046 pontos 3 e 6; IMPLEMENTATION.md §10.9): o orquestrador, os
 * motores `page.produce_assets` e `page.approve_assets`, a política, o X5 de imagens e o dono, com Postgres 17 de verdade.
 *
 *   INV-011  imagem é reforço, não requisito: sem provedor, sem os tetos do dono ou sem foto real, o passo termina na hora e NADA é gasto; a
 *            página segue só com as fotos do produto. Sem resposta do dono, nenhum ativo entra;
 *   INV-002  o X5 só gera o que a política liberou; o cartão dos ativos NUNCA é liberado sozinho (min_level_for_auto 4);
 *   INV-005  as propostas passam pelo contrato (`parseProposalParts`).
 */
import { loadPolicyConfig } from '../../src/policy/loader';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCreativeEngines } from '../../src/creatives/engines';
import { loadCreativesConfig } from '../../src/creatives/config';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { FakeImageProvider } from '../../src/connectors/image/fake';
import { InMemoryMediaStore } from '../../src/connectors/storage/memory';
import { DEFAULT_X5_SETTINGS } from '../../src/executors/config';
import { X5ImageExecutor } from '../../src/executors/x5-images';
import { loadPageAssetsConfig } from '../../src/page-assets/config';
import { createPageAssetEngines } from '../../src/page-assets/engines';
import { ImageProviderCatalog, loadImageProviders } from '../../src/page-assets/image-providers';
import { PolicyEngine } from '../../src/policy/engine';
import { createApproveCompetitorsEngine } from '../../src/research/approve-competitors';
import {
  createRig,
  finishStep,
  lastStep,
  runOf,
  runUntil,
  startRun,
  stepsOf,
  type Rig,
} from '../orchestrator/rig';
import { blueprintItem, copyDoc, GENEROUS_SITE, PRICE_MICROS } from './bench';

const catalog = loadImageProviders();
const policy = loadPolicyConfig();
const creatives = loadCreativesConfig();

const LIMIT_KEYS: Record<keyof typeof GENEROUS_SITE, string> = {
  siteImage: 'ai.site.image_max_cents',
  siteDaily: 'ai.site.daily_cap_cents',
  siteProduct: 'ai.site.per_product_cap_cents',
  daily: 'ai.daily_cap_cents',
  product: 'ai.cost_per_product_cap_micros',
};

let rig: Rig;
let media: InMemoryMediaStore;
let image: FakeImageProvider;
let x5: X5ImageExecutor;
let engine: PolicyEngine;

async function build(
  provider: 'fake' | null,
  gate: 'with_page' | 'separate_card' = 'separate_card',
): Promise<void> {
  // M12 (ADR-054 ponto 6): o padrão do arquivo é `with_page` (a porta 3 unida à porta 4); estes testes provam o cartão próprio (a reserva) e,
  // no fim, o padrão.
  const assetsConfig = loadPageAssetsConfig();
  rig = await createRig({
    engines: [
      createApproveCompetitorsEngine({ proposalTtlHours: 48 }),
      ...createPageAssetEngines({
        provider,
        catalog,
        config: { ...assetsConfig, approve: { ...assetsConfig.approve, gate } },
      }),
      ...createCreativeEngines({ providers: loadVideoProviders(), config: creatives }),
    ],
  });
  media = new InMemoryMediaStore();
  image = new FakeImageProvider({ priceUsdMicros: PRICE_MICROS });
  x5 = new X5ImageExecutor({
    pool: rig.db.pool('executor_rw'),
    provider: image,
    catalog,
    media,
    policy,
    settings: DEFAULT_X5_SETTINGS,
    ownerTimeZone: 'Europe/Lisbon',
  });
  engine = new PolicyEngine({
    pool: rig.api,
    config: policy,
    imageProviders: catalog,
    videoProviders: loadVideoProviders(),
    ownerTimeZone: 'Europe/Lisbon',
  });
}

const setLimits = async (limits: Partial<typeof GENEROUS_SITE>): Promise<void> => {
  for (const [name, value] of Object.entries(limits)) {
    await rig.admin.query(
      `INSERT INTO limits (key, value, updated_by) VALUES ($1, $2, 'operator')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [LIMIT_KEYS[name as keyof typeof LIMIT_KEYS], value],
    );
  }
};

/** Leva a execução até a cópia ficar pronta, com este roteiro visual, e deixa os motores dos ativos andarem. */
async function throughCopy(
  items: Record<string, unknown>[],
): Promise<{ productId: string; runId: string }> {
  const { productId, runId } = await startRun(rig);
  await runUntil(rig, runId, 'copy');
  await finishStep(rig, runId, { label: 'OK', content: copyDoc(items) });
  return { productId, runId };
}

const assetsOf = async (runId: string) =>
  (
    await rig.admin.query<{
      id: string;
      slot: string;
      status: string;
      proposal_id: string | null;
      failure_message: string | null;
    }>(
      `SELECT id, slot, status, proposal_id, failure_message FROM page_assets WHERE run_id = $1 ORDER BY slot`,
      [runId],
    )
  ).rows;

const proposalsOf = async (runId: string, actionType: string) =>
  (
    await rig.admin.query<{ id: string; status: string }>(
      `SELECT id, status FROM proposals WHERE run_id = $1 AND action_type = $2 ORDER BY created_at, id`,
      [runId, actionType],
    )
  ).rows;

const stepOutcome = async (runId: string, key: string): Promise<Record<string, unknown> | null> =>
  (await stepsOf(rig, runId)).find((s) => s.key === key)?.outcome ?? null;

const twoItems = (): Record<string, unknown>[] => [
  blueprintItem({ slot: 'v1', purpose: 'O produto em uso.' }),
  blueprintItem({
    slot: 'v2',
    purpose: 'Detalhe do acabamento.',
    reference: { url: 'https://supplier.example/img/rack-2.jpg', role: 'detail' },
  }),
  blueprintItem({ slot: 'v3', purpose: 'O produto em escala.', reference: null }),
];

afterEach(async () => {
  await rig.close();
});

describe('o que o motor decide antes de gastar (INV-011): a página segue só com as fotos do produto', () => {
  beforeEach(() => build('fake'));

  it('sem os tetos da página definidos pelo dono: nenhuma linha, nenhuma proposta, e o passo termina dizendo o que definir', async () => {
    const { runId } = await throughCopy(twoItems());
    expect(await assetsOf(runId)).toEqual([]);
    expect(await proposalsOf(runId, 'image.generate')).toEqual([]);
    expect((await stepOutcome(runId, 'assets'))?.message).toMatch(
      /Defina .*teto por imagem da página/,
    );
    expect(await stepOutcome(runId, 'approve_assets')).toMatchObject({
      message: expect.stringMatching(/Nenhuma imagem para aprovar/),
    });
    // A execução anda: o A4 é o próximo passo.
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'page', status: 'queued' });
    expect(image.calls).toHaveLength(0);
  });

  it('roteiro sem nenhum item com foto real do produto: não se gera aproximação (HANDOFF §10.4)', async () => {
    await setLimits(GENEROUS_SITE);
    const { runId } = await throughCopy([blueprintItem({ reference: null })]);
    expect(await assetsOf(runId)).toEqual([]);
    expect((await stepOutcome(runId, 'assets'))?.message).toMatch(
      /nenhum com foto real do produto/,
    );
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'page' });
  });

  it('cópia sem roteiro visual (como as de antes do M5b): nenhum item, nenhum gasto', async () => {
    await setLimits(GENEROUS_SITE);
    const { runId } = await throughCopy([]);
    expect((await stepOutcome(runId, 'assets'))?.message).toMatch(/não pede nenhuma imagem/);
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'page' });
  });

  it('o teto por imagem não cobre o preço do provedor: nada é planejado', async () => {
    await setLimits({ ...GENEROUS_SITE, siteImage: 3 });
    const { runId } = await throughCopy(twoItems());
    expect(await assetsOf(runId)).toEqual([]);
    expect((await stepOutcome(runId, 'assets'))?.message).toMatch(/não cobre o preço/);
  });

  it('o provedor sem licença comercial (P-09) não planeja nada', async () => {
    await rig.close();
    const real = catalog.get('fake');
    const unlicensed = new ImageProviderCatalog(
      new Map([['fake', { ...real, commercial_use_ok: false }]]),
    );
    rig = await createRig({
      engines: [
        createApproveCompetitorsEngine({ proposalTtlHours: 48 }),
        ...createPageAssetEngines({
          provider: 'fake',
          catalog: unlicensed,
          config: loadPageAssetsConfig(),
        }),
        ...createCreativeEngines({ providers: loadVideoProviders(), config: creatives }),
      ],
    });
    await setLimits(GENEROUS_SITE);
    const { runId } = await throughCopy(twoItems());
    expect(await assetsOf(runId)).toEqual([]);
    expect((await stepOutcome(runId, 'assets'))?.message).toMatch(/P-09/);
  });
});

describe('sem IMAGE_PROVIDER o motor não planeja nada', () => {
  beforeEach(() => build(null));

  it('o passo termina na hora, com a frase, e a página segue', async () => {
    await setLimits(GENEROUS_SITE);
    const { runId } = await throughCopy(twoItems());
    expect(await assetsOf(runId)).toEqual([]);
    expect((await stepOutcome(runId, 'assets'))?.message).toMatch(/IMAGE_PROVIDER/);
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'page', status: 'queued' });
  });
});

describe('do roteiro visual à página: planejar, gerar, o dono marca, o A4 segue', () => {
  beforeEach(async () => {
    await build('fake');
    await setLimits(GENEROUS_SITE);
  });

  /** A política libera as propostas de imagem e o X5 gera cada uma; depois o orquestrador anda. */
  async function generateAll(runId: string): Promise<void> {
    for (const p of await proposalsOf(runId, 'image.generate')) {
      const decided = await engine.evaluateProposal(p.id);
      expect(decided).toMatchObject({ evaluated: true, decision: 'ALLOW' });
      expect(await x5.run(p.id)).toMatchObject({ kind: 'succeeded' });
    }
    await rig.orchestrator.advance(runId);
  }

  it('planeja uma linha e uma proposta por item COM referência; o item sem referência nunca vira linha', async () => {
    const { runId, productId } = await throughCopy(twoItems());
    const assets = await assetsOf(runId);
    expect(assets.map((a) => [a.slot, a.status])).toEqual([
      ['v1', 'requested'],
      ['v2', 'requested'],
    ]);
    const proposals = await proposalsOf(runId, 'image.generate');
    expect(proposals).toHaveLength(2);
    expect(proposals.every((p) => p.status === 'pending_policy')).toBe(true);
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'assets', status: 'running' }); // o sistema espera o X5

    const row = await rig.admin.query(
      `SELECT provenance, provider, estimate_usd_micros::int AS estimate, reference_url, product_id
         FROM page_assets WHERE run_id = $1 AND slot = 'v1'`,
      [runId],
    );
    expect(row.rows[0]).toMatchObject({
      provenance: 'ai_generated',
      provider: 'fake',
      estimate: PRICE_MICROS,
      reference_url: 'https://supplier.example/img/rack-1.jpg',
      product_id: productId,
    });
    const planned = await rig.admin.query(
      `SELECT count(*)::int AS n FROM events WHERE type = 'page.asset.planned'`,
    );
    expect(planned.rows[0]?.n).toBe(2);
  });

  it('percorre tudo: o X5 gera, o cartão abre, o dono marca UMA e a outra fica rejeitada; o A4 é o próximo passo', async () => {
    const { runId, productId } = await throughCopy(twoItems());
    await generateAll(runId);

    // A produção terminou e a porta abriu: o dono é quem espera.
    expect(await stepOutcome(runId, 'assets')).toMatchObject({
      message: '2 de 2 imagens foram geradas.',
    });
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'approve_assets', status: 'waiting' });
    expect((await runOf(rig, runId)).state).toBe('waiting');

    const [gate] = await proposalsOf(runId, 'page.approve_assets');
    expect(gate).toBeDefined();
    const evaluated = await engine.evaluateProposal((gate as { id: string }).id);
    // Nunca é liberado sozinho (min_level_for_auto 4): quem decide é o dono.
    expect(evaluated).toMatchObject({
      evaluated: true,
      decision: 'REQUIRE_APPROVAL',
      status: 'awaiting_approval',
    });
    const card = await rig.admin.query<{ short_code: number }>(
      'SELECT short_code FROM approvals WHERE proposal_id = $1',
      [(gate as { id: string }).id],
    );
    const decided = await engine.decide({
      shortCode: card.rows[0]?.short_code as number,
      decision: 'approve',
      note: '',
      via: 'jarvis',
      strong: true,
      selection: [1],
    });
    expect(decided.outcome).toBe('approved');
    await rig.orchestrator.advance(runId);

    expect(await stepOutcome(runId, 'approve_assets')).toMatchObject({
      message: 'Você marcou 1 de 2 imagens: só elas entram na página.',
    });
    expect((await assetsOf(runId)).map((a) => [a.slot, a.status])).toEqual([
      ['v1', 'approved'],
      ['v2', 'rejected'],
    ]);
    const events = await rig.admin.query<{
      payload: { approvedAssetIds: string[]; rejectedAssetIds: string[] };
    }>(`SELECT payload FROM events WHERE type = 'page.assets.approved' AND subject_id = $1`, [
      productId,
    ]);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]?.payload.approvedAssetIds).toHaveLength(1);
    expect(events.rows[0]?.payload.rejectedAssetIds).toHaveLength(1);

    // O fluxo continua: o A4 monta a página.
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'page', status: 'queued' });
    // O custo está no livro, por ativo, e só do que foi gerado.
    const ledger = await rig.admin.query(
      `SELECT count(*)::int AS n, sum(cost_usd_micros)::int AS total FROM cost_ledger WHERE ref_type = 'page_asset'`,
    );
    expect(ledger.rows[0]).toMatchObject({ n: 2, total: 2 * PRICE_MICROS });
  });

  it('o dono rejeita o cartão: nenhum ativo entra, a execução NÃO para e a página segue só com as fotos do produto', async () => {
    const { runId } = await throughCopy(twoItems());
    await generateAll(runId);
    const [gate] = await proposalsOf(runId, 'page.approve_assets');
    await engine.evaluateProposal((gate as { id: string }).id);
    const card = await rig.admin.query<{ short_code: number }>(
      'SELECT short_code FROM approvals WHERE proposal_id = $1',
      [(gate as { id: string }).id],
    );
    await engine.decide({
      shortCode: card.rows[0]?.short_code as number,
      decision: 'reject',
      note: 'fotos ruins',
      via: 'jarvis',
      strong: true,
    });
    await rig.orchestrator.advance(runId);
    expect((await stepOutcome(runId, 'approve_assets'))?.message).toMatch(
      /Você rejeitou as imagens.*Motivo: fotos ruins/,
    );
    expect((await assetsOf(runId)).every((a) => a.status === 'rejected')).toBe(true);
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'page', status: 'queued' });
  });

  it('uma imagem que falhou no X5 não trava a execução: as outras seguem para o cartão', async () => {
    const { runId } = await throughCopy(twoItems());
    const [first, second] = await proposalsOf(runId, 'image.generate');
    image.queueDefects('refused');
    await engine.evaluateProposal((first as { id: string }).id);
    expect(await x5.run((first as { id: string }).id)).toMatchObject({
      kind: 'failed',
      code: 'submit_refused',
    });
    await engine.evaluateProposal((second as { id: string }).id);
    expect(await x5.run((second as { id: string }).id)).toMatchObject({ kind: 'succeeded' });
    await rig.orchestrator.advance(runId);
    expect((await stepOutcome(runId, 'assets'))?.message).toMatch(
      /1 de 2 imagens foram geradas; 1 não saíram/,
    );
    const [gate] = await proposalsOf(runId, 'page.approve_assets');
    expect(gate).toBeDefined(); // o cartão leva só a que saiu
    const payload = await rig.admin.query<{ payload: { assetIds: string[] } }>(
      'SELECT payload FROM proposals WHERE id = $1',
      [(gate as { id: string }).id],
    );
    expect(payload.rows[0]?.payload.assetIds).toHaveLength(1);
  });

  it('nenhuma imagem saiu (a política negou): o passo termina dizendo isso e a página segue', async () => {
    const { runId } = await throughCopy(twoItems());
    // O dono apertou o teto depois do pedido: a política NEGA o que ainda não foi liberado.
    await setLimits({ siteImage: 1 });
    for (const p of await proposalsOf(runId, 'image.generate')) {
      const decided = await engine.evaluateProposal(p.id);
      expect(decided).toMatchObject({ evaluated: true, decision: 'DENY' });
    }
    await rig.orchestrator.advance(runId);
    expect((await assetsOf(runId)).map((a) => a.status)).toEqual(['denied', 'denied']);
    expect((await stepOutcome(runId, 'assets'))?.message).toMatch(/Nenhuma das 2 imagens saiu/);
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'page', status: 'queued' });
    expect(image.calls).toHaveLength(0);
  });
});

describe('M12 (ADR-054 ponto 6): com `approve.gate: with_page` (o padrão do arquivo) a porta 3 é unida à porta 4', () => {
  beforeEach(async () => {
    await build('fake', 'with_page');
    await setLimits(GENEROUS_SITE);
  });

  it('o arquivo do repositório pede `with_page`', () => {
    expect(loadPageAssetsConfig().approve.gate).toBe('with_page');
  });

  it('nenhum cartão próprio abre: as imagens geradas entram na página, o Ledger registra, e o A4 é o próximo passo', async () => {
    const { runId, productId } = await throughCopy(twoItems());
    for (const p of await proposalsOf(runId, 'image.generate')) {
      expect(await engine.evaluateProposal(p.id)).toMatchObject({
        evaluated: true,
        decision: 'ALLOW',
      });
      expect(await x5.run(p.id)).toMatchObject({ kind: 'succeeded' });
    }
    await rig.orchestrator.advance(runId);

    expect(await proposalsOf(runId, 'page.approve_assets')).toEqual([]);
    expect((await assetsOf(runId)).map((a) => [a.slot, a.status])).toEqual([
      ['v1', 'approved'],
      ['v2', 'approved'],
    ]);
    expect((await stepOutcome(runId, 'approve_assets'))?.message).toMatch(
      /2 imagens entram na página: você as vê no cartão de publicar/,
    );
    expect(await lastStep(rig, runId)).toMatchObject({ key: 'page', status: 'queued' });
    const events = await rig.admin.query<{
      payload: { approvedAssetIds: string[]; rejectedAssetIds: string[] };
    }>(`SELECT payload FROM events WHERE type = 'page.assets.approved' AND subject_id = $1`, [
      productId,
    ]);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]?.payload.approvedAssetIds).toHaveLength(2);
    expect(events.rows[0]?.payload.rejectedAssetIds).toEqual([]);
    // Avançar de novo não aprova nem emite duas vezes.
    await rig.orchestrator.advance(runId);
    expect(
      (
        await rig.admin.query(
          `SELECT 1 FROM events WHERE type = 'page.assets.approved' AND subject_id = $1`,
          [productId],
        )
      ).rowCount,
    ).toBe(1);
  });
});
