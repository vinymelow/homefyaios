/* ============================================================================================================
 * Performance: o dinheiro da semana (margem primeiro), a fadiga de cada anúncio, o funil e a medição.
 * Sem a leitura da Shopify ou da Meta ligada, os números vêm do que você ou o agente lançam, sempre com dia e fonte.
 * ========================================================================================================== */
function weekBars(readings) {
  const vals = readings.map((r) => perfMath(r).after);
  const W = 600, H = 210, top = 28, bottom = 60, left = 10, right = 10;
  const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const span = Math.max(1, hi - lo);
  const y = (v) => top + ((hi - v) * (H - top - bottom)) / span;
  const bw = Math.min(64, (W - left - right) / readings.length - 18);
  const svg = barSvg(W, H, 'Contribuição depois dos anúncios por semana: ' + readings.map((r, i) => r.label + ' ' + usd(vals[i])).join('; ') + '.');
  svg.append(s('line', { class: 'tick strong', x1: left, x2: W - right, y1: y(0), y2: y(0) }));
  readings.forEach((r, i) => {
    const cx = left + ((i + 0.5) * (W - left - right)) / readings.length;
    const v = vals[i];
    const y0 = y(0), y1 = y(v);
    svg.append(s('rect', { class: 'fill ' + (v >= 0 ? 'go' : 'stop'), x: cx - bw / 2, y: Math.min(y0, y1), width: bw, height: Math.max(2, Math.abs(y1 - y0)), rx: 4 }));
    svg.append(s('text', { x: cx, y: v >= 0 ? y1 - 6 : y1 + 15, 'text-anchor': 'middle', class: 't-strong' }, usd0(v)));
    svg.append(s('text', { x: cx, y: H - 10, 'text-anchor': 'middle' }, r.label));
  });
  return svg;
}

