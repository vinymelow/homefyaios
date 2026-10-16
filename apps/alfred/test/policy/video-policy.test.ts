/**
 * A política de vídeo (M5, T-507; ADR-041 pontos 3 e 4; INV-002, INV-010, INV-011; RECONCILIATION G-112, G-115, G-116). Postgres
 * real. O que se prova:
 *  - os três tetos em dinheiro SÃO a autorização do gasto: sem eles definidos pelo dono (P8) o vídeo é NEGADO; com eles, passa sem cartão;
 *  - o teto diário e o do produto contam o que já foi gasto E o que está em voo (dois vídeos propostos juntos não passam, cada um, por
 *    um teto que juntos estouram), e o dinheiro é micro-dólar inteiro que só vira centavo no fim, para cima;
 *  - licença do provedor, duração aceita, divulgação de IA e veredicto do Auditor são condições da regra; fato que não se prova
 *    fica ausente e a condição não vale (INV-011).
 */
import { uuidv7 } from '@homefy/core';
import type { TestDatabase } from '@homefy/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VideoProviderCatalog } from '../../src/creatives/video-providers';
import { PolicyEngine } from '../../src/policy/engine';
import { loadSnapshot } from '../../src/policy/facts';
import { loadPolicyConfig } from '../../src/policy/loader';
import {
  createVideoRig,
  ESTIMATE_15S as ESTIMATE,
  GENEROUS,
  strictPolicy,
  type VideoRig,
  type VideoSeed as Seed,
} from '../creatives/seed';

// 13:00 em Lisboa de 16/out/2026 (UTC+1): o "dia do dono" começa às 23:00Z de 15/out e termina às 23:00Z de 16/out.
const NOW = new Date('2026-10-16T12:00:00Z');
const TODAY = new Date('2026-10-16T08:00:00Z');
const YESTERDAY = new Date('2026-10-15T08:00:00Z');

let rig: VideoRig;
let db: TestDatabase;
let catalog: VideoProviderCatalog;
let engine: PolicyEngine;

// Um banco novo por teste: o livro de custos é só-acréscimo e os vídeos em voo de um teste contariam no seguinte.
beforeEach(async () => {
  rig = await createVideoRig({ clock: () => NOW, ownerTimeZone: 'Europe/Lisbon' });
  ({ db, catalog, engine } = rig);
});
afterEach(async () => {
  await rig.close();
});

const scheduler = () => rig.scheduler();
const api = () => rig.api();
const newProduct = () => rig.newProduct();
const seed: VideoRig['seed'] = (options) => rig.seed(options);
const setLimits: VideoRig['setLimits'] = (limits) => rig.setLimits(limits);
const ledger: VideoRig['ledger'] = (micros, at, productId, ref) =>
  rig.ledger(micros, at, productId, ref);
const decide: VideoRig['decide'] = (proposalId) => rig.decide(proposalId);
const stored: VideoRig['stored'] = (proposalId) => rig.stored(proposalId);

