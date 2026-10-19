/* ============================================================================================================
 * Agentes: a equipe de IA (A0 a A9) com tarefas e limites, e o registro dos motores, executores, conectores e telas.
 * O que cada agente é vem do arquivo dele em .claude/agents (modelo, esforço, skills), lido no build.
 * ========================================================================================================== */
const COMP_STATUS = {
  implemented: ['Pronto em falso', 's-ok', 'check'],
  partial: ['Parcial', 's-warn', 'clock'],
  specified: ['Especificado', 's-info', 'book'],
  missing: ['Falta', 's-stop', 'warn'],
  owner: ['Depende de você', 's-pending', 'clock'],
};

function decisionChip(id) {
  const doc = S.db.decisions.get(id);
  const label = doc ? (CARD_STATE[R.cardState({ version: 1, expiresAtMs: null }, decisionView(doc), nowMs())] || ['—'])[0] : 'sem resposta';
  const cls = doc ? (CARD_STATE[R.cardState({ version: 1, expiresAtMs: null }, decisionView(doc), nowMs())] || [0, ''])[1] : 's-pending s-dashed';
  return h('button', { type: 'button', class: 'chip mono-chip ' + cls, title: 'Abrir a decisão ' + id, onclick: () => openView('aprovacoes', { card: id, f: { status: 'all', kind: 'all', q: '' } }) }, id + ' · ' + label);
}

