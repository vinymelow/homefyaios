// Testes das regras do Painel Homefy (docs/painel/src/rules.js): funções puras, sem navegador.
// Rodar: pnpm test:painel   (ou: node --test docs/painel/test-rules.mjs; lê o knowledge/ops/limits.yaml verdadeiro com o pacote `yaml` do workspace)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const R = createRequire(import.meta.url)('./src/rules.js');

// O `yaml` é dependência do pacote `tools` (a CI instala do lockfile): o teste não precisa de Python nem de PyYAML.
const YAML = createRequire(path.join(repo, 'tools/package.json'))('yaml');
const limits = YAML.parse(readFileSync(path.join(repo, 'knowledge/ops/limits.yaml'), 'utf8'));
const extra = JSON.parse(readFileSync(path.join(here, 'params.json'), 'utf8'));
const P = R.buildParams(limits, extra);

// O exemplo da skill budget-envelope: preço 29,90, landed 9,40, taxa 2,9% + 0,30 (= 1,17), devoluções 3% (= 0,90).
const FSR = { priceCents: 2990, landedCents: 940, feeBps: 290, feeFixedCents: 30, returnsBps: 300 };

// ---------------------------------------------------------------------------------------------------------------
test('dinheiro: entrada digitada vira centavos inteiros e o resto vira null', () => {
  const ok = { '29,90': 2990, '29.90': 2990, '29,9': 2990, '1.234,56': 123456, '1,234.56': 123456, 'US$ 29,90': 2990, '$5': 500, '0,5': 50, '12': 1200, '1.234': 123400, '1,234': 123400, ' 7,05 ': 705 };
  for (const [input, cents] of Object.entries(ok)) assert.equal(R.toCents(input), cents, input);
  for (const bad of ['', 'abc', '-5', '1e3', '12,345,67x', '1.234.56', '1,23,456', '29,999,9', '$', '9007199254740993']) assert.equal(R.toCents(bad), null, bad);
  assert.equal(R.toCents(29.9), null, 'número solto não é aceito: dinheiro entra como texto');
  assert.equal(R.fmtMoney(2990), 'US$ 29,90');
  assert.equal(R.fmtMoney(123456), 'US$ 1.234,56');
  assert.equal(R.fmtMoney(5, {}), 'US$ 0,05');
  assert.equal(R.fmtMoney(5500, { short: true }), 'US$ 55');
  assert.equal(R.fmtMoney(-1843), '−US$ 18,43');
  assert.equal(R.fmtMoney(null), '—');
  assert.equal(R.fmtBpsX(15000), '1,5×');
  assert.equal(R.fmtBpsX(7000), '0,7×');
  assert.equal(R.fmtBpsX(30000), '3×');
  assert.equal(R.toInt('1.234'), 1234);
  assert.equal(R.toInt('12,5'), null);
  assert.equal(R.toNumber('2,5'), 2.5);
  assert.equal(R.microsToCents(1_000_000), 100);
  assert.equal(R.microsToCents(1_000_001), 101, 'micro-dólares sobem para centavos: nunca subestima o gasto');
});

test('datas: dias da loja, contagem regressiva e congelamento de fim de ano', () => {
  assert.equal(R.daysBetween('2026-10-19', '2026-11-20'), 32);
  assert.equal(R.addDays('2026-11-30', 2), '2026-12-02');
  assert.equal(R.isDay('2026-02-30'), false);
  assert.equal(R.fmtDay('2026-10-19'), '19/10/2026');
  assert.equal(R.dayInZone(Date.parse('2026-10-20T02:00:00Z'), 'America/Denver'), '2026-10-19');
  assert.equal(R.dayInZone(Date.parse('2026-10-20T07:00:00Z'), 'America/Denver'), '2026-10-20');
  const hoje = R.seasonAt('2026-10-19', P.season);
  assert.deepEqual([hoje.freeze, hoje.cpmMultiplierBps, hoje.daysToFreeze], [false, 10000, 32]);
  assert.equal(R.seasonAt('2026-11-20', P.season).freeze, true);
  assert.equal(R.seasonAt('2026-12-01', P.season).freeze, true, 'o último dia ainda é congelamento');
  assert.equal(R.seasonAt('2026-12-02', P.season).freeze, false);
  assert.equal(R.seasonAt('2026-11-25', P.season).cpmMultiplierBps, 13000);
  const now = Date.parse('2026-10-19T12:00:00Z');
  assert.equal(R.countdown(now + 30 * 60000, now).label, 'em 30 min');
  assert.equal(R.countdown(now + 30 * 60000, now).urgent, true);
  assert.equal(R.countdown(now + 5 * 3600000, now).label, 'em 5 h');
  assert.equal(R.countdown(now + 3 * 86400000, now).label, 'em 3 dias');
  assert.equal(R.countdown(now - 1, now).expired, true);
});

