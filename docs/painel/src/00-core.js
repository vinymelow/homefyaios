/* ============================================================================================================
 * Núcleo: DOM sem innerHTML (INV-004: o que vem do banco é texto), estado, banco do Artifact, rota, avisos.
 * Nada aqui guarda credencial (INV-008). A página nunca executa nada fora dela: ela só grava a sua decisão.
 * ========================================================================================================== */
const STORE_TZ = 'America/Denver';
const OWNER_TZ = 'Europe/Lisbon';
const PREFS_KEY = 'homefy-painel-v5';

// ---------- DOM ----------
function add(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
  return el;
}
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v === null || v === undefined) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'selected') el[k] = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  return add(el, kids);
}
const SVG_NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
/** Texto com `código` entre crases; tudo por textContent. */
function rich(text) {
  const out = [];
  String(text === null || text === undefined ? '' : text).split('`').forEach((part, i) => {
    if (part === '') return;
    out.push(i % 2 === 1 ? h('code', null, part) : document.createTextNode(part));
  });
  return out;
}
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ICONS = {
  grid: [['rect', { x: 3, y: 3, width: 7, height: 7, rx: 1.5 }], ['rect', { x: 14, y: 3, width: 7, height: 7, rx: 1.5 }], ['rect', { x: 3, y: 14, width: 7, height: 7, rx: 1.5 }], ['rect', { x: 14, y: 14, width: 7, height: 7, rx: 1.5 }]],
  inbox: [['path', { d: 'M8 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3' }], ['path', { d: 'M9 3h6v4H9zM8 13l2.2 2.2L16 10' }]],
  pipeline: [['path', { d: 'M4 5h16M4 12h16M4 19h16' }], ['circle', { cx: 8, cy: 5, r: 2, fill: 'currentColor' }], ['circle', { cx: 15, cy: 12, r: 2, fill: 'currentColor' }], ['circle', { cx: 11, cy: 19, r: 2, fill: 'currentColor' }]],
  flask: [['path', { d: 'M9 3h6M10 3v6L4.5 19a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 9V3' }], ['path', { d: 'M7.5 15h9' }]],
  chart: [['path', { d: 'M3 3v18h18' }], ['path', { d: 'm7 14 4-4 3 3 6-7' }]],
  robot: [['rect', { x: 4, y: 7, width: 16, height: 13, rx: 3 }], ['path', { d: 'M9 7V4h6v3M9 12h.01M15 12h.01M9 16h6M2 12h2M20 12h2' }]],
  sliders: [['path', { d: 'M4 6h10M20 6h-2M4 12h4M20 12h-8M4 18h10M20 18h-2' }], ['circle', { cx: 16, cy: 6, r: 2 }], ['circle', { cx: 10, cy: 12, r: 2 }], ['circle', { cx: 16, cy: 18, r: 2 }]],
  flag: [['path', { d: 'M5 21V4m0 0h11l-1.5 4L16 12H5' }]],
  book: [['path', { d: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z' }], ['path', { d: 'M4 6h16M8 10h8M8 14h6' }]],
  check: [['path', { d: 'm5 12 4 4L19 6' }]],
  x: [['path', { d: 'm6 6 12 12M18 6 6 18' }]],
  clock: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3 2' }]],
  edit: [['path', { d: 'm15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16z' }]],
  shield: [['path', { d: 'M12 3 4 6v5c0 5 3.4 8.2 8 10 4.6-1.8 8-5 8-10V6z' }], ['path', { d: 'm9 12 2 2 4-4' }]],
  spark: [['path', { d: 'M12 3 14.5 9.5 21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z' }]],
  search: [['circle', { cx: 10.8, cy: 10.8, r: 6.8 }], ['path', { d: 'm16 16 5 5' }]],
  download: [['path', { d: 'M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4' }]],
  help: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M9.6 9a2.5 2.5 0 1 1 4.7 1.2c-.8 1.1-2.3 1.2-2.3 3M12 17h.01' }]],
  bell: [['path', { d: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4' }]],
  warn: [['path', { d: 'M12 3 2 20h20z' }], ['path', { d: 'M12 10v5M12 18h.01' }]],
  lock: [['rect', { x: 5, y: 11, width: 14, height: 10, rx: 2 }], ['path', { d: 'M8 11V8a4 4 0 0 1 8 0v3' }]],
  more: [['circle', { cx: 5, cy: 12, r: 1.5 }], ['circle', { cx: 12, cy: 12, r: 1.5 }], ['circle', { cx: 19, cy: 12, r: 1.5 }]],
  chevron: [['path', { d: 'm9 18 6-6-6-6' }]],
  dollar: [['path', { d: 'M12 3v18M16 7.5c0-1.7-1.8-3-4-3s-4 1.3-4 3 1.8 3 4 3 4 1.3 4 3-1.8 3-4 3-4-1.3-4-3' }]],
  box: [['path', { d: 'M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z' }], ['path', { d: 'M3 7.5 12 12l9-4.5M12 12v9' }]],
  undo: [['path', { d: 'M9 14 4 9l5-5' }], ['path', { d: 'M4 9h11a5 5 0 0 1 0 10h-3' }]],
};
function icon(name, extra) {
  const el = s('svg', { viewBox: '0 0 24 24', class: 'ico' + (extra ? ' ' + extra : ''), 'aria-hidden': 'true', focusable: 'false' });
  for (const [tag, attrs] of ICONS[name] || []) el.append(s(tag, attrs));
  return el;
}
function chip(text, cls, iconName, title) {
  return h('span', { class: 'chip ' + (cls || ''), title: title || null }, iconName ? icon(iconName) : null, text);
}

// ---------- Estado ----------
const R = HomefyRules;
const P = R.buildParams(DATA.limits, DATA.extra);
const S = {
  view: 'visao-geral',
  demo: true,
  demoTouched: false,
  bootMs: Date.now(),
  conn: { db: null, user: null, owner: false, ready: false, error: null, loading: true },
  db: { decisions: new Map(), cards: new Map(), products: new Map(), tests: new Map(), testdays: new Map(), perf: new Map(), replies: new Map(), limits: new Map(), rules: new Map(), activity: [] },
  mem: { demoDecisions: new Map(), demoTests: new Map(), demoDays: new Map() },
  ui: {
    sel: { card: null, phase: 1, test: null, agent: null },
    f: { status: 'pending', kind: 'all', dept: 'all', q: '', replied: false, agents: 'all', testTab: 'planos', perfTab: 'dinheiro', preset: P.test.activePreset },
    dec: {},
    drafts: {},
    openAgents: new Set(),
    collapsed: new Set(),
    keep: null,
  },
  widgets: {},
};
const nowMs = () => Date.now();
const todayStore = () => R.dayInZone(nowMs(), STORE_TZ);

function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (typeof p.demo === 'boolean') {
      S.demo = p.demo;
      S.demoTouched = true;
    }
    if (p.view && VIEWS.some((v) => v.id === p.view)) S.view = p.view;
    if (Array.isArray(p.collapsed)) S.ui.collapsed = new Set(p.collapsed.filter((x) => typeof x === 'string'));
  } catch (e) { /* sem armazenamento: tudo funciona sem lembrar */ }
}
function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ demo: S.demoTouched ? S.demo : undefined, view: S.view, collapsed: [...S.ui.collapsed] }));
  } catch (e) { /* idem */ }
}