describe('os três tetos são a autorização do gasto (INV-011, P8)', () => {
  it('sem nenhum teto definido pelo dono, o vídeo é NEGADO antes de qualquer cartão', async () => {
    const { proposalId } = await seed();
    const { result, row } = await decide(proposalId);
    expect(result).toMatchObject({ evaluated: true, decision: 'DENY', status: 'denied' });
    expect(row.rule_ids).toEqual(['LIM-AI-VIDEO']);
    expect(row.reason).toMatch(/ai\.video_max_cents ainda não foi definido/);
  });

  it('com só um dos três, os outros dois ainda negam, um por um', async () => {
    await setLimits({ video: 600 });
    expect((await decide((await seed()).proposalId)).row.rule_ids).toEqual(['LIM-AI-DAILY']);
    await setLimits({ daily: 4_000 });
    expect((await decide((await seed()).proposalId)).row.rule_ids).toEqual(['LIM-AI-PRODUCT']);
  });

  it('com os três definidos e tudo em ordem, a política LIBERA sozinha (sem cartão), com os números exatos no registro', async () => {
    await setLimits(GENEROUS);
    const { proposalId } = await seed();
    const { result, row } = await decide(proposalId);
    expect(result).toMatchObject({ decision: 'ALLOW', status: 'allowed', shortCode: null });
    expect(row.rule_ids).toEqual(['POL-VIDEO-001']);
    expect(row.facts).toMatchObject({
      'proposal.money_at_risk_cents': 126,
      'account.ai_spend_after_cents': 126,
      'product.ai_cost_after_micros': ESTIMATE,
      'limit:ai.video_max_cents': 600,
      'limit:ai.daily_cap_cents': 4_000,
      'limit:ai.cost_per_product_cap_micros': 50_000_000,
      'creative.audit_passed': true,
      'creative.ai_disclosure_ok': true,
      'creative.provider_ok': true,
    });
  });

  it('o teto por vídeo vale na borda: 126 ¢ passa, 125 ¢ nega (a estimativa sobe para o centavo)', async () => {
    await setLimits({ video: 126, daily: 4_000, product: 50_000_000 });
    expect((await decide((await seed()).proposalId)).result).toMatchObject({ decision: 'ALLOW' });
    await db.admin.query(`UPDATE limits SET value = 125 WHERE key = 'ai.video_max_cents'`);
    const denied = await decide((await seed()).proposalId);
    expect(denied.row.rule_ids).toEqual(['LIM-AI-VIDEO']);
    expect(denied.row.reason).toMatch(/\(125\) seria ultrapassado \(126\)/);
  });

  it('um teto zero nega tudo que gasta', async () => {
    await setLimits({ video: 0, daily: 4_000, product: 50_000_000 });
    expect((await decide((await seed()).proposalId)).row.rule_ids).toEqual(['LIM-AI-VIDEO']);
  });
});