test('parâmetros: o limits.yaml verdadeiro vira os números das regras e nada nasce no código', () => {
  assert.equal(P.env.targetCpaRatioBps, 7000);
  assert.equal(P.env.maxTestBudgetCapCents, 7500);
  assert.equal(P.env.minDailyBudgetCents, 1000);
  assert.equal(P.env.testWindowDays, 5);
  assert.equal(P.env.priceFloorMultiple, 3);
  assert.equal(P.env.kitOnlyBelowCents, 1500);
  assert.equal(P.env.minCmPctAmber, 35);
  assert.equal(P.test.divergenceMaxPct, 25);
  assert.equal(P.test.presets.owner.killFast.spendBps, 15000);
  assert.equal(P.test.presets.owner.kill.cpaBps, 13000);
  assert.equal(P.test.presets.owner.success.minPurchases, 3);
  assert.equal(P.test.presets.handoff.killFast.spendBps, 20000);
  assert.equal(P.test.presets.handoff.success.minPurchases, 5);
  assert.deepEqual(P.test.presets.mixed.killFast, { spendBps: 15000, atcRequired: true }, 'parar cedo: a regra de corte rápido do dono');
  assert.equal(P.test.presets.mixed.success.minPurchases, 5, 'escalar tarde: a exigência mais forte');
  assert.equal(P.fatigue.hookDropPct, 20);
  assert.equal(P.fatigue.coldFreqMax, 2.5);
  assert.equal(P.fatigue.warmFreqMax, 4);
  assert.equal(P.fatigue.minImpressions, 2000);
  assert.deepEqual(P.season.freeze, { from: '2026-11-20', to: '2026-12-01' });
  assert.throws(() => R.buildParams({ ads: {} }, extra), /limits\.yaml sem/);
});

// ---------------------------------------------------------------------------------------------------------------
test('envelope: o exemplo da skill budget-envelope bate centavo por centavo', () => {
  const e = R.envelope(FSR, P);
  assert.equal(e.ok, true);
  assert.equal(e.feesCents, 117);
  assert.equal(e.returnsCents, 90);
  assert.equal(e.cmCents, 1843);
  assert.equal(e.cmPctBps, 6164);
  assert.equal(e.beCpaCents, 1843);
  assert.equal(e.beRoasX100, 162);
  assert.equal(e.targetCpaCents, 1290);
  assert.equal(e.maxTestBudgetCents, 5529, 'o menor entre US$ 75 e 3 × 18,43');
  assert.equal(e.dailyPerConceptCents, 1100, 'US$ 11 por dia');
  assert.equal(e.priceFloorCents, 2890, 'piso 3× o landed, no final de preço .90 (exemplo da skill landed-cost)');
  assert.deepEqual(e.flags, []);
  // pico: o conceito de US$ 14 em outubro vira US$ 18,20, acima do equilíbrio de 18,43? Não: 18,20 ≤ 18,43, "no limite".
  assert.deepEqual(R.peakCheck(1400, e.beCpaCents, 13000), { expectedCents: 1820, fits: true });
  assert.equal(R.peakCheck(1500, e.beCpaCents, 13000).fits, false);
});

test('envelope: o frete que a Homefy paga (subsídio) sai da margem, e o equilíbrio cai junto', () => {
  const e = R.envelope({ ...FSR, shipSubsidyCents: 300 }, P);
  assert.equal(e.shipSubsidyCents, 300);
  assert.equal(e.cmCents, 1543, 'o exemplo da skill (18,43) menos US$ 3,00 de frete');
  assert.equal(e.beCpaCents, 1543, 'o CPA de equilíbrio é a margem de contribuição');
  assert.equal(e.targetCpaCents, 1080, '70% de 15,43, arredondado');
  assert.equal(e.maxTestBudgetCents, 4629, 'o menor entre US$ 75 e 3 × 15,43');
  // Sem informar o subsídio, vale zero: o exemplo da skill não muda.
  assert.equal(R.envelope(FSR, P).cmCents, 1843);
});

test('envelope: o teto do limits.yaml vale quando é menor que 3× o equilíbrio', () => {
  const e = R.envelope({ ...FSR, priceCents: 6990, landedCents: 1500 }, P); // CM alto: 3× passa de US$ 75
  assert.equal(e.maxTestBudgetCents, 7500);
  assert.equal(e.dailyPerConceptCents, 1500);
});

test('envelope: faltou dado, para sem chutar; margem negativa e KIT_ONLY travam', () => {
  const faltou = R.envelope({ priceCents: 2990, feeBps: 290, returnsBps: 300 }, P);
  assert.equal(faltou.ok, false);
  assert.deepEqual(faltou.missing, ['landedCents']);
  assert.match(faltou.message, /custo posto/);
  assert.equal(R.envelope({ ...FSR, priceCents: 0 }, P).ok, false);
  const neg = R.envelope({ ...FSR, landedCents: 2900 }, P);
  assert.equal(neg.ok, true);
  assert.equal(neg.beCpaCents, null);
  assert.ok(neg.cmCents < 0);
  assert.ok(neg.flags.some((f) => f.id === 'CM_NEGATIVE' && f.level === 'stop'));
  // Magic Storage Rack, US$ 6,27: KIT_ONLY por preço, e o piso de 3× também aperta
  const kit = R.envelope({ priceCents: 627, landedCents: 300, feeBps: 290, feeFixedCents: 30, returnsBps: 300 }, P);
  assert.ok(kit.flags.some((f) => f.id === 'KIT_ONLY'));
  assert.ok(kit.flags.some((f) => f.id === 'PRICE_BELOW_FLOOR'));
});

