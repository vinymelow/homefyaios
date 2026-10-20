/* ============================================================================================================
 * Visão geral: o cockpit. Resume o que espera você, o que está em produção, os testes e o dinheiro em jogo.
 * ========================================================================================================== */
function phaseCounts(prods, cards) {
  return DATA.pipeline.phases.map((ph) => {
    const here = prods.filter((p) => p.stage === ph.n && !['rejected', 'archived'].includes(p.state));
    const advanced = prods.filter((p) => p.stage > ph.n).length;
    return { phase: ph, here, advanced, waiting: here.filter((p) => productState(p, cards).id === 'waiting').length };
  });
}

function cardRow(c, opts) {
  const [stateLabel, stateCls, stateIcon] = CARD_STATE[c.state];
  const cd = c.expiresAtMs !== null ? R.countdown(c.expiresAtMs, nowMs(), P) : null;
  const dep = deptOf(c);
  const sub = c.kind === 'project' ? (opts && opts.hideArea ? '' : c.area + ' · ') + c.simple : (c.summary || c.simple || '');
  return h('button', { type: 'button', class: 'row', 'aria-current': opts && opts.selected ? 'true' : null, onclick: opts.onclick },
    h('div', { class: 'row-main' },
      h('div', { class: 'thumb', 'aria-hidden': 'true' }, c.kind === 'project' ? c.id.replace('D-', 'D') : 'P' + c.gate),
      h('div', { class: 'row-copy' },
        h('div', { class: 'row-title' }, c.title, chip(stateLabel, stateCls, stateIcon), c.replies && c.replies.length ? chip('Resposta do agente', 's-info', 'edit') : null, opts && opts.showDept ? chip(dep.name, '', dep.icon) : null, c.demo ? demoChip() : null),
        h('div', { class: 'row-sub' }, sub))),
    h('div', { class: 'row-meta' },
      h('div', null,
        c.costCents ? h('strong', { class: 'num' }, usd(c.costCents)) : null,
        h('small', { class: cd && cd.urgent && isOpen(c) ? 'num' : 'num', style: cd && cd.urgent && isOpen(c) ? 'color:var(--red);font-weight:600' : null }, c.expiresAtMs === null ? 'sem prazo' : cd.expired ? 'venceu' : cd.label)),
      icon('chevron')));
}