describe('o teto diário conta o que já foi gasto no dia do dono, o que está em voo e esta proposta', () => {
  it('o gasto de HOJE (de qualquer fornecedor) entra; o de ontem não', async () => {
    await setLimits({ video: 600, daily: 300, product: 50_000_000 });
    await ledger(1_000_000, TODAY); // 100 ¢ hoje
    await ledger(9_000_000, YESTERDAY); // não conta
    const { row } = await decide((await seed()).proposalId);
    // 100 ¢ + 126 ¢ = 226 ¢ <= 300
    expect(row.facts['account.ai_spend_after_cents']).toBe(226);
    expect(row.rule_ids).toEqual(['POL-VIDEO-001']);
  });

  it('estourar o teto do dia nega, e a soma é feita em micro-dólar antes de virar centavo (para cima)', async () => {
    await setLimits({ video: 600, daily: 225, product: 50_000_000 });
    await ledger(1_000_001, TODAY); // 100,0001 ¢
    const { row } = await decide((await seed()).proposalId);
    // ceil((1_000_001 + 1_260_000) / 10_000) = ceil(226,0001) = 227 > 225
    expect(row.rule_ids).toEqual(['LIM-AI-DAILY']);
    expect(row.reason).toMatch(/\(225\) seria ultrapassado \(227\)/);
  });

  it('o limite do dia é o do FUSO do dono: 23:30 em Lisboa de ontem ainda é ontem, 00:30 de hoje já é hoje', async () => {
    await setLimits({ video: 600, daily: 10_000, product: 50_000_000 });
    await ledger(2_000_000, new Date('2026-10-15T22:30:00Z')); // 23:30 em Lisboa de 15/out
    await ledger(3_000_000, new Date('2026-10-15T23:30:00Z')); // 00:30 em Lisboa de 16/out
    const { row } = await decide((await seed()).proposalId);
    expect(row.facts['account.ai_spend_after_cents']).toBe(300 + 126);
  });

  it('o que está EM VOO conta: dois vídeos propostos juntos não passam, cada um, por um teto que juntos estouram', async () => {
    await setLimits({ video: 600, daily: 200, product: 50_000_000 }); // cabe UM vídeo de 126 ¢, não dois
    const first = await decide((await seed()).proposalId);
    expect(first.result).toMatchObject({ decision: 'ALLOW', status: 'allowed' });
    const second = await decide((await seed()).proposalId);
    expect(second.row.rule_ids).toEqual(['LIM-AI-DAILY']);
    expect(second.row.facts['account.ai_spend_after_cents']).toBe(252);
  });

  it('um vídeo que espera o cartão do dono NÃO conta como em voo (ainda não gasta)', async () => {
    await setLimits({ video: 600, daily: 200, product: 50_000_000 });
    await api().query(
      `INSERT INTO autonomy_levels (action_type, level) VALUES ('video.generate', 0)`,
    );
    // Sobe o nível mínimo para forçar o cartão: o primeiro fica aberto, esperando, e não ocupa o teto do segundo.
    const strict = new PolicyEngine({
      pool: api(),
      config: strictPolicy(),
      clock: () => NOW,
      videoProviders: catalog,
    });
    const waiting = await strict.evaluateProposal((await seed()).proposalId);
    expect(waiting).toMatchObject({ decision: 'REQUIRE_APPROVAL', status: 'awaiting_approval' });
    const next = await seed();
    const snapshot = await loadSnapshot(api(), await stored(next.proposalId), {
      now: NOW,
      videoProviders: catalog,
    });
    expect(snapshot.facts['account.ai_spend_after_cents']).toBe(126);
  });

  it('depois que o custo entra no livro (com a referência do vídeo), ele deixa de contar como em voo: nunca em dobro', async () => {
    await setLimits({ video: 600, daily: 4_000, product: 50_000_000 });
    const flying = await seed();
    await decide(flying.proposalId); // allowed
    await scheduler().query(`UPDATE creatives SET status = 'requested' WHERE id = $1`, [
      flying.creativeId,
    ]);
    const watcher = await seed();
    let snapshot = await loadSnapshot(api(), await stored(watcher.proposalId), {
      now: NOW,
      videoProviders: catalog,
    });
    expect(snapshot.facts['account.ai_spend_after_cents']).toBe(252); // 126 em voo + 126 desta
    await ledger(ESTIMATE, TODAY, flying.productId, flying.creativeId);
    snapshot = await loadSnapshot(api(), await stored(watcher.proposalId), {
      now: NOW,
      videoProviders: catalog,
    });
    expect(snapshot.facts['account.ai_spend_after_cents']).toBe(252); // 126 no livro + 126 desta: o mesmo número, sem somar o em voo de novo
  });

  const spendOf = async (proposalId: string): Promise<unknown> =>
    (
      await loadSnapshot(api(), await stored(proposalId), {
        now: NOW,
        videoProviders: catalog,
        ownerTimeZone: 'Europe/Lisbon',
      })
    ).facts['account.ai_spend_after_cents'];

  it('depois de liberada, cada proposta conta as reservas que vieram ANTES da dela, e nunca as que vieram depois (a vez na fila)', async () => {
    await setLimits({ video: 600, daily: 400, product: 50_000_000 }); // cabem três de 126 ¢ (378 ¢)
    const a = await seed();
    const b = await seed();
    const c = await seed();
    for (const x of [a, b, c]) {
      expect((await decide(x.proposalId)).result).toMatchObject({ decision: 'ALLOW' });
    }
    // Na execução, se a margem do dia encolher no meio do lote, é o FIM da fila que não passa, não a fila inteira.
    expect([
      await spendOf(a.proposalId),
      await spendOf(b.proposalId),
      await spendOf(c.proposalId),
    ]).toEqual([126, 252, 378]);
  });

  it('quinze propostas decididas AO MESMO TEMPO não passam pelo mesmo saldo: o teto cabe cinco, e só cinco são liberadas (T-507)', async () => {
    await setLimits({ video: 600, daily: 650, product: 500_000_000 }); // 5 × 126 ¢ = 630; o sexto estoura
    const seeded = [];
    for (let i = 0; i < 15; i += 1) seeded.push(await seed());
    const results = await Promise.all(seeded.map((s) => engine.evaluateProposal(s.proposalId)));
    const decisions = results.map((r) => (r.evaluated ? r.decision : 'NOT_EVALUATED'));
    expect(decisions.filter((d) => d === 'ALLOW')).toHaveLength(5);
    expect(decisions.filter((d) => d === 'DENY')).toHaveLength(10);
    // Cada liberada viu as reservas das anteriores: 126, 252, 378, 504 e 630 centavos, sem repetir nenhum saldo.
    const { rows } = await db.admin.query<{ spend: number }>(
      `SELECT (facts ->> 'account.ai_spend_after_cents')::int AS spend FROM policy_decisions
        WHERE moment = 'request' AND decision = 'ALLOW' ORDER BY 1`,
    );
    expect(rows.map((r) => r.spend)).toEqual([126, 252, 378, 504, 630]);
    const denied = await db.admin.query<{ rule_ids: string[] }>(
      `SELECT DISTINCT rule_ids FROM policy_decisions WHERE moment = 'request' AND decision = 'DENY'`,
    );
    expect(denied.rows.map((r) => r.rule_ids)).toEqual([['LIM-AI-DAILY']]);
  });

  it('um vídeo já EM GERAÇÃO conta para todos, tenha vindo antes ou depois: é gasto de verdade', async () => {
    await setLimits(GENEROUS);
    const a = await seed();
    const b = await seed();
    await decide(a.proposalId);
    await decide(b.proposalId);
    expect(await spendOf(a.proposalId)).toBe(126); // b veio depois e ainda espera: não conta para a
    await rig
      .executor()
      .query(
        `UPDATE creatives SET status = 'generating', provider_state = 'submitting', submit_started_at = now() WHERE id = $1`,
        [b.creativeId],
      );
    expect(await spendOf(a.proposalId)).toBe(252);
  });
});

