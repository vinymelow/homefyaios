/* ============================================================================================================
 * Dados: junta o que veio do banco (reais) com os exemplos (só em memória, sempre marcados) e deriva os estados.
 * ========================================================================================================== */
const STATUS_GROUPS = { pending: ['pending', 'invalidated'], deferred: ['deferred'], adjust: ['adjust'], decided: ['approved', 'rejected'], expired: ['expired'] };
const inGroup = (card, g) => g === 'all' || (STATUS_GROUPS[g] || []).includes(card.state);
const isOpen = (card) => STATUS_GROUPS.pending.includes(card.state);

/**
 * Departamentos: os blocos em que as aprovações se agrupam (`pipeline.json`, na ordem dos sete passos do dono). Um cartão de projeto traz o seu `dept`;
 * um cartão de operação (porta 1 a 6) herda o departamento da porta. Cartão sem departamento conhecido não some: cai em "Sem departamento".
 */
const DEPTS = DATA.pipeline.departments;
const DEPT_BY_ID = new Map(DEPTS.map((d) => [d.id, d]));
const GATE_DEPT = new Map(DEPTS.flatMap((d) => d.gates.map((g) => [g, d.id])));
const OTHER_DEPT = { id: 'outros', n: 99, name: 'Sem departamento', short: 'Cartões que ainda não têm departamento', icon: 'help', agents: [], gates: [], goal: '' };
const deptOf = (card) => DEPT_BY_ID.get(card.dept) || OTHER_DEPT;

function decisionView(d) {
  return {
    status: d.status,
    version: Number.isInteger(d.version) ? d.version : 1,
    note: typeof d.note === 'string' ? d.note : '',
    decidedMs: isoToMs(d.decidedAt),
    deferUntilMs: isoToMs(d.deferUntil),
    deferCount: Number.isInteger(d.deferCount) ? d.deferCount : 0,
    adjustments: d.adjustments && typeof d.adjustments === 'object' ? d.adjustments : {},
    reasons: Array.isArray(d.reasons) ? d.reasons : [],
  };
}

function projectCard(d) {
  return {
    id: d.id, kind: 'project', gate: null, demo: false, title: d.title, area: d.area, dept: d.dept || null, simple: d.simple || '', ask: d.ask, today: d.today, rec: d.rec, fallback: d.fallback, refs: d.refs,
    version: 1, expiresAtMs: null, createdMs: null, numbers: [], inputs: [], missing: [], evidence: [], costCents: null, productId: null, createdBy: 'Claude', recStatus: null, appliedMs: null,
    // O que foi feito com a resposta do dono; só vale enquanto a decisão gravada ainda é a que foi aplicada.
    applied: d.applied || '', appliedFor: d.answered ? d.answered.status : null,
  };
}
function gateCard(id, c, demo) {
  const gate = Number.isInteger(c.gate) && c.gate >= 1 && c.gate <= 6 ? c.gate : 1;
  return {
    id, kind: 'gate', gate, demo, productId: c.productId || null, title: String(c.title || id), area: 'Porta ' + gate, dept: GATE_DEPT.get(gate) || null, simple: c.simple || '', summary: c.summary || '',
    numbers: Array.isArray(c.numbers) ? c.numbers : [], rec: ['approved', 'rejected', 'deferred'].includes(c.rec) ? c.rec : null, recWhy: c.recWhy || '', risk: c.risk || '',
    missing: Array.isArray(c.missing) ? c.missing : [], inputs: Array.isArray(c.inputs) ? c.inputs : [], evidence: Array.isArray(c.evidence) ? c.evidence : [],
    costCents: Number.isInteger(c.costCents) ? c.costCents : null, version: Number.isInteger(c.version) && c.version > 0 ? c.version : 1,
    expiresAtMs: demo ? (Number.isFinite(c.expiresInHours) ? S.bootMs + c.expiresInHours * 3600000 : null) : isoToMs(c.expiresAt),
    createdMs: demo ? S.bootMs - 2 * 3600000 : isoToMs(c.createdAt), createdBy: c.createdBy || '', appliedMs: isoToMs(c.appliedAt), appliedNote: c.appliedNote || '',
  };
}
function cardsAll() {
  const out = DATA.decisions.map(projectCard);
  for (const [id, c] of S.db.cards) out.push(gateCard(id, c, false));
  if (S.demo) for (const c of DATA.demo.cards) out.push(gateCard(c.id, c, true));
  const now = nowMs();
  for (const c of out) {
    const rep = c.demo ? null : S.db.replies.get(c.id);
    c.replies = rep && Array.isArray(rep.items) ? rep.items : [];
    c.lastReplyMs = c.replies.reduce((m, r) => Math.max(m, isoToMs(r.at) || 0), 0) || null;
    const dec = c.demo ? S.mem.demoDecisions.get(c.id) : S.db.decisions.get(c.id);
    c.decision = dec ? decisionView(dec) : null;
    c.state = R.cardState({ version: c.version, expiresAtMs: c.expiresAtMs, lastReplyMs: c.lastReplyMs }, c.decision, now);
  }
  out.sort((a, b) => {
    const open = Number(isOpen(b)) - Number(isOpen(a));
    if (open) return open;
    if (a.demo !== b.demo) return a.demo ? 1 : -1;
    const ea = a.expiresAtMs === null ? Infinity : a.expiresAtMs;
    const eb = b.expiresAtMs === null ? Infinity : b.expiresAtMs;
    if (ea !== eb) return ea - eb;
    if (a.kind !== b.kind) return a.kind === 'gate' ? -1 : 1;
    return a.id < b.id ? -1 : 1;
  });
  return out;
}
const cardById = (id) => cardsAll().find((c) => c.id === id) || null;
const realOpen = (cards) => cards.filter((c) => !c.demo && isOpen(c));