test('envelope: avisos de margem fina, CPA difícil e orçamento mínimo maior que o teto', () => {
  const fina = R.envelope({ priceCents: 2000, landedCents: 1200, feeBps: 290, feeFixedCents: 30, returnsBps: 300 }, P);
  assert.equal(fina.cmCents, 652);
  assert.ok(fina.flags.some((f) => f.id === 'THIN_MARGIN'), 'CM% abaixo de 35 é amarelo');
  assert.ok(fina.flags.some((f) => f.id === 'HARD_TO_BUY'), 'equilíbrio abaixo de US$ 12');
  assert.ok(fina.flags.some((f) => f.id === 'TARGET_UNDER_10'));
  assert.ok(fina.flags.some((f) => f.id === 'MIN_DAILY_OVER_MAX'), '3 × 6,52 não paga 5 dias de US$ 10');
  assert.deepEqual(R.capCheck([1100, 1100, 20000], 50000), { ok: true, sumCents: 22200, capCents: 50000, overCents: 0 });
  assert.equal(R.capCheck([30000, 30000], 50000).overCents, 10000);
  assert.equal(R.capCheck([100], null).ok, null);
});

// ---------------------------------------------------------------------------------------------------------------
const PLAN = { beCpaCents: 1843, targetCpaCents: 1290, maxTestBudgetCents: 5529, atcBelowMedian: true };
const row = (date, spendCents, purchases, metaPurchases) => ({ date, spendCents, purchases, ...(metaPurchases === undefined ? {} : { metaPurchases }) });
const judge = (rows, preset, ctx, plan) => R.judgeTest(plan || PLAN, rows, P, preset || 'owner', ctx || { today: rows.length ? rows[rows.length - 1].date : '2026-10-20', freeze: false });

test('teste: sem plano válido ou sem dado, nenhuma regra roda (INV-011)', () => {
  assert.equal(R.judgeTest({}, [], P, 'owner', {}).state, 'INVALID_PLAN');
  assert.equal(R.judgeTest({ beCpaCents: 0 }, [], P, 'owner', {}).state, 'INVALID_PLAN');
  const v = judge([]);
  assert.equal(v.state, 'NO_DATA');
  assert.equal(v.severity, 'wait');
  assert.equal(v.next.toKillFastCents, 2765, '1,5 × 18,43 = 27,645 → 27,65 (o exemplo da skill)');
  assert.equal(judge([{ date: 'ontem', spendCents: 10, purchases: 0 }, { date: '2026-10-20', spendCents: -5, purchases: 0 }]).state, 'NO_DATA', 'linha inválida é ignorada');
});

test('teste: corte rápido, exatamente na linha de US$ 27,65 da skill', () => {
  const abaixo = judge([row('2026-10-20', 1100, 0), row('2026-10-21', 1100, 0), row('2026-10-22', 563, 0)]);
  assert.equal(abaixo.facts.spendCents, 2763);
  assert.notEqual(abaixo.state, 'KILL_FAST');
  const kf = judge([row('2026-10-20', 1100, 0), row('2026-10-21', 1100, 0), row('2026-10-22', 565, 0)]);
  assert.equal(kf.facts.spendCents, 2765);
  assert.equal(kf.state, 'KILL_FAST');
  assert.equal(kf.severity, 'stop');
  assert.equal(kf.e1, 'KILL');
  assert.match(kf.headline, /US\$ 27,65/);
  assert.match(kf.origin, /limits\.yaml/);
  assert.match(kf.action, /Pausar/);
  // a regra do dono pede o carrinho abaixo da mediana: desconhecido avisa, "não" segura
  const desconhecido = judge([row('2026-10-20', 1500, 0), row('2026-10-21', 1500, 0)], 'owner', undefined, { ...PLAN, atcBelowMedian: null });
  assert.equal(desconhecido.state, 'KILL_FAST');
  assert.ok(desconhecido.details.some((d) => /mediana/.test(d)));
  const segurado = judge([row('2026-10-20', 1500, 0), row('2026-10-21', 1500, 0)], 'owner', undefined, { ...PLAN, atcBelowMedian: false });
  assert.notEqual(segurado.state, 'KILL_FAST');
  assert.ok(segurado.flags.some((f) => f.id === 'KILL_FAST_HELD'));
  // handoff: 2× o equilíbrio (US$ 36,86), sem condição de carrinho
  assert.notEqual(judge([row('2026-10-20', 1500, 0), row('2026-10-21', 1500, 0)], 'handoff').state, 'KILL_FAST');
  assert.equal(judge([row('2026-10-20', 2000, 0), row('2026-10-21', 1700, 0)], 'handoff').state, 'KILL_FAST');
});

test('teste: leitura mínima pede gasto de 1× o equilíbrio E 3 dias; só o corte rápido passa por cima', () => {
  const v = judge([row('2026-10-20', 1100, 0), row('2026-10-21', 700, 1)]);
  assert.equal(v.state, 'WAIT_MIN_READ');
  assert.equal(v.next.toMinReadSpendCents, 43, '18,43 − 18,00');
  assert.equal(v.next.toMinReadDays, 1);
  assert.match(v.headline, /US\$ 0,43 de gasto e 1 dia/);
  const gastou = judge([row('2026-10-20', 1100, 1), row('2026-10-21', 900, 1)]);
  assert.equal(gastou.state, 'WAIT_MIN_READ', 'gasto ok, mas só 2 dias');
  assert.equal(gastou.next.toMinReadSpendCents, 0);
});