function renderMoney() {
  const readings = perfAll();
  const owner = S.conn.owner;
  const rows = readings.map((r) => {
    const m = perfMath(r);
    const below = m.merX100 !== null && m.beMerX100 !== null && m.merX100 < m.beMerX100;
    return h('tr', null,
      h('td', { class: 'nw' }, r.label, r.demo ? [' ', demoChip()] : null, h('span', { class: 'sub' }, r.day ? 'semana de ' + R.fmtDay(r.day) : '')),
      h('td', { class: 'n' }, usd(r.revenueCents)), h('td', { class: 'n' }, R.fmtInt(r.orders)),
      h('td', { class: 'n' }, usd(m.before)), h('td', { class: 'n' }, usd(r.adSpendCents)),
      h('td', { class: 'n', style: m.after < 0 ? 'color:var(--red);font-weight:600' : 'font-weight:600' }, usd(m.after)),
      h('td', { class: 'n' }, m.merX100 === null ? '—' : R.fmtDec(m.merX100 / 100, 2), h('span', { class: 'sub' }, m.beMerX100 === null ? '' : 'equilíbrio ' + R.fmtDec(m.beMerX100 / 100, 2))),
      h('td', { class: 'nw' }, below ? chip('Abaixo do equilíbrio', 's-stop', 'warn') : m.after >= 0 ? chip('No azul', 's-ok', 'check') : chip('Negativa', 's-stop', 'warn')),
      h('td', null, r.source));
  });
  const table = readings.length
    ? h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, ['Período', 'Receita', 'Pedidos', 'Antes dos anúncios', 'Anúncios', 'Depois dos anúncios', 'MER', 'Leitura', 'Fonte'].map((x, i) => h('th', { class: i > 0 && i < 7 && i !== 7 ? 'n' : '' }, x)))), h('tbody', null, rows)))
    : emptyState('Nenhuma leitura ainda', 'O A8 lança aqui a retro de domingo, ou você lança os números da semana no formulário abaixo. Ligue os Exemplos para ver como fica.');
  const chart = readings.length >= 2 ? h('section', { class: 'panel' }, panelHead('Contribuição depois dos anúncios', 'Receita menos custo do produto, taxas, devoluções e anúncios. É o que sobra de verdade; o ROAS da Meta é só um sinal.'), h('div', { class: 'panel-pad', style: 'max-width:760px' }, weekBars(readings.slice(-8)))) : null;

  const pre = 'pf-';
  const form = h('form', { class: 'stack', 'aria-label': 'Nova leitura', onsubmit: async (e) => {
    e.preventDefault();
    const day = draft(pre + 'day');
    const vals = { rev: R.toCents(draft(pre + 'rev')), cogs: R.toCents(draft(pre + 'cogs')), fees: R.toCents(draft(pre + 'fees')), ret: R.toCents(draft(pre + 'ret')), ads: R.toCents(draft(pre + 'ads')) };
    const orders = R.toInt(draft(pre + 'orders'));
    let ok = true;
    if (!R.isDay(day)) { setErr(pre + 'day', 'Escolha o primeiro dia da semana.'); ok = false; } else setErr(pre + 'day', '');
    for (const [k, v] of Object.entries(vals)) { if (v === null) { setErr(pre + k, 'Digite em dólares, por exemplo 1.136,20.'); ok = false; } else setErr(pre + k, ''); }
    if (orders === null) { setErr(pre + 'orders', 'Digite um número inteiro.'); ok = false; } else setErr(pre + 'orders', '');
    if (!ok) return;
    if (!canWrite()) { toast('Só o dono grava.'); return; }
    try {
      await dbSet('perf/' + day, { weekStart: day, label: 'Semana de ' + R.fmtDay(day).slice(0, 5), revenueCents: vals.rev, orders, cogsCents: vals.cogs, feesCents: vals.fees, returnsCents: vals.ret, adSpendCents: vals.ads, source: 'lançado pelo dono', at: new Date().toISOString() });
      logActivity('Você lançou a semana de ' + R.fmtDay(day) + ': receita ' + usd(vals.rev) + ', anúncios ' + usd(vals.ads) + '.', 'owner', 'perf');
      for (const k of ['day', 'rev', 'orders', 'cogs', 'fees', 'ret', 'ads']) delete S.ui.drafts[pre + k];
      toast('Leitura gravada.');
    } catch (err) { toast(writeError(err)); }
  } },
    h('div', { class: 'form-grid' },
      field(pre + 'day', 'Primeiro dia da semana (Denver)', { type: 'date' }), field(pre + 'rev', 'Receita (US$)', { inputmode: 'decimal' }, 'Vendas da Shopify, sem frete cobrado a mais.'), field(pre + 'orders', 'Pedidos', { inputmode: 'numeric' }),
      field(pre + 'cogs', 'Custo dos produtos vendidos (US$)', { inputmode: 'decimal' }, 'Custo posto de cada unidade vendida.'), field(pre + 'fees', 'Taxas de pagamento (US$)', { inputmode: 'decimal' }), field(pre + 'ret', 'Devoluções e reembolsos (US$)', { inputmode: 'decimal' }), field(pre + 'ads', 'Gasto em anúncios (US$)', { inputmode: 'decimal' }, 'Do Gerenciador de Anúncios.')),
    h('div', { class: 'head-actions' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Lançar a semana'), h('span', { class: 'help' }, 'A mesma semana lançada de novo substitui a anterior.')));

  return h('div', { class: 'stack' },
    h('div', { class: 'notice' }, h('strong', null, 'Margem primeiro. '), 'O MER é a receita total dividida pelo gasto em anúncios; o MER de equilíbrio é 1 dividido pela margem da loja antes dos anúncios. Abaixo dele, cada dólar de anúncio perde dinheiro, mesmo com ROAS "bom" na Meta. Sem a leitura da Shopify autorizada (D-16), estes números são lançados à mão.'),
    chart,
    h('section', { class: 'panel' }, panelHead('Leituras por período', 'Cada linha mostra a fonte e o dia. Dado velho não libera escala.'), table),
    owner ? h('section', { class: 'panel' }, panelHead('Lançar uma semana', 'Os números do relatório de domingo, em dólares. Fica no banco da página, com a fonte "lançado pelo dono".'), h('div', { class: 'panel-pad' }, form)) : null);
}

// ---------- Fadiga ----------
function calcFatigue() {
  const ex = DATA.demo.fatigueExample;
  const ids = {};
  const mk = (id, label, value, hint) => numIn('cf-' + id, label, value, hint);
  const form = h('div', { class: 'stack' },
    h('p', { class: 'dim' }, 'Preenchido com o exemplo da skill (', ex.label, '). Troque pelos números do anúncio. A linha de base é a do PRÓPRIO anúncio nos primeiros 7 dias depois do aprendizado, nunca a de outubro quando for dia de Black Friday.'),
    h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0' }, 'Linha de base do anúncio'),
    h('div', { class: 'form-grid' }, mk('bh', 'Hook rate (%)', ex.base.hook, '3 segundos ÷ impressões'), mk('bd', 'Hold rate (%)', ex.base.hold, 'ThruPlays ÷ 3 segundos'), mk('bc', 'CTR do link (%)', ex.base.ctr), mk('bm', 'CPM (US$)', ex.base.cpm), mk('ba', 'CPA (US$)', ex.base.cpa), mk('bt', 'CPA alvo (US$, opcional)', '12,90')),
    h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0' }, 'Janela dos últimos dias'),
    h('div', { class: 'form-grid' }, mk('wh', 'Hook rate (%)', ex.win.hook), mk('wd', 'Hold rate (%)', ex.win.hold), mk('wc', 'CTR do link (%)', ex.win.ctr), mk('wm', 'CPM (US$)', ex.win.cpm), mk('wa', 'CPA (US$)', ex.win.cpa), mk('wi', 'Impressões', ex.win.impressions, null), mk('wf', 'Frequência de 7 dias', ex.win.freq)),
    h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0' }, 'Contexto'),
    h('div', { class: 'form-grid' }, mk('xl', 'Dias no ar', ex.ctx.daysLive, 'Sem a idade do anúncio não dá para separar aprendizado (menos de ' + P.fatigue.minDaysLive + ' dias) de fadiga.'), mk('xp', 'Dias com o padrão', ex.ctx.daysOfPattern, P.fatigue.minDays + ' dias; ' + P.fatigue.crashConfirmDays + ' se a queda passar de ' + P.fatigue.crashPct + '%'),
      h('div', { class: 'field' }, h('label', { for: 'cf-xa' }, 'Público'), h('select', { id: 'cf-xa' }, h('option', { value: 'cold' }, 'Frio (prospecção)'), h('option', { value: 'warm' }, 'Quente (remarketing)'))),
      h('div', { class: 'field' }, h('label', { for: 'cf-xs' }, 'Semana de pico'), h('select', { id: 'cf-xs' }, h('option', { value: 'auto' }, 'Automático pelo calendário'), h('option', { value: 'sim' }, 'Sim (CPM +' + Math.round((R.peakMultiplierBps(P.season) - 10000) / 100) + '%)'), h('option', { value: 'nao' }, 'Não'))),
      h('div', { class: 'field' }, h('label', { for: 'cf-xi' }, 'Ainda em aprendizado?'), h('select', { id: 'cf-xi' }, h('option', { value: 'nao' }, 'Não'), h('option', { value: 'sim' }, 'Sim')))));
  const out = h('div');
  const q = (id) => form.querySelector('#' + id);
  const calc = () => {
    const pc = (id) => R.toNumber(q('cf-' + id).value);
    const mc = (id) => R.toCents(q('cf-' + id).value);
    const nulls = ['bh', 'bd', 'bc', 'wh', 'wd', 'wc'].filter((k) => pc(k) === null);
    if (nulls.length || mc('bm') === null || mc('wm') === null) { swap(out, h('p', { class: 'help err' }, 'Preencha hook, hold, CTR e CPM da base e da janela com números (por exemplo 31 ou 1,6).')); return; }
    const season = R.seasonAt(todayStore(), P.season);
    const peakBps = R.peakMultiplierBps(P.season);
    // "Automático" usa o multiplicador de HOJE no calendário; "Sim" usa o maior do calendário; "Não" é 1×.
    const mulBps = q('cf-xs').value === 'sim' ? peakBps : q('cf-xs').value === 'auto' ? season.cpmMultiplierBps : 10000;
    const peak = mulBps > 10000;
    const base = { hook: pc('bh'), hold: pc('bd'), ctr: pc('bc'), cpmCents: mc('bm'), cpaCents: mc('ba'), targetCpaCents: mc('bt') };
    const win = { hook: pc('wh'), hold: pc('wd'), ctr: pc('wc'), cpmCents: mc('wm'), cpaCents: mc('wa'), impressions: R.toInt(q('cf-wi').value), freq7d: pc('wf') };
    const ctx = { daysLive: pc('xl'), daysOfPattern: pc('xp'), audience: q('cf-xa').value, inLearning: q('cf-xi').value === 'sim', cpmMultiplierBps: mulBps, freeze: season.freeze };
    const r = R.classifyFatigue(base, win, ctx, P);
    const label = { HEALTHY: 'Saudável', HOOK_FATIGUE: 'Fadiga de gancho', CONCEPT_FATIGUE: 'Fadiga de conceito', CREATIVE_FATIGUE: 'Fadiga de criativo (CTR)', AUDIENCE_FATIGUE: 'Fadiga de público', AUCTION_PRESSURE: 'Pressão do leilão', WARM_SATURATION: 'Saturação do público quente', LEARNING: 'Aprendendo', NOT_ENOUGH_DATA: 'Dados insuficientes', UNCLASSIFIED: 'Sinais mistos' }[r.state];
    const d = r.evidence.deltas || {};
    const dl = (v) => (v === null || v === undefined ? '—' : (v > 0 ? '+' : '') + R.fmtDec(v * 100, 1) + '%');
    swap(out,
      h('div', { class: 'verdict ' + (r.severity === 'stop' ? 'stop' : r.severity === 'go' ? 'go' : r.severity === 'warn' ? 'warn' : '') },
        h('div', null, chip(label, r.severity === 'stop' ? 's-stop' : r.severity === 'go' ? 's-go' : r.severity === 'warn' ? 's-warn' : 's-wait'), ' ', r.route ? chip('Encaminha ao ' + r.route, 's-info') : null),
        h('h4', null, r.action), r.notes.map((n) => h('p', { class: 'meta' }, n))),
      d.hook !== undefined ? h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' }, h('thead', null, h('tr', null, ['Sinal', 'Base', 'Janela', 'Variação'].map((x, i) => h('th', { class: i ? 'n' : '' }, x)))),
        h('tbody', null,
          [['Hook rate', base.hook + '%', win.hook + '%', d.hook], ['Hold rate', base.hold + '%', win.hold + '%', d.hold], ['CTR do link', R.fmtDec(base.ctr, 2) + '%', R.fmtDec(win.ctr, 2) + '%', d.ctr], ['CPM' + (peak ? ' (base × ' + R.fmtDec(mulBps / 10000, 1) + ')' : ''), usd(base.cpmCents), usd(win.cpmCents), d.cpm], ['CPA', base.cpaCents ? usd(base.cpaCents) : '—', win.cpaCents ? usd(win.cpaCents) : '—', d.cpa]].map((row) => h('tr', null, h('td', null, row[0]), h('td', { class: 'n' }, row[1]), h('td', { class: 'n' }, row[2]), h('td', { class: 'n' }, dl(row[3]))))))) : null,
      h('p', { class: 'dim', style: 'font-size:13px' }, 'Limites (limits.yaml): queda de ' + P.fatigue.hookDropPct + '% no gancho, ' + P.fatigue.holdDropPct + '% no hold, ' + P.fatigue.ctrDropPct + '% no CTR; frequência de 7 dias acima de ' + R.fmtDec(P.fatigue.coldFreqMax, 1) + ' no frio e ' + R.fmtDec(P.fatigue.warmFreqMax, 0) + ' no quente; ao menos ' + R.fmtInt(P.fatigue.minImpressions) + ' impressões.'));
  };
  form.addEventListener('input', calc);
  form.addEventListener('change', calc);
  const el = calcShell('Diagnóstico de fadiga', 'O gancho cai primeiro, depois o CTR, depois o CPM sobe e só então o CPA piora. O painel classifica pela mesma tabela da skill fatigue-diagnosis e diz a quem pedir o conserto.', form, out);
  calc();
  return el;
}

