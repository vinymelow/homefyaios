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
  // Duvidoso vira null, nunca um valor chutado: zero à esquerda, espaço no meio, três casas decimais e milhar fora do lugar.
  for (const bad of ['0,005', '00,500', '0.125', '01.234,56', '1 2,50', '000,10', '00', '007', '1.23.456', '5.', '.5', '5,']) assert.equal(R.toCents(bad), null, bad);
  assert.equal(R.toCents('0,05'), 5);
  assert.equal(R.toCents('0'), 0);
  assert.equal(R.toCents('12.345'), 1234500, 'três dígitos depois do ponto, com a casa dos milhares certa, são milhar');
  // Valor que pode ser negativo (a contribuição do período): o sinal só vale quando a quem chama liberou.
  assert.equal(R.toCents('-5'), null, 'sem o sinal liberado, negativo é recusado');
  assert.equal(R.toCents('-5,50', { signed: true }), -550);
  assert.equal(R.toCents('−1.234,56', { signed: true }), -123456);
  assert.equal(R.toCents('US$ -3', { signed: true }), -300);
  assert.equal(R.toCents('-US$ 3', { signed: true }), -300);
  assert.equal(R.toCents('-0', { signed: true }), 0, 'zero não tem sinal');
  assert.equal(R.toCents('--5', { signed: true }), null);
  assert.equal(R.toCents('- ', { signed: true }), null);
  assert.equal(R.toCents('5', { signed: true }), 500);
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
  assert.equal(R.toInt('0'), 0);
  assert.equal(R.toInt('007'), null, 'zero à esquerda não é contagem');
  assert.equal(R.toInt('0.123'), null);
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
  assert.equal(R.countdown(now + 30 * 60000, now, P).label, 'em 30 min');
  assert.equal(R.countdown(now + 30 * 60000, now, P).urgent, true);
  assert.equal(R.countdown(now + 5 * 3600000, now, P).label, 'em 5 h');
  assert.equal(R.countdown(now + 5 * 3600000, now, P).urgent, false);
  assert.equal(R.countdown(now + 3 * 86400000, now, P).label, 'em 3 dias');
  assert.equal(R.countdown(now - 1, now, P).expired, true);
  // o corte de "urgente" é o parâmetro cards.urgentHours (2 h, o mesmo do Jarvis), não um número no código
  assert.equal(R.countdown(now + 3 * 3600000, now, P).urgent, false);
  const P6 = structuredClone(P);
  P6.cards.urgentHours = 6;
  assert.equal(R.countdown(now + 3 * 3600000, now, P6).urgent, true);
  assert.equal(R.countdown(now + 6 * 3600000, now, P6).urgent, false, 'exatamente 6 h já não é "menos de 6 h"');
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
  assert.deepEqual(R.divergence(4, 4, P), { known: true, pct: 0, shopify: 4, meta: 4, undefinedBase: false, over: false, fewOrders: true });
  assert.equal(R.divergence(10, 13, P).pct, 30);
  assert.equal(R.divergence(10, 7, P).pct, 30);
  assert.equal(R.divergence(10, 13, P).fewOrders, false);
  assert.equal(R.divergence(9, 9, P).fewOrders, true, 'menos de 10 compras: o percentual sozinho prova pouco (params.json)');
  assert.equal(R.divergence(0, 3, P).over, true);
  assert.equal(R.divergence(0, 0, P).over, false);
  assert.equal(R.divergence(4, null, P).known, false);
  assert.equal(R.divergence(4, -1, P).known, false, 'compras negativas não existem');
  // Sem os parâmetros ela só mede: não decide o limite nem o "poucas compras".
  assert.deepEqual([R.divergence(10, 13).over, R.divergence(10, 13).fewOrders], [null, null]);
});

