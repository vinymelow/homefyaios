/**
 * M5 · T-510 · a API de criativos (IMPLEMENTATION.md §11.2 e §13.5; ADR-041 pontos 9, 10 e 13): a lista e o detalhe de cada vídeo, o
 * resumo por produto (a tela `/creatives`), as opções do pedido, o relatório por provedor e a revisão do dono (aprovar, rejeitar e o
 * recurso). Postgres 17 real, o mesmo `buildServer` de produção, a rodada de verdade com o A6 e o A5 falsos.
 *
 * INV-004: nada que veio do provedor chega à tela como texto. INV-009: cada decisão do dono deixa o `creative.reviewed` no Ledger, na
 * mesma transação da linha e de `creative_reviews`. INV-010: dinheiro é micro-dólar inteiro e a média sobe para o inteiro seguinte.
 * INV-011: na dúvida (o vídeo mudou desde que o dono o viu), nada é gravado e a resposta é 409.
 */
import {
  CreativeDetail,
  CreativeListResponse,
  CreativeReport,
  CreativeReviewResponse,
  CreativesOptionsResponse,
  CreativesSummaryResponse,
  type CreativeStatus,
} from '@homefy/contracts';
import { BEAT_KINDS } from '@homefy/contracts/agents';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unknownFindings } from '../../src/creatives/frame-inspector';
import { loadCreativesConfig } from '../../src/creatives/config';
import {
  CREATIVE_VIEW_FROM,
  CREATIVE_VIEW_SELECT,
  toCreativeView,
  type CreativeRow,
} from '../../src/creatives/view';
import { loadVideoProviders } from '../../src/creatives/video-providers';
import { SoftwareAuthenticator } from '../auth/authenticator';
import { apiPost, get, newKey, registerFirstPasskey } from '../auth/flows';
import { pipelineFor } from '../agents/support';
import { seedRound, type SeededRound } from '../creatives/api-support';
import { generate, judge, publishedProduct } from '../creatives/run-support';
import { createRig, eventsOf, type Rig } from '../orchestrator/rig';
import { createTestApp, type TestApp } from './app';

let rig: Rig;
let p: ReturnType<typeof pipelineFor>;
let t: TestApp;
let cookie: string;
/** O produto A (muitos estados), o B (um vídeo na revisão) e o C (no ar, sem nenhum vídeo). */
let A: SeededRound;
let B: SeededRound;
let C: { productId: string };
let ignoredProductId: string;

const ALL_IDS = [
  'CK-FORMAT',
  'CK-ASPECT',
  'CK-DURATION',
  'CK-SIZE',
  'CK-AUDIO',
  'CK-SCRIPT',
  'CK-DISCLOSURE',
  'CK-NAME',
  'CK-PRODUCT',
  'CK-TEXT',
  'CK-BRANDS',
] as const;
const ALL_PASS = ALL_IDS.map((id) => ({ id, result: 'pass' as const, detail: `${id} confere` }));
const withResult = (id: (typeof ALL_IDS)[number], result: 'fail' | 'unknown', detail: string) =>
  ALL_PASS.map((c) => (c.id === id ? { ...c, result, detail } : c));

const ISSUE = {
  rule_id: 'ADS-CLAIM-001',
  check: 'C3',
  severity: 'block',
  location: '0-3s fala',
  quote: 'cura qualquer dor',
  evidence: 'EVIDÊNCIA INTERNA que não sai na API',
  fix: 'Trocar pela frase aprovada da copy.',
};

const id = (round: SeededRound, index: number): string => (round.rows[index] as { id: string }).id;

