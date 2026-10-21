/* ============================================================================================================
 * Autonomia e limites: o nível de autonomia, o modo sombra, a tabela de ações, o kill switch e os tetos de gasto.
 * Os tetos que você define aqui ficam "definidos no painel" até eu aplicá-los no arquivo e no sistema (com passkey).
 * ========================================================================================================== */
const LEVELS = [
  ['L0', 'Só sugerir', 'Modo manual. Os agentes propõem e você aplica tudo, na loja e nos anúncios.'],
  ['L1', 'Rascunhos', 'O sistema escreve rascunhos que você aprova antes de qualquer escrita.'],
  ['L2', 'Automático de baixo risco', 'Ações de baixo risco e reversíveis, sempre com evento no Ledger.'],
  ['L3', 'Anúncios dentro do envelope', 'Criar e ajustar anúncios dentro do envelope, ainda com tetos e kill switch.'],
  ['L4', 'Completo', 'Autonomia plena dentro das políticas. Só depois de provas formais e da sua autorização explícita.'],
];
const ACTION_TYPES = [
  ['Leitura de dados e pesquisa', 'Só leitura, com ferramentas de lista fechada. Falha nunca vira permissão.', 'Já é assim'],
  ['Gerar análise, copy, HTML, brief, ativos e roteiros', 'Pode produzir rascunhos dentro do orçamento, com a auditoria adequada.', 'Rascunhos, sempre com o A5 antes'],
  ['Escrever conteúdo de produto em rascunho', 'Só pelo X1, com política válida e cópia de segurança.', 'Você aplica (modo manual)'],
  ['Publicar página de produto', 'Aprovação humana no início; autonomia futura só com critérios formais.', 'Porta 4, sempre sua'],
  ['Criar campanhas, conjuntos e anúncios', 'Nascem pausados; teto e proposta registrados.', 'Você cria o rascunho pausado'],
  ['Ativar campanha paga', 'Aprovação humana obrigatória no começo.', 'Sempre sua'],
  ['Pausar anúncio por regra de segurança', 'Pode ser liberado pela política porque reduz risco; sempre auditado.', 'Você pausa; o painel diz quando'],
  ['Alterar orçamento', 'Nunca passa do teto; autonomia futura exige histórico e frequência limitada.', 'Você aplica o passo'],
  ['Preço, pagamentos, fornecedor, reembolso, cancelamento, apagar dados', 'Humano por padrão. Nada irreversível ou financeiro sem ADR e aprovação explícita.', 'Sempre seu'],
  ['Publicar tema ou editar Liquid', 'Pipeline separado, sempre com aprovação humana explícita.', 'Nada é feito (D-14)'],
];

function miniInput(id, ariaLabel, placeholder, mode) {
  const el = h('input', { id, class: 'inp', type: 'text', inputmode: mode || 'decimal', placeholder: placeholder || '', 'aria-label': ariaLabel, autocomplete: 'off' });
  el.value = draft(id);
  el.addEventListener('input', () => { S.ui.drafts[id] = el.value; });
  return el;
}

async function setLimit(def, id) {
  const raw = draft(id).trim();
  const err = $(id + '-err');
  const fail = (m) => { if (err) err.textContent = m; };
  fail('');
  let value = null;
  if (def.kind === 'int') value = R.toInt(raw);
  else {
    const cents = R.toCents(raw);
    value = cents === null ? null : def.kind === 'micros' ? R.centsToMicros(cents) : cents;
  }
  if (value === null) { fail(def.kind === 'int' ? 'Digite um número inteiro de minutos.' : 'Digite o valor em dólares, por exemplo 6,00.'); return; }
  if (value < def.min || value > def.max) { fail('Fora da faixa aceita: de ' + limitDisplay(def, def.min) + ' a ' + limitDisplay(def, def.max) + '.'); return; }
  if (!canWrite()) { toast('Só o dono grava.'); return; }
  const shown = limitDisplay(def, value);
  const go = await confirmDialog({
    title: 'Definir "' + def.label + '" em ' + shown + '?',
    body: [value === 0 ? 'Zero desliga o que gasta com este teto.' : 'Isso autoriza gastar até ' + shown + ' (' + def.unit + ').', 'O valor fica "definido no painel" até eu aplicá-lo: no arquivo limits.yaml e, no sistema vivo, pela rota de limites com a sua passkey. Você pode mudar quando quiser.'],
    confirmLabel: 'Definir ' + shown,
  });
  if (!go) return;
  try {
    await dbSet('limits/' + def.key, { key: def.key, value, setAt: new Date().toISOString() });
    logActivity('Você definiu "' + def.label + '" em ' + shown + '.', 'owner', def.key);
    delete S.ui.drafts[id];
    toast('Teto definido no painel.');
  } catch (e) { toast(writeError(e)); }
}

