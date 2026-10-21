/* ============================================================================================================
 * Regras e métricas (T-527): o que VOCÊ define para o garimpo (filtros do Winning Hunter), para os anúncios (orçamento, teto e
 * métricas) e para a mídia gerada por IA (página × anúncios). Nada nasce pronto: o valor do pacote é só uma referência a conferir.
 * O painel registra "definido no painel" até eu aplicar no arquivo e no Alfred, com passkey (G-115, G-160). As definições estão em
 * rules-defs.json; as contas (validar, formatar) são de rules.js.
 * ========================================================================================================== */
const RULE_GROUPS = DATA.ruleDefs.groups.map((g) => ({
  ...g,
  sections: g.sections.map((s) => ({
    ...s,
    defs: s.defs.map((d) => {
      if (!d.live) return d;
      const live = LIVE_LIMITS.find((l) => l.key === d.key);
      return { ...live, store: 'limits', live: true, rel: d.rel || live.rel || [], scope: g.scope };
    }).map((d) => ({ scope: g.scope, ...d })),
  })),
}));
const RULE_DEFS = RULE_GROUPS.flatMap((g) => g.sections.flatMap((s) => s.defs));
const ruleDef = (key) => RULE_DEFS.find((d) => d.key === key);

/** O valor que o dono definiu (`null` = não definido ou limpo). */
function ruleStored(def) {
  const doc = (def.store === 'limits' ? S.db.limits : S.db.rules).get(def.key);
  if (!doc) return null;
  if (def.kind === 'multi') return Array.isArray(doc.value) && doc.value.length ? doc.value : null;
  return Number.isFinite(doc.value) ? doc.value : null;
}
function ruleRef(def) {
  if (!def.ref) return null;
  const v = ((DATA.limits || {})[def.ref[0]] || {})[def.ref[1]];
  if (!Number.isFinite(v)) return null;
  return def.kind === 'ratio' ? Math.round(v * 10000) : v;
}
/** Em centavos, para comparar dinheiro de unidades diferentes (micro-dólares do custo de IA contra centavos). */
const ruleComparable = (def, v) => (def.kind === 'micros' ? R.microsToCents(v) : v);
function ruleDefinedCount() {
  return RULE_DEFS.filter((d) => ruleStored(d) !== null).length;
}
/** Confere o valor contra os valores amarrados (o mínimo não passa do máximo; o teto da página não passa do geral). Só vale o que já foi definido. */
function ruleRelError(def, value) {
  for (const rel of def.rel || []) {
    const other = ruleDef(rel.key);
    const ov = other ? ruleStored(other) : null;
    if (ov === null) continue;
    const a = ruleComparable(def, value);
    const b = ruleComparable(other, ov);
    if (rel.op === 'le' && a > b) return 'Não pode passar de "' + other.label + '" (' + R.ruleDisplay(other, ov) + ').';
    if (rel.op === 'ge' && a < b) return 'Não pode ficar abaixo de "' + other.label + '" (' + R.ruleDisplay(other, ov) + ').';
  }
  return '';
}

const ruleInputId = (def) => 'rule-' + def.key.replace(/[^a-z0-9]/gi, '-');
function ruleKindHint(def) {
  return def.kind === 'cents' || def.kind === 'micros' ? 'US$' : def.kind === 'ratio' ? '×' : def.kind === 'pct' ? '%' : 'número';
}

async function saveRule(def, clear) {
  const id = ruleInputId(def);
  const err = $(id + '-err');
  const fail = (m) => { if (err) err.textContent = m; };
  fail('');
  if (!canWrite()) { toast('Só o dono grava.'); return; }
  let value = null;
  if (!clear) {
    const raw = def.kind === 'multi' ? (S.ui.drafts[id] !== undefined ? S.ui.drafts[id] : ruleStored(def) || []) : draft(id);
    const r = R.ruleValue(def, raw);
    if (r.error) { fail(r.error); return; }
    value = r.value;
    const bad = ruleRelError(def, value);
    if (bad) { fail(bad); return; }
  }
  const spends = def.kind === 'cents' || def.kind === 'micros';
  const shown = clear ? 'não definido' : R.ruleDisplay(def, value);
  const body = clear
    ? [spends ? 'Sem o teto definido, o que gasta com ele não acontece (INV-011).' : 'Em branco = sem este filtro.', 'Fica "definido no painel" até eu aplicar.']
    : [spends ? (value === 0 ? 'Zero desliga o que gasta com este teto.' : 'Isso autoriza gastar até ' + shown + ' (' + def.unit + ').') : 'Vale a partir do próximo lote ou plano, depois que eu aplicar.', 'Fica "definido no painel" até eu aplicar no arquivo e no Alfred, com a sua passkey.'];
  const go = await confirmDialog({ title: (clear ? 'Limpar "' : 'Definir "') + def.label + (clear ? '"?' : '" em ' + shown + '?'), body, confirmLabel: clear ? 'Limpar' : 'Definir ' + shown });
  if (!go) return;
  try {
    const path = (def.store === 'limits' ? 'limits/' : 'rules/') + def.key;
    await dbSet(path, { key: def.key, value, setAt: new Date().toISOString() });
    logActivity(clear ? 'Você limpou "' + def.label + '".' : 'Você definiu "' + def.label + '" em ' + shown + '.', 'owner', def.key);
    delete S.ui.drafts[id];
    toast(clear ? 'Regra limpa no painel.' : 'Regra definida no painel.');
  } catch (e) { toast(writeError(e)); }
}