beforeAll(async () => {
  rig = await createRig();
  p = pipelineFor(rig);
  A = await seedRound(rig, p);
  B = await seedRound(rig, p);
  C = await publishedProduct(rig, p);
  ignoredProductId = (await p.submitRack('ainda não publicado')).productId;
  t = await createTestApp({ db: rig.db });
  const phone = new SoftwareAuthenticator({
    rpId: t.config.webauthn.rpId,
    origin: t.config.jarvisOrigin,
  });
  cookie = (await registerFirstPasskey(t, phone)).cookie;

  const opts = { latencySeconds: 90, bytes: 200_000 };
  // O produto A. r0 e r1: na revisão do dono, tudo passou. r2: ninguém olhou os quadros (revisão obrigatória).
  await generate(rig, id(A, 0), opts);
  await judge(rig, id(A, 0), 'in_review', { checks: ALL_PASS });
  await generate(rig, id(A, 1), opts);
  await judge(rig, id(A, 1), 'in_review', { checks: ALL_PASS });
  await generate(rig, id(A, 2), { ...opts, visual: unknownFindings('none') });
  await judge(rig, id(A, 2), 'in_review', {
    checks: withResult('CK-PRODUCT', 'unknown', 'Ninguém olhou os quadros deste vídeo.'),
    sampleReason: 'visual_unverified',
  });
  // r3: aprovado sem amostra. r4: reprovado numa medida. r5 e r6: o Auditor rejeitou.
  await generate(rig, id(A, 3), opts);
  await judge(rig, id(A, 3), 'approved', { checks: ALL_PASS });
  await generate(rig, id(A, 4), opts);
  await judge(rig, id(A, 4), 'rejected_by_checks', {
    checks: withResult('CK-ASPECT', 'fail', 'proporção 16:9; o pedido era 9:16'),
  });
  await generate(rig, id(A, 5), opts);
  await judge(rig, id(A, 5), 'rejected_by_auditor', { checks: ALL_PASS, issues: [ISSUE] });
  await generate(rig, id(A, 6), opts);
  await judge(rig, id(A, 6), 'rejected_by_auditor', { checks: ALL_PASS });
  // r7: gerado e esperando as checagens, sem inspeção visual nenhuma.
  await generate(rig, id(A, 7), { ...opts, visual: null });
  // r8 a r10: na revisão.
  for (const index of [8, 9, 10]) {
    await generate(rig, id(A, index), opts);
    await judge(rig, id(A, index), 'in_review', { checks: ALL_PASS });
  }
  // O produto B: um vídeo na revisão.
  await generate(rig, id(B, 0), opts);
  await judge(rig, id(B, 0), 'in_review', { checks: ALL_PASS });
});
afterAll(async () => {
  await t.close();
  await rig.close();
});

const problem = (res: { json(): unknown }): { code: string; detail: string } =>
  res.json() as { code: string; detail: string };

const list = async (query = '') => {
  const res = await get(t, `/api/creatives${query}`, cookie);
  expect(res.statusCode, res.body).toBe(200);
  return CreativeListResponse.parse(res.json());
};

