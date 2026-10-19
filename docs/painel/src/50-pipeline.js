/* ============================================================================================================
 * Pipeline: as seis fases do produto à aquisição, as cinco portas, quem faz o quê e o que trava cada passo.
 * Os estágios são os do banco (product_stage); as portas são as do handoff §7, aprovadas na D-10.
 * ========================================================================================================== */
const compById = {};
for (const c of DATA.components) if (c.id && !compById[c.id]) compById[c.id] = c;
const compName = (id) => (compById[id] ? compById[id].name.split(',')[0] : id);

function idChip(id) {
  const looksAgent = /^A\d$/.test(id);
  return h('button', { type: 'button', class: 'chip s-info mono-chip', title: compName(id), onclick: () => { if (looksAgent) { S.ui.sel.agent = id; openView('agentes'); } } }, id);
}

function nextStepFor(p, ph, st) {
  if (st.id === 'waiting') return 'Porta ' + st.card.gate + ': decisão sua';
  if (st.id === 'blocked') return 'Parado: veja a trava';
  if (st.id === 'rework') return 'Voltar ao agente com os problemas do Auditor';
  if (st.id === 'rejected' || st.id === 'done' || st.id === 'archived') return '—';
  return 'Agente: ' + ph.agents.filter((a) => a !== 'A5').join(' / ');
}