test('teste: sucesso e graduação pelo conjunto de regras do dono', () => {
  const rows = [row('2026-10-20', 1100, 0, 0), row('2026-10-21', 1100, 1, 1), row('2026-10-22', 1100, 1, 1), row('2026-10-23', 1100, 2, 2)];
  const v = judge(rows);
  assert.equal(v.state, 'GRADUATE');
  assert.equal(v.severity, 'go');
  assert.equal(v.facts.purchases, 4);
  assert.equal(v.facts.cpaCents, 1100);
  assert.equal(v.facts.divergence.pct, 0);
  assert.equal(v.e1, 'SCALE');
  assert.match(v.action, /20%.*48 h/);
  // o mesmo teste pelo handoff e pelo misto ainda não gradua: 4 compras < 5
  assert.equal(judge(rows, 'handoff').state, 'CONTINUE');
  assert.equal(judge(rows, 'mixed').state, 'CONTINUE');
  // com a quinta compra, o handoff também libera
  const cinco = [...rows.slice(0, 3), row('2026-10-23', 1100, 2, 2), row('2026-10-24', 1100, 1, 1)];
  assert.equal(judge(cinco, 'handoff').state, 'GRADUATE');
  assert.equal(judge(cinco, 'mixed').state, 'GRADUATE');
});

test('teste: sucesso sem graduação quando falta confiança nos dados', () => {
  const base = [row('2026-10-20', 1100, 0, 0), row('2026-10-21', 1100, 1, 1), row('2026-10-22', 1100, 1, 1), row('2026-10-23', 1100, 2, 2)];
  const diverge = judge(base.map((r) => ({ ...r, metaPurchases: r.purchases * 2 })));
  assert.equal(diverge.state, 'SUCCESS_HELD');
  assert.match(diverge.headline, /rastreamento diverge/);
  assert.ok(diverge.flags.some((f) => f.id === 'DIVERGENCE_OVER'));
  assert.equal(diverge.facts.divergence.pct, 100);
  const semMeta = judge(base.map((r) => ({ date: r.date, spendCents: r.spendCents, purchases: r.purchases })));
  assert.equal(semMeta.state, 'SUCCESS_HELD');
  assert.ok(semMeta.flags.some((f) => f.id === 'DIVERGENCE_UNKNOWN'));
  const velho = judge(base, 'owner', { today: '2026-10-27', freeze: false });
  assert.equal(velho.state, 'SUCCESS_HELD');
  assert.ok(velho.flags.some((f) => f.id === 'STALE'));
  const dois = judge(base, 'owner', { today: '2026-10-25', freeze: false });
  assert.equal(dois.state, 'GRADUATE', '2 dias de idade são 48 h: ainda não é velho');
  const congelado = judge(base, 'owner', { today: '2026-10-23', freeze: true });
  assert.equal(congelado.state, 'SUCCESS_HELD');
  assert.ok(congelado.flags.some((f) => f.id === 'FREEZE'));
  const lacuna = judge([base[0], base[1], base[3]]);
  assert.ok(lacuna.flags.some((f) => f.id === 'GAP'));
  assert.equal(lacuna.facts.days, 4);
  assert.equal(lacuna.facts.readDays, 3);
});

test('teste: divergência usa só a Shopify vinda da Meta como base e mostra as contagens', () => {
  assert.deepEqual(R.divergence(4, 4), { known: true, pct: 0, shopify: 4, meta: 4, undefinedBase: false, over: null, fewOrders: true });
  assert.equal(R.divergence(10, 13).pct, 30);
  assert.equal(R.divergence(10, 7).pct, 30);
  assert.equal(R.divergence(10, 13).fewOrders, false);
  assert.equal(R.divergence(0, 3).over, true);
  assert.equal(R.divergence(0, 0).over, false);
  assert.equal(R.divergence(4, null).known, false);
});

test('teste: teto do teste e janela encerram sem prolongar', () => {
  const teto = judge([row('2026-10-20', 2800, 1, 1), row('2026-10-21', 2800, 0, 0)]);
  assert.equal(teto.state, 'END_BUDGET');
  assert.equal(teto.facts.spendCents, 5600);
  assert.match(teto.headline, /US\$ 55,29/);
  const janela = judge([row('2026-10-20', 600, 0, 0), row('2026-10-21', 600, 1, 1), row('2026-10-22', 600, 0, 0), row('2026-10-23', 600, 0, 0), row('2026-10-24', 600, 0, 0)]);
  assert.equal(janela.state, 'END_WINDOW');
  assert.equal(janela.e1, 'KILL');
  assert.match(janela.action, /Não prolongar/);
});