describe('GET /api/creatives: a lista de vídeos', () => {
  it('exige sessão', async () => {
    expect((await get(t, '/api/creatives')).statusCode).toBe(401);
    expect((await get(t, `/api/creatives/${id(A, 0)}`)).statusCode).toBe(401);
    expect((await get(t, '/api/creatives/summary')).statusCode).toBe(401);
    expect((await get(t, '/api/creatives/options')).statusCode).toBe(401);
    expect((await get(t, '/api/creatives/report')).statusCode).toBe(401);
  });

  it('cada vídeo chega com o que a célula da matriz mostra: estado, checagens, veredito, custo e o arquivo', async () => {
    const { items } = await list(`?product=${A.productId}&limit=200`);
    expect(items).toHaveLength(15);
    const title = (
      await rig.admin.query<{ title: string }>('SELECT title FROM products WHERE id = $1', [
        A.productId,
      ])
    ).rows[0]?.title;

    const inReview = items.find((item) => item.id === id(A, 0));
    expect(inReview).toMatchObject({
      productId: A.productId,
      productTitle: title,
      status: 'in_review',
      provider: 'fake',
      simulated: true,
      costUsdMicros: 840_000,
      checksPassed: true,
      auditVerdict: 'PASS',
      auditIssueCount: 0,
      rejectedBy: null,
      reviewRequiredReason: 'first_in_category',
      reviewedAt: null,
      reviewedVia: null,
      failureCode: null,
      failureMessage: null,
      aiLabelApplied: false,
    });
    expect(inReview?.hookLine.length).toBeGreaterThan(0);
    expect(inReview?.lengthSeconds).toBeGreaterThanOrEqual(5);
    expect(inReview?.estimateUsdMicros).toBeGreaterThan(0);
    expect(inReview?.checks).toHaveLength(ALL_IDS.length);
    expect(inReview?.media).toEqual({
      bytes: 200_000,
      durationMs: (inReview?.lengthSeconds ?? 0) * 1000,
      width: 1080,
      height: 1920,
      hasAudio: true,
    });
    expect(inReview?.name).toMatch(/_c\d+_h\d_v1$/);

    const byChecks = items.find((item) => item.id === id(A, 4));
    expect(byChecks).toMatchObject({
      status: 'rejected',
      rejectedBy: 'checks',
      checksPassed: false,
    });
    expect(byChecks?.checks.find((c) => c.id === 'CK-ASPECT')).toMatchObject({
      result: 'fail',
      detail: 'proporção 16:9; o pedido era 9:16',
    });

    expect(items.find((item) => item.id === id(A, 3))).toMatchObject({
      status: 'approved',
      reviewedVia: 'auto',
    });
    expect(items.find((item) => item.id === id(A, 3))?.reviewedAt).not.toBeNull();
    expect(items.find((item) => item.id === id(A, 5))).toMatchObject({
      status: 'rejected',
      rejectedBy: 'auditor',
      auditVerdict: 'BLOCK',
      auditIssueCount: 1,
    });
    expect(items.find((item) => item.id === id(A, 2))).toMatchObject({
      reviewRequiredReason: 'visual_unverified',
    });

    // Ainda não gerado: nada de arquivo, de custo nem de julgamento.
    expect(items.find((item) => item.id === id(A, 12))).toMatchObject({
      status: 'requested',
      media: null,
      costUsdMicros: null,
      checksPassed: null,
      checks: [],
      auditVerdict: null,
      auditIssueCount: null,
    });
  });

  it('é "simulado" todo vídeo de um serviço com conectores falsos, seja qual for o provedor que fala o protocolo (a Kling falsa de rede incluída); de verdade, só o que não é do provedor falso (INV-013)', async () => {
    // Com conectores falsos (este serviço de teste) a lista inteira diz que não é de verdade.
    const { items } = await list(`?product=${A.productId}&limit=200`);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.simulated)).toBe(true);
    const detail = CreativeDetail.parse(
      (await get(t, `/api/creatives/${id(A, 0)}`, cookie)).json(),
    );
    expect(detail.creative.simulated).toBe(true);

    // A conta, vídeo a vídeo: o mesmo vídeo como se o provedor fosse a Kling (o `fake-video` fala o protocolo dela, e o provedor da linha
    // é `kling`). O modo do serviço decide, e o provedor falso nunca se passa por verdadeiro. A coluna `provider` não muda no banco,
    // então a linha é lida e trocada só em memória.
    const { rows } = await rig.admin.query<CreativeRow>(
      `SELECT ${CREATIVE_VIEW_SELECT} ${CREATIVE_VIEW_FROM} WHERE c.id = $1`,
      [id(A, 0)],
    );
    const row = rows[0] as CreativeRow;
    const kling = { ...row, provider: 'kling' };
    expect(toCreativeView(kling, { simulated: true }).simulated).toBe(true);
    expect(toCreativeView(kling, { simulated: false }).simulated).toBe(false);
    expect(toCreativeView(row, { simulated: false }).simulated).toBe(true);
  });

  it('filtra por produto e por estado', async () => {
    expect((await list(`?product=${B.productId}&limit=200`)).items).toHaveLength(15);
    const review = await list('?status=in_review&limit=200');
    expect(review.items).toHaveLength(7); // 6 do A e 1 do B
    expect(new Set(review.items.map((item) => item.status))).toEqual(new Set(['in_review']));
    expect((await list(`?product=${B.productId}&status=in_review`)).items).toHaveLength(1);
    expect((await list(`?product=${C.productId}`)).items).toEqual([]);
  });

  it('pagina por cursor, sem repetir nem perder vídeo', async () => {
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const result: Awaited<ReturnType<typeof list>> = await list(
        `?limit=7${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
      );
      sizes.push(result.items.length);
      seen.push(...result.items.map((item) => item.id));
      cursor = result.nextCursor;
      if (cursor === null) break;
    }
    expect(sizes).toEqual([7, 7, 7, 7, 2]);
    expect(new Set(seen).size).toBe(30);
  });

  it.each([
    ['estado que não existe', '?status=aprovadinho'],
    ['produto que não é uuid', '?product=abc'],
    ['limite zero', '?limit=0'],
    ['limite acima do máximo', '?limit=201'],
    ['parâmetro desconhecido', '?ordem=desc'],
  ])('400: %s', async (_label, query) => {
    expect((await get(t, `/api/creatives${query}`, cookie)).statusCode).toBe(400);
  });

  it('cursor que não é nosso é 400 `creatives.bad_cursor`', async () => {
    const res = await get(t, '/api/creatives?cursor=bobagem', cookie);
    expect(res.statusCode).toBe(400);
    expect(problem(res).code).toBe('creatives.bad_cursor');
  });
});

describe('GET /api/creatives/:id: o detalhe', () => {
  const detail = async (target: string) => {
    const res = await get(t, `/api/creatives/${target}`, cookie);
    expect(res.statusCode, res.body).toBe(200);
    return { dto: CreativeDetail.parse(res.json()), raw: res.body };
  };

  it('traz o roteiro DESTE vídeo, os problemas do Auditor e de onde vem o resultado visual', async () => {
    const { dto, raw } = await detail(id(A, 5));
    expect(dto.creative.id).toBe(id(A, 5));
    expect(dto.script.beats.map((beat) => beat.beat)).toEqual([...BEAT_KINDS]);
    expect(dto.script.cta.length).toBeGreaterThan(0);
    expect(dto.script.shots.length).toBeGreaterThan(0);
    expect(typeof dto.script.captions).toBe('boolean');
    expect(dto.script.beats.every((beat) => beat.visual.length > 0)).toBe(true);
    expect(dto.auditIssues).toEqual([
      {
        ruleId: 'ADS-CLAIM-001',
        check: 'C3',
        severity: 'block',
        location: '0-3s fala',
        quote: 'cura qualquer dor',
        fix: 'Trocar pela frase aprovada da copy.',
      },
    ]);
    // A evidência que o Auditor guardou é interna: não sai na API.
    expect(raw).not.toContain('EVIDÊNCIA INTERNA');
    expect(dto.reviews).toEqual([]);
    // O provedor falso embute um manifesto: a tela precisa rotular o resultado como simulado.
    expect(dto.visualSource).toBe('simulated');
  });

  it('o resultado visual sem inspeção é "indisponível", e vídeo que ainda nem foi olhado não tem nenhum', async () => {
    expect((await detail(id(A, 2))).dto.visualSource).toBe('unavailable');
    expect((await detail(id(A, 7))).dto.visualSource).toBeNull();
    expect((await detail(id(A, 12))).dto.visualSource).toBeNull();
  });

  it('um vídeo sem problema do Auditor tem a lista vazia, e o que não existe é 404', async () => {
    expect((await detail(id(A, 0))).dto.auditIssues).toEqual([]);
    const missing = await get(t, '/api/creatives/0190a7b0-0000-7000-8000-000000000000', cookie);
    expect(missing.statusCode).toBe(404);
    expect(problem(missing).code).toBe('creative.not_found');
    expect((await get(t, '/api/creatives/nao-e-uuid', cookie)).statusCode).toBe(400);
  });
});

describe('GET /api/creatives/summary: a tela /creatives', () => {
  it('um cartão por produto: os vídeos em cada estado, a rodada que anda e se dá para pedir outra', async () => {
    const res = await get(t, '/api/creatives/summary', cookie);
    expect(res.statusCode, res.body).toBe(200);
    const summary = CreativesSummaryResponse.parse(res.json());
    expect(summary.inReview).toBe(7);

    const byProduct = new Map(summary.products.map((product) => [product.productId, product]));
    const a = byProduct.get(A.productId);
    expect(a).toMatchObject({ stage: 'CREATIVES', total: 15, canRequest: false });
    expect(a?.counts).toEqual({
      planned: 0,
      requested: 4,
      generating: 0,
      generated: 1,
      checked: 0,
      in_review: 6,
      approved: 1,
      rejected: 3,
      failed: 0,
      denied: 0,
      cancelled: 0,
    } satisfies Record<CreativeStatus, number>);
    // A rodada anda (ou espera): o passo de produção.
    expect(a?.run).toMatchObject({ step: 'produce', blockReason: null });
    expect(['running', 'waiting']).toContain(a?.run?.state);
    expect(a?.lastActivityAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    expect(byProduct.get(B.productId)).toMatchObject({ total: 15 });
    expect(byProduct.get(B.productId)?.counts.in_review).toBe(1);

    // O produto no ar que ainda não tem vídeo aparece, pronto para pedir; o que ainda nem foi publicado, não.
    expect(byProduct.get(C.productId)).toMatchObject({
      stage: 'PUBLISHED',
      total: 0,
      canRequest: true,
      run: null,
      lastActivityAt: null,
    });
    expect(byProduct.has(ignoredProductId)).toBe(false);

    // Quem espera o dono vem primeiro.
    expect(summary.products[0]?.productId).toBe(A.productId);
    expect(summary.products.at(-1)?.productId).toBe(C.productId);
  });
});

describe('GET /api/creatives/options: o que o diálogo "Pedir criativos" mostra antes de o dono pedir', () => {
  it('a rodada, o provedor padrão e a licença e o preço de cada provedor, como estão nos arquivos', async () => {
    const res = await get(t, '/api/creatives/options', cookie);
    expect(res.statusCode, res.body).toBe(200);
    const options = CreativesOptionsResponse.parse(res.json());
    const config = loadCreativesConfig();
    const catalog = loadVideoProviders();
    expect(options).toMatchObject({
      concepts: config.round.concepts,
      hooksPerConcept: config.round.hooks_per_concept,
      defaultProvider: config.default_provider,
      minApprovedForTest: config.min_approved_for_test,
      simulated: true,
    });
    expect(options.providers.map((provider) => provider.id)).toEqual([
      'kling',
      'veo',
      'dreamina',
      'fake',
    ]);
    for (const provider of options.providers) {
      const file = catalog.get(provider.id);
      expect(provider).toMatchObject({
        commercialUseOk: file.commercial_use_ok,
        verified: file.verified,
        pricePerSecondUsdMicros: file.price_per_second_usd_micros,
      });
      expect(provider.allowedSeconds[0]).toBe(file.min_seconds);
      expect(provider.allowedSeconds.at(-1)).toBe(file.max_seconds);
    }
    // Os dois provedores de verdade nascem sem a licença (P3): o diálogo precisa dizer isso antes do pedido.
    expect(options.providers.filter((provider) => provider.id !== 'fake')).toSatisfy(
      (real: typeof options.providers) => real.every((provider) => !provider.commercialUseOk),
    );
  });

  it('com conectores reais o provedor falso não existe e nada é "simulado" (INV-013)', async () => {
    const real = await createTestApp({ db: rig.db, config: { connectorsMode: 'real' } });
    try {
      const res = await get(real, '/api/creatives/options', cookie);
      const options = CreativesOptionsResponse.parse(res.json());
      expect(options.simulated).toBe(false);
      expect(options.providers.map((provider) => provider.id)).toEqual([
        'kling',
        'veo',
        'dreamina',
      ]);
    } finally {
      await real.close();
    }
  });
});

describe('GET /api/creatives/report: o bake-off e o custo por vídeo aprovado', () => {
  const report = async (query = '') => {
    const res = await get(t, `/api/creatives/report${query}`, cookie);
    expect(res.statusCode, res.body).toBe(200);
    return CreativeReport.parse(res.json());
  };

  it('por provedor: pedidos, gerados, checagens, Auditor, aprovados, rejeitados, custo e tempo', async () => {
    const { by, groups, totals } = await report('?by=provider');
    expect(by).toBe('provider');
    expect(groups.map((group) => group.key)).toEqual(['fake']);
    expect(groups[0]).toMatchObject({
      key: 'fake',
      requested: 30,
      generated: 12,
      failed: 0,
      // Só conta quem passou em TODAS as checagens (G-130): r2 tem uma desconhecida, r4 reprovou e r7 nem foi checado.
      checksPassed: 9,
      auditPassed: 8,
      approved: 1,
      rejected: 3,
      costUsdMicros: 12 * 840_000,
      costPerGeneratedUsdMicros: 840_000,
      // O custo de TODOS os gerados dividido pelos aprovados: o que o dono paga por vídeo que pode usar.
      costPerApprovedUsdMicros: 12 * 840_000,
      avgSecondsToReady: 90,
    });
    const { key: _key, ...withoutKey } = groups[0] as (typeof groups)[number];
    expect(totals).toEqual(withoutKey);
  });

  it('filtra por produto, e a média sobe para o inteiro seguinte (INV-010)', async () => {
    const onlyA = await report(`?product=${A.productId}`);
    expect(onlyA.totals).toMatchObject({
      requested: 15,
      generated: 11,
      approved: 1,
      costUsdMicros: 11 * 840_000,
      costPerApprovedUsdMicros: 11 * 840_000,
    });
    const onlyB = await report(`?product=${B.productId}`);
    expect(onlyB.totals).toMatchObject({ requested: 15, generated: 1, approved: 0 });
    // Sem nenhum aprovado a média não se inventa.
    expect(onlyB.totals.costPerApprovedUsdMicros).toBeNull();
    expect(onlyB.totals.costPerGeneratedUsdMicros).toBe(840_000);
  });

  it('um produto sem vídeo: sem grupos, tudo zero e nenhuma média', async () => {
    const empty = await report(`?product=${C.productId}`);
    expect(empty.groups).toEqual([]);
    expect(empty.totals).toEqual({
      requested: 0,
      generated: 0,
      failed: 0,
      checksPassed: 0,
      auditPassed: 0,
      approved: 0,
      rejected: 0,
      costUsdMicros: 0,
      costPerGeneratedUsdMicros: null,
      costPerApprovedUsdMicros: null,
      avgSecondsToReady: null,
    });
  });

  it('só se agrupa por provedor, e o produto tem de ser um uuid', async () => {
    expect((await get(t, '/api/creatives/report?by=product', cookie)).statusCode).toBe(400);
    expect((await get(t, '/api/creatives/report?product=abc', cookie)).statusCode).toBe(400);
  });
});

// --- A revisão do dono ------------------------------------------------------------------------------------------------------

const review = (target: string, body: unknown, key?: string) =>
  apiPost(t, `/api/creatives/${target}/review`, body, {
    cookie,
    ...(key === undefined ? {} : { key }),
  });

const row = async (target: string) =>
  (
    await rig.admin.query<{
      status: string;
      rejected_by: string | null;
      review_decision: string | null;
      review_reasons: string[];
      review_note: string | null;
      reviewed_via: string | null;
      reviewed_at: Date | null;
    }>(
      `SELECT status, rejected_by, review_decision, review_reasons, review_note, reviewed_via, reviewed_at
         FROM creatives WHERE id = $1`,
      [target],
    )
  ).rows[0];

const reviewsOf = async (target: string) =>
  (
    await rig.admin.query<{
      decision: string;
      reasons: string[];
      note: string | null;
      via: string;
    }>(
      'SELECT decision, reasons, note, via FROM creative_reviews WHERE creative_id = $1 ORDER BY decided_at, id',
      [target],
    )
  ).rows;

describe('POST /api/creatives/:id/review: aprovar', () => {
  it('exige sessão e Idempotency-Key', async () => {
    const body = { decision: 'approve', expectedStatus: 'in_review' };
    expect((await apiPost(t, `/api/creatives/${id(A, 8)}/review`, body, {})).statusCode).toBe(401);
    const noKey = await t.app.inject({
      method: 'POST',
      url: `/api/creatives/${id(A, 8)}/review`,
      headers: {
        origin: t.config.jarvisOrigin,
        'x-jarvis': '1',
        'content-type': 'application/json',
        cookie: `hfy_session=${cookie}`,
      },
      payload: JSON.stringify(body),
    });
    expect(noKey.statusCode).toBe(400);
    expect(problem(noKey).code).toBe('idempotency.key_required');
    expect((await row(id(A, 8)))?.status).toBe('in_review');
  });

  it('o vídeo na revisão passa a aprovado: a linha, o registro em `creative_reviews` e o evento, juntos', async () => {
    const target = id(A, 0);
    const res = await review(target, {
      decision: 'approve',
      expectedStatus: 'in_review',
      note: 'ficou bom',
    });
    expect(res.statusCode, res.body).toBe(200);
    const done = CreativeReviewResponse.parse(res.json());
    expect(done).toMatchObject({ id: target, status: 'approved', decision: 'approve' });

    expect(await row(target)).toMatchObject({
      status: 'approved',
      rejected_by: null,
      review_decision: 'approve',
      review_reasons: [],
      review_note: 'ficou bom',
      reviewed_via: 'owner',
    });
    expect((await row(target))?.reviewed_at).not.toBeNull();
    expect(await reviewsOf(target)).toEqual([
      { decision: 'approve', reasons: [], note: 'ficou bom', via: 'owner' },
    ]);
    const events = await eventsOf(rig, 'creative.reviewed', target);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      actor: 'operator',
      correlation_id: A.correlationId,
      payload: {
        decision: 'approved',
        via: 'owner',
        reasons: [],
        requiredReason: 'first_in_category',
      },
    });
  });

  it('a lista passa a mostrar o vídeo aprovado pelo dono', async () => {
    const { items } = await list(`?product=${A.productId}&status=approved&limit=200`);
    expect(items.find((item) => item.id === id(A, 0))).toMatchObject({
      reviewedVia: 'owner',
      status: 'approved',
    });
  });
});

describe('POST /api/creatives/:id/review: rejeitar', () => {
  it('com motivos: sem repetir, na ordem dada, e a nota', async () => {
    const target = id(A, 1);
    const res = await review(target, {
      decision: 'reject',
      expectedStatus: 'in_review',
      reasons: ['wrong_product', 'claim', 'wrong_product'],
      note: 'o produto da cena não é o nosso',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(CreativeReviewResponse.parse(res.json())).toMatchObject({
      status: 'rejected',
      decision: 'reject',
    });
    expect(await row(target)).toMatchObject({
      status: 'rejected',
      rejected_by: 'owner',
      review_decision: 'reject',
      review_reasons: ['wrong_product', 'claim'],
      review_note: 'o produto da cena não é o nosso',
      reviewed_via: 'owner',
    });
    expect(await reviewsOf(target)).toEqual([
      {
        decision: 'reject',
        reasons: ['wrong_product', 'claim'],
        note: 'o produto da cena não é o nosso',
        via: 'owner',
      },
    ]);
    const [event] = await eventsOf(rig, 'creative.reviewed', target);
    expect(event?.payload).toEqual({
      decision: 'rejected',
      via: 'owner',
      reasons: ['wrong_product', 'claim'],
      requiredReason: 'first_in_category',
    });
  });

  it('sem dizer o motivo vale `other` (a análise das rejeições precisa de pelo menos um)', async () => {
    const target = id(A, 2);
    const res = await review(target, { decision: 'reject', expectedStatus: 'in_review' });
    expect(res.statusCode, res.body).toBe(200);
    expect((await row(target))?.review_reasons).toEqual(['other']);
    expect((await reviewsOf(target))[0]?.reasons).toEqual(['other']);
    const [event] = await eventsOf(rig, 'creative.reviewed', target);
    expect(event?.payload).toMatchObject({
      reasons: ['other'],
      requiredReason: 'visual_unverified',
    });
  });

  it('o dono pode rejeitar o que o motor aprovou sem amostra', async () => {
    const target = id(A, 3);
    const res = await review(target, {
      decision: 'reject',
      expectedStatus: 'approved',
      reasons: ['artificial_look'],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(await row(target)).toMatchObject({
      status: 'rejected',
      rejected_by: 'owner',
      reviewed_via: 'owner',
    });
    const [event] = await eventsOf(rig, 'creative.reviewed', target);
    expect(event?.payload).toMatchObject({ decision: 'rejected', requiredReason: null });
  });
});

describe('POST /api/creatives/:id/review: o recurso do que o Auditor rejeitou', () => {
  it('volta para a revisão, sem quem rejeitou, e a lista diz que é um recurso', async () => {
    const target = id(A, 5);
    const res = await review(target, {
      decision: 'appeal',
      expectedStatus: 'rejected',
      note: 'a frase é da copy aprovada',
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(CreativeReviewResponse.parse(res.json())).toMatchObject({
      status: 'in_review',
      decision: 'appeal',
    });
    expect(await row(target)).toMatchObject({
      status: 'in_review',
      rejected_by: null,
      review_decision: 'appeal',
      review_reasons: [],
      reviewed_via: null,
    });
    expect(await reviewsOf(target)).toEqual([
      { decision: 'appeal', reasons: [], note: 'a frase é da copy aprovada', via: 'owner' },
    ]);
    const [event] = await eventsOf(rig, 'creative.reviewed', target);
    expect(event?.payload).toEqual({
      decision: 'appealed',
      via: 'owner',
      reasons: [],
      requiredReason: null,
    });
    const { items } = await list(`?product=${A.productId}&status=in_review&limit=200`);
    expect(items.find((item) => item.id === target)).toMatchObject({
      reviewRequiredReason: 'appealed',
      rejectedBy: null,
    });
  });

  it('e o dono decide depois: a aprovação lembra que o vídeo estava ali por causa do recurso', async () => {
    const target = id(A, 5);
    const res = await review(target, { decision: 'approve', expectedStatus: 'in_review' });
    expect(res.statusCode, res.body).toBe(200);
    expect((await reviewsOf(target)).map((r) => r.decision)).toEqual(['appeal', 'approve']);
    const events = await eventsOf(rig, 'creative.reviewed', target);
    expect(events.map((e) => e.payload.decision)).toEqual(['appealed', 'approved']);
    expect(events[1]?.payload.requiredReason).toBe('appealed');
    const detail = CreativeDetail.parse((await get(t, `/api/creatives/${target}`, cookie)).json());
    expect(detail.reviews.map((r) => r.decision)).toEqual(['appeal', 'approve']);
  });

  it('não há recurso do que reprovou numa medida, do que o dono mesmo rejeitou ou do que nem foi rejeitado', async () => {
    const byChecks = await review(id(A, 4), { decision: 'appeal', expectedStatus: 'rejected' });
    expect(byChecks.statusCode).toBe(409);
    expect(problem(byChecks)).toMatchObject({ code: 'creatives.appeal_not_allowed' });
    expect(problem(byChecks).detail).toMatch(/medida objetiva/);

    const byOwner = await review(id(A, 1), { decision: 'appeal', expectedStatus: 'rejected' });
    expect(byOwner.statusCode).toBe(409);
    expect(problem(byOwner).detail).toMatch(/Você mesmo rejeitou/);

    const inReview = await review(id(A, 9), { decision: 'appeal', expectedStatus: 'in_review' });
    expect(inReview.statusCode).toBe(409);
    expect(problem(inReview).detail).toMatch(
      /Só dá para pedir recurso de um vídeo que o Auditor rejeitou/,
    );

    expect((await row(id(A, 4)))?.status).toBe('rejected');
    expect(await reviewsOf(id(A, 4))).toEqual([]);
  });
});

describe('POST /api/creatives/:id/review: o que não vale (409 em português, nada gravado)', () => {
  it('o vídeo mudou desde que o dono o viu: `expectedStatus` não confere', async () => {
    const target = id(A, 8);
    const res = await review(target, { decision: 'approve', expectedStatus: 'approved' });
    expect(res.statusCode).toBe(409);
    expect(problem(res)).toMatchObject({ code: 'creatives.status_changed' });
    expect(problem(res).detail).toMatch(/mudou desde que você o viu: agora está na sua revisão/);
    expect((await row(target))?.status).toBe('in_review');
    expect(await reviewsOf(target)).toEqual([]);
    expect(await eventsOf(rig, 'creative.reviewed', target)).toEqual([]);
  });

  it.each([
    [
      'aprovar o que já está aprovado',
      0,
      { decision: 'approve', expectedStatus: 'approved' },
      /já está aprovado/,
    ],
    [
      'rejeitar o que já está rejeitado',
      1,
      { decision: 'reject', expectedStatus: 'rejected' },
      /já está rejeitado/,
    ],
    [
      'aprovar o que está rejeitado',
      1,
      { decision: 'approve', expectedStatus: 'rejected' },
      /está rejeitado: só dá para aprovar o que está na sua revisão/,
    ],
    [
      'decidir um vídeo que ainda espera as checagens',
      7,
      { decision: 'approve', expectedStatus: 'generated' },
      /ainda não chegou à sua revisão \(agora está gerado, esperando as checagens\)/,
    ],
    [
      'decidir um vídeo que nem foi gerado',
      12,
      { decision: 'reject', expectedStatus: 'requested' },
      /ainda não chegou à sua revisão \(agora está pedido ao provedor\)/,
    ],
  ])('%s', async (_label, index, body, pattern) => {
    const target = id(A, index);
    const before = await row(target);
    const res = await review(target, body);
    expect(res.statusCode).toBe(409);
    expect(problem(res)).toMatchObject({ code: 'creatives.review_not_allowed' });
    expect(problem(res).detail).toMatch(pattern);
    expect(await row(target)).toEqual(before);
  });

  it.each([
    [
      'motivos ao aprovar',
      { decision: 'approve', expectedStatus: 'in_review', reasons: ['claim'] },
      'creatives.reasons_only_on_reject',
    ],
    [
      'motivos ao pedir recurso',
      { decision: 'appeal', expectedStatus: 'rejected', reasons: ['other'] },
      'creatives.reasons_only_on_reject',
    ],
  ])('400: %s', async (_label, body, code) => {
    const res = await review(id(A, 9), body);
    expect(res.statusCode).toBe(400);
    expect(problem(res).code).toBe(code);
  });

  it.each([
    ['decisão que não existe', { decision: 'talvez', expectedStatus: 'in_review' }],
    ['sem o estado que o dono viu', { decision: 'approve' }],
    ['estado que não existe', { decision: 'approve', expectedStatus: 'aprovadinho' }],
    [
      'motivo que não existe',
      { decision: 'reject', expectedStatus: 'in_review', reasons: ['feio'] },
    ],
    ['nota vazia', { decision: 'reject', expectedStatus: 'in_review', note: '   ' }],
    [
      'nota comprida demais',
      { decision: 'reject', expectedStatus: 'in_review', note: 'x'.repeat(501) },
    ],
    ['campo a mais', { decision: 'approve', expectedStatus: 'in_review', extra: 1 }],
  ])('400: %s', async (_label, body) => {
    expect((await review(id(A, 9), body)).statusCode).toBe(400);
  });

  it('vídeo que não existe é 404, e id malformado é 400', async () => {
    const missing = await review('0190a7b0-0000-7000-8000-000000000000', {
      decision: 'approve',
      expectedStatus: 'in_review',
    });
    expect(missing.statusCode).toBe(404);
    expect(problem(missing).code).toBe('creative.not_found');
    expect(
      (await review('nao-e-uuid', { decision: 'approve', expectedStatus: 'in_review' })).statusCode,
    ).toBe(400);
    // Nada disso mexeu no vídeo que os testes de validação usaram.
    expect((await row(id(A, 9)))?.status).toBe('in_review');
    expect(await reviewsOf(id(A, 9))).toEqual([]);
  });
});

describe('POST /api/creatives/:id/review: repetir e disputar', () => {
  it('Idempotency-Key: o mesmo pedido devolve a mesma resposta sem nova linha nem novo evento; a mesma chave com outro pedido é recusada', async () => {
    const target = id(A, 9);
    const key = newKey();
    const body = { decision: 'approve', expectedStatus: 'in_review' };
    const first = await review(target, body, key);
    const again = await review(target, body, key);
    expect(first.statusCode).toBe(200);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(await reviewsOf(target)).toHaveLength(1);
    expect(await eventsOf(rig, 'creative.reviewed', target)).toHaveLength(1);
    const other = await review(target, { decision: 'reject', expectedStatus: 'in_review' }, key);
    expect(other.statusCode).toBe(409);
    expect(problem(other).code).toBe('idempotency.key_reused');
    expect((await row(target))?.status).toBe('approved');
  });

  it('duas decisões ao mesmo tempo sobre o mesmo vídeo: uma vale, a outra vê que o vídeo mudou', async () => {
    const target = id(A, 10);
    const [approve, reject] = await Promise.all([
      review(target, { decision: 'approve', expectedStatus: 'in_review' }),
      review(target, { decision: 'reject', expectedStatus: 'in_review', reasons: ['other'] }),
    ]);
    const codes = [approve.statusCode, reject.statusCode].sort();
    expect(codes).toEqual([200, 409]);
    const loser = approve.statusCode === 409 ? approve : reject;
    expect(problem(loser).code).toBe('creatives.status_changed');
    // Exatamente uma decisão no registro e no Ledger, e a linha ficou como a vencedora a deixou.
    expect(await reviewsOf(target)).toHaveLength(1);
    expect(await eventsOf(rig, 'creative.reviewed', target)).toHaveLength(1);
    const winner = approve.statusCode === 200 ? 'approved' : 'rejected';
    expect((await row(target))?.status).toBe(winner);
  });
});