function limitsTable() {
  const owner = S.conn.owner;
  return h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' },
    h('thead', null, h('tr', null, ['Limite', 'Onde vale', 'Seu valor', 'Referência do pacote', owner ? 'Definir' : ''].map((x, i) => h('th', { class: i === 2 || i === 3 ? 'n' : '' }, x)))),
    h('tbody', null, LIVE_LIMITS.map((def) => {
      const doc = S.db.limits.get(def.key);
      const val = doc && Number.isFinite(doc.value) ? doc.value : null;
      const applied = doc && doc.appliedAt;
      const ref = limitRef(def);
      const id = 'lim-' + def.key.replace(/[^a-z0-9]/gi, '-');
      return h('tr', null,
        h('td', null, def.label, h('span', { class: 'sub' }, def.why)),
        h('td', null, def.where, h('span', { class: 'sub mono' }, def.key)),
        h('td', { class: 'n' }, val === null ? chip('Não definido', 's-stop', 'warn') : [h('b', null, limitDisplay(def, val)), h('span', { class: 'sub' }, applied ? 'aplicado' : 'definido no painel, falta eu aplicar')]),
        h('td', { class: 'n' }, ref === null ? '—' : [limitDisplay(def, ref), h('span', { class: 'sub' }, 'referência a confirmar')]),
        h('td', null, owner ? h('div', { style: 'display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap' }, h('div', { style: 'min-width:110px' }, miniInput(id, 'Novo valor para ' + def.label, def.kind === 'int' ? 'minutos' : 'US$', def.kind === 'int' ? 'numeric' : 'decimal'), h('span', { class: 'err', id: id + '-err', role: 'alert', style: 'display:block;font-size:12.5px;color:var(--red)' })), h('button', { type: 'button', class: 'btn btn-sm', onclick: () => setLimit(def, id) }, 'Definir')) : null));
    }))));
}

