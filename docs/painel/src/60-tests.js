/* ============================================================================================================
 * Testes: planos de teste com veredito por regra, barras de equilíbrio, resultados por dia, calculadoras e as regras lado a lado.
 * O veredito é a SIMULAÇÃO do E1 (M6). Quem pausa é você, no Gerenciador de Anúncios; aqui você marca que pausou.
 * ========================================================================================================== */
const Q4_LABEL = { halloween: 'Halloween', learning: 'Aprendizado', build: 'Construção', presale: 'Pré-venda', bf_ready: 'Black Friday no ar', freeze: 'Congelamento', black_friday: 'Black Friday', cyber_monday: 'Cyber Monday', december_gifting: 'Presentes de dezembro', post_bfcm_review: 'Revisão pós-BFCM', post_cutoff: 'Pós-prazo de Natal' };
function q4Now() {
  const today = todayStore();
  const labels = [];
  for (const ph of DATA.calendar.phases || []) {
    const from = ph.from ? String(ph.from) : ph.date ? String(ph.date) : null;
    const to = ph.to ? String(ph.to) : from;
    if (from && today >= from && today <= to && Q4_LABEL[ph.id]) labels.push(Q4_LABEL[ph.id]);
  }
  return Object.assign({ today, labels }, R.seasonAt(today, P.season));
}

const PRESET_LABEL = { owner: 'Dono', handoff: 'Handoff', mixed: 'Misto' };
function presetSeg() {
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Conjunto de regras' }, Object.keys(P.test.presets).map((k) => h('button', { type: 'button', 'aria-pressed': String(S.ui.f.preset === k), onclick: () => { S.ui.f.preset = k; scheduleRender(); } }, PRESET_LABEL[k])));
}

// ---------- Barras (SVG, uma escala só) ----------
function barSvg(width, height, label) {
  return s('svg', { viewBox: '0 0 ' + width + ' ' + height, class: 'bar-svg', role: 'img', 'aria-label': label });
}
function spendBar(v, plan) {
  const be = plan.beCpaCents;
  const Rr = P.test.presets[v.preset];
  const f = v.facts;
  const spendX = f && Number.isInteger(f.spendCents) ? f.spendCents / be : 0;
  const kf = Rr.killFast.spendBps / 10000;
  const cap = plan.capCents !== null ? plan.capCents / be : null;
  const mr = P.test.minRead.spendBps / 10000;
  const max = Math.max(cap || 3, spendX * 1.06, kf * 1.15, 1.2) * 1.06;
  const W = 600;
  const x = (val) => 6 + (588 * Math.min(val, max)) / max;
  const sev = v.severity === 'stop' ? 'stop' : v.severity === 'go' ? 'go' : v.severity === 'warn' ? 'warn' : '';
  const svg = barSvg(W, 76, 'Gasto de ' + usd(f.spendCents || 0) + ', ' + R.fmtDec(spendX, 2) + ' vezes o CPA de equilíbrio. Leitura mínima em ' + R.fmtBpsX(P.test.minRead.spendBps) + ', corte rápido em ' + R.fmtBpsX(Rr.killFast.spendBps) + (cap ? ', teto do teste em ' + R.fmtDec(cap, 1) + ' vezes.' : '.'));
  svg.append(s('rect', { class: 'track', x: 6, y: 34, width: 588, height: 12, rx: 6 }));
  svg.append(s('rect', { class: 'fill ' + sev, x: 6, y: 34, width: Math.max(0, x(spendX) - 6), height: 12, rx: 6 }));
  const ticks = [[mr, 'leitura mín.', R.fmtBpsX(P.test.minRead.spendBps)], [kf, 'corte rápido', R.fmtBpsX(Rr.killFast.spendBps)]];
  if (cap !== null) ticks.push([cap, 'teto do teste', R.fmtDec(cap, 1).replace(',0', '') + '×']);
  ticks.forEach(([val, name, val2], i) => {
    const px = x(val);
    const anchor = px > W - 70 ? 'end' : px < 60 ? 'start' : 'middle';
    svg.append(s('line', { class: 'tick strong', x1: px, x2: px, y1: 26, y2: 54 }));
    svg.append(s('text', { x: px, y: 20, 'text-anchor': anchor }, name));
    svg.append(s('text', { x: px, y: 70, 'text-anchor': anchor, class: 't-strong' }, val2));
  });
  return svg;
}
function cpaBar(v, plan) {
  const be = plan.beCpaCents;
  const Rr = P.test.presets[v.preset];
  const target = plan.targetCpaCents;
  const killThr = (be * Rr.kill.cpaBps) / 10000;
  const max = be * 2;
  const W = 600;
  const x = (val) => 6 + (588 * Math.min(val, max)) / max;
  const cpa = v.facts && Number.isInteger(v.facts.cpaCents) ? v.facts.cpaCents : null;
  const svg = barSvg(W, 76, cpa === null ? 'Sem compras: o CPA ainda não existe. Alvo ' + usd(target) + ', equilíbrio ' + usd(be) + '.' : 'CPA de ' + usd(cpa) + '. Alvo ' + usd(target) + ', equilíbrio ' + usd(be) + ', corte acima de ' + usd(Math.floor(killThr)) + '.');
  svg.append(s('rect', { class: 'track', x: 6, y: 34, width: 588, height: 12, rx: 6, opacity: 0.55 }));
  if (target !== null) svg.append(s('rect', { class: 'zone-ok', x: 6, y: 34, width: x(target) - 6, height: 12, rx: 6 }));
  svg.append(s('rect', { class: 'zone-bad', x: x(killThr), y: 34, width: 594 - x(killThr), height: 12, rx: 6 }));
  const ticks = [];
  if (target !== null) ticks.push([target, 'alvo', usd0(target), false]);
  ticks.push([be, 'equilíbrio', usd0(be), true]);
  ticks.push([killThr, 'corte', usd0(Math.floor(killThr)), false]);
  ticks.forEach(([val, name, val2, strong]) => {
    const px = x(val);
    const anchor = px > W - 70 ? 'end' : px < 60 ? 'start' : 'middle';
    svg.append(s('line', { class: 'tick' + (strong ? ' strong' : ''), x1: px, x2: px, y1: 26, y2: 54 }));
    svg.append(s('text', { x: px, y: 20, 'text-anchor': anchor }, name));
    svg.append(s('text', { x: px, y: 70, 'text-anchor': anchor, class: 't-strong' }, val2));
  });
  if (cpa !== null) {
    const px = x(cpa);
    svg.append(s('path', { d: 'M' + (px - 6) + ' 56 L' + (px + 6) + ' 56 L' + px + ' 47 Z', fill: 'var(--ink)' }));
  }
  return svg;
}

