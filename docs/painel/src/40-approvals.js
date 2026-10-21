/* ============================================================================================================
 * Aprovações: a fila de cartões (projeto e portas 1 a 6) e o cartão completo com Aprovar, Ajustar, Adiar e Rejeitar.
 * Aprovar vale para uma versão do cartão. Prazo vencido = nada aconteceu. Decisão sobre Exemplo nunca é gravada.
 * ========================================================================================================== */
const GATE_VERB = {
  1: 'Aprovar o produto',
  2: 'Aprovar os concorrentes marcados',
  3: 'Aprovar os ativos da página',
  4: 'Aprovar a oferta e a página',
  5: 'Aprovar conceitos e roteiros',
  6: 'Aprovar criar a campanha (pausada)',
};
const PROJECT_REJECT_REASONS = ['Não concordo', 'Falta informação', 'Prefiro outra opção', 'Outro'];
const AFTER = {
  approved: (c) => (c.kind === 'project' ? 'Eu aplico nos documentos do projeto (reconciliação, ADRs e roteiro) e conto na conversa o que mudou.' : 'O agente segue para o próximo passo. Se esta proposta mudar, a aprovação cai e o cartão volta.'),
  adjust: () => 'Devolvido ao agente com a sua nota. Ele reabre o cartão numa nova versão.',
  rejected: () => 'Este caminho se encerra aqui e o histórico fica.',
  deferred: (c) => 'Volta para a fila em ' + (c.decision && c.decision.deferUntilMs ? fmtWhen(c.decision.deferUntilMs) : 'breve') + '.',
  expired: (c) => (c.decision && c.decision.status !== 'pending' && c.expiresAtMs !== null && Number.isFinite(c.decision.decidedMs) && c.decision.decidedMs > c.expiresAtMs
    ? 'Venceu sem resposta no prazo: a decisão gravada depois dele não vale, e nada foi feito. O agente pode reabrir o cartão.'
    : 'Venceu sem resposta: nada foi feito. O agente pode reabrir o cartão.'),
  invalidated: (c) => 'A proposta mudou (versão ' + c.version + ') depois da sua aprovação (versão ' + (c.decision ? c.decision.version : 1) + '). Decida de novo.',
};

function shadowFor(cards) {
  const items = [];
  for (const c of cards) {
    // Só conta a decisão que VALE: aprovada, ajustada ou rejeitada, dentro do prazo e na versão atual. Adiar não é decidir, e a decisão
    // fora do prazo (vencido) ou de uma versão que já mudou (invalidado) não mede concordância com a recomendação de hoje.
    if (c.kind !== 'gate' || c.demo || !c.rec || !c.decision || !['approved', 'adjust', 'rejected'].includes(c.decision.status) || c.state === 'expired' || c.state === 'invalidated') continue;
    items.push({ status: c.decision.status, rec: c.rec, day: R.dayInZone(c.decision.decidedMs || nowMs(), STORE_TZ) });
  }
  return R.shadowStats(items, todayStore(), P);
}
const decState = (id) => (S.ui.dec[id] = S.ui.dec[id] || { mode: null, reasons: [], deferMs: null });
function setMode(id, mode) {
  decState(id).mode = decState(id).mode === mode ? null : mode;
  scheduleRender();
}