describe('o teto por produto conta o custo de IA e vídeo do produto, o que está em voo e esta proposta', () => {
  it('só o custo do PRÓPRIO produto entra, de qualquer tipo (LLM dos agentes inclusive)', async () => {
    await setLimits({ video: 600, daily: 4_000, product: 3_000_000 });
    const productId = await newProduct();
    const otherId = await newProduct();
    await ledger(1_500_000, YESTERDAY, productId); // conta: o produto inteiro, não só hoje
    await ledger(9_000_000, TODAY, otherId); // outro produto: não conta
    const { row } = await decide((await seed({ productId })).proposalId);
    expect(row.facts['product.ai_cost_after_micros']).toBe(1_500_000 + ESTIMATE);
    expect(row.rule_ids).toEqual(['POL-VIDEO-001']);
  });

  it('estourar o teto do produto nega', async () => {
    await setLimits({ video: 600, daily: 4_000, product: 2_700_000 });
    const productId = await newProduct();
    await ledger(1_500_000, YESTERDAY, productId);
    const { row } = await decide((await seed({ productId })).proposalId);
    expect(row.rule_ids).toEqual(['LIM-AI-PRODUCT']);
    expect(row.reason).toMatch(/\(2700000\) seria ultrapassado \(2760000\)/);
  });

  it('o vídeo em voo de OUTRO produto conta no teto do dia, mas não no do produto', async () => {
    await setLimits({ video: 600, daily: 4_000, product: 2_000_000 });
    await decide((await seed()).proposalId); // outro produto, liberado, em voo
    const { row } = await decide((await seed()).proposalId);
    expect(row.facts['account.ai_spend_after_cents']).toBe(252);
    expect(row.facts['product.ai_cost_after_micros']).toBe(ESTIMATE);
    expect(row.rule_ids).toEqual(['POL-VIDEO-001']);
  });
});