// ---------- Aba Planos ----------
function testRow(t, selected) {
  const v = t.verdict;
  const f = v.facts || {};
  const cap = t.plan.capCents;
  return h('button', { type: 'button', class: 'row', 'aria-current': selected ? 'true' : null, onclick: () => { S.ui.sel.test = t.id; scheduleRender(); } },
    h('div', { class: 'row-main' },
      h('div', { class: 'thumb', 'aria-hidden': 'true' }, icon(t.phase === 'scale' ? 'chart' : 'flask')),
      h('div', { class: 'row-copy' },
        h('div', { class: 'row-title' }, t.t.concept || t.id, verdictChip(v), t.demo ? demoChip() : null, t.status === 'ended' ? chip('Encerrado', 's-wait') : null),
        h('div', { class: 'row-sub' }, (t.t.productName || '') + ' · ' + (Number.isInteger(f.spendCents) ? (f.windowed ? R.fmtLastDays(f.days) + ': ' : '') + usd(f.spendCents) + (cap ? ' de ' + usd(cap) : '') + ' · ' + f.purchases + ' compras' + (f.cpaCents ? ' · CPA ' + usd(f.cpaCents) : '') : 'sem leituras ainda')))),
    h('div', { class: 'row-meta' }, icon('chevron')));
}

function resultsTable(t) {
  const rows = t.rows;
  let cumSpend = 0;
  let cumPurch = 0;
  const body = rows.map((r) => {
    cumSpend += r.spendCents;
    cumPurch += r.purchases;
    return h('tr', null,
      h('td', { class: 'nw' }, R.fmtDay(r.date)),
      h('td', { class: 'n' }, usd(r.spendCents)),
      h('td', { class: 'n' }, String(r.purchases)),
      h('td', { class: 'n' }, Number.isInteger(r.metaPurchases) ? String(r.metaPurchases) : '—'),
      h('td', { class: 'n' }, usd(cumSpend)),
      h('td', { class: 'n' }, String(cumPurch)),
      h('td', { class: 'n' }, cumPurch ? usd(R.roundDiv(cumSpend, cumPurch)) : '—'));
  });
  const f = (t.verdict && t.verdict.facts) || {};
  const note = t.phase === 'scale' && f.windowed ? h('p', { class: 'dim', style: 'font-size:13px' }, 'A tabela mostra o histórico inteiro, com os acumulados desde o primeiro dia. O veredito lê só ' + R.fmtLastDays(f.days) + ' (' + R.fmtDay(f.firstDate) + ' a ' + R.fmtDay(f.lastDate) + ').') : null;
  return h('div', null, h('div', { class: 'table-wrap' }, h('table', { class: 'data-table compact' },
    h('caption', { class: 'sr' }, 'Resultados por dia: gasto, compras da Shopify vindas da Meta, compras que a Meta conta e os acumulados'),
    h('thead', null, h('tr', null, ['Dia', 'Gasto', 'Shopify', 'Meta', 'Gasto acum.', 'Compras acum.', 'CPA acum.'].map((x, i) => h('th', { class: i ? 'n' : '' }, x)))),
    h('tbody', null, body.length ? body : h('tr', null, h('td', { colspan: 7 }, 'Nenhum dia lançado ainda.'))))), note);
}

function dayForm(t) {
  const last = t.rows.length ? t.rows[t.rows.length - 1].date : null;
  const defDate = last ? (R.addDays(last, 1) <= todayStore() ? R.addDays(last, 1) : todayStore()) : todayStore();
  const pre = 'day-' + t.id + '-';
  const dateId = pre + 'date';
  if (S.ui.drafts[dateId] === undefined) S.ui.drafts[dateId] = defDate;
  const dateInput = field(dateId, 'Dia da loja (Denver)', { type: 'date' }, 'O dia do relatório, no fuso da loja.');
  const form = h('form', { class: 'stack', 'aria-label': 'Lançar o dia', onsubmit: async (e) => {
    e.preventDefault();
    const date = draft(dateId);
    const spend = R.toCents(draft(pre + 'spend'));
    const purchases = R.toInt(draft(pre + 'p'));
    const mRaw = draft(pre + 'm').trim();
    const meta = mRaw === '' ? null : R.toInt(mRaw);
    let ok = true;
    if (!R.isDay(date) || date > todayStore()) { setErr(dateId, 'Escolha um dia que já terminou ou é hoje.'); ok = false; } else setErr(dateId, '');
    if (spend === null) { setErr(pre + 'spend', 'Digite o gasto em dólares, por exemplo 11,00.'); ok = false; } else setErr(pre + 'spend', '');
    if (purchases === null) { setErr(pre + 'p', 'Digite um número inteiro (0 vale).'); ok = false; } else setErr(pre + 'p', '');
    if (mRaw !== '' && meta === null) { setErr(pre + 'm', 'Digite um número inteiro ou deixe em branco.'); ok = false; } else setErr(pre + 'm', '');
    if (!ok) return;
    const doc = { testId: t.id, date, spendCents: spend, purchases };
    if (meta !== null) doc.metaPurchases = meta;
    if (t.demo) {
      const arr = (S.mem.demoDays.get(t.id) || []).filter((r) => r.date !== date);
      arr.push({ date, spendCents: spend, purchases, metaPurchases: meta === null ? undefined : meta });
      S.mem.demoDays.set(t.id, arr);
      toast('Exemplo: nada foi gravado.');
      scheduleRender();
      return;
    }
    if (!canWrite()) { toast('Só o dono grava.'); return; }
    try {
      await dbSet('testdays/' + t.id + '_' + date, doc);
      logActivity('Você lançou ' + R.fmtDay(date) + ' em ' + (t.t.concept || t.id) + ': gasto ' + usd(spend) + ', ' + purchases + ' compras.', 'test', t.id);
      for (const k of ['spend', 'p', 'm']) delete S.ui.drafts[pre + k];
      delete S.ui.drafts[dateId];
      toast('Dia lançado.');
    } catch (err) { toast(writeError(err)); }
  } },
    h('div', { class: 'form-grid' },
      dateInput,
      field(pre + 'spend', 'Gasto do dia (US$)', { inputmode: 'decimal', placeholder: '11,00' }, 'Do Gerenciador de Anúncios.'),
      field(pre + 'p', 'Compras na Shopify vindas da Meta', { inputmode: 'numeric', placeholder: '0' }, 'Por UTM. Não use o total de pedidos da loja.'),
      field(pre + 'm', 'Compras que a Meta conta', { inputmode: 'numeric', placeholder: '0' }, 'Sem este número não há divergência, e sem ela não há graduação.')),
    h('div', { class: 'head-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Lançar o dia'), h('span', { class: 'help' }, 'Lançar o mesmo dia de novo substitui o anterior.')));
  return form;
}