async function applyDecision(c, status, extra) {
  const ex = extra || {};
  const doc = { status, version: c.version, title: c.title, decidedAt: new Date().toISOString(), note: (ex.note || '').trim() };
  if (ex.reasons && ex.reasons.length) doc.reasons = ex.reasons;
  if (ex.adjustments && Object.keys(ex.adjustments).length) doc.adjustments = ex.adjustments;
  const prevDefer = c.decision ? c.decision.deferCount : 0;
  if (status === 'deferred') {
    doc.deferUntil = new Date(ex.deferMs).toISOString();
    doc.deferCount = prevDefer + 1;
  } else if (prevDefer) doc.deferCount = prevDefer;
  const verb = { approved: 'aprovou', adjust: 'devolveu com ajuste', rejected: 'rejeitou', deferred: 'adiou', pending: 'voltou a pendente' }[status];
  if (c.demo) {
    S.mem.demoDecisions.set(c.id, doc);
    S.ui.keep = c.id;
    toast('Exemplo: nada foi gravado.');
    delete S.ui.dec[c.id];
    scheduleRender();
    return true;
  }
  if (!canWrite()) {
    toast('Só o dono grava decisões.');
    return false;
  }
  try {
    await dbSet('decisions/' + c.id, doc);
    S.ui.keep = c.id;
    logActivity('Você ' + verb + ' ' + c.id + ': ' + c.title, 'owner', c.id);
    toast(status === 'pending' ? 'Voltou a pendente.' : 'Decisão gravada.');
    delete S.ui.dec[c.id];
    return true;
  } catch (e) {
    toast(writeError(e));
    return false;
  }
}

/** Campos que o cartão pede ao dono (por exemplo, o custo unitário). Devolve {ok, values}. */
function readInputs(c, requireAll) {
  const values = {};
  let ok = true;
  for (const inp of c.inputs) {
    const id = 'inp-' + c.id + '-' + inp.key;
    const raw = draft(id).trim();
    if (!raw) {
      if (requireAll && inp.required) {
        setErr(id, 'Preencha este campo para aprovar.');
        ok = false;
      }
      continue;
    }
    if (inp.kind === 'money') {
      const cents = R.toCents(raw);
      if (cents === null || cents > 100000000) {
        setErr(id, 'Não entendi esse valor. Exemplo: 6,20');
        ok = false;
      } else values[inp.key] = cents;
    } else if (inp.kind === 'int') {
      const n = R.toInt(raw);
      if (n === null) {
        setErr(id, 'Use um número inteiro.');
        ok = false;
      } else values[inp.key] = n;
    } else values[inp.key] = raw.slice(0, 500);
  }
  return { ok, values };
}