function renderOverview(root, cards) {
  const prods = productsAll();
  const tests = testsAll();
  const real = realOpen(cards);
  const realProject = real.filter((c) => c.kind === 'project').length;
  const realOps = real.length - realProject;
  const demoOpen = S.demo ? cards.filter((c) => c.demo && isOpen(c)).length : 0;
  const inProd = prods.filter((p) => !p.demo && p.stage >= 2 && p.stage <= 5 && ['working', 'rework'].includes(p.state)).length;
  const demoProd = S.demo ? prods.filter((p) => p.demo && p.stage >= 2 && p.stage <= 5 && ['working', 'rework'].includes(p.state)).length : 0;
  const running = tests.filter((t) => !t.demo && t.status === 'running');
  const runAct = running.filter((t) => ['stop', 'go'].includes(t.verdict.severity)).length;
  const demoRunning = S.demo ? tests.filter((t) => t.demo && t.status === 'running').length : 0;
  const atRisk = running.reduce((sum, t) => sum + (t.plan.capCents !== null && t.verdict.facts && Number.isInteger(t.verdict.facts.spendCents) ? Math.max(0, t.plan.capCents - t.verdict.facts.spendCents) : t.plan.capCents || 0), 0)
    + real.reduce((sum, c) => sum + (c.costCents || 0), 0);

  const nextOps = real.filter((c) => c.kind === 'gate').slice(0, 1).map((c) => c.expiresAtMs);
  const soon = nextOps[0] ? R.countdown(nextOps[0], nowMs(), P).label : null;

  const metrics = h('div', { class: 'metrics' },
    metric('Esperando você', 'clock', String(real.length), (realOps ? realOps + ' de operação' : 'nenhuma de operação') + ' · ' + realProject + ' de projeto' + (soon ? ' · prazo mais curto ' + soon : '') + (demoOpen ? ' · +' + demoOpen + ' exemplo(s)' : '')),
    metric('Em produção', 'chart', String(inProd), (inProd ? 'Pesquisa, páginas e criativos' : 'Nenhum produto real em andamento') + (demoProd ? ' · +' + demoProd + ' exemplo(s)' : '')),
    metric('Testes em curso', 'flask', String(running.length), (running.length ? runAct + ' pedem ação agora' : 'Nenhum teste real em andamento') + (demoRunning ? ' · +' + demoRunning + ' exemplo(s)' : '')),
    metric('Dinheiro em jogo', 'dollar', atRisk > 0 ? usd(atRisk) : '—', atRisk > 0 ? 'Teto restante dos testes + custo dos cartões abertos' : 'Sem teste nem cartão com custo agora'));

  const byDept = DEPTS.concat(real.some((c) => deptOf(c) === OTHER_DEPT) ? [OTHER_DEPT] : []).map((d) => ({ d, n: real.filter((c) => deptOf(c).id === d.id).length })).filter((x) => x.n > 0);
  const deptStrip = byDept.length
    ? h('section', { class: 'dept-strip-wrap', 'aria-labelledby': 'ov-dept' },
      h('div', { class: 'section-title' }, h('div', null, h('h3', { id: 'ov-dept' }, 'Esperando você, por departamento'), h('p', null, 'Toque num departamento para ver só os cartões dele.'))),
      h('div', { class: 'dept-strip' }, byDept.map(({ d, n }) => h('button', { type: 'button', class: 'dept-pill', 'aria-label': d.name + ': ' + n + (n === 1 ? ' cartão esperando' : ' cartões esperando'), onclick: () => openView('aprovacoes', { f: { status: 'pending', kind: 'all', dept: d.id, q: '', replied: false } }) },
        icon(d.icon), h('span', { class: 't' }, d.name), h('span', { class: 'n num' }, String(n))))))
    : null;

  const counts = phaseCounts(prods, cards);
  const strip = h('div', { class: 'pipeline' }, counts.map((c) => {
    const ph = c.phase;
    const gates = [].concat(ph.extraGates || [], ph.gate ? [ph.gate] : []).sort();
    const pct = prods.length ? Math.round((100 * c.advanced) / prods.length) : 0;
    return h('button', { type: 'button', class: 'phase', 'aria-pressed': String(S.ui.sel.phase === ph.n), onclick: () => openView('pipeline', { phase: ph.n }) },
      h('div', { class: 'phase-n' }, 'FASE 0' + ph.n), h('div', { class: 'phase-name' }, ph.name),
      h('div', { class: 'phase-bottom' }, h('span', { class: 'phase-count' }, c.here.length + ' na fase'), gates.length ? h('span', { class: 'phase-gate' }, gates.length > 1 ? 'Portas ' + gates.join(' e ') : 'Porta ' + gates[0]) : h('span', { class: 'phase-count' }, 'sem porta')),
      h('div', { class: 'phase-track', 'aria-hidden': 'true' }, h('span', { style: 'width:' + pct + '%' })));
  }));

  const nextCards = cards.filter(isOpen).slice(0, 4);
  const left = h('section', { class: 'panel', 'aria-labelledby': 'ov-next' },
    h('div', { class: 'panel-head' }, h('div', null, h('h3', { id: 'ov-next' }, 'Próximas decisões'), h('p', null, 'Ordenadas pelo prazo. As do projeto não têm prazo: nada acontece enquanto você não responder.')), h('button', { type: 'button', class: 'mini-link', onclick: () => openView('aprovacoes') }, 'Ver todas')),
    nextCards.length ? h('div', { class: 'list' }, nextCards.map((c) => cardRow(c, { showDept: true, onclick: () => openView('aprovacoes', { card: c.id, f: { status: 'pending', kind: 'all', q: '' } }) })))
      : emptyState('Nada esperando você', 'Quando um agente terminar um passo, o cartão aparece aqui.'));

  const rules = [
    ['shield', 'Nenhum agente escreve na loja nem nos anúncios', 'Só o executor tem credencial de escrita (INV-001). Por enquanto, quem aplica o que você aprova é você.'],
    ['check', 'Nada anda sem o seu sim', 'Cada ação precisa de uma decisão sua para aquela versão (INV-002). Mudou a proposta, a aprovação cai.'],
    ['lock', 'Tudo nasce pausado', 'Anúncios novos são criados desligados e nada é apagado sozinho (INV-006).'],
    ['clock', 'Sem resposta, nada acontece', 'O prazo vence, o cartão expira e a ação não ocorre. Sem dado, sem escala (INV-011).'],
  ];
  const right = h('section', { class: 'panel', 'aria-labelledby': 'ov-rules' },
    h('div', { class: 'panel-head' }, h('div', null, h('h3', { id: 'ov-rules' }, 'Regras de controle'), h('p', null, 'O que vale sempre, em qualquer nível de autonomia.')), chip('Ativas', 's-ok')),
    h('div', { class: 'panel-pad' }, h('ul', { class: 'step-list' }, rules.map((r) => h('li', null, h('span', { class: 'who' }, icon(r[0])), h('span', null, h('b', null, r[1]), h('span', { class: 'd' }, r[2])))))));

  const act = activityAll().slice(0, 6);
  const feed = h('section', { class: 'panel', 'aria-labelledby': 'ov-act' },
    h('div', { class: 'panel-head' }, h('div', null, h('h3', { id: 'ov-act' }, 'Atividade recente'), h('p', null, 'Decisões suas e passos dos agentes registrados aqui. O registro de verdade do sistema vivo é o Ledger do Alfred.'))),
    act.length ? h('div', { class: 'panel-pad' }, h('ul', { class: 'step-list' }, act.map((a) => h('li', null, h('span', { class: 'who', 'aria-hidden': 'true' }, a.kind === 'owner' ? 'Você' : a.kind === 'test' ? 'E1' : 'Ag.'), h('span', null, h('b', { style: 'font-weight:500' }, a.text), h('span', { class: 'd' }, ago(a.ms), a.demo ? ' · Exemplo' : ''))))))
      : emptyState('Sem atividade ainda', 'Quando você decidir um cartão ou um agente terminar um passo, aparece aqui.'));

  add(root, [
    pageHead('Cockpit da operação', 'Visão geral', 'Os agentes propõem. Você decide o que avança. Sem resposta no prazo, nada acontece.', [
      h('button', { type: 'button', class: 'btn', onclick: exportSummary }, icon('download'), 'Exportar resumo'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => openView('aprovacoes') }, icon('inbox'), 'Rever aprovações ', h('span', { class: 'num' }, String(real.length))),
    ]),
    metrics,
    deptStrip,
    h('div', { class: 'section-title' }, h('div', null, h('h3', null, 'Pipeline de produção'), h('p', null, 'Seis fases e cinco portas onde só o seu sim faz o produto avançar.' + (S.demo ? ' As contagens incluem os exemplos.' : ''))), h('button', { type: 'button', class: 'mini-link', onclick: () => openView('pipeline') }, 'Ver o pipeline todo')),
    strip,
    h('div', { class: 'grid-2' }, left, right),
    h('div', { style: 'margin-top:16px' }, feed),
  ]);
}