test('teste: a divergência decide em conta inteira, não no número arredondado (25,2% passa de 25%)', () => {
  const d = R.divergence(1000, 1252, P);
  assert.equal(d.pct, 25.2, 'uma casa decimal para mostrar');
  assert.equal(d.over, true, 'o arredondado seria 25 e "25 não passa de 25": quem decide é a conta exata');
  assert.equal(R.divergence(1000, 1250, P).over, false, 'exatamente 25% ainda está dentro do limite');
  assert.equal(R.divergence(1000, 750, P).over, false, 'para baixo também: exatamente 25%');
  assert.equal(R.divergence(1000, 749, P).over, true);
  assert.equal(R.fmtPctShort(25.2), '25,2');
  assert.equal(R.fmtPctShort(30), '30');
  // Pelo veredito: a bandeira aparece e a graduação trava.
  const v = judge([row('2026-10-20', 100, 1000, 1252)]);
  assert.equal(v.facts.divergence.over, true);
  assert.ok(v.flags.some((f) => f.id === 'DIVERGENCE_OVER' && /25,2%/.test(f.text) && /limite de 25%/.test(f.text)), 'o texto mostra a casa que decide');
  assert.equal(judge([row('2026-10-20', 100, 1000, 1250)]).flags.some((f) => f.id === 'DIVERGENCE_OVER'), false);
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

test('teste: o corte por CPA e o gasto depois da parada são denunciados, e o teto da regra vale com ou sem teto no plano', () => {
  // 3 compras a mais de 1,3× o equilíbrio custam mais de 3,9× o equilíbrio: o teto de 3× encerra antes. O corte por CPA aparece quando o
  // dono lança vários dias de uma vez, e o painel diz que a parada já tinha disparado e quanto se gastou depois.
  const rows = ['20', '21', '22', '23', '24'].map((d) => row('2026-10-' + d, 3000, 1, 1));
  for (const plan of [PLAN, { ...PLAN, maxTestBudgetCents: null }, { ...PLAN, maxTestBudgetCents: 999999 }]) {
    const k = judge(rows, 'owner', undefined, plan);
    assert.equal(k.state, 'KILL');
    assert.equal(k.ruleId, 'kill_cpa');
    assert.match(k.headline, /3 dias seguidos/);
    assert.deepEqual(k.lateStop, { date: '2026-10-21', state: 'END_BUDGET', extraSpendCents: 9000 }, 'o teto de 3× o equilíbrio (US$ 55,29) estourou no dia 2, com ou sem teto no plano');
    assert.ok(k.flags.some((f) => f.id === 'LATE_STOP' && /US\$ 90,00/.test(f.text)));
  }
  // só dois dias ruins no fim não bastam: a regra pede 3 dias seguidos com ≥ 3 compras acumuladas
  const dois = [row('2026-10-20', 1000, 3, 3), row('2026-10-21', 1000, 3, 3), row('2026-10-22', 12000, 0, 0), row('2026-10-23', 12000, 0, 0)];
  assert.notEqual(judge(dois, 'owner', undefined, PLAN).state, 'KILL');
  // handoff: CPA > 1,5× depois de gasto ≥ 3×, sem exigir 3 dias
  const h = judge([row('2026-10-20', 3000, 1, 1), row('2026-10-21', 3000, 0, 0)], 'handoff', undefined, { ...PLAN, maxTestBudgetCents: null });
  assert.equal(h.state, 'KILL');
});

test('teste: o teto do teste sai da regra (o menor entre o limits.yaml e 3× o equilíbrio); o plano só pode apertá-lo', () => {
  const semTeto = { beCpaCents: 1843, targetCpaCents: 1290, atcBelowMedian: true };
  const gasto = [row('2026-10-20', 3000, 1, 1), row('2026-10-21', 3000, 0, 0)]; // US$ 60,00 > 3 × 18,43 = 55,29
  for (const plan of [semTeto, { ...semTeto, maxTestBudgetCents: 20000 }]) {
    const v = judge(gasto, 'owner', undefined, plan);
    assert.equal(v.state, 'END_BUDGET', 'plano sem teto, ou com um teto mais folgado que a regra, não afrouxa nada');
    assert.equal(v.facts.capCents, 5529);
    assert.match(v.headline, /US\$ 55,29/);
  }
  const apertado = judge([row('2026-10-20', 1500, 1, 1), row('2026-10-21', 1500, 0, 0)], 'owner', undefined, { ...semTeto, maxTestBudgetCents: 2500 });
  assert.equal(apertado.state, 'END_BUDGET', 'o dono pode baixar o teto de um teste');
  assert.equal(apertado.facts.capCents, 2500);
  // O teto do limits.yaml (US$ 75) vale quando 3× o equilíbrio passa dele.
  const caro = judge([row('2026-10-20', 4000, 2, 2), row('2026-10-21', 4000, 0, 0)], 'owner', undefined, { beCpaCents: 4000, targetCpaCents: 2800, atcBelowMedian: true });
  assert.equal(caro.facts.capCents, 7500);
  assert.equal(caro.state, 'END_BUDGET');
  const livre = judge([row('2026-10-20', 1000, 0, 0)], 'owner', undefined, semTeto);
  assert.equal(livre.next.toBudgetCapCents, 4529, 'o que falta até o teto aparece mesmo sem teto no plano');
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
  assert.equal(c({ hook: 30, hold: 41, ctr: 1.55, cpmCents: 1900, cpaCents: 1100, freq7d: 1.8 }, { cpmMultiplierBps: 13000 }), 'HEALTHY', 'na semana de pico o CPM sobe 30% e isso é o esperado');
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
  assert.equal(h.state, 'UNCLASSIFIED', 'saudável pede também CPA ≤ alvo (skill fatigue-diagnosis): com o CPA acima, não é saudável');
  assert.equal(h.route, 'A8');
  assert.equal(h.severity, 'warn');
  assert.match(h.action, /US\$ 17,00/);
  assert.match(h.action, /alvo de US\$ 12,90/);
  assert.match(h.action, /diagnóstico de funil/);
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

// ===============================================================================================================
// Revisão independente das regras: cada falha achada ganhou um teste que quebra sem a correção.
// ===============================================================================================================
const SC = { beCpaCents: 1843, targetCpaCents: 1290, dailyBudgetCents: 2000, lastBudgetChangeAtMs: null, atcBelowMedian: true };
const dia = (n) => R.addDays('2026-10-01', n);
const sctx = (today, extra) => ({ today, freeze: false, nowMs: Date.parse(today + 'T12:00:00Z'), ...extra });
const BONS4 = [row('2026-10-20', 1100, 0, 0), row('2026-10-21', 1100, 1, 1), row('2026-10-22', 1100, 1, 1), row('2026-10-23', 1100, 2, 2)];

test('envelope: custo posto zerado é dado faltando, campo opcional inválido não vira zero, e reserva zerada avisa', () => {
  const zero = R.envelope({ ...FSR, landedCents: 0 }, P);
  assert.equal(zero.ok, false);
  assert.deepEqual(zero.missing, ['landedCents']);
  // opcional ausente vale zero; informado e inválido é dado faltando, não zero em silêncio
  assert.equal(R.envelope({ ...FSR, feeFixedCents: undefined }, P).ok, true);
  const quebrado = R.envelope({ ...FSR, feeFixedCents: null }, P);
  assert.equal(quebrado.ok, false);
  assert.deepEqual(quebrado.missing, ['feeFixedCents']);
  assert.match(quebrado.message, /taxa fixa por pedido/);
  assert.deepEqual(R.envelope({ ...FSR, shipSubsidyCents: -5 }, P).missing, ['shipSubsidyCents']);
  assert.deepEqual(R.envelope({ ...FSR, shipSubsidyCents: 3.5 }, P).missing, ['shipSubsidyCents']);
  // reserva zerada engorda a margem: avisa, não trava
  const semTaxa = R.envelope({ priceCents: 2990, landedCents: 940, feeBps: 0, returnsBps: 300 }, P);
  assert.equal(semTaxa.ok, true);
  assert.ok(semTaxa.flags.some((f) => f.id === 'FEE_ZERO' && f.level === 'warn'));
  assert.equal(R.envelope({ priceCents: 2990, landedCents: 940, feeBps: 0, feeFixedCents: 30, returnsBps: 300 }, P).flags.some((f) => f.id === 'FEE_ZERO'), false, 'a taxa fixa de US$ 0,30 também é taxa');
  assert.ok(R.envelope({ ...FSR, returnsBps: 0 }, P).flags.some((f) => f.id === 'RETURNS_ZERO'));
});

test('veredito sem lacuna silenciosa: sem o dia de hoje, sem relógio ou dentro do congelamento do calendário, graduar e escalar travam (INV-011)', () => {
  assert.equal(judge(BONS4).state, 'GRADUATE');
  const semHoje = R.judgeTest(PLAN, BONS4, P, 'owner', {});
  assert.equal(semHoje.state, 'SUCCESS_HELD');
  assert.ok(semHoje.flags.some((f) => f.id === 'STALE' && /dia de hoje/.test(f.text)));
  assert.equal(semHoje.facts.ageDays, null);
  assert.match(semHoje.headline, /não sei que dia é hoje/);
  assert.equal(R.judgeTest(PLAN, BONS4, P, 'owner').state, 'SUCCESS_HELD', 'contexto ausente também trava');
  assert.equal(R.judgeTest(PLAN, BONS4, P, 'owner', { today: 'ontem', freeze: false }).state, 'SUCCESS_HELD');
  // último lançamento de um dia que ainda não chegou
  const futuro = R.judgeTest(PLAN, BONS4, P, 'owner', { today: '2026-10-22', freeze: false });
  assert.equal(futuro.state, 'SUCCESS_HELD');
  assert.ok(futuro.flags.some((f) => f.id === 'STALE' && /ainda não chegou/.test(f.text)));
  // o congelamento sai do calendário do limits.yaml; "não está congelado" de quem chama não vence o calendário
  const dez = ['23', '24', '25', '26'].map((d, i) => row('2026-11-' + d, 1100, [0, 1, 1, 2][i], [0, 1, 1, 2][i]));
  for (const ctx of [{ today: '2026-11-26' }, { today: '2026-11-26', freeze: false }]) {
    const v = R.judgeTest(PLAN, dez, P, 'owner', ctx);
    assert.equal(v.state, 'SUCCESS_HELD', JSON.stringify(ctx));
    assert.ok(v.flags.some((f) => f.id === 'FREEZE'));
  }
  assert.equal(R.judgeTest(PLAN, dez, P, 'owner', { today: '2026-12-02' }).state, 'SUCCESS_HELD', 'dado de 6 dias atrás é velho, mesmo fora do congelamento');
  // escala: o mesmo, mais o relógio das 48 h
  const bons3 = ['26', '27', '28'].map((d) => row('2026-10-' + d, 2000, 2, 2));
  assert.equal(R.judgeScale(SC, bons3, P, 'owner', {}).state, 'SCALE_BLOCKED');
  assert.equal(R.judgeScale(SC, bons3, P, 'owner').state, 'SCALE_BLOCKED');
  const semRelogio = R.judgeScale({ ...SC, lastBudgetChangeAtMs: Date.parse('2026-10-20T00:00:00Z') }, bons3, P, 'owner', { today: '2026-10-28', freeze: false });
  assert.equal(semRelogio.state, 'HOLD');
  assert.match(semRelogio.headline, /sem o relógio/);
  assert.equal(R.judgeScale(SC, bons3, P, 'owner', { today: '2026-11-26' }).state, 'SCALE_BLOCKED', 'o calendário trava a escala em plena janela de congelamento');
  // conjunto de regras desconhecido não vira "o do dono" em silêncio
  assert.throws(() => R.judgeTest(PLAN, BONS4, P, 'ownr', {}), /conjunto de regras desconhecido: ownr/);
  assert.throws(() => R.judgeScale(SC, bons3, P, 'ownr', {}), /conjunto de regras desconhecido/);
});

test('escala: vale o presente (os últimos test_window_days dias), não a vida inteira, e parar vale sempre', () => {
  const otimos = Array.from({ length: 20 }, (_, i) => row(dia(i), 2400, 4, 4)); // CPA US$ 6,00
  const ctx = sctx(dia(24));
  // 20 dias ótimos e depois 5 sem nenhuma compra, a US$ 40 por dia: o CPA de vida inteira (US$ 8,50) ainda parece bom
  const mortos = Array.from({ length: 5 }, (_, i) => row(dia(20 + i), 4000, 0, 0));
  const kf = R.judgeScale(SC, [...otimos, ...mortos], P, 'owner', ctx);
  assert.equal(kf.state, 'KILL_FAST');
  assert.equal(kf.facts.windowed, true);
  assert.deepEqual([kf.facts.spendCents, kf.facts.purchases, kf.facts.days], [20000, 0, 5], 'só a janela de 5 dias');
  assert.match(kf.headline, /US\$ 200,00 nos últimos 5 dias sem nenhuma compra/);
  // o carrinho acima da mediana segura o corte rápido, como no teste
  const segurado = R.judgeScale({ ...SC, atcBelowMedian: false }, [...otimos, ...mortos], P, 'owner', ctx);
  assert.notEqual(segurado.state, 'KILL_FAST');
  assert.ok(segurado.flags.some((f) => f.id === 'KILL_FAST_HELD'));
  // 5 dias com 1 compra por dia a US$ 40: o CPA da janela passou do corte (1,3× o equilíbrio) e a vida inteira não mostra
  const ruins = Array.from({ length: 5 }, (_, i) => row(dia(20 + i), 4000, 1, 1));
  const k = R.judgeScale(SC, [...otimos, ...ruins], P, 'owner', ctx);
  assert.equal(k.state, 'KILL');
  assert.match(k.headline, /nos últimos 5 dias/);
  assert.match(k.headline, /3 dias seguidos/);
  // a janela quase sem compras: manter, mesmo com a vida inteira cheia de compras
  const raros = Array.from({ length: 5 }, (_, i) => row(dia(20 + i), 1000, i === 4 ? 1 : 0, i === 4 ? 1 : 0));
  const h = R.judgeScale(SC, [...otimos, ...raros], P, 'owner', ctx);
  assert.equal(h.state, 'HOLD');
  assert.match(h.headline, /só 1 compra\(s\) nos últimos 5 dias/);
  // a janela inteira boa: o passo sai
  const boa = R.judgeScale(SC, [...otimos, ...Array.from({ length: 5 }, (_, i) => row(dia(20 + i), 2400, 2, 2))], P, 'owner', ctx);
  assert.equal(boa.state, 'SCALE_STEP');
  assert.deepEqual([boa.facts.spendCents, boa.facts.purchases], [12000, 10]);
  // dia sem lançamento DENTRO da janela trava o passo
  const lacunas = R.judgeScale(SC, [...otimos, row(dia(23), 2400, 4, 4), row(dia(24), 2400, 4, 4)], P, 'owner', ctx);
  assert.equal(lacunas.state, 'SCALE_BLOCKED');
  assert.equal(lacunas.facts.gaps, 3);
  // histórico mais curto que a janela: vale o que há
  const curto = R.judgeScale(SC, ['26', '27', '28'].map((d) => row('2026-10-' + d, 2000, 2, 2)), P, 'owner', sctx('2026-10-28'));
  assert.equal(curto.state, 'SCALE_STEP');
  assert.equal(curto.facts.days, 3);
});

test('escala: dias seguidos são dias de calendário; um dia sem lançamento quebra a sequência do corte por CPA', () => {
  // 3 compras logo no primeiro dia a US$ 30 cada (acima de 1,3× o equilíbrio) e depois só gasto: o CPA acumulado fica ruim em todo lançamento
  const seguidos = [row(dia(0), 9000, 3, 3), row(dia(1), 1000, 0, 0), row(dia(2), 1000, 0, 0)];
  const k = R.judgeScale(SC, seguidos, P, 'owner', sctx(dia(2)));
  assert.equal(k.state, 'KILL');
  assert.match(k.headline, /3 dias seguidos/);
  // os mesmos números com o dia 2 sem lançamento (dias 0, 1 e 3): não são 3 dias seguidos, e o GAP avisa
  const buraco = [row(dia(0), 9000, 3, 3), row(dia(1), 1000, 0, 0), row(dia(3), 1000, 0, 0)];
  const v = R.judgeScale(SC, buraco, P, 'owner', sctx(dia(3)));
  assert.notEqual(v.state, 'KILL', 'três lançamentos não são três dias seguidos');
  assert.equal(v.state, 'SCALE_BLOCKED');
  assert.ok(v.flags.some((f) => f.id === 'GAP' && /dias seguidos/.test(f.text)));
  // o handoff corta depois de um gasto, sem exigir dias seguidos: com buraco ainda corta
  assert.equal(R.judgeScale(SC, buraco, P, 'handoff', sctx(dia(3))).state, 'KILL');
});

test('escala: o passo não passa do teto diário da conta, sozinho nem somado aos outros conjuntos; e o HOLD diz o motivo certo', () => {
  const bons = ['26', '27', '28'].map((d) => row('2026-10-' + d, 2000, 2, 2));
  const ctx = sctx('2026-10-28');
  const cap = P.env.accountDailyCapCents;
  assert.equal(cap, 50000);
  const noTeto = R.judgeScale({ ...SC, dailyBudgetCents: cap }, bons, P, 'owner', ctx);
  assert.equal(noTeto.state, 'HOLD');
  assert.equal(noTeto.ruleId, 'scale_account_cap');
  assert.match(noTeto.headline, /de US\$ 500,00 para US\$ 600,00/);
  assert.match(noTeto.headline, /teto diário da conta \(US\$ 500,00\)/);
  assert.match(noTeto.origin, /daily_account_cap_cents/);
  // cabe sozinho; com os outros conjuntos no ar, não
  const cabe = R.judgeScale({ ...SC, dailyBudgetCents: 20000 }, bons, P, 'owner', ctx);
  assert.equal(cabe.state, 'SCALE_STEP');
  assert.ok(cabe.details.some((d) => /Confira o teto diário da conta/.test(d)), 'sem a soma dos outros, manda conferir');
  const somado = R.judgeScale({ ...SC, dailyBudgetCents: 20000 }, bons, P, 'owner', { ...ctx, accountDailyOthersCents: 28000 }); // 20.000 + 4.000 + 28.000
  assert.equal(somado.state, 'HOLD');
  assert.match(somado.headline, /soma dos conjuntos no ar chegaria a US\$ 520,00/);
  const justo = R.judgeScale({ ...SC, dailyBudgetCents: 20000 }, bons, P, 'owner', { ...ctx, accountDailyOthersCents: 26000 }); // exatamente o teto
  assert.equal(justo.state, 'SCALE_STEP');
  assert.ok(justo.details.some((d) => /US\$ 500,00 de US\$ 500,00/.test(d)));
  // sem o orçamento diário do conjunto o painel não inventa número nem libera: não dá para conferir o teto da conta
  for (const sem of [null, undefined, 0, -500, 2000.5, '2000']) {
    const v = R.judgeScale({ ...SC, dailyBudgetCents: sem }, bons, P, 'owner', { ...ctx, accountDailyOthersCents: 60000 });
    assert.equal(v.state, 'HOLD', 'orçamento ' + JSON.stringify(sem));
    assert.equal(v.ruleId, 'scale_budget_unknown');
    assert.match(v.headline, /falta o orçamento diário deste conjunto/);
  }
  // o painel não vê a conta da Meta: sem mudança de orçamento registrada, pede a conferência
  assert.ok(R.judgeScale(SC, bons, P, 'owner', ctx).details.some((d) => /não mudou nas últimas 48 h/.test(d)));
  // HOLD pelo motivo certo
  const dois = R.judgeScale(SC, [row('2026-10-27', 2000, 3, 3), row('2026-10-28', 2000, 3, 3)], P, 'owner', sctx('2026-10-28'));
  assert.equal(dois.state, 'HOLD');
  assert.match(dois.headline, /só 2 dias de leitura \(o passo pede 3\)/);
  assert.doesNotMatch(dois.headline, /não está no limite/, 'o CPA estava bom: faltavam dias');
  const caro = R.judgeScale(SC, ['26', '27', '28'].map((d) => row('2026-10-' + d, 2400, 2, 2)), P, 'owner', ctx); // CPA US$ 12,00 ≤ alvo US$ 12,90 → passa; US$ 14 não
  assert.equal(caro.state, 'SCALE_STEP');
  const acima = R.judgeScale(SC, ['26', '27', '28'].map((d) => row('2026-10-' + d, 2900, 2, 2)), P, 'owner', ctx);
  assert.equal(acima.state, 'HOLD');
  assert.match(acima.headline, /CPA de US\$ 14,50 nos últimos 3 dias não está no limite de US\$ 12,90/);
  // sem alvo no plano vale o alvo da regra (0,7× o equilíbrio): o plano só pode apertar, nunca deixar o portão do dinheiro de fora
  assert.equal(R.judgeScale({ ...SC, targetCpaCents: null }, bons, P, 'owner', ctx).state, 'SCALE_STEP');
  assert.equal(R.judgeScale({ ...SC, targetCpaCents: null }, ['26', '27', '28'].map((d) => row('2026-10-' + d, 2900, 2, 2)), P, 'owner', ctx).state, 'HOLD');
  // leitura mínima também para subir (meta-test-structure): 3 compras a US$ 1,50 cada, mas só US$ 4,50 gastos na janela
  const barato = R.judgeScale(SC, ['26', '27', '28'].map((d) => row('2026-10-' + d, 150, 1, 1)), P, 'owner', ctx);
  assert.equal(barato.state, 'HOLD');
  assert.match(barato.headline, /gasto de US\$ 4,50 nos últimos 3 dias ainda não chegou à leitura mínima de US\$ 18,43 \(1× o equilíbrio e 3 dias\)/);
  const dias3 = (a, b, c) => [row('2026-10-26', a, 1, 1), row('2026-10-27', b, 1, 1), row('2026-10-28', c, 1, 1)];
  assert.equal(R.judgeScale(SC, dias3(614, 614, 614), P, 'owner', ctx).state, 'HOLD', 'US$ 18,42: um centavo abaixo do equilíbrio de US$ 18,43');
  assert.equal(R.judgeScale(SC, dias3(614, 614, 615), P, 'owner', ctx).state, 'SCALE_STEP', 'US$ 18,43 exatos já é a leitura mínima');
});

test('linhas inválidas não somem em silêncio: avisam, travam a graduação e a escala, e as regras de parada continuam valendo', () => {
  const sujo = [...BONS4, { date: '2026-10-24', spendCents: 'x', purchases: 1 }];
  const v = judge(sujo, 'owner', { today: '2026-10-23', freeze: false });
  assert.equal(v.state, 'SUCCESS_HELD', 'sem a linha inválida seria GRADUATE');
  assert.match(v.headline, /lançamento fora do formato/);
  assert.equal(v.facts.invalidRows, 1);
  assert.ok(v.flags.some((f) => f.id === 'INVALID_ROWS' && /1 lançamento\(s\)/.test(f.text)));
  assert.equal(judge(BONS4, 'owner', { today: '2026-10-23', freeze: false }).facts.invalidRows, 0);
  // dado quebrado de várias formas
  const lixo = [null, 7, 'x', { date: '2026-10-24', spendCents: 12.5, purchases: 1 }, { date: '2026-10-24', spendCents: 100, purchases: -1 }, { date: '2026-02-30', spendCents: 1, purchases: 1 }];
  assert.equal(R.auditRows([...BONS4, ...lixo]).dropped, 6);
  assert.equal(R.auditRows([...BONS4, ...lixo]).rows.length, 4);
  assert.equal(R.auditRows([row('2026-10-20', 1, 0), row('2026-10-20', 2, 1)]).rows.length, 1, 'o último lançamento do mesmo dia vale e não conta como descartado');
  assert.equal(R.auditRows([row('2026-10-20', 1, 0), row('2026-10-20', 2, 1)]).dropped, 0);
  // só linhas inválidas: sem dados, e a explicação diz por quê
  const nada = judge([{ date: 'ontem', spendCents: 10, purchases: 0 }]);
  assert.equal(nada.state, 'NO_DATA');
  assert.ok(nada.details.some((d) => /fora do formato/.test(d)));
  assert.ok(R.judgeScale(SC, [{ date: 'ontem', spendCents: 10, purchases: 0 }], P, 'owner', {}).details.some((d) => /fora do formato/.test(d)));
  // parar vale mesmo com linha inválida
  const parar = judge([row('2026-10-20', 1500, 0, 0), row('2026-10-21', 1500, 0, 0), { date: '2026-10-22', spendCents: 1.5, purchases: 0 }]);
  assert.equal(parar.state, 'KILL_FAST');
  assert.ok(parar.flags.some((f) => f.id === 'INVALID_ROWS'));
  // escala também trava, e rows que nem lista são
  const bons = ['26', '27', '28'].map((d) => row('2026-10-' + d, 2000, 2, 2));
  const e = R.judgeScale(SC, [...bons, { date: '2026-10-29', spendCents: 'x', purchases: 1 }], P, 'owner', sctx('2026-10-28'));
  assert.equal(e.state, 'SCALE_BLOCKED');
  assert.match(e.headline, /lançamento fora do formato/);
  assert.equal(R.judgeTest(PLAN, { date: '2026-10-20' }, P, 'owner', {}).state, 'NO_DATA');
  assert.equal(R.judgeScale(SC, null, P, 'owner', {}).state, 'NO_DATA');
  assert.deepEqual(R.cleanRows('lixo'), []);
});

test('fadiga: saudável exige CPA ≤ alvo; sem alvo vale a faixa da própria base; sem nenhum dos dois não há como dizer', () => {
  const ok = { ...WIN, hook: 30, hold: 41, ctr: 1.55, cpmCents: 1420 };
  const c = (base, win) => R.classifyFatigue(base, win, FCTX, P);
  assert.equal(c(BASE, { ...ok, cpaCents: 1290 }).state, 'HEALTHY', 'no alvo exato ainda é saudável');
  assert.equal(c(BASE, { ...ok, cpaCents: 1291 }).state, 'UNCLASSIFIED');
  // sem alvo: o CPA da base (US$ 12,10) + 15% = US$ 13,915, e meio centavo não é folga: o teto é US$ 13,91
  const semAlvo = { ...BASE, targetCpaCents: null };
  const saud = c(semAlvo, { ...ok, cpaCents: 1391 });
  assert.equal(saud.state, 'HEALTHY');
  assert.ok(saud.notes.some((n) => /faixa da própria base/.test(n)));
  const alto = c(semAlvo, { ...ok, cpaCents: 1392 });
  assert.equal(alto.state, 'UNCLASSIFIED');
  assert.match(alto.action, /limite da base \(CPA da base \+ 15%\)/);
  // sem CPA para comparar não se afirma saúde
  const semCpa = c(BASE, { ...ok, cpaCents: null });
  assert.equal(semCpa.state, 'NOT_ENOUGH_DATA');
  assert.match(semCpa.action, /sem CPA não dá para chamar de saudável/);
  assert.equal(c({ ...BASE, targetCpaCents: null, cpaCents: null }, { ...ok, cpaCents: 1100 }).state, 'NOT_ENOUGH_DATA');
});

test('fadiga: no limite exato a regra vale como a skill escreve, sem o ruído do ponto flutuante', () => {
  const b = { hook: 30, hold: 40, ctr: 1, cpmCents: 1000, cpaCents: 1000, targetCpaCents: 1290 };
  const w = { hook: 30, hold: 40, ctr: 1, cpmCents: 1000, cpaCents: 1000, impressions: 5000, freq7d: 1.5 };
  const c = (win, ctx, base) => R.classifyFatigue(base || b, { ...w, ...win }, { ...FCTX, ...ctx }, P);
  // CTR de 1,0 para 0,8 é queda de exatamente 20% ("20% ou mais" conta); em ponto flutuante a conta dava −0,19999999999999996
  assert.equal(c({ ctr: 0.8 }).state, 'CREATIVE_FATIGUE');
  assert.equal(c({ ctr: 0.81 }).state, 'UNCLASSIFIED', '−19%: fora da faixa de 15% e ainda longe dos −20%');
  // −15% e +15% exatos ainda estão dentro da faixa saudável (em ponto flutuante, −0,15000000000000002)
  assert.equal(c({ ctr: 0.85 }).state, 'HEALTHY');
  assert.equal(c({ ctr: 1.15 }).state, 'HEALTHY');
  assert.equal(c({ ctr: 0.84 }).state, 'UNCLASSIFIED');
  // o gancho: 1,4 → 1,12 é −20% exatos
  assert.equal(c({ hook: 1.12 }, undefined, { ...b, hook: 1.4 }).state, 'HOOK_FATIGUE');
  // "queda de mais de 40%" é estritamente mais de 40%: exatamente 40% pede os 3 dias, 41% vale com 2
  assert.equal(c({ hook: 18 }, { daysOfPattern: 2 }).state, 'NOT_ENOUGH_DATA');
  assert.equal(c({ hook: 18 }, { daysOfPattern: 3 }).state, 'HOOK_FATIGUE');
  assert.equal(c({ hook: 17.7 }, { daysOfPattern: 2 }).state, 'HOOK_FATIGUE');
  assert.match(c({ hook: 18 }, { daysOfPattern: 2 }).action, /3 dias \(2 se a queda passar de 40%\)/);
});

test('fadiga: pressão do leilão pede frequência normal; idade do anúncio desconhecida não passa por fadiga', () => {
  const b = { hook: 30, hold: 40, ctr: 1, cpmCents: 1000, cpaCents: 1000, targetCpaCents: 1290 };
  const w = { hook: 30, hold: 40, ctr: 1, cpmCents: 1400, cpaCents: 1000, impressions: 5000, freq7d: 1.8 };
  const c = (win, ctx) => R.classifyFatigue(b, { ...w, ...win }, { ...FCTX, ...ctx }, P);
  assert.equal(c({}).state, 'AUCTION_PRESSURE', 'CPM +40% com tudo firme e frequência normal');
  const sat = c({ freq7d: 3.2 });
  assert.equal(sat.state, 'UNCLASSIFIED', 'frequência acima de 2,5 no frio: CPM subindo também é saturação');
  assert.match(sat.action, /3,2/);
  assert.match(sat.action, /2,5/);
  assert.equal(c({ freq7d: 3.2 }, { audience: 'warm' }).state, 'AUCTION_PRESSURE', 'no quente o máximo é 4');
  assert.equal(c({ freq7d: 4.5 }, { audience: 'warm' }).state, 'UNCLASSIFIED', 'no quente acima de 4, sem o CTR caindo: ainda não é saturação, e também não é só o leilão');
  const sem = c({ freq7d: null });
  assert.equal(sem.state, 'NOT_ENOUGH_DATA');
  assert.match(sem.action, /falta a frequência/);
  // idade do anúncio: sem ela não dá para separar aprendizado de fadiga
  assert.equal(c({}, { daysLive: undefined }).state, 'NOT_ENOUGH_DATA');
  assert.match(c({}, { daysLive: null }).action, /há quantos dias/);
  assert.equal(c({}, { daysLive: 6 }).state, 'LEARNING');
  assert.equal(c({}, { inLearning: true, daysLive: undefined }).state, 'LEARNING', 'em aprendizado não precisa da idade');
});

test('fadiga: os números vêm dos parâmetros (corte do "gancho caiu", dias do crash, dia da fila do congelamento)', () => {
  const b = { hook: 30, hold: 40, ctr: 1, cpmCents: 1000, cpaCents: 1000, targetCpaCents: 1290 };
  const w = { hook: 25, hold: 40, ctr: 0.7, cpmCents: 1000, cpaCents: 1000, impressions: 5000, freq7d: 1.5 }; // CTR −30%, gancho −16,7%
  assert.match(R.classifyFatigue(b, w, FCTX, P).action, /Renovar os ganchos/);
  const P2 = structuredClone(P);
  P2.fatigue.hookFellPct = 30;
  assert.match(R.classifyFatigue(b, w, FCTX, P2).action, /conceito novo/, 'o gancho caiu 16,7%, menos que o corte de 30% do parâmetro');
  // crash confirmado em N dias
  const crash = { ...w, hook: 10 };
  assert.equal(R.classifyFatigue(b, crash, { ...FCTX, daysOfPattern: 2 }, P).state, 'HOOK_FATIGUE');
  const P3 = structuredClone(P);
  P3.fatigue.crashConfirmDays = 3;
  assert.equal(R.classifyFatigue(b, crash, { ...FCTX, daysOfPattern: 2 }, P3).state, 'NOT_ENOUGH_DATA');
  // a fila do congelamento é o dia seguinte ao fim do congelamento do calendário
  const P4 = structuredClone(P);
  P4.season.freeze = { from: '2026-11-20', to: '2026-12-05' };
  assert.match(R.classifyFatigue(BASE, WIN, { ...FCTX, freeze: true }, P4).action, /fila de 6 de dezembro/);
  const P5 = structuredClone(P);
  P5.season.freeze = null;
  assert.match(R.classifyFatigue(BASE, WIN, { ...FCTX, freeze: true }, P5).action, /fila de depois do congelamento/);
});

test('funil: a base também precisa de amostra, 20% exatos contam e os números vêm dos parâmetros', () => {
  const miuda = { impressions: 100, linkClicks: 3, lpv: 3, sessions: 2, atc: 1, checkouts: 1, purchases: 1 };
  const d = R.diagnoseFunnel(FBASE, miuda, P);
  assert.equal(d.ok, false);
  assert.equal(d.baseNotEnough, true);
  assert.match(d.message, /A base tem amostra pequena/);
  assert.equal(R.diagnoseFunnel(miuda, FBASE, P).baseNotEnough, undefined, 'amostra pequena de AGORA continua sendo a outra mensagem');
  // 500 → 400 cliques em 100 mil impressões é queda de exatamente 20% (em ponto flutuante dava −0,19999999999999996)
  const b = { impressions: 100000, linkClicks: 500, lpv: 400, sessions: 350, atc: 30, checkouts: 15, purchases: 6 };
  const e = R.diagnoseFunnel({ ...b, linkClicks: 400 }, b, P);
  assert.equal(e.ok, true);
  assert.equal(e.broken.id, 'ctr');
  assert.equal(e.broken.delta, -0.2);
  // quantas etapas caídas juntas contam como "tudo caiu"
  const todo = { impressions: 100000, linkClicks: 1000, lpv: 600, sessions: 500, atc: 30, checkouts: 15, purchases: 6 };
  assert.equal(R.diagnoseFunnel(todo, FBASE, P).allDown, true);
  const P2 = structuredClone(P);
  P2.funnel.allDownStages = 5;
  const sem = R.diagnoseFunnel(todo, FBASE, P2);
  assert.equal(sem.allDown, false);
  assert.equal(sem.broken.id, 'ctr');
  // o experimento: lift, taxa máxima e duração são parâmetros
  const now = { ...FBASE, atc: 60, checkouts: 36, purchases: 18 };
  const x = R.diagnoseFunnel(now, FBASE, P).experiment;
  assert.deepEqual([x.durationDays, x.liftPct], [7, 15]);
  assert.match(x.decisionRule, /15%/);
  const P3 = structuredClone(P);
  P3.funnel.experimentLiftPct = 30;
  P3.funnel.experimentDays = 10;
  const x3 = R.diagnoseFunnel(now, FBASE, P3).experiment;
  assert.deepEqual([x3.durationDays, x3.liftPct], [10, 30]);
  assert.match(x3.decisionRule, /30%/);
  assert.ok(x3.nPerArm < x.nPerArm, 'um efeito maior precisa de menos gente');
});

test('cartões: decisão gravada depois do prazo não vale, e sem relógio o prazo é tratado como vencido (INV-011, INV-002)', () => {
  const now = Date.parse('2026-10-19T12:00:00Z');
  const exp = now + 3600000;
  const depois = exp + 3600000;
  const card = { version: 1, expiresAtMs: exp, kind: 'gate' };
  for (const status of ['approved', 'adjust', 'rejected']) {
    assert.equal(R.cardState(card, { status, version: 1, decidedMs: depois }, depois + 1), 'expired', status + ' depois do prazo não vale');
  }
  assert.equal(R.cardState(card, { status: 'approved', version: 1, decidedMs: exp - 1 }, depois + 1), 'approved', 'dentro do prazo vale, mesmo lido depois');
  assert.equal(R.cardState(card, { status: 'approved', version: 1, decidedMs: exp }, depois + 1), 'approved', 'no instante do prazo ainda vale');
  assert.equal(R.cardState(card, { status: 'approved', version: 1, decidedMs: exp + 1 }, depois + 1), 'expired');
  assert.equal(R.cardState({ ...card, version: 2 }, { status: 'approved', version: 1, decidedMs: depois }, depois + 1), 'expired', 'depois do prazo é vencido, mesmo de uma versão velha');
  assert.equal(R.cardState(card, { status: 'deferred', version: 1, decidedMs: depois, deferUntilMs: depois + 1000 }, depois + 1), 'expired');
  // decisões do projeto não têm prazo: nada vence
  assert.equal(R.cardState({ version: 1, expiresAtMs: null }, { status: 'approved', version: 1, decidedMs: depois }, depois), 'approved');
  // sem relógio, com prazo no cartão: vencido; sem prazo: pendente
  assert.equal(R.cardState(card, null, undefined), 'expired');
  assert.equal(R.cardState(card, null, NaN), 'expired');
  assert.equal(R.cardState({ version: 1, expiresAtMs: null }, null, undefined), 'pending');
  const sem = R.canDefer(card, null, undefined, P);
  assert.equal(sem.ok, false);
  assert.match(sem.reason, /relógio/);
});

test('modo sombra: 79,9% de concordância não passa de 80% (conta inteira, mostrada para baixo)', () => {
  const mk = (n, agree) => Array.from({ length: n }, (_, i) => ({ status: i < agree ? 'approved' : 'rejected', rec: 'approved', day: '2026-10-01' }));
  const quase = R.shadowStats(mk(199, 159), '2026-10-20', P); // 79,899%
  assert.equal(quase.pct, 79);
  assert.equal(quase.meetsAgreement, false);
  const justo = R.shadowStats(mk(200, 160), '2026-10-20', P);
  assert.equal(justo.pct, 80);
  assert.equal(justo.meetsAgreement, true);
  assert.equal(R.shadowStats(mk(5, 4), '2026-10-20', P).meetsAgreement, true, '4 de 5 é 80% exatos (e amostra pequena avisa)');
  assert.equal(R.shadowStats(mk(5, 4), '2026-10-20', P).smallSample, true);
  assert.equal(R.shadowStats([], '2026-10-20', P).meetsAgreement, false);
});

test('parâmetros: params.json com número faltando ou escrito como texto para a montagem; o pico do calendário vem do limits.yaml', () => {
  const sem = structuredClone(extra);
  delete sem.fatigue.crashConfirmDays;
  assert.throws(() => R.buildParams(limits, sem), /params\.json sem fatigue\.crashConfirmDays/);
  const texto = structuredClone(extra);
  texto.funnel.minSessions = '300';
  assert.throws(() => R.buildParams(limits, texto), /params\.json sem funnel\.minSessions/);
  const preset = structuredClone(extra);
  preset.test.activePreset = 'xyz';
  assert.throws(() => R.buildParams(limits, preset), /activePreset/);
  const dias = structuredClone(extra);
  dias.cards.deferDays = [];
  assert.throws(() => R.buildParams(limits, dias), /cards\.deferDays/);
  const few = structuredClone(extra);
  delete few.test.divergenceFewOrders;
  assert.throws(() => R.buildParams(limits, few), /params\.json sem test\.divergenceFewOrders/);
  assert.equal(P.test.divergenceFewOrders, 10);
  assert.equal(P.fatigue.crashConfirmDays, 2);
  assert.equal(P.funnel.allDownStages, 4);
  assert.equal(R.peakMultiplierBps(P.season), 13000);
  assert.equal(R.peakMultiplierBps({ cpmMultiplier: [] }), 10000);
  assert.equal(R.peakMultiplierBps(null), 10000);
  assert.equal(R.fmtDayLong('2026-12-02'), '2 de dezembro');
  assert.equal(R.fmtDayLong('lixo'), '—');
});

// ===============================================================================================================
// Segunda revisão independente: os furos que sobraram em volta das correções e os testes que faltavam.
// ===============================================================================================================
const CINCO = [row('2026-10-20', 1100, 0, 0), row('2026-10-21', 1100, 1, 1), row('2026-10-22', 1100, 1, 1), row('2026-10-23', 1100, 2, 2), row('2026-10-24', 1100, 1, 1)];
const BONS3 = ['26', '27', '28'].map((d) => row('2026-10-' + d, 2000, 2, 2));

test('parar é parar: regra de parada que já disparou (ou janela que já acabou) não se desfaz com um dia bom depois', () => {
  // corte rápido no dia 2 (US$ 30,00 sem compra), depois uma recuperação com 6 compras: segue sendo "pausar"
  const kf = judge([row('2026-10-20', 1500, 0, 0), row('2026-10-21', 1500, 0, 0), row('2026-10-22', 100, 4, 4), row('2026-10-23', 100, 2, 2)]);
  assert.equal(kf.state, 'KILL_FAST');
  assert.equal(kf.severity, 'stop');
  assert.equal(kf.e1, 'KILL');
  assert.match(kf.headline, /isso já valia em 21\/10/);
  assert.deepEqual(kf.lateStop, { date: '2026-10-21', state: 'KILL_FAST', extraSpendCents: 200 });
  assert.equal(kf.facts.purchases, 6, 'os números são os de hoje; o estado é o da parada');
  assert.ok(kf.flags.some((f) => f.id === 'LATE_STOP'));
  // teto do teste estourado no dia 2, depois 5 compras baratas: segue END_BUDGET
  const cap = judge([row('2026-10-20', 3000, 1, 1), row('2026-10-21', 3000, 0, 0), row('2026-10-22', 100, 5, 5), row('2026-10-23', 100, 0, 0)]);
  assert.equal(cap.state, 'END_BUDGET');
  assert.equal(cap.lateStop.state, 'END_BUDGET');
  // janela de 5 dias que acabou inconclusiva e um dia bom no sexto: não se prolonga
  const w = Array.from({ length: 5 }, (_, i) => row(R.addDays('2026-10-20', i), 1000, i === 2 ? 2 : 0, i === 2 ? 2 : 0));
  assert.equal(judge(w).state, 'END_WINDOW');
  const depois = judge([...w, row('2026-10-25', 400, 4, 4)]);
  assert.equal(depois.state, 'END_WINDOW');
  assert.deepEqual(depois.lateStop, { date: '2026-10-24', state: 'END_WINDOW', extraSpendCents: 400 });
  assert.match(depois.action, /Não prolongar/);
  // a parada que já é o veredito de hoje fica como está, só ganha a anotação
  const k = judge([row('2026-10-20', 3000, 1, 1), row('2026-10-21', 3000, 0, 0), row('2026-10-22', 3000, 0, 0)]);
  assert.equal(k.state, 'END_BUDGET');
  assert.doesNotMatch(k.headline, /isso já valia/);
  assert.equal(k.lateStop.date, '2026-10-21');
  // o carrinho segura o corte rápido (nada disparou): não vira parada tardia
  const seg = judge([row('2026-10-20', 1500, 0, 0), row('2026-10-21', 1500, 0, 0), row('2026-10-22', 100, 4, 4)], 'owner', undefined, { ...PLAN, atcBelowMedian: false });
  assert.equal(seg.lateStop, null);
  assert.notEqual(seg.state, 'KILL_FAST');
});

test('o CPA alvo do plano só pode apertar: acima do que a regra aceita (0,7× o equilíbrio) vale o da regra', () => {
  assert.equal(R.effectiveTarget({ beCpaCents: 1843 }, P), 1290, 'sem alvo no plano vale o da regra');
  assert.equal(R.effectiveTarget({ beCpaCents: 1843, targetCpaCents: 5000 }, P), 1290, 'alvo acima do equilíbrio não existe');
  assert.equal(R.effectiveTarget({ beCpaCents: 1843, targetCpaCents: 1000 }, P), 1000, 'o dono pode apertar');
  for (const ruim of [0, -5, 12.5, NaN, null, '1000']) assert.equal(R.effectiveTarget({ beCpaCents: 1843, targetCpaCents: ruim }, P), 1290, String(ruim));
  assert.equal(R.effectiveTarget({ beCpaCents: 0 }, P), null);
  assert.equal(R.effectiveTarget(null, P), null);
  // 3 compras a US$ 17,00 (acima do alvo de US$ 12,90, abaixo do equilíbrio de US$ 18,43): com um alvo de US$ 50 no plano, não gradua
  const caro = ['20', '21', '22'].map((d) => row('2026-10-' + d, 1700, 1, 1));
  for (const alvo of [5000, null, undefined]) {
    const v = judge(caro, 'owner', undefined, { ...PLAN, targetCpaCents: alvo });
    assert.equal(v.state, 'CONTINUE', String(alvo));
  }
  assert.equal(R.judgeScale({ ...SC, targetCpaCents: 5000 }, caro, P, 'owner', sctx('2026-10-22')).state, 'HOLD');
  // com o alvo certo e o mesmo número de compras, gradua
  assert.equal(judge(['20', '21', '22'].map((d) => row('2026-10-' + d, 1200, 1, 1))).state, 'GRADUATE');
});

test('leituras e mensagens que ainda chutavam ou contradiziam o veredito', () => {
  // contagens: milhar só no lugar certo
  for (const ruim of ['1234.567', '12345.678', '12.34', '1.23', '0.123', '007']) assert.equal(R.toInt(ruim), null, ruim);
  assert.equal(R.toInt('1.234.567'), 1234567);
  assert.equal(R.toInt(' 1.234 '), 1234);
  assert.equal(R.toInt('0'), 0);
  // um separador sozinho com três dígitos é milhar, e está escrito (não é "6 dólares e 12 centavos")
  assert.equal(R.toCents('6,125'), 612500);
  assert.equal(R.toCents('6,12'), 612);
  // ticket médio quebrado não vira o preço em silêncio
  for (const aov of [null, -5, 0, 'abc', 12.5]) {
    const e = R.envelope({ ...FSR, aovCents: aov }, P);
    assert.equal(e.ok, false, String(aov));
    assert.deepEqual(e.missing, ['aovCents']);
    assert.match(e.message, /ticket médio/);
  }
  assert.equal(R.envelope({ ...FSR, aovCents: 4500 }, P).beRoasX100, 244);
  assert.equal(R.envelope(FSR, P).beRoasX100, 162, 'sem ticket médio vale o preço');
  // CPA zero ou negativo não é "saudável"; alvo zero não é alvo
  const ok = { ...WIN, hook: 30, hold: 41, ctr: 1.55, cpmCents: 1420 };
  assert.equal(R.classifyFatigue(BASE, { ...ok, cpaCents: 0 }, FCTX, P).state, 'NOT_ENOUGH_DATA');
  assert.equal(R.classifyFatigue(BASE, { ...ok, cpaCents: -3 }, FCTX, P).state, 'NOT_ENOUGH_DATA');
  assert.equal(R.classifyFatigue({ ...BASE, targetCpaCents: 0 }, { ...ok, cpaCents: 1100 }, FCTX, P).state, 'HEALTHY');
  // a divergência mostrada nunca contradiz o veredito
  const d = R.divergence(627, 784, P);
  assert.equal(d.over, true);
  assert.equal(d.pct, 25.1, '25,04% passou do limite: mostra 25,1, não 25');
  assert.deepEqual([R.divergence(2500, 3124, P).over, R.divergence(2500, 3124, P).pct], [false, 24.9]);
  assert.equal(R.divergence(1000, 1250, P).pct, 25);
  assert.equal(R.divergence(10, 10, P).fewOrders, false);
  assert.equal(R.divergence(9, 10, P).fewOrders, false, 'vale o maior dos dois lados: 10 compras de um lado já não são "poucas"');
  assert.equal(R.divergence(9, 9, P).fewOrders, true);
  // nomes herdados do Object.prototype não são conjuntos de regras
  for (const nome of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) assert.throws(() => R.judgeTest(PLAN, BONS4, P, nome, {}), /conjunto de regras desconhecido/, nome);
  // "1 dia" no singular
  const um = R.judgeScale(SC, [row('2026-10-28', 3000, 0, 0)], P, 'owner', sctx('2026-10-28'));
  assert.equal(um.state, 'KILL_FAST');
  assert.match(um.headline, /gastou US\$ 30,00 no último dia sem nenhuma compra/);
  assert.match(R.judgeScale(SC, [row('2026-10-28', 1500, 3, 3)], P, 'owner', sctx('2026-10-28')).headline, /só 1 dia de leitura/);
  assert.equal(R.fmtLastDays(1), 'no último dia');
  assert.equal(R.fmtLastDays(5), 'nos últimos 5 dias');
});

test('graduar exige tudo: compras, dias, leitura mínima e CPA no alvo (cada um sozinho já segura)', () => {
  assert.equal(judge(BONS4).state, 'GRADUATE');
  // CPA acima do alvo (US$ 12,90) com compras, dias e gasto de sobra: segue testando
  assert.equal(judge([row('2026-10-20', 1600, 1, 1), row('2026-10-21', 1600, 1, 1), row('2026-10-22', 1600, 1, 1)]).state, 'CONTINUE');
  // compras de menos: 2 compras a US$ 10,00 em 3 dias, com o gasto mínimo
  assert.equal(judge([row('2026-10-20', 700, 0, 0), row('2026-10-21', 700, 1, 1), row('2026-10-22', 600, 1, 1)]).state, 'CONTINUE');
  // dias de menos: 4 compras boas em 2 dias
  assert.equal(judge([row('2026-10-20', 1100, 2, 2), row('2026-10-21', 1100, 2, 2)]).state, 'WAIT_MIN_READ');
  // gasto de menos: 3 compras a US$ 1,00 em 3 dias, mas só US$ 3,00 gastos (leitura mínima = 1× o equilíbrio)
  assert.equal(judge([row('2026-10-20', 100, 1, 1), row('2026-10-21', 100, 1, 1), row('2026-10-22', 100, 1, 1)]).state, 'WAIT_MIN_READ');
  // o mínimo de dias do SUCESSO é um parâmetro próprio (4 dias aqui), além da leitura mínima de 3
  const P4 = structuredClone(P);
  P4.test.presets.owner.success.minDays = 4;
  const tres = ['20', '21', '22'].map((d) => row('2026-10-' + d, 700, 1, 1));
  assert.equal(R.judgeTest(PLAN, tres, P4, 'owner', { today: '2026-10-22', freeze: false }).state, 'CONTINUE');
  assert.equal(R.judgeTest(PLAN, tres, P, 'owner', { today: '2026-10-22', freeze: false }).state, 'GRADUATE');
  // escala: CPA ótimo mas só 2 compras no período: o passo não sai
  const duas = R.judgeScale(SC, ['26', '27', '28'].map((d, i) => row('2026-10-' + d, 800, i === 2 ? 0 : 1, i === 2 ? 0 : 1)), P, 'owner', sctx('2026-10-28'));
  assert.equal(duas.state, 'HOLD');
  assert.match(duas.headline, /só 2 compra\(s\) nos últimos 3 dias \(o passo pede 3\)/);
});

test('as bordas: no valor exato de cada limite vale a regra como a skill escreve', () => {
  // sucesso: CPA exatamente no alvo (3 compras × US$ 12,90) gradua; um centavo a mais, não
  const g = (a, b, c) => judge([row('2026-10-20', a, 1, 1), row('2026-10-21', b, 1, 1), row('2026-10-22', c, 1, 1)]);
  assert.equal(g(1290, 1290, 1290).state, 'GRADUATE');
  assert.equal(g(1290, 1290, 1291).state, 'CONTINUE');
  // corte por CPA: acumulado exatamente em 1,3× o equilíbrio não é "acima"; um centavo acima é
  const kc = (spend0) => R.judgeScale({ ...SC, beCpaCents: 2000, targetCpaCents: 1400 }, [row(dia(0), spend0, 3, 3), row(dia(1), 0, 0, 0), row(dia(2), 0, 0, 0)], P, 'owner', sctx(dia(2)));
  assert.notEqual(kc(7800).state, 'KILL');
  assert.equal(kc(7803).state, 'KILL');
  // teto do teste: gastar exatamente o teto encerra; um centavo a menos, não
  const cp = (spend) => judge([row('2026-10-20', spend, 1, 1)]);
  assert.equal(cp(5529).state, 'END_BUDGET');
  assert.notEqual(cp(5528).state, 'END_BUDGET');
  // funil: taxa de chegada exatamente em 70% não está quebrada; 69,9% está
  assert.equal(R.diagnoseFunnel({ ...FBASE, lpv: 1120 }, { ...FBASE, lpv: 1120 }, P).broken, null);
  assert.equal(R.diagnoseFunnel({ ...FBASE, lpv: 1119 }, { ...FBASE, lpv: 1119 }, P).broken.id, 'lpv');
  // envelope: KIT_ONLY só abaixo de US$ 15, piso só abaixo de 3× o custo posto, margem fina só abaixo de 35%
  const e = (price, landed) => R.envelope({ priceCents: price, landedCents: landed, feeBps: 290, feeFixedCents: 30, returnsBps: 300 }, P);
  const tem = (env, id) => env.flags.some((f) => f.id === id);
  assert.equal(tem(e(1499, 300), 'KIT_ONLY'), true);
  assert.equal(tem(e(1500, 300), 'KIT_ONLY'), false);
  assert.equal(tem(e(3000, 1000), 'PRICE_BELOW_FLOOR'), false);
  assert.equal(tem(e(2999, 1000), 'PRICE_BELOW_FLOOR'), true);
  assert.equal(e(2000, 1152).cmCents, 700, 'margem de exatamente 35% do preço');
  assert.equal(tem(e(2000, 1152), 'THIN_MARGIN'), false);
  assert.equal(tem(e(2000, 1153), 'THIN_MARGIN'), true);
  assert.equal(R.ceilToEnding(2820, 90), 2890);
  assert.equal(R.ceilToEnding(2890, 90), 2890);
  assert.equal(R.ceilToEnding(2891, 90), 2990);
  assert.equal(R.ceilToEnding(2895, 90), 2990);
});

test('o passo de escala e a graduação usam os números dos parâmetros, arredondam para baixo e dizem o que o painel não vê', () => {
  const ctx = sctx('2026-10-28');
  // o passo de 20% de US$ 20,03 é US$ 4,006 → para baixo: US$ 24,03
  assert.match(R.judgeScale({ ...SC, dailyBudgetCents: 2003 }, BONS3, P, 'owner', ctx).headline, /de US\$ 20,03 para US\$ 24,03 \(\+20%\)/);
  // percentual e intervalo vêm dos parâmetros, no texto da graduação e no do passo
  const P7 = structuredClone(P);
  P7.test.scaleStepPctMax = 30;
  P7.test.scaleStepMinHours = 72;
  assert.match(R.judgeTest(PLAN, BONS4, P7, 'owner', { today: '2026-10-23', freeze: false }).action, /30% a cada 72 h/);
  const s7 = R.judgeScale({ ...SC, dailyBudgetCents: 2000 }, BONS3, P7, 'owner', ctx);
  assert.match(s7.headline, /de US\$ 20,00 para US\$ 26,00 \(\+30%\)/);
  assert.match(s7.action, /esperar 72 h/);
  // cada conjunto de regras mostra o seu limite de CPA: o do dono e o misto, o alvo (US$ 12,90); o do handoff, 0,8× o equilíbrio (US$ 14,74)
  assert.match(judge(CINCO, 'owner').headline, /CPA ≤ US\$ 12,90/);
  assert.match(judge(CINCO, 'mixed').headline, /CPA ≤ US\$ 12,90/);
  assert.match(judge(CINCO, 'handoff').headline, /CPA ≤ US\$ 14,74/);
  // o handoff pede também inventário favorável, e o painel não vê o estoque: diz
  assert.ok(judge(CINCO, 'handoff').details.some((d) => /inventário/.test(d)));
  assert.ok(judge(CINCO, 'mixed').details.some((d) => /inventário/.test(d)));
  assert.deepEqual(judge(BONS4, 'owner').details, []);
  // compras da Meta negativas não existem: divergência desconhecida, sem graduação
  const neg = judge(BONS4.map((r, i) => (i === 1 ? { ...r, metaPurchases: -1 } : r)), 'owner', { today: '2026-10-23', freeze: false });
  assert.ok(neg.flags.some((f) => f.id === 'DIVERGENCE_UNKNOWN'));
  assert.equal(neg.state, 'SUCCESS_HELD');
});

// ===============================================================================================================
// Teste de mutação (528 variações do código das regras): o que sobrou vivo virou teste. Bordas exatas, uma a uma.
// ===============================================================================================================
test('bordas do veredito de teste: leitura mínima, corte rápido, corte por CPA e a pausa do handoff, no valor exato', () => {
  // leitura mínima: gasto de exatamente 1× o equilíbrio (US$ 18,43) em 3 dias libera; um centavo a menos, não
  const lm = (a, b, c) => judge([row('2026-10-20', a, 1, 1), row('2026-10-21', b, 1, 1), row('2026-10-22', c, 1, 1)]);
  assert.equal(lm(614, 614, 615).state, 'GRADUATE');
  assert.equal(lm(614, 614, 614).state, 'WAIT_MIN_READ');
  // corte rápido com equilíbrio redondo (US$ 20,00): 1,5× = US$ 30,00 dispara; um centavo a menos, não; o handoff (2×) dispara em US$ 40,00
  const kfScale = (be, spend, preset) => R.judgeScale({ ...SC, beCpaCents: be, targetCpaCents: 1400 }, [row(dia(0), spend, 0, 0)], P, preset, sctx(dia(0)));
  assert.equal(kfScale(2000, 3000, 'owner').state, 'KILL_FAST');
  assert.notEqual(kfScale(2000, 2999, 'owner').state, 'KILL_FAST');
  assert.equal(kfScale(2000, 4000, 'handoff').state, 'KILL_FAST');
  assert.notEqual(kfScale(2000, 3999, 'handoff').state, 'KILL_FAST');
  // o handoff pausa por CPA depois de gastar 3× o equilíbrio (sem esperar 3 dias): em US$ 60,00 já vale; um centavo antes, não
  const hk = (spend) => R.judgeScale({ ...SC, beCpaCents: 2000, targetCpaCents: 1400 }, [row(dia(0), spend, 1, 1)], P, 'handoff', sctx(dia(0)));
  const kh = hk(6000);
  assert.equal(kh.state, 'KILL');
  assert.match(kh.origin, /Handoff §8\.3: CPA > 1,5× o equilíbrio depois de gasto ≥ 3× o equilíbrio/);
  assert.notEqual(hk(5999).state, 'KILL');
  assert.match(R.judgeScale({ ...SC, beCpaCents: 2000, targetCpaCents: 1400 }, ['0', '1', '2'].map((i) => row(dia(Number(i)), i === '0' ? 9000 : 0, i === '0' ? 3 : 0, i === '0' ? 3 : 0)).map((r, i) => (i === 0 ? { ...r, spendCents: 7803 } : r)), P, 'owner', sctx(dia(2))).origin, /limits\.yaml ads\.kill_cpa_x_breakeven/);
  // o carrinho só pesa na regra do dono: o handoff corta sem pedir confirmação; o dono com carrinho "sim" também
  assert.deepEqual(kfScale(2000, 4000, 'handoff').details, []);
  assert.deepEqual(R.judgeScale({ ...SC, atcBelowMedian: true }, [row(dia(0), 3500, 0, 0)], P, 'owner', sctx(dia(0))).details, []);
  assert.ok(R.judgeScale({ ...SC, atcBelowMedian: null }, [row(dia(0), 3500, 0, 0)], P, 'owner', sctx(dia(0))).details.some((d) => /mediana/.test(d)));
  // a parada que dispara no último lançamento não é "tardia"
  const ult = judge([row('2026-10-20', 1500, 0, 0), row('2026-10-21', 1500, 0, 0)]);
  assert.equal(ult.state, 'KILL_FAST');
  assert.equal(ult.lateStop, null);
  assert.equal(ult.facts.cpaCents, null, 'sem compras não há CPA');
  // o que falta para cada gatilho, em números
  const w1 = judge([row('2026-10-20', 1000, 0, 0)]);
  assert.equal(w1.state, 'WAIT_MIN_READ');
  assert.deepEqual([w1.next.toKillFastCents, w1.next.toSuccessPurchases, w1.next.daysLeft, w1.next.toMinReadSpendCents, w1.next.toMinReadDays], [1765, 3, 4, 843, 2]);
  assert.match(w1.headline, /faltam US\$ 8,43 de gasto e 2 dias\./);
  const w2 = judge([row('2026-10-20', 2000, 1, 1)]);
  assert.equal(w2.next.toKillFastCents, null, 'com compra o corte rápido não se aplica');
  assert.match(w2.headline, /faltam 2 dias\./);
  assert.doesNotMatch(w2.headline, /gasto/);
  assert.match(judge([row('2026-10-20', 2000, 1, 1), row('2026-10-21', 100, 0, 0)]).headline, /faltam 1 dia\./);
  // seguir testando: com compras mostra o CPA (ao centavo mais próximo, como a Meta); sem compra não inventa um
  assert.match(g3(1290, 1290, 1291).headline, /, CPA US\$ 12,90\.$/);
  // a comparação com o alvo é exata: 3.871 ÷ 3 = 12,9033 passa do alvo de US$ 12,90 mesmo aparecendo como 12,90; 3.870 ÷ 3 não passa
  assert.equal(g3(1290, 1290, 1291).state, 'CONTINUE');
  assert.equal(g3(1290, 1290, 1290).state, 'GRADUATE');
  const sc0 = judge([row('2026-10-20', 900, 0, 0), row('2026-10-21', 900, 0, 0), row('2026-10-22', 900, 0, 0)]);
  assert.equal(sc0.state, 'CONTINUE');
  assert.match(sc0.headline, /US\$ 27,00 gastos, 0 compras\.$/);
  assert.equal(sc0.next.toKillFastCents, 65);
  // a origem do veredito de cada conjunto de regras
  assert.match(judge(CINCO, 'owner').origin, /limits\.yaml ads\.success_min_purchases/);
  assert.match(judge(CINCO, 'handoff').origin, /Handoff §8\.3: candidato a escala/);
  assert.match(judge(CINCO, 'mixed').origin, /Misto/);
});
function g3(a, b, c) {
  return judge([row('2026-10-20', a, 1, 1), row('2026-10-21', b, 1, 1), row('2026-10-22', c, 1, 1)]);
}

test('bordas do passo de escala e do contexto: congelamento, teto da conta, parâmetros ausentes e o limite do mais exigente', () => {
  const ctx = sctx('2026-10-28');
  // o aviso de congelamento diz que o painel não propõe aumento
  assert.match(R.judgeScale(SC, BONS3, P, 'owner', { ...ctx, freeze: true }).headline, /congelamento \(aumento só dentro da política, e o painel não o propõe\)\./);
  assert.doesNotMatch(R.judgeScale(SC, BONS3.map((r) => ({ date: r.date, spendCents: r.spendCents, purchases: r.purchases })), P, 'owner', ctx).headline, /congelamento/);
  // o limite de CPA da mensagem de HOLD é o MENOR de cada conjunto: dono 12,90; handoff 14,74; misto o menor dos dois
  const acima = ['26', '27', '28'].map((d) => row('2026-10-' + d, 3300, 2, 2)); // CPA US$ 16,50
  assert.match(R.judgeScale(SC, acima, P, 'owner', ctx).headline, /não está no limite de US\$ 12,90/);
  assert.match(R.judgeScale(SC, acima, P, 'handoff', ctx).headline, /não está no limite de US\$ 14,74/);
  const doisCinco = ['26', '27', '28'].map((d, i) => row('2026-10-' + d, 3400, i === 2 ? 3 : 2, i === 2 ? 3 : 2)); // 7 compras a US$ 14,57 (10.200 ÷ 7): o handoff passa (≤ 14,74), o alvo do misto (12,90) não
  assert.match(R.judgeScale(SC, doisCinco, P, 'mixed', ctx).headline, /não está no limite de US\$ 12,90/);
  // handoff: CPA exatamente em 0,8× o equilíbrio (US$ 16,00 de 20,00) libera; um centavo acima, não
  const h8 = (spend) => R.judgeScale({ ...SC, beCpaCents: 2000, targetCpaCents: 1400 }, [row(dia(0), spend / 2, 3, 3), row(dia(1), spend / 2, 2, 2), row(dia(2), 0, 0, 0)], P, 'handoff', sctx(dia(2)));
  assert.equal(h8(8000).state, 'SCALE_STEP');
  assert.equal(h8(8002).state, 'HOLD');
  // sem teto diário da conta configurado, o passo segue (e não compara com null)
  const Pn = structuredClone(P);
  delete Pn.env.accountDailyCapCents;
  assert.equal(R.judgeScale({ ...SC, dailyBudgetCents: 20000 }, BONS3, Pn, 'owner', ctx).state, 'SCALE_STEP');
  assert.equal(R.judgeScale({ ...SC, dailyBudgetCents: null }, BONS3, Pn, 'owner', ctx).state, 'SCALE_STEP', 'sem teto configurado não há o que conferir');
  // "soma dos outros" zero é conhecida (não "desconhecida"); negativa ou quebrada é desconhecida
  assert.ok(R.judgeScale(SC, BONS3, P, 'owner', { ...ctx, accountDailyOthersCents: 0 }).details.some((d) => /Soma dos conjuntos registrados aqui/.test(d)));
  for (const ruim of [-5, 1.5, '100', NaN]) assert.ok(R.judgeScale(SC, BONS3, P, 'owner', { ...ctx, accountDailyOthersCents: ruim }).details.some((d) => /Confira o teto diário da conta/.test(d)), String(ruim));
  // sem calendário (sem season) o veredito não quebra nem inventa congelamento
  const Ps = { ...P, season: undefined };
  const semCal = R.judgeTest(PLAN, BONS4, Ps, 'owner', { today: '2026-10-23' });
  assert.equal(semCal.state, 'GRADUATE');
  assert.equal(semCal.flags.some((f) => f.id === 'FREEZE'), false);
  const P0 = structuredClone(P);
  P0.season.freeze = null;
  const dez = ['23', '24', '25', '26'].map((d, i) => row('2026-11-' + d, 1100, [0, 1, 1, 2][i], [0, 1, 1, 2][i]));
  assert.equal(R.judgeTest(PLAN, dez, P0, 'owner', { today: '2026-11-26' }).state, 'GRADUATE', 'sem congelamento no calendário, nada congela');
  // sem avisos à toa: dado completo não gera GAP nem INVALID_ROWS
  assert.deepEqual(judge(BONS4).flags.map((f) => f.id), []);
  // o teto do teste sem os parâmetros da regra cai para o do plano, ou para nenhum
  const Pc = structuredClone(P);
  delete Pc.env.maxTestBudgetCapCents;
  assert.equal(R.testBudgetCap({ beCpaCents: 1843, maxTestBudgetCents: 4000 }, Pc), 4000);
  assert.equal(R.testBudgetCap({ beCpaCents: 1843 }, Pc), null);
  assert.equal(R.testBudgetCap({ beCpaCents: 0 }, P), null);
  assert.equal(R.testBudgetCap({}, P), null);
  assert.equal(R.testBudgetCap(null, P), null);
  assert.equal(R.testBudgetCap({ beCpaCents: 1843 }, P), 5529);
  // fim da lista de contagem: 15 dígitos cabem (o maior, 999.999.999.999.999, é menor que 2^53), 16 não
  assert.equal(R.toInt('9'.repeat(15)), 999999999999999);
  assert.equal(R.toInt('123456789012345'), 123456789012345);
  assert.equal(R.toInt('1'.repeat(16)), null);
  assert.equal(R.toInt('1234567890123456'), null);
  // divergência com a Shopify em zero: conhecida, sem percentual, e dentro do "poucas compras"
  assert.deepEqual(R.divergence(0, 3, P), { known: true, pct: null, shopify: 0, meta: 3, undefinedBase: true, over: true, fewOrders: true });
  assert.deepEqual(R.divergence(0, 0, P), { known: true, pct: null, shopify: 0, meta: 0, undefinedBase: true, over: false, fewOrders: true });
});

test('bordas do prazo, da versão, do adiamento e do modo sombra: no instante exato', () => {
  const now = Date.parse('2026-10-19T12:00:00Z');
  const card = { version: 1, expiresAtMs: now + 1000, kind: 'gate' };
  // no instante do prazo ainda não venceu; um milissegundo depois, sim
  assert.equal(R.cardState(card, null, now + 1000), 'pending');
  assert.equal(R.cardState(card, null, now + 1001), 'expired');
  // a versão 2 decidida na 2 vale; a decisão sem versão é a 1
  assert.equal(R.cardState({ ...card, version: 2 }, { status: 'approved', version: 2 }, now), 'approved');
  assert.equal(R.cardState({ ...card, version: 2 }, { status: 'approved' }, now), 'invalidated');
  // adiado até o instante exato: já volta
  assert.equal(R.cardState({ version: 1, expiresAtMs: null }, { status: 'deferred', version: 1, deferUntilMs: now }, now), 'pending');
  assert.equal(R.cardState({ version: 1, expiresAtMs: null }, { status: 'deferred', version: 1, deferUntilMs: now + 1 }, now), 'deferred');
  // a resposta do agente no MESMO instante da decisão não é "mais nova"
  assert.equal(R.cardState({ version: 1, expiresAtMs: null, lastReplyMs: now }, { status: 'adjust', version: 1, decidedMs: now }, now + 5), 'adjust');
  assert.equal(R.cardState({ version: 1, expiresAtMs: null, lastReplyMs: now + 1 }, { status: 'adjust', version: 1, decidedMs: now }, now + 5), 'pending');
  // adiar até o prazo exato não vale: a data tem que ser ANTES do prazo
  const exato = R.canDefer({ kind: 'gate', expiresAtMs: now + 86400000 }, null, now, P);
  assert.equal(exato.ok, false);
  assert.match(exato.reason, /menor data de adiamento/);
  assert.equal(R.canDefer({ kind: 'gate', expiresAtMs: now + 86400000 + 1 }, null, now, P).ok, true);
  // modo sombra: 14 dias exatos cumprem; 10 decisões exatas já não são amostra pequena
  const mk = (n, dayFrom) => Array.from({ length: n }, () => ({ status: 'approved', rec: 'approved', day: dayFrom }));
  const s14 = R.shadowStats(mk(10, '2026-10-01'), '2026-10-14', P);
  assert.equal(s14.days, 14);
  assert.equal(s14.meetsDays, true);
  assert.equal(s14.smallSample, false);
  const s13 = R.shadowStats(mk(9, '2026-10-02'), '2026-10-14', P);
  assert.equal(s13.days, 13);
  assert.equal(s13.meetsDays, false);
  assert.equal(s13.smallSample, true);
  // deferido e pendente não são decisões
  assert.equal(R.shadowStats([{ status: 'deferred', rec: 'approved', day: '2026-10-01' }, { status: 'pending', rec: 'approved', day: '2026-10-01' }], '2026-10-14', P).n, 0);
});

test('bordas da fadiga e do funil: cada limite no valor exato', () => {
  const b = { hook: 30, hold: 40, ctr: 1, cpmCents: 1000, cpaCents: 1000, targetCpaCents: 1290 };
  const w = { hook: 30, hold: 40, ctr: 1, cpmCents: 1000, cpaCents: 1000, impressions: 5000, freq7d: 1.5 };
  const c = (win, ctx, base) => R.classifyFatigue(base || b, { ...w, ...win }, { ...FCTX, ...ctx }, P);
  // aprendizado: 7 dias já saem do aprendizado; 6 não. Impressões: 2.000 bastam, 1.999 não
  assert.equal(c({}, { daysLive: 7 }).state, 'HEALTHY');
  assert.equal(c({}, { daysLive: 6 }).state, 'LEARNING');
  assert.equal(c({ impressions: 2000 }).state, 'HEALTHY');
  assert.equal(c({ impressions: 1999 }).state, 'NOT_ENOUGH_DATA');
  // queda de mais de 40% em QUALQUER dos três sinais pede 2 dias só acima de 40%
  assert.equal(c({ hold: 24 }, { daysOfPattern: 2 }).state, 'NOT_ENOUGH_DATA', 'hold −40% exato: 3 dias');
  assert.equal(c({ hold: 23.9 }, { daysOfPattern: 2 }).state, 'CONCEPT_FATIGUE');
  assert.equal(c({ ctr: 0.6 }, { daysOfPattern: 2 }).state, 'NOT_ENOUGH_DATA', 'CTR −40% exato: 3 dias');
  assert.equal(c({ ctr: 0.59 }, { daysOfPattern: 2 }).state, 'CREATIVE_FATIGUE');
  // hold estável é ±10%: no limite exato não há nota; um pouco além, há
  assert.deepEqual(c({ hook: 22.5, hold: 36 }).notes, []);
  assert.equal(c({ hook: 22.5, hold: 36 }).state, 'HOOK_FATIGUE');
  assert.equal(c({ hook: 22.5, hold: 35.9 }).notes.length, 1);
  assert.match(c({ hook: 22.5, hold: 35.9 }).notes[0], /−10%/);
  assert.match(c({ hook: 22.5, hold: 45 }).notes[0], /\+13%/);
  // frequência: exatamente no máximo não é saturação (frio 2,5; quente 4)
  const af = { ctr: 0.8, cpmCents: 1160 };
  assert.equal(c({ ...af, freq7d: 2.5 }).state, 'UNCLASSIFIED', 'CTR −20% com CPM +16%: sem saturação a 2,5 e sem estado na tabela');
  assert.equal(c({ ...af, freq7d: 2.6 }).state, 'AUDIENCE_FATIGUE');
  assert.equal(c({ ctr: 0.9, freq7d: 4 }, { audience: 'warm' }).state, 'HEALTHY', 'quente a 4,0 exato, CTR −10% (dentro da faixa): sem saturação');
  assert.equal(c({ ctr: 0.9, freq7d: 4.1 }, { audience: 'warm' }).state, 'WARM_SATURATION');
  // CPM +15% exato é "estável"; +16% sobe. Com a frequência exatamente no máximo, é leilão
  assert.equal(c({ ctr: 0.8, cpmCents: 1150 }).state, 'CREATIVE_FATIGUE', 'CPM +15%: ainda estável, CTR −20%');
  assert.equal(c({ cpmCents: 1150 }).state, 'HEALTHY');
  assert.equal(c({ cpmCents: 1160, freq7d: 2.5 }).state, 'AUCTION_PRESSURE');
  assert.equal(c({ cpmCents: 1160, freq7d: 2.6 }).state, 'UNCLASSIFIED');
  // o gancho "caiu" só acima do corte (10%): −10% exato manda procurar o conceito, não os ganchos
  assert.match(c({ ctr: 0.7, hook: 27 }).action, /conceito novo/);
  assert.match(c({ ctr: 0.7, hook: 26.9 }).action, /Renovar os ganchos/);
  // base sem número ou com zero não diagnostica; CPA da base zero não vira teto
  assert.equal(c({}, undefined, { ...b, ctr: 0 }).state, 'NOT_ENOUGH_DATA');
  assert.equal(c({}, undefined, { ...b, targetCpaCents: null, cpaCents: 0 }).state, 'NOT_ENOUGH_DATA');
  // funil: 300 sessões OU 100 cliques bastam, na janela e na base; 299 e 99 não
  const mkF = (sessions, linkClicks) => ({ ...FBASE, sessions, linkClicks });
  assert.equal(R.diagnoseFunnel(mkF(300, 50), FBASE, P).ok, true);
  assert.equal(R.diagnoseFunnel(mkF(299, 99), FBASE, P).ok, false);
  assert.equal(R.diagnoseFunnel(mkF(10, 100), FBASE, P).ok, true);
  assert.equal(R.diagnoseFunnel(FBASE, mkF(300, 50), P).ok, true);
  const semBase = R.diagnoseFunnel(FBASE, mkF(299, 99), P);
  assert.equal(semBase.ok, false);
  assert.equal(semBase.notEnough, true);
  assert.equal(semBase.baseNotEnough, true);
  assert.equal(R.diagnoseFunnel(FBASE, FBASE, P).allDown, false);
  // contribuição exatamente zero também manda começar pelo dinheiro
  assert.ok(R.diagnoseFunnel(FBASE, FBASE, P, 0).notes.some((n) => /Comece pelo dinheiro/.test(n)));
  assert.equal(R.diagnoseFunnel(FBASE, FBASE, P, 1).notes.some((n) => /Comece pelo dinheiro/.test(n)), false);
  assert.equal(R.diagnoseFunnel(FBASE, FBASE, P, null).notes.some((n) => /Comece pelo dinheiro/.test(n)), false);
  // denominador zero não quebra: a etapa fica sem taxa e não é dada como quebrada
  const zero = R.diagnoseFunnel({ ...FBASE, checkouts: 0, purchases: 0 }, { ...FBASE, atc: 0, checkouts: 0 }, P);
  assert.equal(zero.ok, true);
  assert.equal(zero.stages.find((s) => s.id === 'purchase').now, null);
  assert.equal(zero.stages.find((s) => s.id === 'checkout').delta, null, 'base sem carrinho não dá taxa de base');
  assert.equal(zero.stages.find((s) => s.id === 'checkout').broken, false);
});

test('bordas dos números auxiliares: envelope, pico, teto da conta, contagem regressiva, amostra e tabela de empate', () => {
  const e = (price, landed, extra) => R.envelope({ priceCents: price, landedCents: landed, feeBps: 290, feeFixedCents: 30, returnsBps: 300, ...extra }, P);
  const tem = (env, id) => env.flags.some((f) => f.id === id);
  // margem exatamente zero: não há envelope; taxa fixa zero com 0% de taxa avisa; taxa fixa 0 é válida
  const zero = e(2000, 1852); // 2000 − 1852 − 88 − 60 = 0
  assert.equal(zero.cmCents, 0);
  assert.equal(zero.beCpaCents, null);
  assert.ok(tem(zero, 'CM_NEGATIVE'));
  assert.equal(R.envelope({ ...FSR, feeFixedCents: 0 }, P).ok, true);
  assert.ok(tem(R.envelope({ priceCents: 2990, landedCents: 940, feeBps: 0, feeFixedCents: 0, returnsBps: 300 }, P), 'FEE_ZERO'));
  assert.equal(R.envelope({ ...FSR, aovCents: 1 }, P).ok, true, 'ticket médio de 1 centavo é válido (só zero e negativo não)');
  // CPA de equilíbrio de exatamente US$ 12,00 não é "difícil de comprar"; US$ 11,99 é. CPA alvo de exatamente US$ 10,00 não é abaixo de US$ 10
  assert.equal(tem(e(3000, 1000, { feeBps: 0, feeFixedCents: 0, returnsBps: 0 }), 'HARD_TO_BUY'), false);
  const hb = R.envelope({ priceCents: 2000, landedCents: 800, feeBps: 0, feeFixedCents: 0, returnsBps: 0 }, P);
  assert.equal(hb.cmCents, 1200);
  assert.equal(tem(hb, 'HARD_TO_BUY'), false);
  assert.equal(tem(R.envelope({ priceCents: 1999, landedCents: 800, feeBps: 0, feeFixedCents: 0, returnsBps: 0 }, P), 'HARD_TO_BUY'), true, 'margem de US$ 11,99 = equilíbrio de US$ 11,99, um centavo abaixo de US$ 12,00');
  const tg = (cm) => R.envelope({ priceCents: cm + 800, landedCents: 800, feeBps: 0, feeFixedCents: 0, returnsBps: 0 }, P);
  assert.equal(tg(1429).targetCpaCents, 1000);
  assert.equal(tem(tg(1429), 'TARGET_UNDER_10'), false);
  assert.equal(tg(1427).targetCpaCents, 999);
  assert.equal(tem(tg(1427), 'TARGET_UNDER_10'), true);
  // pico: o CPA que vira exatamente o equilíbrio ainda cabe; um centavo a mais, não. Teto da conta: somar até o teto cabe
  assert.deepEqual(R.peakCheck(1418, 1843, 13000), { expectedCents: 1843, fits: true });
  assert.equal(R.peakCheck(1419, 1843, 13000).fits, false);
  assert.equal(R.capCheck([25000, 25000], 50000).ok, true);
  assert.equal(R.capCheck([25000, 25001], 50000).ok, false);
  assert.equal(R.peakMultiplierBps({ cpmMultiplier: [{ valueBps: 'x' }, { valueBps: 13000 }, { valueBps: 10000 }] }), 13000);
  assert.deepEqual(R.seasonAt('2026-10-19', undefined), { freeze: false, cpmMultiplierBps: 10000, daysToFreeze: null });
  assert.equal(R.seasonAt('2026-10-19', {}).daysToFreeze, null);
  // micro-dólares e centavos: zero vale, negativo e quebrado não
  assert.equal(R.microsToCents(0), 0);
  assert.equal(R.centsToMicros(0), 0);
  for (const ruim of [-1, 1.5, '5', null]) { assert.equal(R.microsToCents(ruim), null); assert.equal(R.centsToMicros(ruim), null); }
  // contagem regressiva: no instante é vencido; 2 dias, 1 hora e 59 minutos são os limites das palavras
  const now = Date.parse('2026-10-19T12:00:00Z');
  const cd = (ms) => R.countdown(now + ms, now, P);
  assert.equal(cd(0).expired, true);
  assert.equal(cd(0).urgent, true);
  assert.equal(cd(1).expired, false);
  assert.equal(cd(2 * 86400000).label, 'em 2 dias');
  assert.equal(cd(2 * 86400000 - 60000).label, 'em 47 h 59 min');
  assert.equal(cd(49 * 3600000).label, 'em 2 dias', '49 h = 2 dias (para baixo)');
  assert.equal(cd(3600000).label, 'em 1 h');
  assert.equal(cd(3599000).label, 'em 59 min');
  assert.equal(cd(5400000).label, 'em 1 h 30 min');
  assert.equal(cd(30000).label, 'em 1 min', 'menos de um minuto vira "1 min", não zero');
  assert.equal(cd(2 * 3600000 - 1).urgent, true);
  assert.equal(cd(2 * 3600000).urgent, false);
  // tamanho de amostra: taxas de 0 e de 100% não existem; sem custo por clique não há veredito; gasto = orçamento já é decision_grade
  for (const [p1, p2] of [[0, 0.1], [0.1, 0], [1, 0.5], [0.5, 1], [-0.1, 0.1]]) assert.equal(R.sampleSize(p1, p2, 80, 100).ok, false, p1 + ' ' + p2);
  assert.equal(R.sampleSize(0.02, 0.03, 0, 100).verdict, 'needs_input');
  assert.equal(R.sampleSize(0.02, 0.03, 80, 0).verdict, 'needs_input');
  assert.equal(R.sampleSize(0.02, 0.03, 80, 306160).verdict, 'decision_grade');
  assert.equal(R.sampleSize(0.02, 0.03, 80, 306159).verdict, 'directional');
  // tabela de empate: 5 a 0 já é claro; 5 compras é o menor total; 20 é o maior; zero em um braço vale
  assert.equal(R.readSplit(5, 0, true).state, 'clear');
  assert.equal(R.readSplit(0, 5, true).state, 'clear');
  assert.equal(R.readSplit(2, 2, true).state, 'inconclusive');
  assert.equal(R.readSplit(0, 4, true).state, 'inconclusive');
  assert.equal(R.readSplit(15, 5, true).state, 'clear');
  assert.equal(R.readSplit(11, 10, true).state, 'directional');
  assert.equal(R.readSplit(0, 0, true).state, 'inconclusive');
  assert.equal(R.smallestClearLead(5.5), null);
  assert.equal(R.smallestClearLead(NaN), null);
  assert.deepEqual(R.smallestClearLead(5), { winner: 5, loser: 0 });
  // cartão de desenho: três letras já contam; duas, não
  const cheio = Object.fromEntries(R.DESIGN_FIELDS.map(([k]) => [k, 'abc']));
  assert.equal(R.designCardMissing(cheio).length, 0);
  assert.equal(R.designCardMissing({ ...cheio, decision: 'ab' }).length, 1);
  // formatos: zero não tem sinal; percentual sem casas
  assert.equal(R.fmtMoney(0), 'US$ 0,00');
  assert.equal(R.fmtMoney(-1), '−US$ 0,01');
  assert.equal(R.fmtPct(25), '25%');
  assert.equal(R.fmtPct(0.25, 1), '0,3%');
  // parâmetros da montagem: o mínimo de dias do misto é o MAIOR dos dois; o corte rápido do handoff não pede carrinho
  const ex = structuredClone(extra);
  ex.handoff.scaleMinDays = 5;
  ex.test.successMinDays = 4;
  assert.equal(R.buildParams(limits, ex).test.presets.mixed.success.minDays, 5);
  assert.equal(P.test.presets.handoff.killFast.atcRequired, false);
  assert.equal(P.test.presets.owner.killFast.atcRequired, true);
  const dd = structuredClone(extra);
  dd.cards.deferDays = [1, 0, 7];
  assert.throws(() => R.buildParams(limits, dd), /cards\.deferDays/);
  dd.cards.deferDays = [1, 3, 'x'];
  assert.throws(() => R.buildParams(limits, dd), /cards\.deferDays/);
});

// ===============================================================================================================
// Segunda rodada do teste de mutação: 526 variações, 496 mortas na primeira. Das 30 que sobraram, 14 são equivalentes (o código que
// elas mudam não é alcançável: a mesma checagem já aconteceu antes, ou o resultado não muda para números inteiros) e 16 viraram teste.
// ===============================================================================================================
test('envelope: a borda do mínimo diário, a margem zero e a frase de cada aviso, no valor exato', () => {
  const Pm = structuredClone(P);
  Pm.env.testBudgetBeMultipleBps = 10000; // teto do teste = 1× o equilíbrio: dá para pisar na borda com números redondos
  const { testWindowDays: w, minDailyBudgetCents: md } = Pm.env;
  const mdo = (cm) => R.envelope({ priceCents: cm + 800, landedCents: 800, feeBps: 0, feeFixedCents: 0, returnsBps: 0 }, Pm);
  const tem = (env, id) => env.flags.some((f) => f.id === id);
  const txt = (env, id) => env.flags.find((f) => f.id === id).text;
  assert.equal(mdo(w * md).maxTestBudgetCents, w * md);
  assert.equal(mdo(w * md).dailyPerConceptCents, md);
  assert.equal(tem(mdo(w * md), 'MIN_DAILY_OVER_MAX'), false, 'o mínimo diário cabe exato no teto do teste');
  assert.equal(tem(mdo(w * md - 1), 'MIN_DAILY_OVER_MAX'), true, 'um centavo a menos, não cabe');
  assert.match(txt(mdo(w * md - 1), 'MIN_DAILY_OVER_MAX'), /mínimo por conjunto \(US\$ 10\) passa do teto do teste \(US\$ 49,99 em 5 dias\)/);
  // margem exatamente zero (ou negativa): só o aviso de margem negativa, sem os que supõem margem positiva
  for (const price of [2000, 1999]) {
    const z = R.envelope({ priceCents: price, landedCents: 1852, feeBps: 290, feeFixedCents: 30, returnsBps: 300 }, P);
    assert.ok(z.cmCents <= 0);
    assert.ok(tem(z, 'CM_NEGATIVE'));
    for (const id of ['THIN_MARGIN', 'HARD_TO_BUY', 'TARGET_UNDER_10']) assert.equal(tem(z, id), false, id + ' com margem ' + z.cmCents);
  }
  // a frase de cada aviso traz o número do parâmetro em dólares inteiros (sem ",00")
  const kit = R.envelope({ priceCents: 1400, landedCents: 400, feeBps: 0, feeFixedCents: 0, returnsBps: 0 }, P); // margem US$ 10,00
  assert.match(txt(kit, 'KIT_ONLY'), /^Abaixo de US\$ 15 o produto é KIT_ONLY/);
  assert.match(txt(kit, 'HARD_TO_BUY'), /^CPA de equilíbrio abaixo de US\$ 12: difícil/);
  assert.match(txt(kit, 'TARGET_UNDER_10'), /^CPA alvo abaixo de US\$ 10: prefira kit/);
});

test('veredito: quando só falta gasto, a frase não fala de "0 dias"; as contagens de amostra recusam o que não é número', () => {
  const so = judge([row('2026-10-20', 100, 0, 0), row('2026-10-21', 100, 0, 0), row('2026-10-22', 100, 0, 0)]);
  assert.equal(so.state, 'WAIT_MIN_READ');
  assert.equal(so.next.toMinReadDays, 0);
  assert.equal(so.next.toMinReadSpendCents, 1543);
  assert.match(so.headline, /faltam US\$ 15,43 de gasto\./);
  assert.doesNotMatch(so.headline, / e 0 dia/);
  // tamanho de amostra e tabela de empate: valor que não é número não vira conta
  for (const [p1, p2] of [[NaN, 0.1], [0.1, NaN], [undefined, 0.1], [0.1, null], ['0.1', 0.2], [Infinity, 0.5]]) assert.equal(R.sampleSize(p1, p2, 80, 100).ok, false, String(p1) + ' ' + String(p2));
  for (const [a, b] of [[-1, 5], [5, -1], [1.5, 3], ['3', 3], [3, NaN], [undefined, 3]]) assert.equal(R.readSplit(a, b, true).state, 'invalid', String(a) + ' ' + String(b));
  assert.equal(R.smallestClearLead(4), null, 'abaixo de 5 compras nenhuma divisão é clara');
  assert.equal(R.smallestClearLead(21), null, 'acima de 20 a tabela não se aplica');
  assert.equal(R.smallestClearLead('5'), null);
});

test('fadiga e funil: CPM exatamente na faixa não é saturação do público, e a taxa da base em zero não vira variação infinita', () => {
  const b = { hook: 30, hold: 40, ctr: 1, cpmCents: 1000, cpaCents: 1000, targetCpaCents: 1290 };
  const w = { hook: 30, hold: 40, ctr: 1, cpmCents: 1000, cpaCents: 1000, impressions: 5000, freq7d: 1.5 };
  const c = (win, ctx) => R.classifyFatigue(b, { ...w, ...win }, { ...FCTX, ...ctx }, P);
  // CTR −20% com frequência alta: CPM +15% exato (na faixa) é fadiga de criativo; +16% é do público
  assert.equal(c({ ctr: 0.8, cpmCents: 1150, freq7d: 2.6 }).state, 'CREATIVE_FATIGUE');
  assert.equal(c({ ctr: 0.8, cpmCents: 1160, freq7d: 2.6 }).state, 'AUDIENCE_FATIGUE');
  // funil: o que não pôde ser lido não vira "amostra pequena" nem "tudo caiu"
  const st = (d, id) => d.stages.find((s) => s.id === id);
  const sadio = R.diagnoseFunnel(FBASE, FBASE, P);
  assert.equal(sadio.notEnough, false);
  assert.equal(sadio.allDown, false);
  const poucos = { ...FBASE, sessions: 299, linkClicks: 99 };
  assert.equal(R.diagnoseFunnel(poucos, FBASE, P).allDown, false);
  assert.equal(R.diagnoseFunnel(FBASE, poucos, P).allDown, false);
  // base com carrinhos e nenhum checkout: taxa 0, sem variação (nunca "infinito")
  const rb0 = R.diagnoseFunnel(FBASE, { ...FBASE, checkouts: 0 }, P);
  assert.equal(st(rb0, 'checkout').base, 0);
  assert.equal(st(rb0, 'checkout').delta, null);
  assert.equal(st(rb0, 'checkout').broken, false);
  // agora sem checkouts, base completa: a compra por checkout de agora não existe, então não há variação
  const rn0 = R.diagnoseFunnel({ ...FBASE, checkouts: 0, purchases: 0 }, FBASE, P);
  assert.equal(st(rn0, 'purchase').now, null);
  assert.ok(st(rn0, 'purchase').base > 0);
  assert.equal(st(rn0, 'purchase').delta, null);
});

// ---------- Regras e métricas (T-527) ----------
const ruleDefs = JSON.parse(readFileSync(path.join(here, 'rules-defs.json'), 'utf8'));
const allRuleDefs = ruleDefs.groups.flatMap((g) => g.sections.flatMap((s) => s.defs));
const liveKeys = [...readFileSync(path.join(here, 'src/10-data.js'), 'utf8').matchAll(/\{ key: '([a-z._]+)', label:/g)].map((m) => m[1]);

test('regras e métricas: chaves únicas, tipos conhecidos, referências que existem e amarras que se resolvem', () => {
  const keys = allRuleDefs.map((d) => d.key);
  assert.equal(new Set(keys).size, keys.length, 'chave repetida');
  const kinds = ['int', 'cents', 'micros', 'pct', 'ratio', 'multi'];
  for (const d of allRuleDefs) {
    if (d.live) {
      assert.ok(liveKeys.includes(d.key), `${d.key}: não existe em LIVE_LIMITS`);
      continue;
    }
    assert.equal(d.store, 'rules', d.key);
    assert.ok(kinds.includes(d.kind), `${d.key}: tipo ${d.kind}`);
    assert.ok(d.label.length > 3 && d.why.length > 10, d.key);
    if (d.kind === 'multi') assert.ok(d.choices.length >= 2, `${d.key}: sem opções`);
    else assert.ok(Number.isInteger(d.min) && Number.isInteger(d.max) && d.min <= d.max, `${d.key}: faixa`);
    if (d.ref) assert.ok(Number.isFinite(limits[d.ref[0]]?.[d.ref[1]]), `${d.key}: a referência ${d.ref} não está no limits.yaml`);
  }
  for (const d of allRuleDefs) for (const rel of d.rel || []) assert.ok(keys.includes(rel.key) || liveKeys.includes(rel.key), `${d.key} amarra com ${rel.key}, que não existe`);
});

test('regras e métricas: dinheiro vira centavos inteiros, razão vira pontos-base e a faixa é respeitada', () => {
  const cents = { kind: 'cents', min: 0, max: 100000 };
  assert.deepEqual(R.ruleValue(cents, '6,00'), { value: 600 });
  assert.deepEqual(R.ruleValue(cents, '12.5'), { value: 1250 });
  assert.match(R.ruleValue(cents, 'abc').error, /dólares/);
  assert.match(R.ruleValue(cents, '1000,01').error, /Fora da faixa/);
  assert.match(R.ruleValue(cents, '').error, /Digite/);
  const micros = { kind: 'micros', min: 0, max: 10000000000 };
  assert.deepEqual(R.ruleValue(micros, '12,50'), { value: 125000 * 100 });
  const ratio = { kind: 'ratio', min: 0, max: 7000 };
  assert.deepEqual(R.ruleValue(ratio, '0,7'), { value: 7000 });
  assert.deepEqual(R.ruleValue({ kind: 'ratio', min: 0, max: 200000 }, '2,5'), { value: 25000 });
  assert.match(R.ruleValue(ratio, '0,8').error, /Fora da faixa/);
  assert.deepEqual(R.ruleValue({ kind: 'pct', min: 1, max: 100 }, '20'), { value: 20 });
  assert.match(R.ruleValue({ kind: 'pct', min: 0, max: 100 }, '101').error, /0 a 100/);
  assert.match(R.ruleValue({ kind: 'int', min: 0, max: 1000 }, '1,5').error, /inteiro/);
  assert.deepEqual(R.ruleValue({ kind: 'int', min: 0, max: 1000 }, '73'), { value: 73 });
});

test('regras e métricas: a lista de opções só aceita as opções e guarda na ordem da definição', () => {
  const multi = { kind: 'multi', choices: [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok']] };
  assert.deepEqual(R.ruleValue(multi, ['tiktok', 'facebook']), { value: ['facebook', 'tiktok'] });
  assert.match(R.ruleValue(multi, ['myspace']).error, /opções/);
  assert.equal(R.ruleDisplay(multi, ['facebook', 'tiktok']), 'Facebook, TikTok');
  assert.equal(R.ruleDisplay(multi, []), '—');
});

test('regras e métricas: como o dono lê cada valor', () => {
  assert.equal(R.ruleDisplay({ kind: 'cents' }, 600), 'US$ 6,00');
  assert.equal(R.ruleDisplay({ kind: 'micros' }, 6000000), 'US$ 6,00');
  assert.equal(R.ruleDisplay({ kind: 'ratio' }, 7000), '0,7×');
  assert.equal(R.ruleDisplay({ kind: 'pct' }, 25), '25%');
  assert.equal(R.ruleDisplay({ kind: 'int', unit: 'dias' }, 1), '1 dia');
  assert.equal(R.ruleDisplay({ kind: 'int', unit: 'dias' }, 30), '30 dias');
  assert.equal(R.ruleDisplay({ kind: 'int', unit: 'horas' }, 48), '48 h');
  assert.equal(R.ruleDisplay({ kind: 'cents' }, null), '—');
});