/** Um bloco de departamento: o cabeçalho (nome, o que faz, quantos esperam) é um botão que recolhe os cartões dele. */
function deptBlock(d, items, sel) {
  const open = items.filter(isOpen).length;
  const collapsed = S.ui.collapsed.has(d.id);
  return h('section', { class: 'dept', 'aria-labelledby': 'dept-h-' + d.id },
    h('h4', { id: 'dept-h-' + d.id, class: 'dept-title' },
      h('button', { type: 'button', class: 'dept-head', 'aria-expanded': String(!collapsed), 'aria-controls': 'dept-b-' + d.id, onclick: () => toggleDept(d.id) },
        h('span', { class: 'dept-ico', 'aria-hidden': 'true' }, icon(d.icon)),
        h('span', { class: 'dept-text' }, h('span', { class: 'dept-name' }, d.name), h('span', { class: 'dept-short' }, d.short)),
        h('span', { class: 'dept-counts' },
          open ? chip(open + (open === 1 ? ' pendente' : ' pendentes'), 's-pending') : null,
          h('span', { class: 'counter' }, items.length + (items.length === 1 ? ' cartão' : ' cartões'))),
        icon('chevron', 'dept-chev'))),
    h('div', { class: 'dept-body', id: 'dept-b-' + d.id, hidden: collapsed }, items.map((c) => cardRow(c, { hideArea: true, selected: sel && sel.id === c.id, onclick: () => { S.ui.sel.card = c.id; scheduleRender(); const dt = $('ap-detail'); if (dt && window.matchMedia('(max-width: 1250px)').matches) dt.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }))));
}
function toggleDept(id) {
  if (S.ui.collapsed.has(id)) S.ui.collapsed.delete(id);
  else S.ui.collapsed.add(id);
  savePrefs();
  scheduleRender();
}

function renderApprovals(root, cards) {
  const f = S.ui.f;
  const real = realOpen(cards);
  const shadow = shadowFor(cards);
  const cnt = (g) => cards.filter((c) => inGroup(c, g) && (S.demo || !c.demo)).length;
  const metrics = h('div', { class: 'metrics' },
    metric('Pendentes', 'clock', String(real.length), (S.demo ? 'Reais, sem contar exemplos' : 'Esperando a sua resposta')),
    metric('Adiados', 'clock', String(cards.filter((c) => !c.demo && c.state === 'deferred').length), 'Voltam sozinhos na data escolhida'),
    metric('Devolvidos para ajuste', 'edit', String(cards.filter((c) => !c.demo && c.state === 'adjust').length), 'Com o agente refazendo'),
    metric('Concordância', 'shield', shadow.pct === null ? '—' : shadow.pct + '%', shadow.n ? shadow.n + ' decisões de operação · modo sombra pede ' + P.shadow.days + ' dias e ' + P.shadow.agreementPct + '%' : 'Ainda sem decisões de operação'));

  const statusF = [['pending', 'Pendentes'], ['deferred', 'Adiados'], ['adjust', 'Devolvidos'], ['decided', 'Decididos'], ['expired', 'Vencidos'], ['all', 'Todos']];
  const kindF = [['all', 'Todas'], ['project', 'Projeto'], ['1', 'Porta 1'], ['2', 'Porta 2'], ['3', 'Porta 3'], ['4', 'Porta 4'], ['5', 'Porta 5'], ['6', 'Porta 6']];
  const q = f.q.trim().toLowerCase();
  const kindOk = (c) => f.kind === 'all' || (f.kind === 'project' ? c.kind === 'project' : c.gate === Number(f.kind));
  const matchQ = (c) => !q || (c.title + ' ' + c.id + ' ' + (c.area || '') + ' ' + deptOf(c).name + ' ' + (c.simple || '')).toLowerCase().includes(q);
  // `base` ignora o departamento: é com ele que se contam os botões de departamento, para cada um dizer quantos cartões tem COM os outros filtros.
  const base = cards.filter((c) => inGroup(c, f.status) && kindOk(c) && (!f.replied || c.replies.length) && matchQ(c));
  const list = base.filter((c) => f.dept === 'all' || deptOf(c).id === f.dept);
  const deptList = DEPTS.concat(base.some((c) => deptOf(c) === OTHER_DEPT) ? [OTHER_DEPT] : []);
  let sel = cards.find((c) => c.id === S.ui.sel.card) || null;
  if (!sel || (!list.includes(sel) && S.ui.keep !== sel.id)) sel = list[0] || null;
  if (sel) S.ui.sel.card = sel.id;

  const search = h('label', { class: 'search' }, icon('search'), h('input', { id: 'ap-q', type: 'search', placeholder: 'Pesquisar', 'aria-label': 'Pesquisar cartões', value: f.q, oninput: (e) => { f.q = e.target.value; scheduleRender(); } }));
  const listPanel = h('section', { class: 'panel', 'aria-labelledby': 'ap-list-h' },
    h('div', { class: 'panel-head' }, h('div', null, h('h3', { id: 'ap-list-h' }, 'Fila de decisão'), h('p', null, 'Escolha um cartão para ler tudo e decidir.')), h('span', { class: 'counter', 'aria-live': 'polite' }, list.length + (list.length === 1 ? ' cartão' : ' cartões'))),
    h('div', { class: 'filters', role: 'group', 'aria-label': 'Filtrar por estado' }, statusF.map(([k, label]) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(f.status === k), onclick: () => { f.status = k; S.ui.keep = null; scheduleRender(); } }, label, h('span', { class: 'n' }, String(cnt(k)))))),
    h('div', { class: 'filters', role: 'group', 'aria-label': 'Filtrar por tipo' }, kindF.map(([k, label]) => h('button', { type: 'button', class: 'filter', 'aria-pressed': String(f.kind === k), onclick: () => { f.kind = k; S.ui.keep = null; scheduleRender(); } }, label)),
      h('button', { type: 'button', class: 'filter', 'aria-pressed': String(f.replied), onclick: () => { f.replied = !f.replied; if (f.replied) { f.status = 'all'; f.kind = 'all'; f.dept = 'all'; } S.ui.keep = null; scheduleRender(); } }, 'Com resposta do agente', h('span', { class: 'n' }, String(cards.filter((c) => (S.demo || !c.demo) && c.replies.length).length))), search),
    h('div', { class: 'filters dept-filters', role: 'group', 'aria-label': 'Filtrar por departamento' },
      h('button', { type: 'button', class: 'filter', 'aria-pressed': String(f.dept === 'all'), onclick: () => { f.dept = 'all'; S.ui.keep = null; scheduleRender(); } }, 'Todos os departamentos', h('span', { class: 'n' }, String(base.length))),
      deptList.map((d) => ({ d, n: base.filter((c) => deptOf(c).id === d.id).length })).filter(({ d, n }) => n > 0 || f.dept === d.id).map(({ d, n }) => {
        return h('button', { type: 'button', class: 'filter' + (n ? '' : ' is-empty'), title: d.short, 'aria-pressed': String(f.dept === d.id), onclick: () => { f.dept = f.dept === d.id ? 'all' : d.id; S.ui.keep = null; scheduleRender(); } }, icon(d.icon), d.name, h('span', { class: 'n' }, String(n)));
      })),
    list.length ? h('div', { class: 'list' }, deptList.map((d) => ({ d, items: list.filter((c) => deptOf(c).id === d.id) })).filter((g) => g.items.length).map(({ d, items }) => deptBlock(d, items, sel)))
      : emptyState(f.status === 'pending' ? 'Nenhum cartão pendente com este filtro' : 'Nenhum cartão aqui', f.status === 'pending' ? 'Quando um agente terminar um passo que precisa do seu sim, o cartão aparece nesta fila.' : 'Troque o filtro ou a pesquisa.'));

  add(root, [
    pageHead('Human-in-the-loop', 'Centro de aprovações', 'Leia o cartão, decida e, se precisar, devolva com ajustes. Nada anda sem a sua resposta; sem resposta no prazo, nada acontece.', [
      h('button', { type: 'button', class: 'btn', onclick: () => { f.status = 'deferred'; f.kind = 'all'; f.dept = 'all'; scheduleRender(); } }, 'Ver adiados'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => {
        const next = cards.find((c) => isOpen(c) && (S.demo || !c.demo));
        if (!next) { toast('Não há cartões pendentes agora.'); return; }
        f.status = 'pending'; f.kind = 'all'; f.dept = 'all'; f.q = ''; S.ui.sel.card = next.id; S.ui.keep = next.id; scheduleRender();
      } }, 'Próxima pendente ', icon('chevron')),
    ]),
    h('div', { class: 'notice' },
      h('strong', null, 'O que cada botão faz. '),
      'Aprovar vale para esta versão do cartão. Ajustar devolve ao agente com a sua nota, e o item não avança. Adiar tira o cartão da fila até a data que você escolher (no máximo ' + P.cards.deferMax + ' vezes nos cartões de operação, nunca além do prazo). Rejeitar encerra o caminho deste item; o histórico fica.'),
    metrics,
    h('div', { class: 'md' }, listPanel, sel ? renderCardDetail(sel, cards) : h('aside', { class: 'panel detail', id: 'ap-detail' }, emptyState('Nenhum cartão selecionado', 'Escolha um cartão na lista.'))),
  ]);
}