// ---------- Funil ----------
function calcFunnel() {
  const ex = DATA.demo.funnelExample;
  const keys = [['impressions', 'Impressões'], ['linkClicks', 'Cliques no link'], ['lpv', 'Visualizações da página'], ['sessions', 'Sessões do produto'], ['atc', 'Adicionar ao carrinho'], ['checkouts', 'Checkouts iniciados'], ['purchases', 'Compras']];
  const col = (prefix, title, vals) => h('div', { class: 'stack' }, h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0' }, title), keys.map(([k, label]) => numIn('cn-' + prefix + '-' + k, label, vals[k], null, 'numeric')));
  const form = h('div', { class: 'stack' },
    h('p', { class: 'dim' }, ex.label + '. Troque pelos números do período e da própria base do produto (as últimas semanas comparáveis, sem Halloween nem BFCM).'),
    h('div', { class: 'grid-2' }, col('b', 'Base (período comparável)', ex.base), col('n', 'Agora', ex.now)),
    numIn('cn-money', 'Contribuição do produto no período (US$, opcional)', '', 'Comece pelo dinheiro: se estiver negativa (use o sinal −), o funil só explica por quê.', 'text'));
  const out = h('div');
  const q = (id) => form.querySelector('#' + id);
  const calc = () => {
    const read = (p) => Object.fromEntries(keys.map(([k]) => [k, R.toInt(q('cn-' + p + '-' + k).value)]));
    const base = read('b'), now = read('n');
    const moneyRaw = q('cn-money').value.trim();
    const money = moneyRaw === '' ? null : R.toCents(moneyRaw, { signed: true });
    if (moneyRaw !== '' && money === null) { swap(out, h('p', { class: 'help err' }, 'Digite a contribuição em dólares (com o sinal − se for negativa, por exemplo −250,00) ou deixe em branco.')); return; }
    if (Object.values(base).concat(Object.values(now)).some((x) => x === null)) { swap(out, h('p', { class: 'help err' }, 'Preencha todas as contagens com números inteiros.')); return; }
    const r = R.diagnoseFunnel(now, base, P, money);
    if (!r.ok) { swap(out, h('div', { class: 'verdict warn' }, h('h4', null, r.message))); return; }
    const verdict = r.allDown ? ['Todas as etapas caíram juntas', 'stop'] : r.broken ? ['Quebrou em: ' + r.broken.label, 'stop'] : ['Nenhuma etapa caiu ' + P.funnel.stageDropPct + '% ou mais', 'go'];
    swap(out,
      h('div', { class: 'verdict ' + verdict[1] }, h('h4', null, verdict[0]),
        r.cause ? h('p', null, h('b', null, 'Causa mais provável: '), r.cause.cause) : null, r.cause ? h('p', null, h('b', null, 'Conferir: '), r.cause.check) : null, r.cause ? h('p', null, h('b', null, 'Consertar: '), r.cause.fix, ' ', h('span', { class: 'chip s-info' }, 'Quem: ' + r.cause.owner)) : null,
        r.notes.map((n) => h('p', { class: 'meta' }, n))),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' }, h('thead', null, h('tr', null, ['Etapa', 'Base', 'Agora', 'Variação', ''].map((x, i) => h('th', { class: i > 0 && i < 4 ? 'n' : '' }, x)))),
        h('tbody', null, r.stages.map((st) => h('tr', null, h('td', null, st.label), h('td', { class: 'n' }, st.base === null ? '—' : R.fmtDec(st.base, 2) + '%'), h('td', { class: 'n' }, st.now === null ? '—' : R.fmtDec(st.now, 2) + '%'), h('td', { class: 'n', style: st.broken ? 'color:var(--red);font-weight:600' : null }, st.delta === null ? '—' : (st.delta > 0 ? '+' : '') + R.fmtDec(st.delta * 100, 1) + '%'), h('td', null, st.broken ? chip(st.brokenBy === 'abs' ? 'Abaixo de ' + P.funnel.lpvRateMinPct + '%' : 'Caiu', 's-stop') : null)))))),
      r.experiment ? h('div', { class: 'stat' }, h('span', null, 'Um experimento para a etapa (mudar uma coisa só)'), h('strong', { style: 'font-size:14px;font-weight:600' }, 'Corrigir a causa e medir: ' + r.experiment.metric), h('small', null, 'Para ver +' + r.experiment.liftPct + '% relativo com 5% de erro e 80% de poder: cerca de ' + R.fmtInt(r.experiment.nPerArm) + ' sessões ou cliques por braço, ' + r.experiment.durationDays + ' dias; manter se a taxa subir ' + r.experiment.liftPct + '%.')) : null);
  };
  form.addEventListener('input', calc);
  const el = calcShell('Diagnóstico de funil', 'Onde o caminho do anúncio à compra quebra contra a própria base do produto, e qual a causa mais provável. A mesma tabela da skill funnel-diagnosis.', form, out);
  calc();
  return el;
}