function ruleInput(def) {
  const id = ruleInputId(def);
  if (def.kind === 'multi') {
    const picked = new Set(S.ui.drafts[id] !== undefined ? S.ui.drafts[id] : ruleStored(def) || []);
    return h('div', { role: 'group', 'aria-label': def.label, style: 'display:flex;gap:10px;flex-wrap:wrap' }, def.choices.map(([v, label]) => {
      const box = h('input', { type: 'checkbox', id: id + '-' + v, checked: picked.has(v) });
      box.addEventListener('change', () => {
        const next = new Set(S.ui.drafts[id] !== undefined ? S.ui.drafts[id] : ruleStored(def) || []);
        if (box.checked) next.add(v); else next.delete(v);
        S.ui.drafts[id] = [...next];
      });
      return h('label', { style: 'display:inline-flex;gap:6px;align-items:center' }, box, label);
    }));
  }
  return miniInput(id, 'Novo valor para ' + def.label, ruleKindHint(def), def.kind === 'int' || def.kind === 'pct' ? 'numeric' : 'decimal');
}

function ruleRow(def) {
  const owner = S.conn.owner;
  const stored = ruleStored(def);
  const ref = ruleRef(def);
  const id = ruleInputId(def);
  const doc = (def.store === 'limits' ? S.db.limits : S.db.rules).get(def.key);
  const spends = def.kind === 'cents' || def.kind === 'micros';
  const empty = spends ? chip('Não definido', 's-stop', 'warn') : def.scope === 'filter' ? chip('Sem filtro', 's-wait') : chip('Não definido', 's-wait');
  return h('tr', null,
    h('td', null, def.label, h('span', { class: 'sub' }, def.why), h('span', { class: 'sub mono' }, def.key + (def.unit ? ' · ' + def.unit : ''))),
    h('td', { class: 'n' }, stored === null ? empty : [h('b', null, R.ruleDisplay(def, stored)), h('span', { class: 'sub' }, doc && doc.appliedAt ? 'aplicado' : 'definido no painel, falta eu aplicar')]),
    h('td', { class: 'n' }, ref === null ? '—' : [R.ruleDisplay(def, ref), h('span', { class: 'sub' }, 'referência a confirmar')]),
    h('td', null, owner ? h('div', { style: 'display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap' },
      h('div', { style: def.kind === 'multi' ? '' : 'min-width:110px' }, ruleInput(def), h('span', { class: 'field-err', id: id + '-err', role: 'alert', style: 'color:var(--red);font-size:12px;display:block' })),
      h('button', { type: 'button', class: 'btn', onclick: () => saveRule(def, false) }, 'Definir'),
      stored !== null ? h('button', { type: 'button', class: 'btn', onclick: () => saveRule(def, true) }, 'Limpar') : null) : h('span', { class: 'dim' }, 'Só o dono define')));
}

function renderRules(root) {
  const total = RULE_DEFS.length;
  const defined = ruleDefinedCount();
  add(root, [
    pageHead('Governança', 'Regras e métricas', 'O que você quer que os agentes procurem, quanto podem gastar e quando devem parar. Nada nasce pronto: o número do pacote é só uma referência. ' + defined + ' de ' + total + ' definidos.', null),
    ...RULE_GROUPS.map((g) => h('section', { class: 'panel', style: 'margin-bottom:16px', 'aria-labelledby': 'rg-' + g.id },
      h('div', { class: 'panel-head' }, h('div', null, h('h3', { id: 'rg-' + g.id }, g.title), h('p', null, rich(g.short + '. ' + g.intro)))),
      g.sections.map((s) => [
        h('div', { class: 'panel-pad', style: 'padding-bottom:0' }, h('h4', null, s.title)),
        h('div', { class: 'table-wrap' }, h('table', { class: 'data-table' },
          h('thead', null, h('tr', null, ['Regra', 'Seu valor', 'Referência do pacote', S.conn.owner ? 'Definir' : ''].map((x, i) => h('th', { class: i === 1 || i === 2 ? 'n' : '' }, x)))),
          h('tbody', null, s.defs.map(ruleRow)))),
      ]))),
    h('p', { class: 'dim', style: 'font-size:13px' }, 'Os valores ficam "definidos no painel" até eu aplicá-los (arquivo e Alfred, com passkey). O painel nunca gasta, cria nem muda nada fora dele.'),
  ]);
}