// ---------- Produtos ----------
function productsAll() {
  const out = [];
  const norm = (id, p, demo) => ({
    id, demo, name: String(p.name || id), category: p.category || '', stage: Math.min(6, Math.max(1, Number.isInteger(p.stage) ? p.stage : 1)),
    state: p.state || 'working', note: p.note || '', score: Number.isFinite(p.score) ? p.score : null, decision: p.decision || '', updatedMs: demo ? S.bootMs : isoToMs(p.updatedAt),
  });
  for (const [id, p] of S.db.products) out.push(norm(id, p, false));
  if (S.demo) for (const p of DATA.demo.products) out.push(norm(p.id, p, true));
  return out;
}
/** Estado mostrado: com cartão aberto, o item espera por você; o resto vem do que o agente gravou. */
function productState(p, cards) {
  const open = cards.filter((c) => c.productId === p.id && isOpen(c));
  if (open.length && !['rejected', 'done', 'archived'].includes(p.state)) return { id: 'waiting', label: 'Aguardando você', cls: 's-pending', card: open[0] };
  const map = { working: ['Em andamento', 's-info'], rework: ['A reescrever', 's-warn'], blocked: ['Bloqueado', 's-stop'], paused: ['Pausado', 's-wait'], done: ['Concluído', 's-ok'], rejected: ['Rejeitado', 's-stop'], archived: ['Arquivado', 's-wait'] };
  const m = map[p.state] || map.working;
  return { id: p.state, label: m[0], cls: m[1], card: null };
}