test('teste: com o teto de 3× o equilíbrio, o corte por CPA só dispara fora do teste (escala), e gasto depois da parada é denunciado', () => {
  // 3 compras a mais de 1,3× o equilíbrio custam mais de 3,9× o equilíbrio: o teto de 3× encerra antes.
  const semTeto = { ...PLAN, maxTestBudgetCents: null };
  const rows = ['20', '21', '22', '23', '24'].map((d) => row('2026-10-' + d, 3000, 1, 1));
  const k = judge(rows, 'owner', undefined, semTeto);
  assert.equal(k.state, 'KILL');
  assert.equal(k.ruleId, 'kill_cpa');
  assert.match(k.headline, /3 dias seguidos/);
  assert.equal(k.lateStop, null, 'a parada dispara no último dia: nada foi gasto depois');
  // com o teto do teste, o painel diz que a parada já tinha disparado no dia 2 e quanto se gastou depois
  const comTeto = judge(rows, 'owner', undefined, PLAN);
  assert.equal(comTeto.state, 'KILL');
  assert.deepEqual(comTeto.lateStop, { date: '2026-10-21', state: 'END_BUDGET', extraSpendCents: 9000 });
  assert.ok(comTeto.flags.some((f) => f.id === 'LATE_STOP' && /US\$ 90,00/.test(f.text)));
  // só dois dias ruins no fim não bastam: a regra pede 3 dias seguidos com ≥ 3 compras acumuladas
  const dois = [row('2026-10-20', 1000, 3, 3), row('2026-10-21', 1000, 3, 3), row('2026-10-22', 12000, 0, 0), row('2026-10-23', 12000, 0, 0)];
  assert.notEqual(judge(dois, 'owner', undefined, semTeto).state, 'KILL');
  // handoff: CPA > 1,5× depois de gasto ≥ 3×, sem exigir 3 dias
  const h = judge([row('2026-10-20', 3000, 1, 1), row('2026-10-21', 3000, 0, 0)], 'handoff', undefined, semTeto);
  assert.equal(h.state, 'KILL');
});

test('escala: corte por CPA, bloqueios de dados e o passo de 20% a cada 48 h', () => {
  const SC = { beCpaCents: 1843, targetCpaCents: 1290, dailyBudgetCents: 2000, lastBudgetChangeAtMs: null };
  const sc = (rows, plan, ctx, preset) => R.judgeScale({ ...SC, ...plan }, rows, P, preset || 'owner', { today: rows.length ? rows[rows.length - 1].date : '2026-10-30', freeze: false, nowMs: Date.parse('2026-10-30T12:00:00Z'), ...ctx });
  const bons = ['26', '27', '28'].map((d) => row('2026-10-' + d, 2000, 2, 2)); // CPA US$ 10,00
  const ok = sc(bons);
  assert.equal(ok.state, 'SCALE_STEP');
  assert.match(ok.headline, /US\$ 20,00 para US\$ 24,00 \(\+20%\)/);
  assert.equal(ok.e1, 'SCALE');
  // 48 h desde a última mudança
  const cedo = sc(bons, { lastBudgetChangeAtMs: Date.parse('2026-10-29T12:00:00Z') });
  assert.equal(cedo.state, 'HOLD');
  assert.match(cedo.headline, /faltam 24 h/);
  assert.equal(sc(bons, { lastBudgetChangeAtMs: Date.parse('2026-10-28T12:00:00Z') }).state, 'SCALE_STEP');
  // bloqueios: sem compras da Meta, dados velhos, congelamento
  assert.equal(sc(bons.map((r) => ({ date: r.date, spendCents: r.spendCents, purchases: r.purchases }))).state, 'SCALE_BLOCKED');
  assert.equal(sc(bons, undefined, { today: '2026-11-05' }).state, 'SCALE_BLOCKED');
  const frz = sc(bons, undefined, { freeze: true });
  assert.equal(frz.state, 'SCALE_BLOCKED');
  assert.match(frz.headline, /congelamento/);
  // CPA acima do alvo mas abaixo do corte: manter; poucas compras: manter
  assert.equal(sc(['26', '27', '28'].map((d) => row('2026-10-' + d, 2400, 1, 1)).concat([row('2026-10-29', 2400, 1, 1)])).state, 'HOLD');
  assert.equal(sc([row('2026-10-26', 1000, 1, 1), row('2026-10-27', 1000, 0, 0), row('2026-10-28', 1000, 0, 0)]).state, 'HOLD');
  // corte: 3 dias seguidos com CPA acumulado acima de 1,3× o equilíbrio e ≥ 3 compras
  const ruim = ['24', '25', '26', '27', '28'].map((d) => row('2026-10-' + d, 3000, 1, 1));
  assert.equal(sc(ruim).state, 'KILL');
  // com o conjunto de regras do handoff o passo exige 5 compras
  assert.equal(sc(bons, undefined, undefined, 'handoff').state, 'SCALE_STEP', '6 compras ≥ 5, CPA 10 ≤ 14,74');
  assert.equal(R.judgeScale({ beCpaCents: 0 }, [], P, 'owner', {}).state, 'INVALID_PLAN');
  assert.equal(R.judgeScale(SC, [], P, 'owner', {}).state, 'NO_DATA');
});

test('teste: cada conjunto de regras julga os mesmos números do seu jeito', () => {
  const rows = [row('2026-10-20', 1500, 0, 0), row('2026-10-21', 1500, 0, 0)];
  assert.equal(judge(rows, 'owner').state, 'KILL_FAST');
  assert.equal(judge(rows, 'mixed').state, 'KILL_FAST');
  assert.notEqual(judge(rows, 'handoff').state, 'KILL_FAST');
});

test('teste: o cartão de desenho tem oito campos e mostra os que faltam', () => {
  assert.equal(R.DESIGN_FIELDS.length, 8);
  assert.equal(R.designCardMissing(null).length, 8);
  const cheio = Object.fromEntries(R.DESIGN_FIELDS.map(([k]) => [k, 'preenchido']));
  assert.equal(R.designCardMissing(cheio).length, 0);
  assert.deepEqual(R.designCardMissing({ ...cheio, stopRule: '  ', hypothesis: 'x' }).map((m) => m.key), ['hypothesis', 'stopRule']);
});