function renderPipeline(root, cards) {
  const prods = productsAll();
  const phases = DATA.pipeline.phases;
  const selN = S.ui.sel.phase;
  const ph = phases[selN - 1];
  const here = prods.filter((p) => p.stage === ph.n);

  // faixa com as portas entre as fases
  const flow = [];
  phases.forEach((p, i) => {
    const n = prods.filter((x) => x.stage === p.n && !['rejected', 'archived'].includes(x.state)).length;
    flow.push(h('button', { type: 'button', class: 'flow-node', 'aria-pressed': String(selN === p.n), onclick: () => { S.ui.sel.phase = p.n; scheduleRender(); } },
      h('span', { class: 'phase-n' }, 'FASE 0' + p.n), h('strong', null, p.name), h('small', null, n + (n === 1 ? ' produto' : ' produtos')),
      p.extraGates ? h('small', null, 'Porta ' + p.extraGates.join(' e ') + ' dentro') : null));
    if (i < phases.length - 1) {
      if (p.gate) flow.push(h('div', { class: 'flow-gate' }, h('div', { class: 'diamond', title: DATA.pipeline.gates[p.gate - 1].name }, h('b', null, String(p.gate))), h('small', null, 'Porta ' + p.gate)));
      else flow.push(h('div', { class: 'flow-line', 'aria-hidden': 'true' }));
    }
  });

  const stepsPanel = h('section', { class: 'panel', 'aria-labelledby': 'pl-steps' },
    panelHead('Fase 0' + ph.n + ' · ' + ph.name, ph.goal),
    h('div', { class: 'panel-pad' },
      h('ul', { class: 'step-list' }, ph.steps.map((st) => h('li', null, h('span', { class: 'who' }, st.who), h('span', null, h('b', null, st.title), h('span', { class: 'd' }, rich(st.text)))))),
    ));

  const gateBox = (n) => {
    const g = DATA.pipeline.gates[n - 1];
    return h('div', { class: 'stat', style: 'margin-top:8px' }, h('span', null, 'Porta ' + g.n + ' · ' + g.name), h('strong', { style: 'font-size:14px;font-weight:600' }, g.question), h('small', null, 'Hoje: ' + g.today));
  };
  const gates = [].concat(ph.extraGates || [], ph.gate ? [ph.gate] : []).sort();
  const side = h('section', { class: 'panel', 'aria-labelledby': 'pl-side' },
    panelHead('Quem, o que entra e o que sai'),
    h('div', { class: 'panel-pad stack' },
      h('div', null, h('div', { class: 'eyebrow', style: 'color:var(--muted)' }, 'Quem'), h('div', { class: 'tags' }, [].concat(ph.agents, ph.engines, ph.executors).map(idChip))),
      h('div', null, h('div', { class: 'eyebrow', style: 'color:var(--muted)' }, 'Entra'), bullets(ph.inputs, 'tight')),
      h('div', null, h('div', { class: 'eyebrow', style: 'color:var(--muted)' }, 'Sai'), h('ul', { class: 'bullets tight' }, ph.outputs.map((o) => h('li', null, h('code', null, o.file), ' (', o.contract, '): ', o.what)))),
      gates.length ? h('div', null, h('div', { class: 'eyebrow', style: 'color:var(--muted)' }, gates.length > 1 ? 'Portas' : 'Porta'), gates.map(gateBox)) : h('p', { class: 'dim' }, 'Esta fase não tem porta própria: o que ela produz aparece no cartão da porta seguinte.')));

  const stops = h('section', { class: 'panel', 'aria-labelledby': 'pl-stops' },
    panelHead('O que trava', 'Saídas do caminho feliz. Nenhuma delas é lida como permissão.'),
    h('div', { class: 'panel-pad' }, h('ul', { class: 'step-list' }, ph.stops.map((s2) => h('li', null, h('span', { class: 'who' }, icon('warn')), h('span', null, h('b', null, s2.id), h('span', { class: 'd' }, rich(s2.text))))))));

  const where = h('section', { class: 'panel', 'aria-labelledby': 'pl-where' },
    panelHead('Onde está no código e no modo manual'),
    h('div', { class: 'panel-pad' }, h('dl', { class: 'kv' },
      h('div', null, h('dt', null, 'Estágios do banco'), h('dd', null, h('div', { class: 'tags' }, ph.stages.map((x) => h('span', { class: 'tag mono' }, x))))),
      h('div', null, h('dt', null, 'No Jarvis'), h('dd', null, ph.macro)),
      h('div', null, h('dt', null, 'No código'), h('dd', null, rich(ph.code))),
      h('div', null, h('dt', null, 'Modo manual'), h('dd', null, rich(ph.manual))))));

  const rowsTable = here.length
    ? h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, ['Produto', 'Estado', 'Decisão do A1', 'Próximo passo', ''].map((t) => h('th', null, t)))),
      h('tbody', null, here.map((p) => {
        const st = productState(p, cards);
        return h('tr', null,
          h('td', null, p.name, p.demo ? [' ', demoChip()] : null, h('span', { class: 'sub' }, p.note || p.category)),
          h('td', { class: 'nw' }, chip(st.label, st.cls)),
          h('td', { class: 'nw' }, p.decision || '—', p.score !== null ? h('span', { class: 'sub' }, 'nota ' + p.score) : null),
          h('td', null, nextStepFor(p, ph, st)),
          h('td', { class: 'nw' }, st.card ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => openView('aprovacoes', { card: st.card.id, f: { status: 'pending', kind: 'all', q: '' } }) }, 'Abrir cartão') : null));
      }))))
    : emptyState('Nenhum produto nesta fase', 'Quando um produto avançar da fase anterior, ele aparece aqui. Os agentes gravam o andamento; o Painel não move produtos sozinho.');

  add(root, [
    pageHead('Orquestração de agentes', 'Pipeline de produção', 'Cada produto passa por seis fases e só avança com o seu sim nas cinco portas. Veja quem faz o quê, o que sai de cada fase e o que a trava.', [
      h('button', { type: 'button', class: 'btn', onclick: () => openView('agentes') }, icon('robot'), 'Ver os agentes'),
    ]),
    h('div', { class: 'notice' }, h('strong', null, 'Um produto, vários conceitos. '), 'A página é uma por produto. Cada conceito de anúncio vira um conjunto de anúncios isolado, com os seus 3 ganchos, para os resultados não se misturarem. Página própria por ângulo é a pergunta Q-18, ainda sem decisão.'),
    h('div', { class: 'flow', role: 'group', 'aria-label': 'Fases e portas' }, flow),
    h('div', { class: 'grid-2', style: 'margin-top:12px' }, stepsPanel, side),
    h('div', { class: 'grid-2', style: 'margin-top:16px' }, stops, where),
    h('section', { class: 'panel', style: 'margin-top:16px', 'aria-labelledby': 'pl-items' },
      h('div', { class: 'panel-head' }, h('div', null, h('h3', { id: 'pl-items' }, 'Produtos em "' + ph.name + '"'), h('p', null, 'Dos agentes e do que você já decidiu. O estado vem do que o agente gravou, mais os cartões abertos.')), h('span', { class: 'counter' }, here.length + (here.length === 1 ? ' item' : ' itens'))),
      rowsTable),
    h('section', { class: 'panel', style: 'margin-top:16px' },
      panelHead('Regras de transição', 'Valem para todas as fases (handoff §8.2).'),
      h('div', { class: 'panel-pad' }, bullets(DATA.pipeline.transitions)),
      DATA.pipeline.lanes.map((l) => h('div', { class: 'panel-pad', style: 'border-top:1px solid var(--line)' }, h('b', null, l.name), h('p', { class: 'dim', style: 'margin-top:4px' }, l.text)))),
  ]);
}