// ---------- Medição ----------
function calcMeasure() {
  const form = h('div', { class: 'form-grid' }, numIn('cm-s', 'Compras na Shopify vindas da Meta (por UTM)', '10', 'Nunca use o total de pedidos da loja.', 'numeric'), numIn('cm-m', 'Compras que a Meta atribuiu aos mesmos anúncios e dias', '13', null, 'numeric'));
  const out = h('div');
  const q = (id) => form.querySelector('#' + id);
  const calc = () => {
    const sh = R.toInt(q('cm-s').value), me = R.toInt(q('cm-m').value);
    if (sh === null || me === null) { swap(out, h('p', { class: 'help err' }, 'Digite as duas contagens como números inteiros.')); return; }
    const d = R.divergence(sh, me, P);
    let head, cls;
    if (d.undefinedBase && d.over) { head = 'A Meta conta ' + me + ' compras e a Shopify não achou nenhuma vinda dela: o rastreamento não é confiável.'; cls = 'stop'; }
    else if (d.undefinedBase) { head = 'Sem compras dos dois lados: a divergência não existe ainda.'; cls = 'warn'; }
    else { head = 'Divergência de ' + R.fmtPctShort(d.pct) + '% (Shopify ' + sh + ' contra Meta ' + me + '), ' + (d.over ? 'acima' : 'dentro') + ' do limite de ' + R.fmtPctShort(P.test.divergenceMaxPct) + '%.'; cls = d.over ? 'stop' : 'go'; }
    swap(out, h('div', { class: 'verdict ' + cls }, h('h4', null, head), d.fewOrders ? h('p', { class: 'meta' }, 'Com menos de ' + P.test.divergenceFewOrders + ' compras o percentual balança muito: olhe as contagens, a porcentagem sozinha prova pouco.') : null, cls === 'stop' ? h('p', null, h('b', null, 'Consequência: '), 'nenhum passo de escala e nenhuma graduação até corrigir o rastreamento. A correção é um rascunho para você aplicar.') : null));
  };
  form.addEventListener('input', calc);
  const controls = [
    'O evento Purchase chega à Meta e está fresco (Events Manager, última vez recebido).',
    'Valor e moeda do evento estão certos (USD).',
    'Navegador e servidor não contam a mesma compra duas vezes (deduplicação por id de evento).',
    'A janela de atribuição está registrada e é a mesma nos conjuntos que você compara.',
    'Os anúncios têm UTM; sem UTM não dá para montar o par Shopify × Meta.',
    'O evento de otimização é Purchase, não um passo anterior do funil.',
    'Reembolsos: diga se os valores da Meta são brutos ou líquidos e compare igual com igual.',
    'Consentimento: mandar mais dado pessoal não é a correção.',
  ];
  const el = calcShell('A Meta pode ser usada para decidir dinheiro?', 'Compare as compras da Shopify que vieram da Meta com as que a Meta diz ter trazido, no mesmo período e nos mesmos anúncios. Acima do limite, sem escala.', form, out);
  el.append(h('div', { class: 'panel-pad', style: 'border-top:1px solid var(--line)' }, h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0 0 8px' }, 'O que conferir além do número (skill ads-measurement-integrity)'), bullets(controls, 'tight')));
  calc();
  return el;
}

function renderPerformance(root, cards) {
  const tab = S.ui.f.perfTab;
  const tabs = [['dinheiro', 'Dinheiro'], ['fadiga', 'Fadiga'], ['funil', 'Funil'], ['medicao', 'Medição']];
  const body = tab === 'dinheiro' ? renderMoney() : tab === 'fadiga' ? widget('calc-fadiga', calcFatigue) : tab === 'funil' ? widget('calc-funil', calcFunnel) : widget('calc-medicao', calcMeasure);
  add(root, [
    pageHead('Operação ao vivo', 'Performance', 'O que acontece com o dinheiro depois do lançamento, e por quê. A margem vem primeiro; fadiga, funil e medição explicam o resto. Cada número mostra o dia e a fonte.', [
      h('button', { type: 'button', class: 'btn', onclick: () => openView('testes') }, icon('flask'), 'Testes'),
    ]),
    h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Seções da performance' }, tabs.map(([k, label]) => h('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(tab === k), onclick: () => { S.ui.f.perfTab = k; scheduleRender(); } }, label))),
    body,
  ]);
}
