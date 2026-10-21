/* ============================================================================================================
 * Casca: navegação lateral, barra de cima, barra inferior do celular, aviso de conexão e rota por #token.
 * ========================================================================================================== */
const VIEWS = [
  { id: 'visao-geral', label: 'Visão geral', icon: 'grid', group: 'op', render: (r, c) => renderOverview(r, c) },
  { id: 'aprovacoes', label: 'Aprovações', icon: 'inbox', group: 'op', badge: true, render: (r, c) => renderApprovals(r, c) },
  { id: 'pipeline', label: 'Pipeline', icon: 'pipeline', group: 'op', render: (r, c) => renderPipeline(r, c) },
  { id: 'testes', label: 'Testes', icon: 'flask', group: 'op', render: (r, c) => renderTests(r, c) },
  { id: 'performance', label: 'Performance', icon: 'chart', group: 'op', render: (r, c) => renderPerformance(r, c) },
  { id: 'agentes', label: 'Agentes', icon: 'robot', group: 'sys', render: (r, c) => renderAgents(r, c) },
  { id: 'regras', label: 'Regras e métricas', icon: 'shield', group: 'sys', render: (r, c) => renderRules(r, c) },
  { id: 'autonomia', label: 'Autonomia e limites', icon: 'sliders', group: 'sys', render: (r, c) => renderAutonomy(r, c) },
  { id: 'estado', label: 'Estado do projeto', icon: 'flag', group: 'sys', render: (r, c) => renderStatus(r, c) },
  { id: 'como-usar', label: 'Como usar', icon: 'help', group: 'sys', render: (r, c) => renderHelp(r, c) },
];
const TABBAR = ['visao-geral', 'aprovacoes', 'pipeline', 'testes'];

function pageHead(eyebrow, title, desc, actions) {
  return h('div', { class: 'page-head' }, h('div', null, h('div', { class: 'eyebrow' }, eyebrow), h('h2', null, title), desc ? h('p', null, rich(desc)) : null), actions ? h('div', { class: 'head-actions' }, actions) : null);
}
function metric(label, iconName, value, foot) {
  return h('div', { class: 'metric' }, h('div', { class: 'metric-top' }, h('span', null, label), icon(iconName)), h('div', { class: 'metric-value' }, value), h('div', { class: 'metric-foot' }, foot));
}
function emptyState(title, text) {
  return h('div', { class: 'empty' }, h('strong', null, title), text);
}
function sec(title, ...kids) {
  return h('div', { class: 'sec' }, title ? h('h4', null, title) : null, kids);
}
function panelHead(title, desc, right) {
  return h('div', { class: 'panel-head' }, h('div', null, h('h3', null, title), desc ? h('p', null, rich(desc)) : null), right || null);
}
function statGrid(numbers) {
  return h('div', { class: 'numbers' }, numbers.map((n) => h('div', { class: 'stat' }, h('span', null, n.label), h('strong', null, n.value), n.compare ? h('small', null, n.compare) : null)));
}
function bullets(items, cls) {
  return h('ul', { class: 'bullets ' + (cls || '') }, items.map((t) => h('li', null, rich(t))));
}
const demoChip = () => chip('Exemplo', 's-demo', null, 'Dado de exemplo: não é da loja e nada é gravado');