function designChecklist(t) {
  const miss = R.designCardMissing(t.t.design).map((m) => m.key);
  return h('ul', { class: 'checklist' }, R.DESIGN_FIELDS.map(([k, label]) => {
    const done = !miss.includes(k);
    return h('li', { class: done ? 'done' : 'todo' }, h('span', { class: 'mk', 'aria-hidden': 'true' }), h('span', null, h('b', { style: 'font-weight:600' }, done ? 'Preenchido: ' : 'Falta: '), label, done ? h('span', { class: 'dim' }, ' — ' + String(t.t.design[k]).slice(0, 140)) : null));
  }));
}

function testDetail(t) {
  const v = t.verdict;
  const plan = t.plan;
  const env = t.env;
  const sev = v.severity;
  const f = v.facts || {};
  const parts = [];

  parts.push(h('div', { class: 'verdict ' + sev, role: 'status' },
    h('div', { class: 'chips', style: 'display:flex;gap:6px;flex-wrap:wrap' }, verdictChip(v), v.e1 ? chip('No Jarvis (M6): ' + v.e1, '', null, 'Estado que o E1 do M6 proporia') : null, chip(P.test.presets[v.preset].label, 's-info')),
    h('h4', null, v.headline),
    v.details.length ? h('ul', null, v.details.map((d) => h('li', null, d))) : null,
    v.flags.length ? h('ul', null, v.flags.map((x) => h('li', null, x.text))) : null,
    v.action ? h('p', { class: 'act' }, h('b', null, 'O que fazer: '), v.action) : null,
    v.origin ? h('p', { class: 'meta' }, 'Fonte: ' + v.origin) : null));

  if (plan.beCpaCents) {
    parts.push(sec('Gasto contra o CPA de equilíbrio', h('div', { class: 'bar-wrap' },
      h('div', { class: 'bar-label' }, h('span', null, f.windowed ? 'Gasto ' + R.fmtLastDays(f.days) + ' ' : 'Gasto ', h('b', null, usd(f.spendCents || 0)), ' · ', h('b', null, R.fmtDec((f.spendBps || 0) / 10000, 2)), '× o equilíbrio'), h('span', null, plan.capCents ? 'Teto do teste ' + usd(plan.capCents) : 'Sem teto de teste (escala)')),
      spendBar(v, plan))));
    parts.push(sec('CPA contra o alvo e o equilíbrio', h('div', { class: 'bar-wrap' },
      h('div', { class: 'bar-label' }, h('span', null, 'CPA ', h('b', null, f.cpaCents ? usd(f.cpaCents) : 'sem compras'), f.purchases ? ' em ' + f.purchases + ' compras' : '', f.windowed ? ' (' + R.fmtLastDays(f.days) + ')' : ''), h('span', null, 'Alvo ' + usd(plan.targetCpaCents) + ' · equilíbrio ' + usd(plan.beCpaCents))),
      cpaBar(v, plan))));
  }

  const n = v.next || {};
  const next = [];
  if (n.toMinReadSpendCents) next.push('Leitura mínima: faltam ' + usd(n.toMinReadSpendCents) + ' de gasto');
  if (n.toMinReadDays) next.push('Leitura mínima: faltam ' + n.toMinReadDays + ' dia(s)');
  if (n.toKillFastCents !== null && n.toKillFastCents !== undefined) next.push('Corte rápido (sem compras): faltam ' + usd(n.toKillFastCents) + ' de gasto');
  if (n.toSuccessPurchases) next.push('Sucesso: faltam ' + n.toSuccessPurchases + ' compra(s)');
  if (n.toBudgetCapCents !== null && n.toBudgetCapCents !== undefined) next.push('Teto do teste: restam ' + usd(n.toBudgetCapCents));
  if (n.daysLeft !== undefined && t.phase === 'test') next.push('Janela: restam ' + n.daysLeft + ' dia(s) de ' + P.test.windowDays);
  if (next.length && ['WAIT_MIN_READ', 'CONTINUE', 'NO_DATA'].includes(v.state)) parts.push(sec('Faltam até cada gatilho', bullets(next, 'tight')));

  parts.push(sec('Como cada conjunto de regras julgaria estes números',
    h('div', { class: 'preset-compare' }, Object.keys(P.test.presets).map((k) => {
      const vv = t.verdicts[k];
      return h('div', { 'aria-current': k === v.preset ? 'true' : null }, h('small', null, PRESET_LABEL[k]), h('b', null, (VERDICT_LABEL[vv.state] || [vv.state])[0]), h('span', { class: 'dim', style: 'font-size:12.5px' }, vv.headline));
    }))));

  parts.push(sec('Resultados por dia', h('p', { class: 'dim', style: 'font-size:13px;margin-bottom:8px' }, 'Shopify: compras vindas da Meta, por UTM. Meta: as que a Meta atribui aos mesmos anúncios.'), resultsTable(t)));
  if (t.status === 'running' && (S.conn.owner || t.demo)) {
    parts.push(sec('Lançar o dia', dayForm(t)));
    if (t.phase === 'test') {
      const sel = h('select', { id: 'atc-' + t.id, 'aria-label': 'Carrinho abaixo da mediana da conta', onchange: async (e) => {
        const val = e.target.value === 'sim' ? true : e.target.value === 'nao' ? false : null;
        if (t.demo) { t.t.atcBelowMedian = val; scheduleRender(); toast('Exemplo: nada foi gravado.'); return; }
        try { await dbUpdate('tests/' + t.id, { atcBelowMedian: val }); toast('Gravado.'); } catch (err) { toast(writeError(err)); }
      } },
        h('option', { value: 'nao-sei', selected: plan.atcBelowMedian === null }, 'Não sei'),
        h('option', { value: 'sim', selected: plan.atcBelowMedian === true }, 'Sim, abaixo da mediana'),
        h('option', { value: 'nao', selected: plan.atcBelowMedian === false }, 'Não, acima da mediana'));
      parts.push(sec('A taxa de adicionar ao carrinho deste conjunto está abaixo da mediana da conta?', h('div', { class: 'field' }, sel, h('span', { class: 'hint' }, 'A regra do dono só corta rápido com o carrinho abaixo da mediana. "Não sei" corta e pede a confirmação.'))));
    }
  }

  if (env.ok) {
    parts.push(sec('Envelope do produto (E2)', statGrid([
      { label: 'Preço', value: usd(env.priceCents) }, { label: 'Custo posto', value: usd(env.landedCents) }, { label: 'Margem por pedido', value: usd(env.cmCents), compare: R.fmtPct(env.cmPctBps / 100, 1) + ' do preço' },
      { label: 'CPA de equilíbrio', value: env.beCpaCents ? usd(env.beCpaCents) : '—', compare: env.beRoasX100 ? 'ROAS de equilíbrio ' + R.fmtDec(env.beRoasX100 / 100, 2) : '' },
      { label: 'CPA alvo', value: env.targetCpaCents ? usd(env.targetCpaCents) : '—', compare: R.fmtBpsX(P.env.targetCpaRatioBps) + ' do equilíbrio' },
      { label: 'Teto por conceito', value: env.maxTestBudgetCents ? usd(env.maxTestBudgetCents) : '—', compare: env.dailyPerConceptCents ? usd0(env.dailyPerConceptCents) + ' por dia em ' + P.env.testWindowDays + ' dias' : '' },
    ]), env.flags.length ? bullets(env.flags.map((x) => x.text), 'tight') : null));
  }

  if (t.phase === 'test') {
    parts.push(sec('Cartão de desenho do experimento (os 8 campos fixados antes do gasto)', designChecklist(t)));
    const pf = t.t.preflight;
    if (pf) parts.push(sec('Preflight da conta', h('p', null, chip(pf.verdict === 'firm' ? 'Firme' : pf.verdict === 'provisional' ? 'Provisório' : 'Precisa de dados', pf.verdict === 'firm' ? 's-ok' : pf.verdict === 'provisional' ? 's-warn' : 's-stop'), ' ', pf.why || '')));
  }
  if (t.t.campaign) parts.push(sec('Estrutura (tudo nasce PAUSADO)', h('dl', { class: 'kv' },
    h('div', null, h('dt', null, 'Campanha'), h('dd', { class: 'mono' }, t.t.campaign)),
    h('div', null, h('dt', null, 'Conjunto'), h('dd', { class: 'mono' }, t.t.adSet || '—')),
    h('div', null, h('dt', null, 'Anúncios'), h('dd', null, h('div', { class: 'tags' }, (t.t.ads || []).map((a) => h('span', { class: 'tag mono' }, a))))))));

  if (t.status === 'running' && (S.conn.owner || t.demo)) {
    parts.push(h('div', { class: 'decide' },
      h('p', { class: 'help' }, 'O painel não pausa nada. Pause no Gerenciador de Anúncios e depois marque aqui, para o registro e para o teste sair da lista de ativos.'),
      h('div', { class: 'head-actions' },
        h('button', { type: 'button', class: 'btn btn-danger', onclick: () => endTest(t) }, icon('check'), 'Marquei como pausado no Gerenciador'),
        h('button', { type: 'button', class: 'btn', onclick: () => exportTest(t) }, icon('download'), 'Exportar os dias (CSV)'))));
  } else if (t.status !== 'running') {
    parts.push(h('div', { class: 'decide' }, h('p', { class: 'saved' }, h('b', null, 'Teste encerrado'), t.endedNote && t.endedNote.at ? ' em ' + fmtWhenFull(isoToMs(t.endedNote.at)) : '', t.t.endReason ? '. Motivo: ' + t.t.endReason : '')));
  }

  return h('aside', { class: 'panel detail', id: 'te-detail' },
    h('div', { class: 'detail-hero' }, h('div', { class: 'chips' }, chip(t.phase === 'scale' ? 'Escala' : 'Teste', 's-info'), t.demo ? demoChip() : null, chip(t.id, 'mono-chip')), h('div', { class: 'row-title' }, t.t.concept || t.id), h('div', { class: 'dim', style: 'margin-top:4px;font-size:13px' }, (t.t.productName || '') + (t.t.adSet ? ' · conjunto ' + t.t.adSet : ''))),
    h('div', { class: 'detail-body' }, parts));
}