function renderCardDetail(c, cards) {
  const [stateLabel, stateCls, stateIcon] = CARD_STATE[c.state];
  const gateInfo = c.kind === 'gate' ? DATA.pipeline.gates[c.gate - 1] : null;
  const prod = c.productId ? productsAll().find((p) => p.id === c.productId) : null;
  const replies = c.replies || [];
  const parts = [];

  if (c.simple) parts.push(h('div', { class: 'sec' }, h('h4', null, 'Em palavras simples'), h('div', { class: 'simple' }, c.simple)));
  if (c.kind === 'project') {
    parts.push(sec('O que se pede', h('p', null, rich(c.ask))));
    parts.push(sec('Como está hoje', h('p', null, rich(c.today))));
    parts.push(sec('Minha recomendação', h('p', null, rich(c.rec))));
    parts.push(sec('Se você não decidir', h('p', null, rich(c.fallback))));
    parts.push(sec('Fonte', h('p', { class: 'dim' }, rich(c.refs))));
    if (c.applied && c.decision && c.appliedFor && c.decision.status === c.appliedFor) parts.push(sec('O que eu fiz com a sua resposta', h('p', null, rich(c.applied))));
  } else {
    if (c.summary) parts.push(sec('O que será feito', h('p', null, rich(c.summary))));
    if (c.numbers.length) parts.push(sec('Os números', statGrid(c.numbers.map((n) => ({ label: String(n.label || ''), value: String(n.value === undefined ? '' : n.value), compare: n.compare ? String(n.compare) : '' })))));
    if (c.rec) parts.push(sec('Recomendação do agente', h('p', null, h('b', null, { approved: 'Aprovar. ', rejected: 'Rejeitar. ', deferred: 'Adiar. ' }[c.rec]), rich(c.recWhy))));
    if (c.risk) parts.push(sec('Risco', h('p', null, rich(c.risk))));
    if (c.missing.length) parts.push(sec('Dados em falta', bullets(c.missing.map(String))));
    if (c.costCents) parts.push(sec('Custo e impacto', h('p', null, h('b', { class: 'num' }, usd(c.costCents)), ' no pior caso. Sem os tetos de gasto definidos, nada que custa dinheiro roda.')));
    if (c.evidence.length) parts.push(sec('Evidência', h('div', { class: 'tags' }, c.evidence.map((e) => h('span', { class: 'tag' }, String(e.label || e))))));
    if (gateInfo) parts.push(sec('O que esta porta decide', h('p', null, gateInfo.question), h('p', { class: 'dim', style: 'font-size:13px' }, 'Hoje no sistema: ' + gateInfo.today)));
  }
  for (const r of replies) parts.push(h('div', { class: 'sec' }, h('div', { class: 'reply' }, h('small', null, 'Resposta do agente · ' + (isoToMs(r.at) ? fmtWhenFull(isoToMs(r.at)) : '')), h('p', null, String(r.text || '')))));

  const heroChips = [chip(deptOf(c).name, 's-info', deptOf(c).icon), chip(c.kind === 'project' ? 'Projeto · ' + c.area : 'Porta ' + c.gate + ' · ' + gateInfo.name, ''), chip(stateLabel, stateCls, stateIcon), c.demo ? demoChip() : null, h('span', { class: 'chip mono-chip' }, c.id + ' · v' + c.version)];
  const meta = [];
  if (c.expiresAtMs !== null) meta.push(['Prazo', fmtWhenFull(c.expiresAtMs) + ' · ' + R.countdown(c.expiresAtMs, nowMs(), P).label]);
  else meta.push(['Prazo', 'Sem prazo: nada acontece enquanto você não decidir']);
  if (c.createdBy) meta.push(['Proposto por', c.createdBy]);
  if (prod) meta.push(['Produto', prod.name + (prod.demo ? ' (exemplo)' : '')]);
  parts.push(h('div', { class: 'sec' }, h('dl', { class: 'kv' }, meta.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))))));
  parts.push(decisionZone(c));

  return h('aside', { class: 'panel detail', id: 'ap-detail', 'aria-label': 'Cartão ' + c.id },
    h('div', { class: 'detail-hero' }, h('div', { class: 'chips' }, heroChips), h('div', { class: 'row-title' }, c.title)),
    h('div', { class: 'detail-body' }, parts));
}