function agentCard(a) {
  const comp = compById[a.id];
  const st = comp ? COMP_STATUS[comp.status] : null;
  const open = S.ui.openAgents.has(a.id) || S.ui.sel.agent === a.id;
  const det = h('details', { open: open || null, id: 'agent-' + a.id, ontoggle: (e) => { if (e.target.open) S.ui.openAgents.add(a.id); else S.ui.openAgents.delete(a.id); } }, h('summary', { style: 'cursor:pointer;font-weight:600;font-size:13.5px;color:var(--blue);padding:4px 0' }, 'O que faz, o que não pode e o que entrega'),
    h('div', { class: 'stack', style: 'margin-top:8px' },
      h('div', null, h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0 0 6px' }, 'Tarefas'), bullets(a.tasks, 'tight')),
      h('div', null, h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0 0 6px' }, 'Não pode'), h('p', { style: 'font-size:13.5px' }, a.cannot)),
      h('div', null, h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0 0 6px' }, 'Entrega'), h('div', { class: 'tags' }, a.outputs.map((o) => h('span', { class: 'tag' }, o)))),
      a.skills.length ? h('div', null, h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0 0 6px' }, 'Skills carregadas (' + a.skills.length + ')'), h('div', { class: 'tags' }, a.skills.map((k) => h('span', { class: 'tag mono' }, k)))) : null,
      h('p', { class: 'dim', style: 'font-size:12.5px' }, 'Arquivo: ', h('code', null, '.claude/agents/' + a.file))));
  return h('article', { class: 'panel panel-pad', 'aria-labelledby': 'ag-h-' + a.id },
    h('div', { style: 'display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap' }, h('span', { class: 'phase-n' }, a.id), st ? chip(st[0], st[1], st[2]) : null),
    h('h3', { id: 'ag-h-' + a.id, style: 'font-size:15px;margin:8px 0 4px;letter-spacing:-0.02em' }, a.name),
    h('p', { class: 'dim', style: 'font-size:13.5px;margin-bottom:10px' }, compById[a.id] ? compById[a.id].role : a.description),
    h('div', { class: 'tags', style: 'margin-bottom:10px' }, a.model ? chip(a.model, 's-wait', null, 'Modelo') : null, a.effort ? chip('esforço ' + a.effort, 's-wait') : null, h('span', { class: 'tag' }, a.phase), a.gates.length ? h('span', { class: 'tag link', title: 'Portas que este agente alimenta' }, 'Porta' + (a.gates.length > 1 ? 's ' : ' ') + a.gates.join(', ')) : null),
    det);
}

function renderAgents(root) {
  const f = S.ui.f;
  const statuses = ['all', 'implemented', 'partial', 'specified', 'missing', 'owner'];
  const count = (k) => DATA.components.filter((c) => k === 'all' || c.status === k).length;
  const groups = [];
  const seenAgent = new Set();
  for (const c of DATA.components) {
    if (c.group === 'Agentes de IA' && /^A\d$/.test(c.id) && !seenAgent.has(c.id)) {
      seenAgent.add(c.id); // o primeiro de cada A0 a A9 já está nos cartões da equipe
      continue;
    }
    if (f.agents !== 'all' && c.status !== f.agents) continue;
    let g = groups.find((x) => x.name === c.group);
    if (!g) groups.push((g = { name: c.group, items: [] }));
    g.items.push(c);
  }
  const teamCards = DATA.agents.filter((a) => f.agents === 'all' || (compById[a.id] && compById[a.id].status === f.agents)).map(agentCard);
  add(root, [
    pageHead('Equipe autônoma', 'Agentes', 'Quem faz o quê, o que não pode fazer e em que estado está. Os agentes propõem; nenhum tem credencial que escreva na loja ou nos anúncios.', null),
    h('div', { class: 'notice' }, h('strong', null, 'Nenhum agente está ao vivo ainda. '), 'No modo manual eles rodam por aqui, sob demanda, e você aplica o que aprova. No código, A1 a A6 já rodam com modelo falso nos testes; A7 a A9 existem só como fichas do modo manual. "Pronto em falso" quer dizer: código e testes passam contra conectores simulados, sem conta real.'),
    h('div', { class: 'section-title' }, h('div', null, h('h3', null, 'Equipe de IA'), h('p', null, 'Dez agentes, cada um com uma função e um limite. O filtro de estado abaixo vale para os cartões e para o registro.'))),
    h('div', { class: 'filters', role: 'group', 'aria-label': 'Filtrar por estado', style: 'padding-left:0' }, statuses.map((k) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(f.agents === k), onclick: () => { f.agents = k; scheduleRender(); } }, k === 'all' ? 'Todos' : COMP_STATUS[k][0], h('span', { class: 'n' }, String(count(k)))))),
    teamCards.length ? h('div', { class: 'grid-3' }, teamCards) : emptyState('Nenhum agente neste filtro', 'Troque o estado na lista abaixo.'),
    h('div', { class: 'section-title', style: 'margin-top:28px' }, h('div', null, h('h3', null, 'Motores, executores, conectores e telas'), h('p', null, 'Cada peça do handoff comparada com o código real. O que ainda não existe aparece como Falta; o que depende de você aponta para a decisão.'))),
    h('div', { class: 'panel' },
      groups.length ? groups.map((g) => h('div', { class: 'panel-pad', style: 'border-top:1px solid var(--line)' },
        h('h4', { class: 'eyebrow', style: 'color:var(--muted);margin:0 0 4px' }, g.name),
        h('ul', { class: 'step-list' }, g.items.map((c) => {
          const st = COMP_STATUS[c.status];
          return h('li', { class: 'reg-row' },
            h('span', null, c.id ? h('span', { class: 'who', style: 'display:block' }, c.id) : null, h('b', null, c.name)),
            h('span', null, h('span', { class: 'd', style: 'color:var(--ink);margin:0' }, c.role), h('span', { class: 'd' }, h('b', { style: 'font-weight:600;color:var(--ink)' }, 'Limite: '), c.limits), c.note ? h('span', { class: 'd' }, rich(c.note)) : null),
            h('span', { style: 'display:flex;flex-wrap:wrap;gap:6px;align-items:flex-start' }, chip(st[0], st[1], st[2]), h('span', { class: 'mono dim', style: 'font-size:12px' }, c.milestone), c.decision ? decisionChip(c.decision) : null));
        })))) : emptyState('Nada neste filtro', 'Troque o estado.')),
  ]);
}