async function endTest(t) {
  const go = await confirmDialog({ title: 'Marcar "' + (t.t.concept || t.id) + '" como pausado?', body: ['Faça isso depois de pausar de verdade no Gerenciador de Anúncios. O teste sai da lista de ativos e o registro fica.'], confirmLabel: 'Já pausei', danger: false });
  if (!go) return;
  const rec = { status: 'ended', at: new Date().toISOString(), endReason: t.verdict.state };
  if (t.demo) { S.mem.demoTests.set(t.id, rec); toast('Exemplo: nada foi gravado.'); scheduleRender(); return; }
  try {
    await dbUpdate('tests/' + t.id, { status: 'ended', endedAt: rec.at, endReason: rec.endReason });
    logActivity('Você marcou ' + (t.t.concept || t.id) + ' como pausado (' + (VERDICT_LABEL[rec.endReason] || [rec.endReason])[0] + ').', 'test', t.id);
    toast('Registrado.');
  } catch (e) { toast(writeError(e)); }
}
async function exportTest(t) {
  const rows = [['Dia', 'Gasto (US$)', 'Compras Shopify', 'Compras Meta']];
  for (const r of t.rows) rows.push([r.date, (r.spendCents / 100).toFixed(2).replace('.', ','), r.purchases, Number.isInteger(r.metaPurchases) ? r.metaPurchases : '']);
  await saveCsv('homefy-teste-' + t.id + '.csv', rows);
}