// ---------- Formatos ----------
const usd = (c) => R.fmtMoney(c);
const usd0 = (c) => R.fmtMoney(c, { short: true });
const dtf = new Intl.DateTimeFormat('pt-BR', { timeZone: OWNER_TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const dtfFull = new Intl.DateTimeFormat('pt-BR', { timeZone: OWNER_TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtWhen = (ms) => (Number.isFinite(ms) ? dtf.format(new Date(ms)).replace(',', '') + ' (Lisboa)' : '—');
const fmtWhenFull = (ms) => (Number.isFinite(ms) ? dtfFull.format(new Date(ms)).replace(',', '') + ' (Lisboa)' : '—');
const isoToMs = (iso) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};
function ago(ms) {
  const d = nowMs() - ms;
  if (d < 90 * 1000) return 'agora';
  const min = Math.round(d / 60000);
  if (min < 60) return 'há ' + min + ' min';
  const hr = Math.round(min / 60);
  if (hr < 36) return 'há ' + hr + ' h';
  return 'há ' + Math.round(hr / 24) + ' dias';
}

// ---------- Avisos ----------
let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

/** Confirmação dentro da página (o visualizador não mostra confirm()). Devolve true/false. */
function confirmDialog({ title, body, confirmLabel, danger }) {
  return new Promise((resolve) => {
    const back = $('modal');
    const prevFocus = document.activeElement;
    const close = (v) => {
      back.classList.remove('open');
      back.replaceChildren();
      document.removeEventListener('keydown', onKey, true);
      if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true });
      resolve(v);
    };
    const ok = h('button', { class: 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), type: 'button', onclick: () => close(true) }, confirmLabel || 'Confirmar');
    const no = h('button', { class: 'btn', type: 'button', onclick: () => close(false) }, 'Voltar');
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        close(false);
      } else if (e.key === 'Tab') {
        const f = [no, ok];
        const i = f.indexOf(document.activeElement);
        e.preventDefault();
        f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
      }
    }
    back.replaceChildren(
      h('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'modal-title' },
        h('div', { class: 'modal-head' }, h('h3', { id: 'modal-title' }, title)),
        h('div', { class: 'modal-body' }, [].concat(body).map((b) => (typeof b === 'string' ? h('p', null, rich(b)) : b))),
        h('div', { class: 'modal-foot' }, no, ok)),
    );
    back.classList.add('open');
    document.addEventListener('keydown', onKey, true);
    no.focus();
  });
}