function decisionZone(c) {
  const st = decState(c.id);
  const dec = c.decision;
  const prior = dec && dec.status !== 'pending' ? dec : null;
  // Pendente ou invalidado quer dizer que a decisão anterior não vale mais (adiamento que acabou, resposta do agente, versão nova): os botões voltam.
  const decided = prior && !['pending', 'invalidated'].includes(c.state);
  const zone = h('div', { class: 'decide', id: 'dz-' + c.id });
  if (c.appliedMs) {
    zone.append(h('div', { class: 'lock' }, icon('lock'), h('span', null, 'Aplicado em ' + fmtWhenFull(c.appliedMs) + '.' + (c.appliedNote ? ' ' + c.appliedNote : '') + ' Para desfazer, peça a reversão: esta decisão não pode mais mudar aqui.')));
    return zone;
  }
  if (!S.conn.owner && !c.demo) {
    zone.append(h('div', { class: 'lock' }, icon('lock'), h('span', null, 'Só o dono decide e grava. Você está vendo como leitor.')));
    if (decided) zone.append(savedSummary(c));
    return zone;
  }
  if (decided && c.state !== 'invalidated') {
    zone.append(savedSummary(c));
    zone.append(h('p', { class: 'help' }, AFTER[c.state] ? AFTER[c.state](c) : ''));
    const row = h('div', { class: 'head-actions' });
    row.append(h('button', { type: 'button', class: 'btn btn-sm', onclick: async () => { await applyDecision(c, 'pending', {}); } }, icon('undo'), 'Voltar a pendente'));
    const next = cardsAll().find((x) => x.id !== c.id && isOpen(x) && (S.demo || !x.demo));
    if (next) row.append(h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: () => { S.ui.sel.card = next.id; S.ui.keep = next.id; S.ui.f.status = 'pending'; S.ui.f.kind = 'all'; scheduleRender(); } }, 'Próxima pendente ', icon('chevron')));
    zone.append(row);
    return zone;
  }
  if (c.state === 'expired') {
    zone.append(h('div', { class: 'lock' }, icon('clock'), h('span', null, AFTER.expired(c))));
    return zone;
  }
  if (c.state === 'invalidated') zone.append(h('div', { class: 'notice warn' }, h('strong', null, 'Aprovação invalidada. '), AFTER.invalidated(c)));
  if (c.state === 'pending' && prior && prior.status === 'deferred') zone.append(h('p', { class: 'help' }, 'Estava adiado e voltou para a fila.'));
  if (c.state === 'pending' && prior && ['adjust', 'rejected'].includes(prior.status)) {
    zone.append(h('div', { class: 'notice' }, h('strong', null, 'O agente respondeu à sua ' + (prior.status === 'adjust' ? 'nota de ajuste' : 'rejeição') + '. '), 'Leia a resposta acima e decida de novo.'));
    zone.append(savedSummary(c));
  }

  // campos que o cartão pede (por exemplo, o custo unitário)
  if (c.inputs.length) {
    zone.append(h('div', { class: 'form-grid' }, c.inputs.map((inp) => field('inp-' + c.id + '-' + inp.key, (inp.label || inp.key) + (inp.required ? ' (obrigatório)' : ''), { inputmode: inp.kind === 'money' ? 'decimal' : inp.kind === 'int' ? 'numeric' : null }, inp.hint))));
  }

  // 1) Aprovar
  const verb = c.kind === 'project' ? 'Aprovar a recomendação' : GATE_VERB[c.gate];
  const actions = h('div', { class: 'actions-grid' },
    h('button', { type: 'button', class: 'btn btn-primary', id: 'btn-approve-' + c.id, onclick: () => onApprove(c) }, icon('check'), verb),
    h('button', { type: 'button', class: 'btn', 'aria-pressed': String(st.mode === 'adjust'), onclick: () => setMode(c.id, 'adjust') }, icon('edit'), 'Ajustar'),
    h('button', { type: 'button', class: 'btn', 'aria-pressed': String(st.mode === 'defer'), onclick: () => setMode(c.id, 'defer') }, icon('clock'), 'Adiar'),
    h('button', { type: 'button', class: 'btn btn-danger', style: 'grid-column:1 / -1', 'aria-pressed': String(st.mode === 'reject'), onclick: () => setMode(c.id, 'reject') }, icon('x'), 'Rejeitar'));
  zone.append(actions);
  zone.append(h('p', { class: 'help', id: 'help-' + c.id, role: 'status' }, c.kind === 'project' ? 'Aprovar vale a recomendação como está. Para mudar algo, use Ajustar e escreva na nota.' : c.gate === 5 ? 'A campanha nasce PAUSADA. Ligar é outra decisão.' : 'Vale para a versão ' + c.version + ' deste cartão.'));

  // 2) Formulários de cada ação
  if (st.mode === 'adjust') {
    zone.append(h('div', { class: 'stack' },
      field('note-' + c.id, 'O que mudar (obrigatório)', { tag: 'textarea', rows: 3, placeholder: 'Escreva o que precisa mudar para você aprovar.' }),
      h('div', { class: 'head-actions' }, h('button', { type: 'button', class: 'btn btn-warn', onclick: () => onAdjust(c) }, 'Devolver com ajuste'), h('button', { type: 'button', class: 'btn btn-sm', onclick: () => setMode(c.id, null) }, 'Cancelar'))));
  } else if (st.mode === 'defer') {
    const can = R.canDefer(c, dec, nowMs(), P);
    let opts = can.optionsMs;
    if (can.ok && !opts) opts = P.cards.deferDays.map((d) => nowMs() + d * 86400000);
    if (!can.ok) zone.append(h('p', { class: 'help err' }, can.reason));
    else {
      zone.append(h('div', { class: 'stack' },
        h('div', { class: 'field' }, h('label', null, 'Adiar até quando?'), h('div', { class: 'seg', role: 'group', 'aria-label': 'Data do adiamento' }, opts.map((ms) => h('button', { type: 'button', 'aria-pressed': String(st.deferMs === ms), onclick: () => { st.deferMs = ms; scheduleRender(); } }, Math.round((ms - nowMs()) / 86400000) + (Math.round((ms - nowMs()) / 86400000) === 1 ? ' dia' : ' dias')))),
          h('span', { class: 'hint' }, st.deferMs ? 'Volta para a fila em ' + fmtWhen(st.deferMs) + '.' : 'Escolha uma data.'),
          can.left !== null ? h('span', { class: 'hint' }, 'Adiamentos que restam neste cartão: ' + can.left + '.') : null),
        field('note-' + c.id, 'Nota (opcional)', { tag: 'textarea', rows: 2 }),
        h('div', { class: 'head-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => onDefer(c) }, 'Adiar'), h('button', { type: 'button', class: 'btn btn-sm', onclick: () => setMode(c.id, null) }, 'Cancelar'))));
    }
  } else if (st.mode === 'reject') {
    const reasons = c.kind === 'gate' ? gateInfo.rejectReasons : PROJECT_REJECT_REASONS;
    zone.append(h('div', { class: 'stack' },
      h('div', { class: 'field' }, h('label', null, 'Motivo (um ou mais)'), h('div', { class: 'reasons', role: 'group', 'aria-label': 'Motivos da rejeição' }, reasons.map((r) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(st.reasons.includes(r)), onclick: () => { st.reasons = st.reasons.includes(r) ? st.reasons.filter((x) => x !== r) : st.reasons.concat(r); scheduleRender(); } }, r)))),
      field('note-' + c.id, 'Nota (opcional; obrigatória se o motivo for "Outro")', { tag: 'textarea', rows: 2 }),
      h('div', { class: 'head-actions' }, h('button', { type: 'button', class: 'btn btn-danger', onclick: () => onReject(c) }, 'Confirmar rejeição'), h('button', { type: 'button', class: 'btn btn-sm', onclick: () => setMode(c.id, null) }, 'Cancelar'))));
  }
  return zone;
}

function savedSummary(c) {
  const d = c.decision;
  const label = { approved: 'Aprovada', adjust: 'Devolvida com ajuste', rejected: 'Rejeitada', deferred: 'Adiada' }[d.status] || d.status;
  const lines = [h('p', { class: 'saved' }, h('b', null, label), d.decidedMs ? ' em ' + fmtWhenFull(d.decidedMs) : '', d.version !== c.version ? ' (versão ' + d.version + ')' : '')];
  if (d.note) lines.push(h('p', { class: 'saved' }, 'Sua nota: ', h('b', null, d.note)));
  if (d.reasons.length) lines.push(h('p', { class: 'saved' }, 'Motivos: ', d.reasons.join(', ')));
  const adj = Object.entries(d.adjustments);
  if (adj.length) lines.push(h('p', { class: 'saved' }, 'Você informou: ', adj.map(([k, v]) => k + ' = ' + (typeof v === 'number' && c.inputs.find((i) => i.key === k && i.kind === 'money') ? usd(v) : v)).join('; ')));
  return h('div', { class: 'stack', style: 'gap:6px' }, lines);
}

async function onApprove(c) {
  const { ok, values } = readInputs(c, true);
  const help = $('help-' + c.id);
  if (!ok) {
    if (help) { help.textContent = 'Falta preencher o que o cartão pede.'; help.className = 'help err'; }
    return;
  }
  if (c.costCents) {
    const go = await confirmDialog({
      title: verbOf(c) + '?',
      body: ['Este cartão pode gastar até ' + usd(c.costCents) + ' no pior caso.', 'Só gasta dentro dos tetos que você definiu; sem os tetos, nada roda. A aprovação vale para a versão ' + c.version + '.'],
      confirmLabel: 'Aprovar',
    });
    if (!go) return;
  }
  await applyDecision(c, 'approved', { adjustments: values, note: draft('note-' + c.id) });
}
const verbOf = (c) => (c.kind === 'project' ? 'Aprovar a recomendação' : GATE_VERB[c.gate]);
async function onAdjust(c) {
  const note = draft('note-' + c.id).trim();
  const help = $('help-' + c.id);
  if (!note) {
    setErr('note-' + c.id, '');
    if (help) { help.textContent = 'Escreva na nota o que precisa mudar.'; help.className = 'help err'; }
    return;
  }
  const { ok, values } = readInputs(c, false);
  if (!ok) return;
  await applyDecision(c, 'adjust', { note, adjustments: values });
}
async function onDefer(c) {
  const st = decState(c.id);
  if (!st.deferMs) {
    const help = $('help-' + c.id);
    if (help) { help.textContent = 'Escolha até quando adiar.'; help.className = 'help err'; }
    return;
  }
  await applyDecision(c, 'deferred', { note: draft('note-' + c.id), deferMs: st.deferMs });
}
async function onReject(c) {
  const st = decState(c.id);
  const note = draft('note-' + c.id).trim();
  const help = $('help-' + c.id);
  if (!st.reasons.length && !note) {
    if (help) { help.textContent = 'Escolha um motivo ou escreva uma nota.'; help.className = 'help err'; }
    return;
  }
  if (st.reasons.includes('Outro') && !note) {
    if (help) { help.textContent = 'Escreva na nota qual é o outro motivo.'; help.className = 'help err'; }
    return;
  }
  const go = await confirmDialog({ title: 'Rejeitar "' + c.title + '"?', body: ['O caminho deste item se encerra aqui, mas o histórico fica. Você ainda pode voltar a pendente depois.'], confirmLabel: 'Rejeitar', danger: true });
  if (!go) return;
  await applyDecision(c, 'rejected', { note, reasons: st.reasons });
}