function renderTestPlans(cards) {
  const tests = testsAll();
  const q4 = q4Now();
  const running = tests.filter((t) => t.status === 'running');
  const sel = tests.find((t) => t.id === S.ui.sel.test) || tests[0] || null;
  if (sel) S.ui.sel.test = sel.id;
  const strip = h('div', { class: 'notice' + (q4.freeze ? ' warn' : '') },
    h('strong', null, 'Hoje na loja (' + R.fmtDay(q4.today) + '): '), (q4.labels.length ? q4.labels.join(' · ') : 'fora do calendário Q4') + '. ',
    q4.freeze ? 'Congelamento: só pausas e orçamento dentro da política, e nenhum teste estrutural novo.' : q4.daysToFreeze !== null && q4.daysToFreeze > 0 ? 'O congelamento começa em ' + q4.daysToFreeze + ' dias (' + R.fmtDay(P.season.freeze.from) + ' a ' + R.fmtDay(P.season.freeze.to) + '); o CPM sobe cerca de ' + Math.round((13000 - 10000) / 100) + '% no pico.' : '');
  const list = h('section', { class: 'panel', 'aria-labelledby': 'te-list' },
    h('div', { class: 'panel-head' }, h('div', null, h('h3', { id: 'te-list' }, 'Planos de teste'), h('p', null, 'Um conjunto de anúncios por conceito, com os 3 ganchos como anúncios. A regra decide; você aplica no Gerenciador.')), h('span', { class: 'counter' }, running.length + ' em curso')),
    h('div', { class: 'filters' }, h('span', { class: 'dim', style: 'font-size:13px;margin-right:6px' }, 'Regras:'), presetSeg()),
    tests.length ? h('div', { class: 'list' }, tests.map((t) => testRow(t, sel && sel.id === t.id)))
      : emptyState('Nenhum plano de teste ainda', 'O A7 propõe o plano (Porta 5) e, aprovado, ele aparece aqui para você lançar os números do dia. Ligue os Exemplos para ver como funciona.'));
  return h('div', null, strip, h('div', { class: 'md' }, list, sel ? testDetail(sel) : h('aside', { class: 'panel detail' }, emptyState('Nenhum plano selecionado', 'Escolha um plano na lista.'))));
}