// ---------- Banco do Artifact ----------
const writeChain = new Map();
function serialWrite(path, fn) {
  const prev = writeChain.get(path) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  writeChain.set(path, next);
  return next;
}
async function retryOnce(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e && e.code === 'unavailable') {
      await sleep(300 + Math.random() * 400);
      return fn();
    }
    throw e;
  }
}
const canWrite = () => !!(S.conn.db && S.conn.owner);
const dbSet = (path, data) => serialWrite(path, () => retryOnce(() => S.conn.db.doc(path).set(data)));
const dbUpdate = (path, data) => serialWrite(path, () => retryOnce(() => S.conn.db.doc(path).update(data)));
function writeError(e) {
  const code = e && e.code;
  if (code === 'invalid_argument') return 'O banco recusou a gravação (só o dono grava).';
  if (code === 'quota_exceeded') return 'O banco da página está cheio.';
  if (code === 'resource_exhausted') return 'Muitas gravações seguidas. Espere um instante e tente de novo.';
  return 'Não consegui gravar. Tente de novo.';
}
function logActivity(text, kind, ref) {
  if (!canWrite()) return;
  const id = String(Date.now()) + '-' + Math.random().toString(36).slice(2, 7);
  dbSet('activity/' + id, { at: new Date().toISOString(), text, kind: kind || 'owner', ref: ref || '' }).catch(() => {});
}

function mapOf(snap) {
  const m = new Map();
  snap.docs.forEach((d) => {
    if (d.exists) m.set(d.id, d.data());
  });
  return m;
}
function watch(name, apply, query) {
  const col = S.conn.db.collection(name);
  const q = query ? query(col) : col;
  q.onSnapshot(
    (snap) => {
      apply(snap);
      S.conn.ready = true;
      scheduleRender();
    },
    (err) => {
      S.conn.error = err || { code: 'unknown' };
      scheduleRender();
    },
  );
}
async function connect() {
  if (!window.claude || typeof window.claude.use !== 'function') {
    S.conn.error = { code: 'no-runtime' };
    S.conn.loading = false;
    scheduleRender();
    return;
  }
  try {
    const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
    S.conn.db = db;
    S.conn.user = user;
    S.conn.owner = user ? !!(await user.isOwner()) : false;
    S.conn.loading = false;
    if (!db) {
      S.conn.error = { code: 'no-db' };
      scheduleRender();
      return;
    }
    for (const name of ['decisions', 'cards', 'products', 'tests', 'testdays', 'perf', 'replies', 'limits', 'rules']) {
      watch(name, (snap) => {
        S.db[name] = mapOf(snap);
      });
    }
    watch(
      'activity',
      (snap) => {
        S.db.activity = snap.docs.filter((d) => d.exists).map((d) => ({ id: d.id, ...d.data() }));
      },
      (col) => col.orderBy('at', 'desc').limit(30),
    );
  } catch (e) {
    S.conn.error = e || { code: 'unknown' };
    S.conn.loading = false;
    scheduleRender();
  }
}