// ---------- Testes ----------
const dayOffset = (offset) => R.addDays(todayStore(), offset);
function testsAll() {
  const out = [];
  const build = (id, t, demo) => {
    const phase = t.phase === 'scale' ? 'scale' : 'test';
    const env = R.envelope(t.envelope || {}, P);
    const plan = {
      beCpaCents: env.ok ? env.beCpaCents : Number.isInteger(t.beCpaCents) ? t.beCpaCents : null,
      targetCpaCents: env.ok ? env.targetCpaCents : Number.isInteger(t.targetCpaCents) ? t.targetCpaCents : null,
      maxTestBudgetCents: phase === 'scale' ? null : env.ok ? env.maxTestBudgetCents : Number.isInteger(t.maxTestBudgetCents) ? t.maxTestBudgetCents : null,
      atcBelowMedian: t.atcBelowMedian === true || t.atcBelowMedian === false ? t.atcBelowMedian : null,
      dailyBudgetCents: Number.isInteger(t.dailyBudgetCents) ? t.dailyBudgetCents : null,
      lastBudgetChangeAtMs: demo ? (Number.isFinite(t.lastChangeOffsetHours) ? S.bootMs + t.lastChangeOffsetHours * 3600000 : null) : isoToMs(t.lastBudgetChangeAt),
    };
    // O teto que a regra aplica ao teste (o do plano só aperta); a escala não tem teto de teste.
    plan.capCents = phase === 'scale' ? null : R.testBudgetCap(plan, P);
    // O alvo de CPA que a regra aceita: o do plano só aperta (um alvo acima do que a regra permite não vale).
    if (Number.isInteger(plan.beCpaCents) && plan.beCpaCents > 0) plan.targetCpaCents = R.effectiveTarget(plan, P);
    let rows = [];
    if (demo) {
      rows = (t.rows || []).map((r) => ({ date: dayOffset(r.offset), spendCents: r.spendCents, purchases: r.purchases, metaPurchases: r.metaPurchases }));
      for (const r of S.mem.demoDays.get(id) || []) rows.push(r);
    } else {
      for (const d of S.db.testdays.values()) if (d.testId === id) rows.push({ date: d.date, spendCents: d.spendCents, purchases: d.purchases, metaPurchases: Number.isInteger(d.metaPurchases) ? d.metaPurchases : undefined });
    }
    // Quem julga recebe as linhas como vieram: descartar a linha quebrada é decisão da regra, que avisa (INV-011). A tela mostra as limpas.
    const rawRows = rows;
    rows = R.cleanRows(rows);
    const status = (demo && S.mem.demoTests.get(id)) || t.status || 'running';
    return { id, demo, phase, status: typeof status === 'object' ? status.status : status, endedNote: typeof status === 'object' ? status : null, t, env, plan, rows, rawRows };
  };
  for (const [id, t] of S.db.tests) out.push(build(id, t, false));
  if (S.demo) for (const t of DATA.demo.tests) out.push(build(t.id, t, true));
  const today = todayStore();
  const baseCtx = { today, freeze: R.seasonAt(today, P.season).freeze, nowMs: nowMs() };
  // Teto diário da conta: a soma dos orçamentos diários dos OUTROS conjuntos no ar (reais com reais, exemplos com exemplos).
  // O orçamento diário de um teste sem o número registrado é o do envelope; o de um conjunto em escala sem o número é desconhecido, e
  // um desconhecido no ar torna a soma desconhecida (o painel não finge que sabe: pede a conferência).
  const dailyOf = (y) => (Number.isInteger(y.plan.dailyBudgetCents) && y.plan.dailyBudgetCents > 0 ? y.plan.dailyBudgetCents : y.phase !== 'scale' && y.env.ok && Number.isInteger(y.env.dailyPerConceptCents) ? y.env.dailyPerConceptCents : null);
  for (const x of out) {
    const budgets = out.filter((y) => y !== x && y.demo === x.demo && y.status !== 'ended').map(dailyOf);
    const others = budgets.some((b) => b === null) ? undefined : budgets.reduce((sum, b) => sum + b, 0);
    const ctx = Object.assign({}, baseCtx, { accountDailyOthersCents: others });
    x.ctx = ctx;
    x.verdicts = {};
    for (const key of Object.keys(P.test.presets)) x.verdicts[key] = x.phase === 'scale' ? R.judgeScale(x.plan, x.rawRows, P, key, ctx) : R.judgeTest(x.plan, x.rawRows, P, key, ctx);
    x.verdict = x.verdicts[S.ui.f.preset] || x.verdicts[P.test.activePreset];
  }
  return out;
}