// ---------- Aba Calculadoras ----------
function widget(key, build) {
  if (!S.widgets[key]) S.widgets[key] = build();
  return S.widgets[key];
}
function numIn(id, label, value, hint, mode) {
  return h('div', { class: 'field' }, h('label', { for: id }, label), h('input', { id, type: 'text', inputmode: mode || 'decimal', value, autocomplete: 'off' }), h('span', { class: 'hint' }, hint || ''), h('span', { class: 'err' }));
}
function calcShell(title, desc, form, out) {
  return h('section', { class: 'panel' }, panelHead(title, desc), h('div', { class: 'panel-pad stack' }, form, h('div', { class: 'calc-out', role: 'status', 'aria-live': 'polite' }, out)));
}
function calcEnvelope() {
  const form = h('div', { class: 'form-grid' },
    numIn('ce-price', 'Preço de venda (US$)', '29,90'), numIn('ce-unit', 'Custo do produto (US$)', '6,10'), numIn('ce-ship', 'Frete do fornecedor (US$)', '3,30'), numIn('ce-duty', 'Impostos e taxas de importação (US$)', '0'), numIn('ce-pack', 'Embalagem (US$)', '0'),
    numIn('ce-fee', 'Taxa de pagamento (%)', '2,9'), numIn('ce-fixed', 'Taxa fixa por pedido (US$)', '0,30'), numIn('ce-ret', 'Reserva de devoluções (%)', '3'), numIn('ce-sub', 'Subsídio de frete (US$)', '0'), numIn('ce-cpa', 'CPA que você vê hoje (US$, opcional)', '14,00', 'Para conferir o pico de fim de ano.'));
  const out = h('div');
  const q = (id) => form.querySelector('#' + id);
  const calc = () => {
    const g = (id) => (q('ce-' + id) ? q('ce-' + id).value : '');
    const cents = (id) => R.toCents(g(id));
    const num = (id) => R.toNumber(g(id));
    const unit = cents('unit'), ship = cents('ship'), duty = cents('duty'), pack = cents('pack');
    const landed = [unit, ship, duty, pack].every((x) => x !== null) ? unit + ship + duty + pack : null;
    const feePct = num('fee'), retPct = num('ret');
    // Campo opcional vazio vale zero; digitado e quebrado vira null, e o envelope diz que falta (nunca zero em silêncio).
    const opt = (id) => (g(id).trim() === '' ? 0 : cents(id));
    const inp = { priceCents: cents('price'), landedCents: landed, feeBps: feePct === null ? null : Math.round(feePct * 100), feeFixedCents: opt('fixed'), returnsBps: retPct === null ? null : Math.round(retPct * 100), shipSubsidyCents: opt('sub') };
    const e = R.envelope(inp, P);
    const kids = [];
    kids.push(h('div', { class: 'notice warn' }, 'As taxas reais do Shopify Payments e das devoluções ainda são ', h('code', null, 'TODO(owner)'), ' em ', h('code', null, 'unit-economics.md'), '. Os números preenchidos são o exemplo da skill; troque pelos seus.'));
    if (!e.ok) { kids.push(h('p', { class: 'help err' }, e.message)); swap(out, kids); return; }
    kids.push(statGrid([
      { label: 'Custo posto (landed)', value: usd(e.landedCents) }, { label: 'Taxas de pagamento', value: usd(e.feesCents) }, { label: 'Reserva de devoluções', value: usd(e.returnsCents) },
      { label: 'Margem por pedido', value: usd(e.cmCents), compare: R.fmtPct(e.cmPctBps / 100, 1) + ' do preço' },
      { label: 'CPA de equilíbrio', value: e.beCpaCents ? usd(e.beCpaCents) : '—' }, { label: 'ROAS de equilíbrio', value: e.beRoasX100 ? R.fmtDec(e.beRoasX100 / 100, 2) : '—' },
      { label: 'CPA alvo', value: e.targetCpaCents ? usd(e.targetCpaCents) : '—', compare: R.fmtBpsX(P.env.targetCpaRatioBps) + ' do equilíbrio' },
      { label: 'Teto por conceito', value: e.maxTestBudgetCents ? usd(e.maxTestBudgetCents) : '—', compare: 'o menor entre ' + usd0(P.env.maxTestBudgetCapCents) + ' e ' + R.fmtBpsX(P.env.testBudgetBeMultipleBps) + ' o equilíbrio' },
      { label: 'Orçamento diário', value: e.dailyPerConceptCents ? usd0(e.dailyPerConceptCents) : '—', compare: 'em dólares inteiros, para baixo' },
      { label: 'Piso de preço (' + R.fmtBpsX(Math.round(P.env.priceFloorMultiple * 10000)) + ')', value: usd(e.priceFloorCents), compare: 'final de preço .' + String(P.env.priceEndingCents).padStart(2, '0') },
    ]));
    if (e.flags.length) kids.push(bullets(e.flags.map((x) => x.text), 'tight'));
    const cpa = cents('cpa');
    const peakBps = R.peakMultiplierBps(P.season);
    if (cpa && e.beCpaCents && peakBps > 10000) {
      const pk = R.peakCheck(cpa, e.beCpaCents, peakBps);
      kids.push(h('p', null, h('b', null, 'No pico (CPM +' + Math.round((peakBps - 10000) / 100) + '%): '), 'um CPA de ' + usd(cpa) + ' viraria cerca de ' + usd(pk.expectedCents) + ', ' + (pk.fits ? 'ainda dentro do equilíbrio (' + usd(e.beCpaCents) + '), mas sem folga para escalar no congelamento.' : 'acima do equilíbrio (' + usd(e.beCpaCents) + '): não escale sem melhorar a conversão.')));
    }
    swap(out, kids);
  };
  form.addEventListener('input', calc);
  const el = calcShell('Envelope de orçamento (E2)', 'Do preço e do custo ao CPA de equilíbrio, ao alvo e ao teto do teste. Mesma conta das skills landed-cost e budget-envelope.', form, out);
  calc();
  return el;
}
function calcSample() {
  const form = h('div', { class: 'form-grid' },
    numIn('cs-p1', 'Taxa de compra de hoje (%)', '2', 'Compras por clique ou por sessão.'), numIn('cs-p2', 'Taxa que você quer detectar (%)', '3'), numIn('cs-cpc', 'Custo por clique (US$)', '0,80'), numIn('cs-bud', 'Teto do teste por conceito (US$)', '55,29'));
  const out = h('div');
  const q = (id) => form.querySelector('#' + id);
  const calc = () => {
    const p1 = R.toNumber(q('cs-p1').value), p2 = R.toNumber(q('cs-p2').value);
    const r = R.sampleSize(p1 === null ? NaN : p1 / 100, p2 === null ? NaN : p2 / 100, R.toCents(q('cs-cpc').value), R.toCents(q('cs-bud').value));
    if (!r.ok) { swap(out, h('p', { class: 'help err' }, r.message)); return; }
    const lab = { decision_grade: ['Decision grade', 's-ok'], directional: ['Direcional', 's-warn'], needs_input: ['Falta o custo por clique ou o teto', 's-wait'] }[r.verdict];
    swap(out,
      statGrid([{ label: 'Amostra por braço', value: R.fmtInt(r.nPerArm), compare: '15,7 × p(1−p) ÷ d²' }, { label: 'Custo por braço', value: r.costPerArmCents ? usd(r.costPerArmCents) : '—', compare: 'amostra × custo por clique' }]),
      h('p', null, chip(lab[0], lab[1]), ' ', r.verdict === 'directional' ? 'Este orçamento não consegue provar a diferença. Leia o teste como direcional, use métricas de proxy (gancho, CTR, carrinho) marcadas como proxy, ou aceite só as regras econômicas do dono sem chamar de significativo.' : r.verdict === 'decision_grade' ? 'O teto do teste cobre a amostra.' : ''));
  };
  form.addEventListener('input', calc);
  const el = calcShell('Quanto este orçamento consegue provar', 'A amostra necessária para distinguir duas taxas de compra (5% de erro, 80% de poder) e se o teto do teste a paga.', form, out);
  calc();
  return el;
}
function calcSplit() {
  const form = h('div', { class: 'form-grid' },
    numIn('cp-a', 'Compras do braço A', '8', null, 'numeric'), numIn('cp-b', 'Compras do braço B', '2', null, 'numeric'),
    h('div', { class: 'field' }, h('label', { for: 'cp-eq' }, 'Gasto parecido nos dois braços?'), h('select', { id: 'cp-eq' }, h('option', { value: 'sim' }, 'Sim'), h('option', { value: 'nao' }, 'Não, bem diferente'))));
  const out = h('div');
  const q = (id) => form.querySelector('#' + id);
  const calc = () => {
    const a = R.toInt(q('cp-a').value), b = R.toInt(q('cp-b').value);
    const r = R.readSplit(a === null ? -1 : a, b === null ? -1 : b, q('cp-eq').value === 'sim');
    const cls = { clear: 's-ok', inconclusive: 's-warn', directional: 's-wait', invalid: 's-stop' }[r.state];
    const lead = a !== null && b !== null ? R.smallestClearLead(a + b) : null;
    swap(out, h('p', null, chip({ clear: 'Vantagem clara', inconclusive: 'Inconclusivo', directional: 'Direcional', invalid: 'Entrada inválida' }[r.state], cls), ' ', r.text), lead ? h('p', { class: 'dim', style: 'font-size:13px' }, 'Com ' + (a + b) + ' compras no total, a menor vantagem clara é ' + lead.winner + ' a ' + lead.loser + '.') : null);
  };
  form.addEventListener('input', calc);
  form.addEventListener('change', calc);
  const el = calcShell('Um braço está mesmo à frente?', 'Com gasto parecido, cada compra é um cara ou coroa entre os braços. A tabela da skill ads-experiment-design vale de 5 a 20 compras no total.', form, out);
  calc();
  return el;
}