// ---------------------------------------------------------------------------------------------------------------
test('amostra: n = 15,7 × p(1−p) ÷ d², e o orçamento diz se o teste é decision_grade ou direcional', () => {
  const s = R.sampleSize(0.02, 0.03, 80, 5529);
  assert.equal(s.nPerArm, 3827);
  assert.equal(s.costPerArmCents, 306160);
  assert.equal(s.verdict, 'directional');
  assert.equal(R.sampleSize(0.02, 0.03, 1, 1_000_000).verdict, 'decision_grade');
  assert.equal(R.sampleSize(0.02, 0.03, null, null).verdict, 'needs_input');
  assert.equal(R.sampleSize(0.02, 0.02, 80, 100).ok, false);
  assert.equal(R.sampleSize(0, 0.1, 80, 100).ok, false);
  assert.equal(R.sampleSize(1.2, 0.1, 80, 100).ok, false);
});

test('empate de compras: a tabela da skill é a binomial exata (cauda única de 5%)', () => {
  const tabela = { 5: [5, 0], 6: [6, 0], 7: [7, 0], 8: [7, 1], 9: [8, 1], 10: [9, 1], 11: [9, 2], 12: [10, 2], 13: [10, 3], 14: [11, 3], 15: [12, 3], 16: [12, 4], 18: [13, 5], 20: [15, 5] };
  for (const [n, [w, l]] of Object.entries(tabela)) assert.deepEqual(R.smallestClearLead(Number(n)), { winner: w, loser: l }, 'n=' + n);
  assert.equal(R.smallestClearLead(4), null);
  assert.equal(R.smallestClearLead(21), null);
  assert.equal(R.readSplit(9, 1, true).state, 'clear');
  assert.equal(R.readSplit(8, 2, true).state, 'inconclusive');
  assert.equal(R.readSplit(2, 2, true).state, 'inconclusive');
  assert.equal(R.readSplit(15, 10, true).state, 'directional');
  assert.equal(R.readSplit(9, 1, false).state, 'directional');
  assert.equal(R.readSplit(-1, 1, true).state, 'invalid');
});

// ---------------------------------------------------------------------------------------------------------------
const BASE = { hook: 31, hold: 42, ctr: 1.6, cpmCents: 1420, cpaCents: 1210, targetCpaCents: 1290 };
const WIN = { hook: 23, hold: 40, ctr: 1.3, cpmCents: 1460, cpaCents: 1680, impressions: 5200, freq7d: 1.9 };
const FCTX = { daysLive: 12, daysOfPattern: 3, audience: 'cold', inLearning: false, cpmMultiplierBps: 10000, freeze: false };

test('fadiga: o exemplo da skill (FSR_C01_h2_v1) é HOOK_FATIGUE', () => {
  const f = R.classifyFatigue(BASE, WIN, FCTX, P);
  assert.equal(f.state, 'HOOK_FATIGUE');
  assert.equal(f.route, 'A6');
  assert.match(f.action, /3 ganchos novos/);
  assert.ok(f.evidence.deltas.hook < -0.25);
});

test('fadiga: cada estado da tabela, na ordem de precedência', () => {
  const c = (win, ctx) => R.classifyFatigue(BASE, { ...WIN, ...win }, { ...FCTX, ...ctx }, P).state;
  assert.equal(c({}, { daysLive: 5 }), 'LEARNING');
  assert.equal(c({}, { inLearning: true }), 'LEARNING');
  assert.equal(c({ impressions: 1999 }, {}), 'NOT_ENOUGH_DATA');
  assert.equal(c({}, { daysOfPattern: 2 }), 'NOT_ENOUGH_DATA', 'um estado pede 3 dias');
  assert.equal(c({ hook: 15 }, { daysOfPattern: 2 }), 'HOOK_FATIGUE', 'queda acima de 40% confirmada em 2 dias vale');
  assert.equal(c({ hold: 30 }, {}), 'CONCEPT_FATIGUE', 'hold −29%: conceito, com ou sem queda do gancho');
  assert.equal(c({ hook: 31, hold: 31, ctr: 1.6, cpmCents: 1420 }, {}), 'CONCEPT_FATIGUE');
  assert.equal(c({ hook: 30, hold: 41, ctr: 1.1, cpmCents: 1700, freq7d: 3.2 }, {}), 'AUDIENCE_FATIGUE', 'CTR cai, CPM sobe, frequência > 2,5 no frio');
  assert.equal(c({ hook: 30, hold: 41, ctr: 1.1, cpmCents: 1500, freq7d: 3.2 }, { audience: 'warm' }), 'CREATIVE_FATIGUE', 'no quente a frequência 3,2 ainda está abaixo de 4; CPM +5% é estável');
  assert.equal(c({ hook: 30, hold: 41, ctr: 1.1, cpmCents: 1500, freq7d: 4.5 }, { audience: 'warm' }), 'WARM_SATURATION');
  assert.equal(c({ hook: 30, hold: 41, ctr: 1.55, cpmCents: 1900, freq7d: 1.8 }, {}), 'AUCTION_PRESSURE');
  assert.equal(c({ hook: 30, hold: 41, ctr: 1.55, cpmCents: 1900, freq7d: 1.8 }, { cpmMultiplierBps: 13000 }), 'HEALTHY', 'na semana de pico o CPM sobe 30% e isso é o esperado');
  assert.equal(c({ hook: 30, hold: 41, ctr: 1.55, cpmCents: 1420, cpaCents: 1100 }, {}), 'HEALTHY');
  assert.equal(c({ hook: 30, hold: 41, ctr: 1.2, cpmCents: 1420 }, {}), 'CREATIVE_FATIGUE', 'CTR −25% com CPM estável');
  assert.equal(c({ hook: 21, hold: 33, ctr: 1.55, cpmCents: 1420 }, {}), 'CONCEPT_FATIGUE');
  assert.equal(c({ hook: 26, hold: 40, ctr: 1.55, cpmCents: 1420 }, {}), 'UNCLASSIFIED', 'gancho −16%: fora da faixa de 15% e ainda longe dos −20%');
  assert.equal(c({ hook: 31, hold: 36, ctr: 1.5, cpmCents: 1700 }, {}), 'AUCTION_PRESSURE', 'CPM +20% com gancho e CTR estáveis, mesmo com o hold −14% dentro da faixa');
});