// ---------- Rota e desenho ----------
let raf = 0;
function scheduleRender() {
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    renderAll();
  });
}
/** Reconstrói um contêiner sem perder o foco do campo em que a pessoa está digitando. */
function swap(container, ...kids) {
  const ae = document.activeElement;
  const id = ae && ae.id && container.contains(ae) ? ae.id : null;
  const range = id && typeof ae.selectionStart === 'number' ? [ae.selectionStart, ae.selectionEnd] : null;
  container.replaceChildren(...kids.flat(Infinity).filter(Boolean));
  if (id) {
    const n = document.getElementById(id);
    if (n) {
      n.focus({ preventScroll: true });
      if (range && n.setSelectionRange) {
        try { n.setSelectionRange(range[0], range[1]); } catch (e) { /* tipos sem seleção */ }
      }
    }
  }
}
/** Campo de texto com rascunho que sobrevive ao redesenho. */
function field(id, label, props, hint) {
  const input = props.tag === 'textarea' ? h('textarea', { id, rows: props.rows || 3, placeholder: props.placeholder || null }) : h('input', { id, type: props.type || 'text', inputmode: props.inputmode || null, placeholder: props.placeholder || null, autocomplete: 'off' });
  input.value = S.ui.drafts[id] !== undefined ? S.ui.drafts[id] : props.value || '';
  input.addEventListener('input', () => {
    S.ui.drafts[id] = input.value;
    if (props.oninput) props.oninput(input.value);
  });
  return h('div', { class: 'field' }, h('label', { for: id }, label), input, h('span', { class: 'hint' }, hint || ''), h('span', { class: 'err', id: id + '-err', role: 'alert' }));
}
const draft = (id) => (S.ui.drafts[id] !== undefined ? S.ui.drafts[id] : '');
function setErr(id, msg) {
  const e = $(id + '-err');
  if (e) e.textContent = msg || '';
}

// ---------- Rótulos de estado ----------
const CARD_STATE = {
  pending: ['Pendente', 's-pending', 'clock'],
  approved: ['Aprovada', 's-approved', 'check'],
  adjust: ['Devolvida com ajuste', 's-adjust', 'edit'],
  rejected: ['Rejeitada', 's-rejected', 'x'],
  deferred: ['Adiada', 's-deferred', 'clock'],
  expired: ['Vencida: nada aconteceu', 's-expired', 'clock'],
  invalidated: ['Aprovação invalidada', 's-invalidated', 'warn'],
};
const VERDICT_LABEL = {
  NO_DATA: ['Sem dados', 'wait'],
  INVALID_PLAN: ['Plano incompleto', 'warn'],
  WAIT_MIN_READ: ['Lendo', 'wait'],
  CONTINUE: ['Em teste', 'wait'],
  KILL_FAST: ['Pausar agora', 'stop'],
  KILL: ['Pausar', 'stop'],
  END_BUDGET: ['Encerrar: teto', 'stop'],
  END_WINDOW: ['Encerrar: janela', 'warn'],
  GRADUATE: ['Candidato a escala', 'go'],
  SUCCESS_HELD: ['Sucesso retido', 'warn'],
  SCALE_STEP: ['Pode subir', 'go'],
  SCALE_BLOCKED: ['Escala bloqueada', 'warn'],
  HOLD: ['Manter', 'wait'],
};
const verdictChip = (v) => {
  const [label, sev] = VERDICT_LABEL[v.state] || [v.state, 'wait'];
  return chip(label, 's-' + sev, sev === 'stop' ? 'x' : sev === 'go' ? 'check' : sev === 'warn' ? 'warn' : 'clock');
};