// ---------- Aba Regras ----------
const dKillFast = (r) => 'gasto ≥ ' + R.fmtBpsX(r.killFast.spendBps) + ' o equilíbrio e zero compras' + (r.killFast.atcRequired ? ', com o carrinho abaixo da mediana da conta' : '');
const dKill = (r) => (r.kill.consecutiveDays !== null ? '≥ ' + r.kill.minPurchases + ' compras e CPA > ' + R.fmtBpsX(r.kill.cpaBps) + ' o equilíbrio ao fim de cada um dos últimos ' + r.kill.consecutiveDays + ' dias' : 'CPA > ' + R.fmtBpsX(r.kill.cpaBps) + ' o equilíbrio depois de gastar ≥ ' + R.fmtBpsX(r.kill.afterSpendBps));
const dSuccess = (r) => '≥ ' + r.success.minPurchases + ' compras em ≥ ' + r.success.minDays + ' dias com CPA ≤ ' + [r.success.useTarget ? 'o alvo (' + R.fmtBpsX(P.env.targetCpaRatioBps) + ' o equilíbrio)' : null, r.success.cpaMaxBps !== null ? R.fmtBpsX(r.success.cpaMaxBps) + ' o equilíbrio' : null].filter(Boolean).join(' e ');

function renderTestRules() {
  const pr = P.test.presets;
  const d18 = DATA.decisions.find((d) => d.id === 'D-18');
  const dec = S.db.decisions.get('D-18');
  const rows = [
    ['Corte rápido', dKillFast(pr.owner), dKillFast(pr.handoff), dKillFast(pr.mixed)],
    ['Corte por CPA', dKill(pr.owner), dKill(pr.handoff), dKill(pr.mixed)],
    ['Sucesso e graduação', dSuccess(pr.owner), dSuccess(pr.handoff), dSuccess(pr.mixed)],
    ['Leitura mínima', 'gasto ≥ ' + R.fmtBpsX(P.test.minRead.spendBps) + ' o equilíbrio E ≥ ' + P.test.minRead.days + ' dias', 'não diz; vale a do dono', 'igual à do dono'],
    ['Teto do teste', 'o menor entre ' + usd0(P.env.maxTestBudgetCapCents) + ' e ' + R.fmtBpsX(P.env.testBudgetBeMultipleBps) + ' o equilíbrio (o plano só aperta)', '3× o equilíbrio por ângulo', 'igual à do dono'],
    ['Janela', P.test.windowDays + ' dias', 'não diz', 'igual à do dono'],
    ['Divergência Shopify × Meta', 'até ' + P.test.divergenceMaxPct + '%; acima, sem escala', '"relevante" impede escala', 'igual à do dono'],
    ['Passo de escala', 'até ' + P.test.scaleStepPctMax + '% a cada ' + P.test.scaleStepMinHours + ' h', 'até 20%, 1 mudança por conjunto por dia, 48 h', 'igual'],
    ['Dados velhos', 'sem regra; o painel propõe ' + P.test.staleHours + ' h (D-19)', 'sem métrica por tempo configurado impede escala', 'igual ao painel'],
  ];
  const cmp = h('section', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('div', null, h('h3', null, 'Três conjuntos de regras lado a lado'), h('p', null, 'O que está no ', h('code', null, 'limits.yaml'), ' e nas skills, o que o handoff §8.3 propõe, e o meio-termo "parar cedo, escalar tarde" (D-18).')),
      dec ? chip('D-18: ' + (CARD_STATE[R.cardState({ version: 1, expiresAtMs: null }, decisionView(dec), nowMs())] || ['—'])[0], 's-info') : chip('D-18: sem resposta', 's-pending')),
    h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, ['Regra', 'Do dono (limits.yaml)', 'Handoff §8.3', 'Misto (proposta)'].map((x) => h('th', null, x)))),
      h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i === 0 ? 'nw' : '' }, c))))))),
    h('div', { class: 'panel-pad' }, h('div', { class: 'head-actions' }, h('span', { class: 'dim', style: 'font-size:13px' }, 'Usar na leitura dos planos:'), presetSeg(), h('span', { class: 'dim', style: 'font-size:13px' }, 'Muda só a leitura do painel. A regra oficial continua a do arquivo até você responder a D-18.')),
      h('div', { style: 'margin-top:10px' }, h('button', { type: 'button', class: 'btn btn-sm', onclick: () => openView('aprovacoes', { card: 'D-18', f: { status: 'all', kind: 'all', q: '' } }) }, 'Abrir a decisão D-18'))));

  const notes = h('section', { class: 'panel' },
    panelHead('Como o painel lê as regras', 'Onde a fonte era ambígua, o painel escolheu o jeito mais seguro e diz qual.'),
    h('div', { class: 'panel-pad' }, bullets([
      'O CPA do corte é o acumulado ao fim de cada dia, não o do dia: com ' + pr.owner.kill.minPurchases + ' compras a leitura do dia é ruído. "' + pr.owner.kill.consecutiveDays + ' dias seguidos" são dias de calendário: um dia sem lançamento quebra a sequência (e o aviso de dia faltando aparece).',
      'No teste, o teto de ' + R.fmtBpsX(P.env.testBudgetBeMultipleBps) + ' o equilíbrio chega antes do corte por CPA: ' + pr.owner.kill.minPurchases + ' compras a mais de ' + R.fmtBpsX(pr.owner.kill.cpaBps) + ' custam mais de ' + R.fmtBpsX(pr.owner.kill.minPurchases * pr.owner.kill.cpaBps) + ' o equilíbrio. O corte por CPA protege o que já está em escala. O teto vem da regra, mesmo que o plano não o traga; o plano só pode apertá-lo. Se o gasto continuar depois da parada, o painel mostra quanto foi gasto a mais.',
      'A leitura mínima exige as duas coisas, gasto de ' + R.fmtBpsX(P.test.minRead.spendBps) + ' o equilíbrio E ' + P.test.minRead.days + ' dias ("o que vier por último"). Só os cortes passam por cima dela: o rápido e, no conjunto do handoff, o corte por CPA depois de gastar ' + R.fmtBpsX(pr.handoff.kill.afterSpendBps) + ' o equilíbrio. Vale também para subir o orçamento de um conjunto em escala.',
      'Os dias contam do primeiro ao último lançamento, em dias de calendário. Dia sem lançamento vira aviso: o gasto real pode ser maior.',
      'Na escala valem os últimos ' + P.test.windowDays + ' dias de calendário (a janela do teste), não a vida inteira do conjunto: 20 dias bons não escondem 5 dias sem compra. Parar (corte rápido e corte por CPA) vale sempre. O passo de ' + P.test.scaleStepPctMax + '% só sai com a janela inteira boa, sem dia faltando e sem passar do teto diário da conta (' + usd0(P.env.accountDailyCapCents) + ', somando os outros conjuntos no ar).',
      'O que o painel não sabe, ele trava: sem o dia de hoje da loja, com leitura de um dia que ainda não chegou, com linha fora do formato (ela é contada e avisada, nunca descartada em silêncio) ou dentro do congelamento do calendário, não há graduação nem escala. As regras de parada seguem valendo.',
      'A divergência usa só as compras da Shopify vindas da Meta (UTM) como base. O total de pedidos da loja nunca entra. Quem decide é a conta exata (25,2% passa de ' + P.test.divergenceMaxPct + '%). Com menos de ' + P.test.divergenceFewOrders + ' compras o percentual sozinho prova pouco.',
      'Sem o número de compras da Meta, a divergência é desconhecida e não há graduação (preflight: provisório).',
      'Nenhum veredito pausa nada. Pausar reduz risco e a política o libera; aumentar orçamento segue outra política. Aqui, quem pausa é você.',
    ])));

  const design = h('section', { class: 'panel' },
    panelHead('Um teste bem desenhado', 'Os 8 campos que a skill ads-experiment-design pede antes de qualquer gasto.'),
    h('div', { class: 'panel-pad' }, h('ol', { class: 'bullets' }, R.DESIGN_FIELDS.map(([k, label]) => h('li', null, label))),
      h('p', { class: 'dim', style: 'margin-top:10px;font-size:13px' }, 'Uma mudança por vez: teste de conceito muda o conceito; de gancho, só o gancho. Duas mudanças ao mesmo tempo não se separam. Resultado de teste pequeno é direcional: nunca chame de "estatisticamente significativo" o que veio das regras do dono.')));
  return h('div', { class: 'stack' }, cmp, h('div', { class: 'grid-2' }, notes, design));
}

function renderTests(root, cards) {
  const tab = S.ui.f.testTab;
  const tabs = [['planos', 'Planos de teste'], ['calculadoras', 'Calculadoras'], ['regras', 'Regras']];
  const body = tab === 'calculadoras'
    ? h('div', { class: 'stack' }, h('div', { class: 'grid-2' }, widget('calc-env', calcEnvelope), h('div', { class: 'stack' }, widget('calc-sample', calcSample), widget('calc-split', calcSplit))))
    : tab === 'regras' ? renderTestRules() : renderTestPlans(cards);
  add(root, [
    pageHead('Experimentos de anúncio', 'Testes', 'Um teste responde a uma pergunta de dinheiro: este conceito deve virar anúncio de escala? A pergunta e a regra são fixadas antes do gasto, a regra decide e você aplica.', [
      h('button', { type: 'button', class: 'btn', onclick: () => openView('performance') }, icon('chart'), 'Performance'),
    ]),
    h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Seções dos testes' }, tabs.map(([k, label]) => h('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(tab === k), onclick: () => { S.ui.f.testTab = k; scheduleRender(); } }, label))),
    body,
  ]);
}