test('fadiga: congelamento muda o encaminhamento e o CPA alto com criativo saudável aponta o funil', () => {
  const f = R.classifyFatigue(BASE, WIN, { ...FCTX, freeze: true }, P);
  assert.equal(f.state, 'HOOK_FATIGUE');
  assert.match(f.action, /2 de dezembro/);
  const h = R.classifyFatigue(BASE, { ...WIN, hook: 30, hold: 41, ctr: 1.55, cpmCents: 1420, cpaCents: 1700 }, FCTX, P);
  assert.equal(h.state, 'HEALTHY');
  assert.equal(h.route, 'A8');
  assert.equal(h.severity, 'warn');
  const falta = R.classifyFatigue({ ...BASE, hold: null }, WIN, FCTX, P);
  assert.equal(falta.state, 'NOT_ENOUGH_DATA');
  assert.match(falta.action, /hold/);
});

// ---------------------------------------------------------------------------------------------------------------
const FBASE = { impressions: 100000, linkClicks: 1600, lpv: 1300, sessions: 1250, atc: 100, checkouts: 60, purchases: 30 };

test('funil: acha a primeira etapa que caiu 20% ou mais contra a própria base', () => {
  const now = { ...FBASE, atc: 60, checkouts: 36, purchases: 18 }; // carrinho cai 40%; as etapas seguintes acompanham em taxa
  const d = R.diagnoseFunnel(now, FBASE, P, 12000);
  assert.equal(d.ok, true);
  assert.equal(d.broken.id, 'atc');
  assert.match(d.cause.cause, /promessa do anúncio/);
  assert.equal(d.cause.owner, 'A3, A4 e A6');
  assert.equal(d.stages.find((s) => s.id === 'checkout').broken, false);
  assert.ok(d.experiment && d.experiment.nPerArm > 0);
  assert.deepEqual(d.stages.map((s) => s.id), ['ctr', 'lpv', 'atc', 'checkout', 'purchase']);
});

test('funil: taxa de chegada abaixo de 70% é problema de página mesmo sem base', () => {
  const now = { ...FBASE, lpv: 1000 }; // 62,5% das visitas
  const d = R.diagnoseFunnel(now, { ...FBASE, lpv: 1000 }, P);
  assert.equal(d.broken.id, 'lpv');
  assert.equal(d.broken.brokenBy, 'abs');
});

test('funil: tudo caindo junto aponta o rastreamento, e amostra pequena não diagnostica', () => {
  const now = { impressions: 100000, linkClicks: 1000, lpv: 600, sessions: 500, atc: 30, checkouts: 15, purchases: 6 };
  const d = R.diagnoseFunnel(now, FBASE, P);
  assert.equal(d.allDown, true);
  assert.match(d.cause.cause, /rastreamento/);
  const pouco = R.diagnoseFunnel({ ...FBASE, sessions: 200, linkClicks: 80 }, FBASE, P);
  assert.equal(pouco.ok, false);
  assert.equal(pouco.notEnough, true);
  const nada = R.diagnoseFunnel(FBASE, FBASE, P, -500);
  assert.equal(nada.broken, null);
  assert.ok(nada.notes.some((n) => /dinheiro/.test(n)));
});

// ---------------------------------------------------------------------------------------------------------------
test('cartões: estados derivados, versão da aprovação, prazo vencido e adiamento', () => {
  const now = Date.parse('2026-10-19T12:00:00Z');
  const card = { version: 1, expiresAtMs: now + 86400000, kind: 'gate' };
  assert.equal(R.cardState(card, null, now), 'pending');
  assert.equal(R.cardState(card, { status: 'approved', version: 1 }, now), 'approved');
  assert.equal(R.cardState(card, { status: 'approved' }, now), 'approved', 'decisão antiga sem versão vale para a versão 1');
  assert.equal(R.cardState({ ...card, version: 2 }, { status: 'approved', version: 1 }, now), 'invalidated', 'a aprovação vale para uma versão (handoff §7)');
  assert.equal(R.cardState({ ...card, expiresAtMs: now - 1 }, null, now), 'expired');
  assert.equal(R.cardState({ ...card, expiresAtMs: now - 1 }, { status: 'approved', version: 1 }, now), 'approved', 'decidido antes do prazo continua decidido');
  assert.equal(R.cardState(card, { status: 'deferred', version: 1, deferUntilMs: now + 3600000 }, now), 'deferred');
  assert.equal(R.cardState(card, { status: 'deferred', version: 1, deferUntilMs: now - 1 }, now), 'pending', 'adiado volta quando a data chega');
  assert.equal(R.cardState({ ...card, expiresAtMs: now - 1 }, { status: 'deferred', version: 1, deferUntilMs: now - 5 }, now), 'expired');
  assert.equal(R.cardState({ version: 1, expiresAtMs: null }, null, now), 'pending', 'cartão sem prazo nunca vence: nada acontece sem resposta');
  assert.equal(R.cardState(card, { status: 'pending', version: 1, deferCount: 1 }, now), 'pending', 'voltar a pendente guarda a contagem de adiamentos');
  assert.equal(R.cardState({ ...card, expiresAtMs: now - 1 }, { status: 'pending', version: 1 }, now), 'expired');
});