function renderAutonomy(root, cards) {
  const level = String((DATA.limits.autonomy || {}).level || 'L0');
  const shadow = shadowFor(cards);
  const proj = cards.filter((c) => c.kind === 'project' && c.decision && c.decision.status !== 'pending');
  const projAgree = proj.filter((c) => c.decision.status === 'approved').length;
  const quiet = (DATA.limits.autonomy || {}).quiet_hours_owner || {};
  const ladder = h('ol', { class: 'step-list' }, LEVELS.map(([id, name, text]) => h('li', { 'aria-current': id === level ? 'true' : null, style: id === level ? 'background:var(--blue-2);border-radius:10px;padding-inline:8px' : null },
    h('span', { class: 'who' }, id), h('span', null, h('b', null, name, id === level ? [' ', chip('Nível atual', 's-info')] : null), h('span', { class: 'd' }, text)))));
  const bar = (label, pct, foot) => h('div', { class: 'bar-wrap' }, h('div', { class: 'bar-label' }, h('span', null, label), h('b', null, foot)), h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.min(100, Math.round(pct)), 'aria-label': label }, h('span', { style: 'width:' + Math.min(100, Math.round(pct)) + '%' })));
  const d18 = S.db.decisions.get('D-18');
  const d19 = S.db.decisions.get('D-19');
  const d12 = S.db.decisions.get('D-12');

  add(root, [
    pageHead('Governança', 'Autonomia e limites', 'Quanto o sistema pode fazer sozinho e até onde pode gastar. Tudo começa no nível mais seguro; subir de nível exige provas, nunca opinião.', null),
    h('div', { class: 'grid-2' },
      h('section', { class: 'panel', 'aria-labelledby': 'au-level' }, panelHead('Nível de autonomia', 'Escada de L0 a L4 (limits.yaml). Hoje: ' + level + '.'), h('div', { class: 'panel-pad' }, ladder)),
      h('section', { class: 'panel', 'aria-labelledby': 'au-shadow' },
        panelHead('Modo sombra: o que falta para subir', 'O handoff §8.3 pede ' + P.shadow.days + ' dias de propostas, concordância de ' + P.shadow.agreementPct + '% ou mais com as suas decisões e nenhuma violação de limite.'),
        h('div', { class: 'panel-pad stack' },
          bar('Dias com decisões de operação', (100 * shadow.days) / P.shadow.days, shadow.days + ' de ' + P.shadow.days),
          bar('Concordância com a recomendação do agente', shadow.pct === null ? 0 : (100 * shadow.pct) / P.shadow.agreementPct, shadow.pct === null ? 'sem decisões' : shadow.pct + '% (meta ' + P.shadow.agreementPct + '%)'),
          h('p', { class: 'dim', style: 'font-size:13px' }, shadow.n ? shadow.n + ' decisões de operação contadas' + (shadow.smallSample ? '; com menos de ' + P.shadow.minN + ' o percentual prova pouco' : '') + '. Ajustar conta como discordância. Cartões de exemplo não entram.' : 'Ainda não há decisões de cartões de operação reais. As decisões de projeto não contam aqui.'),
          proj.length ? h('p', { class: 'dim', style: 'font-size:13px' }, 'Por curiosidade: nas ' + proj.length + ' decisões de projeto já respondidas, ' + projAgree + ' aprovaram a recomendação.') : null))),
    h('section', { class: 'panel', style: 'margin-top:16px', 'aria-labelledby': 'au-limits' },
      h('div', { class: 'panel-head' }, h('div', null, h('h3', { id: 'au-limits' }, 'Tetos de gasto'), h('p', null, 'Sem o teto definido, a ação que gasta dinheiro não acontece (INV-011). Nenhum valor nasce pronto: o do pacote é só uma referência a confirmar.')), chip(limitsDefinedCount() + ' de ' + LIVE_LIMITS.length + ' definidos', limitsDefinedCount() === LIVE_LIMITS.length ? 's-ok' : 's-warn')),
      limitsTable(),
      h('div', { class: 'panel-pad', style: 'border-top:1px solid var(--line)' }, h('p', { class: 'dim', style: 'font-size:13px' }, 'Os três de IA e vídeo juntos autorizam o gasto com vídeo (D-13); sem qualquer um nenhum vídeo é gerado. Os de anúncio entram no Alfred com o M6. Dinheiro é guardado em centavos inteiros; o custo por produto, em micro-dólares.'))),
    h('div', { class: 'grid-2', style: 'margin-top:16px' },
      h('section', { class: 'panel' }, panelHead('Por tipo de ação (handoff §14)', 'A autonomia é por tipo de ação, não um nível único para tudo.'),
        h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' }, h('thead', null, h('tr', null, ['Ação', 'Regra-alvo', 'Hoje (L0)'].map((x) => h('th', null, x)))), h('tbody', null, ACTION_TYPES.map((r) => h('tr', null, h('td', null, r[0]), h('td', null, r[1]), h('td', null, r[2]))))))),
      h('div', { class: 'stack' },
        h('section', { class: 'panel' }, panelHead('Kill switch em três níveis', 'Sempre visível no Jarvis. Subir é um toque; descer pede passkey.'),
          h('div', { class: 'panel-pad' }, h('ul', { class: 'step-list' }, [['1', 'Pausar escala', 'Bloqueia aumentos de orçamento.'], ['2', 'Pausar anúncios', 'Pede a pausa dos anúncios ativos pelo executor seguro, sem esperar aprovação.'], ['3', 'Congelar o Alfred', 'Nenhum executor aceita propostas novas.']].map((r) => h('li', null, h('span', { class: 'who' }, 'N' + r[0]), h('span', null, h('b', null, r[1]), h('span', { class: 'd' }, r[2]))))),
            h('p', { class: 'dim', style: 'font-size:13px;margin-top:8px' }, 'Gatilhos automáticos: gasto acima do teto, falha ou atraso de métricas, divergência de rastreamento, erro de API ou dado incerto. Nenhum agente nem instrução sem autenticação baixa o nível. O botão fica no Jarvis, não aqui.'))),
        h('section', { class: 'panel' }, panelHead('Parâmetros que o painel propõe', 'Números que nenhum documento traz. Valem aqui até a sua resposta.'),
          h('div', { class: 'panel-pad' }, h('dl', { class: 'kv' },
            h('div', null, h('dt', null, 'Adiar'), h('dd', null, P.cards.deferDays.join(', ') + ' dias; no máximo ' + P.cards.deferMax + ' vezes; nunca além do prazo', ' ', decisionChip('D-19'))),
            h('div', null, h('dt', null, 'Dado velho'), h('dd', null, 'mais de ' + P.test.staleHours + ' h sem leitura não libera escala')),
            h('div', null, h('dt', null, 'Regras de teste'), h('dd', null, 'Em uso: ' + P.test.presets[P.test.activePreset].label + ' ', decisionChip('D-18'))),
            h('div', null, h('dt', null, 'Cartões por dia'), h('dd', null, 'no máximo ' + ((DATA.limits.autonomy || {}).cards_per_day_max || '—'))),
            h('div', null, h('dt', null, 'Janelas dos cartões'), h('dd', null, ((DATA.channels || {}).card_windows_owner || []).join(' e ') + ' (Lisboa); o briefing das ' + (((DATA.channels || {}).briefing_times_owner || [])[0] || '—') + ' só informa ', decisionChip('D-12'))),
            h('div', null, h('dt', null, 'Silêncio'), h('dd', null, (quiet.from || '—') + ' às ' + (quiet.to || '—') + ' (Lisboa), só cartões críticos ', decisionChip('D-12'))))))),
    ),
  ]);
}