// ---------- Leituras de performance ----------
function perfAll() {
  const out = [];
  const norm = (id, p, demo) => ({
    id, demo, label: p.label || p.weekStart || id, day: demo ? dayOffset(7 * p.weekOffset) : p.weekStart || '', revenueCents: p.revenueCents, orders: p.orders, cogsCents: p.cogsCents, feesCents: p.feesCents, returnsCents: p.returnsCents, adSpendCents: p.adSpendCents,
    source: demo ? 'Exemplo' : p.source || 'lançado à mão',
  });
  for (const [id, p] of S.db.perf) out.push(norm(id, p, false));
  if (S.demo) for (const p of DATA.demo.perf) out.push(norm(p.id, p, true));
  out.sort((a, b) => (a.day < b.day ? -1 : 1));
  return out;
}
/** Contribuição antes e depois dos anúncios, MER e MER de equilíbrio de uma leitura (tudo em centavos). */
function perfMath(p) {
  const before = p.revenueCents - p.cogsCents - p.feesCents - p.returnsCents;
  const after = before - p.adSpendCents;
  const cmPctBps = p.revenueCents > 0 ? R.roundDiv(Math.max(0, before) * 10000, p.revenueCents) : null;
  const merX100 = p.adSpendCents > 0 ? R.roundDiv(p.revenueCents * 100, p.adSpendCents) : null;
  const beMerX100 = cmPctBps ? R.roundDiv(10000 * 100, cmPctBps) : null;
  return { before, after, cmPctBps, merX100, beMerX100 };
}

// ---------- Atividade ----------
function activityAll() {
  const out = S.db.activity.map((a) => ({ ms: isoToMs(a.at), text: String(a.text || ''), kind: a.kind || 'owner', demo: false }));
  if (S.demo) for (const a of DATA.demo.activity) out.push({ ms: S.bootMs - a.hoursAgo * 3600000, text: a.text, kind: a.kind, demo: true });
  out.sort((a, b) => b.ms - a.ms);
  return out;
}

// ---------- Limites ----------
const LIVE_LIMITS = [
  { key: 'ai.video_max_cents', label: 'Teto por vídeo', unit: 'US$ por vídeo', kind: 'cents', min: 0, max: 10000, where: 'Alfred (tabela limits)', ref: ['ai_costs', 'per_video_max_cents'], why: 'Sem este teto nenhum vídeo é gerado.' },
  { key: 'ai.daily_cap_cents', label: 'Teto diário de IA e vídeo', unit: 'US$ por dia', kind: 'cents', min: 0, max: 1000000, where: 'Alfred (tabela limits)', ref: ['ai_costs', 'daily_cap_cents'], why: 'Sem este teto nenhum vídeo é gerado.' },
  { key: 'ai.cost_per_product_cap_micros', label: 'Teto de IA e vídeo por produto', unit: 'US$ por produto', kind: 'micros', min: 0, max: 10000000000, where: 'Alfred (tabela limits)', ref: null, why: 'Sem este teto nenhum vídeo é gerado. O pacote nunca sugeriu um número.' },
  { key: 'voice.daily_minutes_cap', label: 'Teto diário de voz', unit: 'minutos por dia', kind: 'int', min: 0, max: 600, where: 'Alfred (tabela limits)', ref: null, why: 'Sem este teto não há conversa de voz.' },
  { key: 'ads.daily_account_cap_cents', label: 'Teto diário de anúncios da conta', unit: 'US$ por dia', kind: 'cents', min: 0, max: 100000000, where: 'Arquivo limits.yaml (entra no Alfred com o M6)', ref: ['ads', 'daily_account_cap_cents'], why: 'Sem este teto o plano de anúncios vai sem valores em dinheiro.' },
  { key: 'ads.max_test_budget_per_concept_cents', label: 'Teto de teste por conceito', unit: 'US$ por conceito', kind: 'cents', min: 0, max: 100000000, where: 'Arquivo limits.yaml (entra no Alfred com o M6)', ref: ['ads', 'max_test_budget_per_concept_cents'], why: 'Limita o envelope de cada teste; o envelope usa o menor entre este teto e 3× o equilíbrio.' },
];
function limitRef(def) {
  if (!def.ref) return null;
  const v = ((DATA.limits || {})[def.ref[0]] || {})[def.ref[1]];
  return Number.isInteger(v) ? v : null;
}
function limitDisplay(def, raw) {
  if (!Number.isFinite(raw)) return '—';
  if (def.kind === 'cents') return usd(raw);
  if (def.kind === 'micros') return usd(R.microsToCents(raw));
  return R.fmtInt(raw) + ' min';
}
function limitsDefinedCount() {
  return LIVE_LIMITS.filter((d) => S.db.limits.has(d.key) && Number.isFinite(S.db.limits.get(d.key).value)).length;
}