test('cartões: uma resposta do agente MAIS NOVA que o ajuste ou a rejeição devolve o cartão ao dono; nas outras decisões, não', () => {
  const now = Date.parse('2026-10-19T23:00:00Z');
  const card = { version: 1, expiresAtMs: null };
  const decided = Date.parse('2026-10-19T22:00:00Z');
  const newer = decided + 60000;
  const older = decided - 60000;
  assert.equal(R.cardState({ ...card, lastReplyMs: newer }, { status: 'adjust', version: 1, decidedMs: decided }, now), 'pending', 'o dono pediu ajuste e o agente respondeu: a bola é do dono');
  assert.equal(R.cardState({ ...card, lastReplyMs: newer }, { status: 'rejected', version: 1, decidedMs: decided }, now), 'pending', 'rejeitou e o agente perguntou o porquê');
  assert.equal(R.cardState({ ...card, lastReplyMs: older }, { status: 'adjust', version: 1, decidedMs: decided }, now), 'adjust', 'resposta anterior à decisão não reabre nada');
  assert.equal(R.cardState({ ...card, lastReplyMs: newer }, { status: 'approved', version: 1, decidedMs: decided }, now), 'approved', 'aprovado continua aprovado: a resposta é só informação');
  assert.equal(R.cardState({ ...card, lastReplyMs: newer }, { status: 'adjust', version: 1 }, now), 'adjust', 'sem a hora da decisão, nada reabre (não chuta)');
  assert.equal(R.cardState({ ...card, lastReplyMs: null }, { status: 'adjust', version: 1, decidedMs: decided }, now), 'adjust');
  assert.equal(R.cardState({ ...card, expiresAtMs: now - 1, lastReplyMs: newer }, { status: 'adjust', version: 1, decidedMs: decided }, now), 'expired', 'vencido continua vencido: nada acontece');
  // O dono decide de novo DEPOIS da resposta: vale a decisão nova.
  assert.equal(R.cardState({ ...card, lastReplyMs: newer }, { status: 'approved', version: 1, decidedMs: newer + 1000 }, now), 'approved');
  assert.equal(R.cardState({ ...card, lastReplyMs: newer }, { status: 'adjust', version: 1, decidedMs: newer + 1000 }, now), 'adjust', 'ajustou de novo depois da resposta: volta ao agente');
});

test('cartões: adiar tem limite e nunca passa do prazo', () => {
  const now = Date.parse('2026-10-19T12:00:00Z');
  const projeto = { kind: 'project', expiresAtMs: null };
  assert.equal(R.canDefer(projeto, { deferCount: 5 }, now, P).ok, true);
  const gate = { kind: 'gate', expiresAtMs: now + 2 * 86400000 };
  const a = R.canDefer(gate, null, now, P);
  assert.equal(a.ok, true);
  assert.equal(a.optionsMs.length, 1, 'o prazo é em 2 dias: só o adiamento de 1 dia cabe');
  assert.equal(a.left, 2);
  const tarde = { kind: 'gate', expiresAtMs: now + 30 * 60000 };
  assert.equal(R.canDefer(tarde, null, now, P).ok, false, 'prazo antes da menor data de adiamento');
  const usou = R.canDefer({ kind: 'gate', expiresAtMs: now + 20 * 86400000 }, { deferCount: 2 }, now, P);
  assert.equal(usou.ok, false);
  assert.match(usou.reason, /2 vezes/);
});

test('modo sombra: concordância só com cartões de operação decididos', () => {
  const items = [
    { status: 'approved', rec: 'approved', day: '2026-10-20' },
    { status: 'rejected', rec: 'approved', day: '2026-10-21' },
    { status: 'adjust', rec: 'approved', day: '2026-10-22' },
    { status: 'approved', rec: 'approved', day: '2026-10-23' },
    { status: 'pending', rec: 'approved', day: '2026-10-23' },
    { status: 'approved', day: '2026-10-23' },
  ];
  const s = R.shadowStats(items, '2026-10-30', P);
  assert.equal(s.n, 4);
  assert.equal(s.agree, 2);
  assert.equal(s.adjusted, 1);
  assert.equal(s.pct, 50);
  assert.equal(s.days, 11);
  assert.equal(s.meetsDays, false);
  assert.equal(s.meetsAgreement, false);
  assert.equal(s.smallSample, true);
  assert.equal(R.shadowStats([], '2026-10-30', P).pct, null);
});