async function exportSummary() {
  const cards = cardsAll();
  const rows = [['ID', 'Tipo', 'Porta', 'Título', 'Estado', 'Prazo (Lisboa)', 'Custo (US$)', 'Exemplo']];
  for (const c of cards) rows.push([c.id, c.kind === 'project' ? 'Projeto' : 'Operação', c.gate || '', c.title, CARD_STATE[c.state][0], c.expiresAtMs === null ? '' : fmtWhenFull(c.expiresAtMs), c.costCents ? (c.costCents / 100).toFixed(2).replace('.', ',') : '', c.demo ? 'sim' : 'não']);
  await saveCsv('homefy-aprovacoes.csv', rows);
}
/** O visualizador bloqueia <a download>: o arquivo sai pela capacidade `downloads`, com a confirmação do dono. */
async function saveCsv(filename, rows) {
  const csv = '﻿' + rows.map((r) => r.map((v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"').join(';')).join('\r\n');
  let dl = null;
  try {
    dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
  } catch (e) { dl = null; }
  if (!dl) {
    toast('Baixar arquivo não está disponível aqui.');
    return;
  }
  try {
    await dl.save({ filename, data: csv });
    toast('Arquivo salvo.');
  } catch (e) {
    if (e && e.code === 'declined') return;
    toast('Não consegui salvar o arquivo.');
  }
}