describe('as condições da regra: licença, duração, divulgação de IA e Auditor', () => {
  const approval = async (
    seedOptions: Seed,
    options: { videoProviders?: VideoProviderCatalog | null } = {},
  ) => {
    await setLimits(GENEROUS);
    const local =
      options.videoProviders === null
        ? new PolicyEngine({ pool: api(), config: loadPolicyConfig(), clock: () => NOW })
        : engine;
    const { proposalId } = await seed(seedOptions);
    const result = await local.evaluateProposal(proposalId);
    const { rows } = await db.admin.query<{
      rule_ids: string[];
      failed: Array<{ fact: string; observed: unknown }>;
    }>(
      `SELECT rule_ids, failed FROM policy_decisions WHERE proposal_id = $1 AND moment = 'request'`,
      [proposalId],
    );
    return { result, failed: (rows[0]?.failed ?? []).map((f) => f.fact), rule: rows[0]?.rule_ids };
  };

  it('o provedor sem licença de uso comercial confirmada (os dois de verdade nascem assim) exige o dono', async () => {
    const out = await approval({ provider: 'kling', lengthS: 10, estimate: 840_000 });
    expect(out.result).toMatchObject({ decision: 'REQUIRE_APPROVAL', status: 'awaiting_approval' });
    expect(out.failed).toEqual(['creative.provider_ok']);
  });

  it('duração que o provedor não aceita exige o dono (a falsa vai de 5 a 30 s)', async () => {
    const out = await approval({ lengthS: 4, estimate: 336_000 });
    expect(out.failed).toEqual(['creative.provider_ok']);
    expect((await approval({ lengthS: 31, estimate: 2_604_000 })).failed).toEqual([
      'creative.provider_ok',
    ]);
  });

  it('a proposta que diz outro provedor, ou outra duração, que o criativo exige o dono', async () => {
    expect((await approval({ payloadProvider: 'kling' })).failed).toEqual(['creative.provider_ok']);
    expect((await approval({ payloadLengthS: 20 })).failed).toEqual(['creative.provider_ok']);
  });

  it('sem o catálogo dos provedores o fato fica AUSENTE e o vídeo não é liberado (INV-011)', async () => {
    const out = await approval({}, { videoProviders: null });
    expect(out.result).toMatchObject({ decision: 'REQUIRE_APPROVAL' });
    expect(out.failed).toEqual(['creative.provider_ok']);
  });

  it('vídeo com pessoa ou voz de IA sem a divulgação de IA exige o dono; com a divulgação, passa', async () => {
    const without = await approval({ mode: 'AI_PRESENTER_DEMO', aiDisclosure: false });
    expect(without.failed).toEqual(['creative.ai_disclosure_ok']);
    const withIt = await approval({ mode: 'AI_PRESENTER_DEMO', aiDisclosure: true });
    expect(withIt.result).toMatchObject({ decision: 'ALLOW' });
    // O modo que não leva pessoa de IA (demonstração do produto) não exige a divulgação.
    expect((await approval({ mode: 'PRODUCT_DEMO', aiDisclosure: false })).result).toMatchObject({
      decision: 'ALLOW',
    });
  });

  it('o Auditor precisa ter aprovado o roteiro (PASS): REWORK, BLOCK e a falta de veredicto exigem o dono', async () => {
    for (const verdict of ['REWORK', 'BLOCK', null] as const) {
      const out = await approval({ verdict });
      expect(out.failed, String(verdict)).toEqual(['creative.audit_passed']);
    }
    expect((await approval({ verdict: 'PASS' })).result).toMatchObject({ decision: 'ALLOW' });
  });

  it('o veredicto vale para o brief DESTE vídeo: o PASS de outro brief não conta', async () => {
    await setLimits(GENEROUS);
    const first = await seed({ verdict: 'PASS' });
    const productId = first.productId;
    const second = await seed({ productId, verdict: null }); // outro brief do mesmo produto, sem veredicto
    expect((await decide(second.proposalId)).row.rule_ids).toEqual(['POL-VIDEO-001']);
    const { rows } = await db.admin.query<{ failed: Array<{ fact: string }> }>(
      `SELECT failed FROM policy_decisions WHERE proposal_id = $1 AND moment = 'request'`,
      [second.proposalId],
    );
    expect(rows[0]?.failed.map((f) => f.fact)).toEqual(['creative.audit_passed']);
  });

  it('alvo inconsistente (outro criativo ou outro produto) não prova nada: sem os números do gasto, o teto nega', async () => {
    const otherCreative = uuidv7();
    const a = await approval({ targetCreative: otherCreative });
    expect(a.result).toMatchObject({ decision: 'DENY', status: 'denied' });
    expect(a.rule).toEqual(['LIM-AI-DAILY']);
    const otherProduct = await newProduct();
    const b = await approval({ targetProduct: otherProduct });
    expect(b.result).toMatchObject({ decision: 'DENY', status: 'denied' });
    expect(b.rule).toEqual(['LIM-AI-DAILY']);
  });

  it('com o nível de autonomia da ação em 0 (o padrão) e `min_level_for_auto: 0`, quem decide são as condições', async () => {
    const out = await approval({});
    expect(out.rule).toEqual(['POL-VIDEO-001']);
    expect(out.result).toMatchObject({ decision: 'ALLOW' });
  });
});