function openView(id, opts) {
  if (!VIEWS.some((v) => v.id === id)) id = 'visao-geral';
  if (opts) {
    if (opts.card) {
      S.ui.sel.card = opts.card;
      S.ui.keep = opts.card;
    }
    if (opts.phase) S.ui.sel.phase = opts.phase;
    if (opts.test) S.ui.sel.test = opts.test;
    if (opts.f) Object.assign(S.ui.f, opts.f);
  }
  S.view = id;
  savePrefs();
  closeSheet();
  renderAll();
  window.scrollTo({ top: 0 });
}
function viewFromHash() {
  const t = (location.hash || '').replace(/^#/, '');
  return VIEWS.some((v) => v.id === t) ? t : null;
}

function closeSheet() {
  $('sheet').classList.remove('open');
}
function buildNav(pendingCount) {
  const mk = (v) =>
    h('button', { type: 'button', 'aria-current': S.view === v.id ? 'page' : null, onclick: () => openView(v.id) }, icon(v.icon), h('span', { class: 't' }, v.label),
      v.badge && pendingCount ? h('span', { class: 'nav-count', 'aria-label': pendingCount + ' pendentes' }, String(pendingCount)) : null);
  swap($('nav-op-list'), VIEWS.filter((v) => v.group === 'op').map(mk));
  swap($('nav-sys-list'), VIEWS.filter((v) => v.group === 'sys').map(mk));
  // celular: quatro atalhos e "Mais"
  const tab = (v) =>
    h('button', { type: 'button', 'aria-current': S.view === v.id ? 'page' : null, onclick: () => openView(v.id) }, icon(v.icon), v.label.split(' ')[0],
      v.badge && pendingCount ? h('span', { class: 'nav-count' }, String(pendingCount)) : null);
  const inTab = TABBAR.includes(S.view);
  swap($('tabbar'), TABBAR.map((id) => tab(VIEWS.find((v) => v.id === id))),
    h('button', { type: 'button', 'aria-current': inTab ? null : 'page', 'aria-haspopup': 'dialog', onclick: () => $('sheet').classList.add('open') }, icon('more'), 'Mais'));
  swap($('sheet-card'), VIEWS.filter((v) => !TABBAR.includes(v.id)).map((v) => h('button', { type: 'button', 'aria-current': S.view === v.id ? 'page' : null, onclick: () => openView(v.id) }, icon(v.icon), v.label)),
    h('button', { type: 'button', onclick: closeSheet }, icon('x'), 'Fechar'));
}
function buildTop(pendingCount) {
  const cur = VIEWS.find((v) => v.id === S.view);
  swap($('crumb'), 'Homefy ', h('span', { 'aria-hidden': 'true', style: 'padding:0 6px;color:var(--subtle)' }, '/'), ' ', h('strong', null, cur.label));
  swap($('top-actions'),
    h('button', { type: 'button', class: 'switch', 'aria-pressed': String(S.demo), title: 'Mostra casos de exemplo, sempre marcados, para você ver como o painel funciona', onclick: toggleDemo }, h('span', { class: 'knob' }), 'Exemplos'),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Como usar', title: 'Como usar', onclick: () => openView('como-usar') }, icon('help')),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': pendingCount + ' aprovações pendentes', title: pendingCount + ' aprovações pendentes', onclick: () => openView('aprovacoes') }, icon('bell')),
    h('div', { class: 'user-pill' }, h('div', { class: 'avatar', 'aria-hidden': 'true' }, 'D'), h('div', null, h('strong', null, 'Workspace Homefy'), h('small', null, 'Fase 0 · manual · L0'))));
}
function toggleDemo() {
  S.demo = !S.demo;
  S.demoTouched = true;
  savePrefs();
  toast(S.demo ? 'Exemplos ligados: tudo marcado como Exemplo e nada é gravado.' : 'Só dados reais.');
  renderAll();
}
function buildSideFoot() {
  const defined = limitsDefinedCount();
  const total = LIVE_LIMITS.length;
  swap($('side-foot'),
    h('div', { class: 'mini-card' }, h('strong', null, h('span', { class: 'dot' }), 'Modo manual (Fase 0)'), h('p', null, 'Nenhum agente está ao vivo. Eles rodam por aqui, sob demanda, e você aplica o que aprova.')),
    h('div', { class: 'mini-card' }, h('strong', null, 'Tetos de gasto definidos'),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': defined, 'aria-label': 'Tetos definidos' }, h('span', { style: 'width:' + Math.round((100 * defined) / total) + '%' })),
      h('div', { class: 'num dim' }, defined + ' de ' + total + (defined < total ? ' · sem eles, nada que gasta roda' : ''))),
    h('div', { class: 'owner' }, h('div', { class: 'avatar', 'aria-hidden': 'true' }, 'D'), h('div', { class: 'owner-copy' }, h('strong', null, 'Dono'), h('small', null, 'Aprovação humana'))));
}
function connNotice() {
  const c = S.conn;
  if (c.loading) return null;
  if (c.error && c.error.code === 'no-runtime') return h('div', { class: 'notice warn', role: 'status' }, h('strong', null, 'Esta cópia não está ligada ao banco. '), 'Você vê o painel, mas as decisões não são gravadas. Abra o link do Artifact no Claude.');
  if (c.error && c.error.code === 'no-db') return h('div', { class: 'notice warn', role: 'status' }, h('strong', null, 'Entre na sua conta para gravar. '), 'Sem o banco da página, as decisões não são salvas.');
  if (c.error) return h('div', { class: 'notice warn', role: 'status' }, h('strong', null, 'Não consegui ler o banco agora. '), 'Os números reais podem estar desatualizados. Recarregue em um instante.');
  if (!c.owner) return h('div', { class: 'notice', role: 'status' }, h('strong', null, 'Você abriu como leitor. '), 'Pode ver tudo, mas só o dono decide e grava.');
  return null;
}

function renderAll() {
  // Sem dado real, os exemplos mostram como o painel funciona; com dado real, começam desligados (a pessoa pode ligar).
  if (!S.demoTouched) S.demo = !(S.db.cards.size + S.db.products.size + S.db.tests.size + S.db.perf.size);
  const cards = cardsAll();
  const pendingCount = realOpen(cards).length;
  buildNav(pendingCount);
  buildTop(pendingCount);
  buildSideFoot();
  const root = $('content');
  const wrap = h('div', { class: 'view-wrap' });
  const notice = connNotice();
  const ribbon = S.demo
    ? h('div', { class: 'demo-ribbon', role: 'note' }, h('strong', null, 'Exemplos ligados. '), 'Os casos marcados como Exemplo vêm das skills do projeto (Fridge Storage Rack e companhia). Não são da loja, e nada que você fizer neles é gravado. ', h('button', { type: 'button', class: 'linkbtn', onclick: toggleDemo }, 'Ver só dados reais'))
    : null;
  const body = h('div', { id: 'view-' + S.view });
  VIEWS.find((v) => v.id === S.view).render(body, cards);
  add(wrap, [notice, ribbon, body]);
  swap(root, wrap);
}
