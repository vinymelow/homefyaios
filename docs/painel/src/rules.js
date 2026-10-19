/*
 * Regras do Painel Homefy: funções puras, sem DOM, sem relógio e sem rede.
 *
 * Elas copiam o que está escrito nas skills (landed-cost, budget-envelope, meta-test-structure, ads-experiment-design,
 * fatigue-diagnosis, funnel-diagnosis, ads-measurement-integrity) e em knowledge/ops/limits.yaml. É a SIMULAÇÃO do Modo
 * manual (Fase 0): o E1 e o E2 de verdade nascem no M6 e vencem qualquer divergência com este arquivo.
 *
 * Convenções (INV-010): dinheiro é inteiro em centavos de USD; razões são pontos-base inteiros (15000 = 1,5×, 7000 = 0,7);
 * taxas de funil e de anúncio são números em % (31 = 31%). Nenhum número de regra mora aqui: tudo vem em `P` (os parâmetros),
 * montado no build a partir de limits.yaml e de params.json, cada um com a sua fonte.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HomefyRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const isInt = (n) => typeof n === 'number' && Number.isSafeInteger(n);
  const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

  /** Divisão inteira arredondada para o mais próximo (meio para cima). Só para não negativos. */
  function roundDiv(a, b) {
    return Math.floor((2 * a + b) / (2 * b));
  }
  /** Divisão inteira arredondada para cima. Só para não negativos. */
  function ceilDiv(a, b) {
    return Math.floor((a + b - 1) / b);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Dinheiro e formatos (pt-BR, US$)
  // ---------------------------------------------------------------------------------------------------------------

  /** "29,90", "29.90", "1.234,56", "US$ 29,90" → 2990. Qualquer coisa duvidosa vira null (nunca um valor chutado). */
  function toCents(input) {
    if (typeof input !== 'string') return null;
    const s = input.trim().replace(/^US\$\s*/i, '').replace(/^\$\s*/, '').replace(/\s+/g, '');
    if (!/^\d[\d.,]*$/.test(s)) return null;
    const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    let intPart = s;
    let frac = '';
    if (last !== -1) {
      const after = s.slice(last + 1);
      if (after.length === 1 || after.length === 2) {
        intPart = s.slice(0, last);
        frac = after;
        if (intPart.includes(s[last])) return null; // "1.234.56": o separador decimal não pode repetir nos milhares
      } else if (after.length !== 3) return null;
    }
    if (/[.,]/.test(intPart)) {
      if (!/^\d{1,3}([.,]\d{3})+$/.test(intPart)) return null;
      if (new Set(intPart.match(/[.,]/g)).size > 1) return null;
      intPart = intPart.replace(/[.,]/g, '');
    }
    const dollars = Number(intPart);
    const cents = dollars * 100 + Number((frac + '00').slice(0, 2));
    return Number.isSafeInteger(cents) ? cents : null;
  }

  /** Inteiro não negativo digitado ("12", "1.234"). */
  function toInt(input) {
    if (typeof input !== 'string') return null;
    const s = input.trim().replace(/\.(?=\d{3}(\D|$))/g, '');
    if (!/^\d{1,15}$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : null;
  }

  /** Número decimal digitado, com vírgula ou ponto ("2,5", "0.31"). Para taxas e razões, nunca para dinheiro. */
  function toNumber(input) {
    if (typeof input !== 'string') return null;
    const s = input.trim().replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }

  function groupThousands(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  /** 2990 → "US$ 29,90". `short`: sem centavos quando for número redondo. */
  function fmtMoney(cents, opts) {
    if (!isInt(cents)) return '—';
    const neg = cents < 0;
    const abs = Math.abs(cents);
    const d = Math.floor(abs / 100);
    const c = abs % 100;
    const whole = opts && opts.short && c === 0;
    return (neg ? '−' : '') + 'US$ ' + groupThousands(d) + (whole ? '' : ',' + String(c).padStart(2, '0'));
  }

  function fmtInt(n) {
    return isInt(n) ? groupThousands(n) : '—';
  }

  /** 1.6234 → "1,62". */
  function fmtDec(n, digits) {
    if (!isNum(n)) return '—';
    return n.toFixed(digits === undefined ? 1 : digits).replace('.', ',');
  }

  /** 25 → "25%"; 0.25 com digits 1 → "0,3%". */
  function fmtPct(n, digits) {
    if (!isNum(n)) return '—';
    return fmtDec(n, digits === undefined ? 0 : digits) + '%';
  }

  /** 15000 → "1,5×"; 7000 → "0,7×". */
  function fmtBpsX(bps) {
    if (!isInt(bps)) return '—';
    const s = (bps / 10000).toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    return s.replace('.', ',') + '×';
  }

  /** Micro-dólares (teto por produto) → centavos, arredondando para cima (nunca subestima o gasto). */
  const microsToCents = (m) => (isInt(m) && m >= 0 ? ceilDiv(m, 10000) : null);
  const centsToMicros = (c) => (isInt(c) && c >= 0 ? c * 10000 : null);

  // ---------------------------------------------------------------------------------------------------------------
  // Dias (YYYY-MM-DD, sem hora) e prazos
  // ---------------------------------------------------------------------------------------------------------------

  function parseDay(s) {
    const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(t);
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? t : null;
  }
  const isDay = (s) => parseDay(s) !== null;
  const daysBetween = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400000);
  const addDays = (s, n) => new Date(parseDay(s) + n * 86400000).toISOString().slice(0, 10);
  const inRange = (day, r) => !!r && day >= r.from && day <= r.to;

  /** 2026-10-19 → "19/10/2026". */
  function fmtDay(s) {
    const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(s) : null;
    return m ? m[3] + '/' + m[2] + '/' + m[1] : '—';
  }

  /** Dia da loja (America/Denver) a partir de um instante; o resto do arquivo trabalha só com "YYYY-MM-DD". */
  function dayInZone(ms, timeZone) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
    return parts; // en-CA entrega YYYY-MM-DD
  }

  /** Contagem regressiva em palavras. `urgentMs`: abaixo disso, urgente (o Jarvis usa 2 horas). */
  function countdown(expiresAtMs, nowMs, urgentMs) {
    const ms = expiresAtMs - nowMs;
    if (ms <= 0) return { ms, label: 'prazo vencido', urgent: true, expired: true };
    const min = Math.floor(ms / 60000);
    const h = Math.floor(min / 60);
    const d = Math.floor(h / 24);
    let label;
    if (d >= 2) label = 'em ' + d + ' dias';
    else if (h >= 1) label = 'em ' + h + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '');
    else label = 'em ' + Math.max(1, min) + ' min';
    return { ms, label, urgent: ms < (urgentMs === undefined ? 2 * 3600000 : urgentMs), expired: false };
  }

  /** Fase do calendário Q4 e congelamento para um dia da loja. */
  function seasonAt(day, season) {
    const freeze = !!season && inRange(day, season.freeze);
    let cpmMultiplierBps = 10000;
    for (const m of (season && season.cpmMultiplier) || []) if (inRange(day, m)) cpmMultiplierBps = m.valueBps;
    return { freeze, cpmMultiplierBps, daysToFreeze: season && season.freeze ? daysBetween(day, season.freeze.from) : null };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Envelope de orçamento (landed-cost + budget-envelope)
  // ---------------------------------------------------------------------------------------------------------------

  /** Menor valor ≥ cents que termina em `ending` centavos (.90 na loja): 2820 → 2890; 2895 → 2990. */
  function ceilToEnding(cents, ending) {
    let v = Math.floor(cents / 100) * 100 + ending;
    if (v < cents) v += 100;
    return v;
  }

  const ENVELOPE_LABELS = {
    priceCents: 'preço de venda',
    landedCents: 'custo posto (landed)',
    feeBps: 'taxa de pagamento',
    returnsBps: 'reserva de devoluções',
  };

  /**
   * inp: priceCents, landedCents, feeBps, feeFixedCents, returnsBps, shipSubsidyCents, aovCents.
   * P.env: targetCpaRatioBps, testBudgetBeMultipleBps, maxTestBudgetCapCents, testWindowDays, minDailyBudgetCents,
   *        priceFloorMultiple, priceEndingCents, kitOnlyBelowCents, minCmPctAmber, hardToBuyBeCpaBelowCents,
   *        targetCpaHardBelowCents, accountDailyCapCents (opcional), cpmMultiplierBps (opcional).
   * Faltou preço, custo ou taxa: "envelope missing", sem chutar (budget-envelope, passo 1).
   */
  function envelope(inp, P) {
    const E = P.env;
    const missing = Object.keys(ENVELOPE_LABELS).filter((k) => !isInt(inp[k]) || inp[k] < 0 || (k === 'priceCents' && inp[k] === 0));
    if (missing.length) {
      return {
        ok: false,
        missing,
        message: 'Envelope incompleto: falta ' + missing.map((k) => ENVELOPE_LABELS[k]).join(', ') + '. Sem isso, nenhum orçamento é calculado.',
        flags: [],
      };
    }
    const price = inp.priceCents;
    const landed = inp.landedCents;
    const fees = roundDiv(price * inp.feeBps, 10000) + (isInt(inp.feeFixedCents) ? inp.feeFixedCents : 0);
    const returns = roundDiv(price * inp.returnsBps, 10000);
    const subsidy = isInt(inp.shipSubsidyCents) ? inp.shipSubsidyCents : 0;
    const cm = price - landed - fees - returns - subsidy;
    const aov = isInt(inp.aovCents) && inp.aovCents > 0 ? inp.aovCents : price;
    const out = {
      ok: true,
      priceCents: price,
      landedCents: landed,
      feesCents: fees,
      returnsCents: returns,
      shipSubsidyCents: subsidy,
      cmCents: cm,
      cmPctBps: cm > 0 ? roundDiv(cm * 10000, price) : Math.trunc((cm * 10000) / price),
      aovCents: aov,
      beCpaCents: null,
      beRoasX100: null,
      targetCpaCents: null,
      maxTestBudgetCents: null,
      dailyPerConceptCents: null,
      priceFloorCents: ceilToEnding(E.priceFloorMultiple * landed, E.priceEndingCents),
      flags: [],
    };
    const flag = (id, level, text) => out.flags.push({ id, level, text });

    if (cm <= 0) {
      flag('CM_NEGATIVE', 'stop', 'A margem de contribuição é ' + fmtMoney(cm) + ' por pedido: o produto perde dinheiro antes de qualquer anúncio. Não há envelope.');
    } else {
      out.beCpaCents = cm;
      out.beRoasX100 = roundDiv(aov * 100, cm);
      out.targetCpaCents = roundDiv(cm * E.targetCpaRatioBps, 10000);
      const threeBe = roundDiv(cm * E.testBudgetBeMultipleBps, 10000);
      out.maxTestBudgetCents = Math.min(E.maxTestBudgetCapCents, threeBe);
      // Em dólares inteiros, para BAIXO: o teto do teste nunca é ultrapassado pelo arredondamento (padrão seguro).
      const perDay = Math.floor(out.maxTestBudgetCents / E.testWindowDays / 100) * 100;
      out.dailyPerConceptCents = Math.max(E.minDailyBudgetCents, perDay);
      if (out.dailyPerConceptCents * E.testWindowDays > out.maxTestBudgetCents) {
        flag(
          'MIN_DAILY_OVER_MAX',
          'warn',
          'O orçamento diário mínimo por conjunto (' + fmtMoney(E.minDailyBudgetCents, { short: true }) + ') passa do teto do teste (' + fmtMoney(out.maxTestBudgetCents) + ' em ' + E.testWindowDays + ' dias). Teste menor que isso não cabe.',
        );
      }
    }
    if (price < E.priceFloorMultiple * landed) {
      flag('PRICE_BELOW_FLOOR', 'stop', 'O preço está abaixo do piso de ' + E.priceFloorMultiple + '× o custo posto. Piso sugerido: ' + fmtMoney(out.priceFloorCents) + '.');
    }
    if (price < E.kitOnlyBelowCents) {
      flag('KIT_ONLY', 'stop', 'Abaixo de ' + fmtMoney(E.kitOnlyBelowCents, { short: true }) + ' o produto é KIT_ONLY: não ganha conjunto de anúncios próprio, só entra como parte de um kit.');
    }
    if (cm > 0 && out.cmPctBps < E.minCmPctAmber * 100) {
      flag('THIN_MARGIN', 'warn', 'Margem fina: ' + fmtPct(out.cmPctBps / 100, 1) + ' do preço, abaixo de ' + E.minCmPctAmber + '% (amarelo).');
    }
    if (cm > 0 && cm < E.hardToBuyBeCpaBelowCents) {
      flag('HARD_TO_BUY', 'warn', 'CPA de equilíbrio abaixo de ' + fmtMoney(E.hardToBuyBeCpaBelowCents, { short: true }) + ': difícil comprar um cliente na Meta a esse preço.');
    }
    if (cm > 0 && out.targetCpaCents < E.targetCpaHardBelowCents) {
      flag('TARGET_UNDER_10', 'warn', 'CPA alvo abaixo de ' + fmtMoney(E.targetCpaHardBelowCents, { short: true }) + ': prefira kit ou KIT_ONLY (skill budget-envelope).');
    }
    return out;
  }

  /** Soma dos orçamentos diários do plano contra o teto da conta; se passar, corta os últimos da lista (menor prioridade). */
  function capCheck(dailies, capCents) {
    let sum = 0;
    for (const d of dailies) sum += d;
    if (!isInt(capCents)) return { ok: null, sumCents: sum, capCents: null, overCents: null };
    return { ok: sum <= capCents, sumCents: sum, capCents, overCents: Math.max(0, sum - capCents) };
  }

  /** CPA esperado no pico (multiplicador de CPM) e se ainda cabe no equilíbrio. */
  function peakCheck(cpaCents, beCpaCents, mulBps) {
    const expected = roundDiv(cpaCents * mulBps, 10000);
    return { expectedCents: expected, fits: expected <= beCpaCents };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Conjuntos de regras de teste: o do dono (limits.yaml), o do handoff §8.3 e o misto
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * limits: o limits.yaml já lido. extra: params.json (números que NÃO estão no limits.yaml, cada um com a fonte).
   * Devolve P pronto para as funções de baixo. Nenhum número nasce aqui.
   */
  function buildParams(limits, extra) {
    const ads = limits.ads || {};
    const fat = limits.fatigue || {};
    const season = limits.season || {};
    const num = (v, name) => {
      if (!isNum(v)) throw new Error('limits.yaml sem ' + name);
      return v;
    };
    const bps = (ratio) => Math.round(ratio * 10000);
    const E = Object.assign({}, extra.env, {
      targetCpaRatioBps: bps(num(ads.target_cpa_ratio, 'ads.target_cpa_ratio')),
      maxTestBudgetCapCents: num(ads.max_test_budget_per_concept_cents, 'ads.max_test_budget_per_concept_cents'),
      minDailyBudgetCents: num(ads.min_daily_budget_per_adset_cents, 'ads.min_daily_budget_per_adset_cents'),
      testWindowDays: num(ads.test_window_days, 'ads.test_window_days'),
      accountDailyCapCents: num(ads.daily_account_cap_cents, 'ads.daily_account_cap_cents'),
      priceFloorMultiple: num((limits.economics || {}).price_floor_multiple, 'economics.price_floor_multiple'),
      kitOnlyBelowCents: num((limits.economics || {}).kit_only_price_below_cents, 'economics.kit_only_price_below_cents'),
      minCmPctAmber: num((limits.economics || {}).min_cm_pct_amber, 'economics.min_cm_pct_amber'),
    });
    const baseTest = {
      windowDays: E.testWindowDays,
      minRead: { spendBps: extra.test.minReadSpendBps, days: extra.test.minReadDays },
      divergenceMaxPct: num(ads.tracking_divergence_max_pct, 'ads.tracking_divergence_max_pct'),
      staleHours: extra.test.staleHours,
      scaleStepPctMax: num(ads.scale_step_pct_max, 'ads.scale_step_pct_max'),
      scaleStepMinHours: num(ads.scale_step_min_hours, 'ads.scale_step_min_hours'),
    };
    const owner = {
      id: 'owner',
      label: 'Regras do dono (limits.yaml)',
      killFast: { spendBps: bps(num(ads.kill_fast_spend_x_breakeven, 'ads.kill_fast_spend_x_breakeven')), atcRequired: true },
      kill: { cpaBps: bps(num(ads.kill_cpa_x_breakeven, 'ads.kill_cpa_x_breakeven')), minPurchases: extra.test.killMinPurchases, consecutiveDays: extra.test.killConsecutiveDays, afterSpendBps: null },
      success: { minPurchases: num(ads.success_min_purchases, 'ads.success_min_purchases'), minDays: extra.test.successMinDays, cpaMaxBps: null, useTarget: true },
    };
    const h = extra.handoff;
    const handoff = {
      id: 'handoff',
      label: 'Handoff §8.3',
      killFast: { spendBps: h.killFastSpendBps, atcRequired: false },
      kill: { cpaBps: h.killCpaBps, minPurchases: null, consecutiveDays: null, afterSpendBps: h.killAfterSpendBps },
      success: { minPurchases: h.scaleMinPurchases, minDays: h.scaleMinDays, cpaMaxBps: h.scaleCpaMaxBps, useTarget: false },
    };
    // Misto: parar cedo (a regra de corte mais rápida de cada par) e escalar tarde (a exigência mais forte de cada par).
    const mixed = {
      id: 'mixed',
      label: 'Misto: parar cedo, escalar tarde',
      killFast: { spendBps: Math.min(owner.killFast.spendBps, handoff.killFast.spendBps), atcRequired: owner.killFast.atcRequired },
      kill: owner.kill,
      success: {
        minPurchases: Math.max(owner.success.minPurchases, handoff.success.minPurchases),
        minDays: Math.max(owner.success.minDays, handoff.success.minDays),
        cpaMaxBps: handoff.success.cpaMaxBps,
        useTarget: true,
      },
    };
    return {
      env: E,
      test: Object.assign({ presets: { owner, handoff, mixed }, activePreset: extra.test.activePreset }, baseTest),
      fatigue: {
        hookDropPct: num(fat.hook_rate_drop_pct, 'fatigue.hook_rate_drop_pct'),
        holdDropPct: num(fat.hold_rate_drop_pct, 'fatigue.hold_rate_drop_pct'),
        ctrDropPct: num(fat.ctr_drop_pct, 'fatigue.ctr_drop_pct'),
        coldFreqMax: num(fat.cold_frequency_7d_max, 'fatigue.cold_frequency_7d_max'),
        warmFreqMax: num(fat.warm_frequency_7d_max, 'fatigue.warm_frequency_7d_max'),
        minImpressions: num(fat.min_impressions_window, 'fatigue.min_impressions_window'),
        minDays: num(fat.min_days_pattern, 'fatigue.min_days_pattern'),
        crashPct: extra.fatigue.crashPct,
        healthyBandPct: extra.fatigue.healthyBandPct,
        holdStablePct: extra.fatigue.holdStablePct,
        minDaysLive: extra.fatigue.minDaysLive,
      },
      funnel: Object.assign({}, extra.funnel),
      cards: Object.assign({}, extra.cards),
      shadow: Object.assign({}, extra.shadow),
      season: {
        freeze: season.freeze ? { from: String(season.freeze.from), to: String(season.freeze.to) } : null,
        cpmMultiplier: ((season.cpm_multiplier) || []).map((m) => ({ from: String(m.from), to: String(m.to), valueBps: bps(m.value) })),
      },
    };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Veredito de um teste e de um conjunto em escala (a regra decide, o painel só mostra qual regra e com que número)
  // ---------------------------------------------------------------------------------------------------------------

  function cleanRows(rows) {
    const byDay = new Map();
    for (const r of rows || []) {
      if (!r || !isDay(r.date) || !isInt(r.spendCents) || r.spendCents < 0 || !isInt(r.purchases) || r.purchases < 0) continue;
      byDay.set(r.date, r); // o último lançamento do mesmo dia vale
    }
    return [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  /** A divergência da skill ads-measurement-integrity: 100 × |Shopify(da Meta) − Meta| ÷ Shopify(da Meta). */
  function divergence(shopify, meta) {
    if (!isInt(shopify) || !isInt(meta)) return { known: false };
    if (shopify === 0 && meta === 0) return { known: true, pct: null, shopify, meta, undefinedBase: true, over: false, fewOrders: true };
    if (shopify === 0) return { known: true, pct: null, shopify, meta, undefinedBase: true, over: true, fewOrders: true };
    const pct = Math.round((100 * Math.abs(shopify - meta)) / shopify);
    return { known: true, pct, shopify, meta, undefinedBase: false, over: null, fewOrders: Math.max(shopify, meta) < 10 };
  }

  const cpaWithin = (spend, purchases, be, bps) => purchases > 0 && spend * 10000 <= purchases * be * bps;
  const cpaAbove = (spend, purchases, be, bps) => purchases > 0 && spend * 10000 > purchases * be * bps;

  /** Os números e os avisos de dados que as duas funções de veredito compartilham. */
  function readRows(be, rows, P, ctx) {
    const rs = cleanRows(rows);
    let spend = 0;
    let purchases = 0;
    let meta = 0;
    let metaKnown = true;
    const cum = [];
    for (const r of rs) {
      spend += r.spendCents;
      purchases += r.purchases;
      if (isInt(r.metaPurchases)) meta += r.metaPurchases;
      else metaKnown = false;
      cum.push({ date: r.date, spend, purchases });
    }
    const first = rs[0].date;
    const last = rs[rs.length - 1].date;
    const days = daysBetween(first, last) + 1; // dias de calendário lidos; lacuna = dia sem lançamento
    const gaps = days - rs.length;
    const div = metaKnown ? divergence(purchases, meta) : { known: false };
    if (div.known && div.over === null) div.over = div.pct > P.test.divergenceMaxPct;
    const ageDays = isDay(ctx.today) ? daysBetween(last, ctx.today) : 0;
    const stale = ageDays * 24 > P.test.staleHours;
    const facts = {
      spendCents: spend,
      purchases,
      cpaCents: purchases > 0 ? roundDiv(spend, purchases) : null,
      spendBps: roundDiv(spend * 10000, be),
      days,
      readDays: rs.length,
      gaps,
      firstDate: first,
      lastDate: last,
      metaPurchases: metaKnown ? meta : null,
      divergence: div,
      stale,
      ageDays,
    };
    const flags = [];
    if (gaps > 0) flags.push({ id: 'GAP', text: gaps + ' dia(s) sem lançamento entre ' + fmtDay(first) + ' e ' + fmtDay(last) + ': o gasto real pode ser maior que o somado.' });
    if (stale) flags.push({ id: 'STALE', text: 'Última leitura de ' + fmtDay(last) + ' (' + ageDays + ' dias): dados velhos não liberam escala.' });
    if (!div.known) flags.push({ id: 'DIVERGENCE_UNKNOWN', text: 'Falta o número de compras da Meta em algum dia: a divergência não pode ser calculada, e sem ela não há graduação.' });
    else if (div.over) flags.push({ id: 'DIVERGENCE_OVER', text: div.undefinedBase ? 'A Meta conta compras e a Shopify não achou nenhuma vinda dela: o rastreamento não é confiável.' : 'Divergência de ' + div.pct + '% entre a Shopify (' + div.shopify + ') e a Meta (' + div.meta + '), acima do limite de ' + P.test.divergenceMaxPct + '%.' });
    if (ctx.freeze) flags.push({ id: 'FREEZE', text: 'Congelamento de fim de ano: só pausar e ajustar orçamento dentro da política; nada de graduar nem de mudar estrutura.' });
    return { rs, cum, facts, flags, spend, purchases, days, gaps, div, stale, last };
  }

  const verdictOf = (R, state, severity, headline, extra) =>
    Object.assign({ state, severity, headline, details: [], flags: [], facts: {}, next: {}, action: null, ruleId: null, origin: null, e1: null, preset: R.id, lateStop: null }, extra);

  /** Corte por CPA: vale ao fim de cada um dos últimos N dias (regra do dono) ou depois de um gasto mínimo (handoff). */
  function killByCpa(K, cum, be) {
    const killNow = (c) => {
      if (c.purchases === 0) return false;
      if (K.minPurchases !== null && c.purchases < K.minPurchases) return false;
      if (K.afterSpendBps !== null && c.spend * 10000 < be * K.afterSpendBps) return false;
      return cpaAbove(c.spend, c.purchases, be, K.cpaBps);
    };
    if (K.consecutiveDays !== null) {
      const tail = cum.slice(-K.consecutiveDays);
      return tail.length >= K.consecutiveDays && tail.every(killNow);
    }
    return killNow(cum[cum.length - 1]);
  }

  /** A frase do corte por CPA, igual no teste e na escala. */
  function killVerdict(R, K, be, f, base) {
    const thr = (bps) => ceilDiv(be * bps, 10000);
    return verdictOf(R, 'KILL', 'stop', 'Pausar: o CPA de ' + fmtMoney(f.cpaCents) + ' está acima de ' + fmtBpsX(K.cpaBps) + ' o equilíbrio (' + fmtMoney(thr(K.cpaBps)) + ')' + (K.consecutiveDays !== null ? ' há ' + K.consecutiveDays + ' dias seguidos' : ' depois de gastar ' + fmtMoney(thr(K.afterSpendBps))) + ', com ' + f.purchases + ' compras.', {
      ...base,
      ruleId: 'kill_cpa',
      origin: R.id === 'handoff' ? 'Handoff §8.3: CPA > ' + fmtBpsX(K.cpaBps) + ' o equilíbrio depois de gasto ≥ ' + fmtBpsX(K.afterSpendBps) : 'Regra do dono · limits.yaml ads.kill_cpa_x_breakeven (CPA acumulado ao fim de cada um dos últimos ' + K.consecutiveDays + ' dias)',
      action: 'Pausar o conjunto no Gerenciador de Anúncios e marcar aqui como pausado.',
      e1: 'KILL',
    });
  }

  function judgeCore(plan, rows, P, preset, ctx) {
    const R = P.test.presets[preset || P.test.activePreset];
    const be = plan && plan.beCpaCents;
    if (!isInt(be) || be <= 0) {
      return verdictOf(R, 'INVALID_PLAN', 'warn', 'O plano não tem CPA de equilíbrio. Sem ele nenhuma regra roda.', {
        details: ['Sem dados, sem decisão (INV-011). Calcule o envelope do produto antes de lançar o teste.'],
      });
    }
    const target = isInt(plan.targetCpaCents) ? plan.targetCpaCents : null;
    const cap = isInt(plan.maxTestBudgetCents) ? plan.maxTestBudgetCents : null;
    if (!cleanRows(rows).length) {
      return verdictOf(R, 'NO_DATA', 'wait', 'Sem leituras ainda.', {
        details: ['Lance o gasto e as compras de cada dia (compras da Shopify vindas da Meta por UTM, e as da Meta). Sem dados nenhuma regra roda.'],
        next: { toKillFastCents: ceilDiv(be * R.killFast.spendBps, 10000) },
      });
    }
    const { cum, facts, flags, spend, purchases, days, gaps, div, stale } = readRows(be, rows, P, ctx);
    const cpa = facts.cpaCents;
    const base = { facts, flags };
    const thresholdCents = (bps) => ceilDiv(be * bps, 10000);

    // 1. corte rápido (vale sem leitura mínima)
    if (purchases === 0 && spend * 10000 >= be * R.killFast.spendBps) {
      const atcHeld = R.killFast.atcRequired && plan.atcBelowMedian === false;
      if (!atcHeld) {
        const details = [];
        if (R.killFast.atcRequired && plan.atcBelowMedian !== true) details.push('Confirme que a taxa de adicionar ao carrinho está abaixo da mediana da conta; a regra do dono pede isso.');
        return verdictOf(R, 'KILL_FAST', 'stop', 'Pausar agora: gastou ' + fmtMoney(spend) + ' sem nenhuma compra (limite: ' + fmtMoney(thresholdCents(R.killFast.spendBps)) + ', ' + fmtBpsX(R.killFast.spendBps) + ' o CPA de equilíbrio).', {
          ...base,
          details,
          ruleId: 'kill_fast',
          origin: R.id === 'handoff' ? 'Handoff §8.3: gasto ≥ ' + fmtBpsX(R.killFast.spendBps) + ' o equilíbrio e zero compras' : 'Regra do dono · limits.yaml ads.kill_fast_spend_x_breakeven',
          action: 'Pausar o conjunto no Gerenciador de Anúncios e marcar aqui como pausado. Pausar reduz risco; nada de apagar.',
          e1: 'KILL',
        });
      }
      flags.push({ id: 'KILL_FAST_HELD', text: 'O gasto passou de ' + fmtMoney(thresholdCents(R.killFast.spendBps)) + ' sem compra, mas o carrinho está acima da mediana da conta: o corte rápido fica segurado. Releia amanhã.' });
    }

    // 2. corte por CPA
    if (killByCpa(R.kill, cum, be)) return killVerdict(R, R.kill, be, facts, base);

    // 3. leitura mínima: gasto ≥ 1× o equilíbrio E o mínimo de dias
    const minReadSpend = thresholdCents(P.test.minRead.spendBps);
    const minReadMet = spend >= minReadSpend && days >= P.test.minRead.days;

    // 4. sucesso e graduação
    const S = R.success;
    // O limite de CPA do sucesso é o alvo (0,7× o equilíbrio), uma fração do equilíbrio (handoff, 0,8×) ou os dois (o menor vale).
    const limits = [];
    if (S.useTarget && target !== null) limits.push(target);
    if (S.cpaMaxBps !== null) limits.push(Math.floor((be * S.cpaMaxBps) / 10000));
    const cpaLimit = limits.length ? Math.min(...limits) : null;
    const okCpa = purchases > 0 && (!S.useTarget || (target !== null && spend <= purchases * target)) && (S.cpaMaxBps === null || cpaWithin(spend, purchases, be, S.cpaMaxBps));
    const limitLabel = cpaLimit !== null ? 'CPA ≤ ' + fmtMoney(cpaLimit) : 'CPA ≤ alvo';
    if (minReadMet && purchases >= S.minPurchases && days >= S.minDays && okCpa) {
      const reasons = [];
      if (!div.known) reasons.push('a divergência entre Shopify e Meta não pôde ser calculada');
      else if (div.over) reasons.push('o rastreamento diverge além do limite');
      if (stale) reasons.push('os dados estão velhos');
      if (ctx.freeze) reasons.push('estamos no congelamento');
      if (gaps > 0) reasons.push('há dia sem lançamento');
      const origin = R.id === 'owner' ? 'Regra do dono · limits.yaml ads.success_min_purchases e target_cpa_ratio' : R.id === 'handoff' ? 'Handoff §8.3: candidato a escala' : 'Misto: o mais exigente de cada regra';
      if (!reasons.length) {
        return verdictOf(R, 'GRADUATE', 'go', 'Candidato a escala: ' + purchases + ' compras confirmadas na Shopify a CPA de ' + fmtMoney(cpa) + ' (' + limitLabel + ') em ' + days + ' dias.', {
          ...base,
          ruleId: 'success_graduate',
          origin,
          action: 'Propor mover o anúncio vencedor (mesmo post ID, para manter a prova social) para a campanha de escala. Aumento de orçamento: no máximo ' + P.test.scaleStepPctMax + '% a cada ' + P.test.scaleStepMinHours + ' h.',
          e1: 'SCALE',
        });
      }
      return verdictOf(R, 'SUCCESS_HELD', 'warn', 'Passou no critério de sucesso (' + purchases + ' compras, CPA ' + fmtMoney(cpa) + '), mas não gradua: ' + reasons.join('; ') + '.', {
        ...base,
        ruleId: 'success_held',
        origin,
        action: 'Resolver o bloqueio e reler. Sem escala enquanto ele existir.',
        e1: 'TEST',
      });
    }

    // 5. teto do teste e janela
    if (cap !== null && spend >= cap) {
      return verdictOf(R, 'END_BUDGET', 'stop', 'Teto do teste atingido (' + fmtMoney(cap) + ') sem sucesso: encerrar. Não estender sem uma decisão sua.', {
        ...base,
        ruleId: 'budget_cap',
        origin: 'Envelope: o menor entre o teto por conceito de limits.yaml e 3× o CPA de equilíbrio',
        action: 'Pausar o conjunto e registrar o resultado como direcional.',
        e1: 'KILL',
      });
    }
    if (days >= P.test.windowDays) {
      return verdictOf(R, 'END_WINDOW', 'warn', 'A janela de ' + P.test.windowDays + ' dias acabou sem sucesso nem corte: resultado inconclusivo (direcional).', {
        ...base,
        ruleId: 'window_end',
        origin: 'Regra do dono · limits.yaml ads.test_window_days',
        action: 'Encerrar, ou desenhar outro teste com a pergunta e a regra fixadas antes do gasto. Não prolongar este.',
        e1: 'KILL',
      });
    }

    // 6. ainda lendo
    const next = {
      toMinReadSpendCents: Math.max(0, minReadSpend - spend),
      toMinReadDays: Math.max(0, P.test.minRead.days - days),
      toKillFastCents: purchases === 0 ? Math.max(0, thresholdCents(R.killFast.spendBps) - spend) : null,
      toSuccessPurchases: Math.max(0, S.minPurchases - purchases),
      toBudgetCapCents: cap !== null ? Math.max(0, cap - spend) : null,
      daysLeft: Math.max(0, P.test.windowDays - days),
    };
    if (!minReadMet) {
      const parts = [];
      if (next.toMinReadSpendCents > 0) parts.push(fmtMoney(next.toMinReadSpendCents) + ' de gasto');
      if (next.toMinReadDays > 0) parts.push(next.toMinReadDays + ' dia' + (next.toMinReadDays > 1 ? 's' : ''));
      return verdictOf(R, 'WAIT_MIN_READ', 'wait', 'Leitura mínima ainda não alcançada: faltam ' + parts.join(' e ') + '. Não mexa no conjunto.', {
        ...base,
        next,
        ruleId: 'min_read',
        origin: 'meta-test-structure: nenhuma decisão antes de 1× o equilíbrio E ' + P.test.minRead.days + ' dias (o que vier por último); só o corte rápido vale antes',
        e1: 'TEST',
      });
    }
    return verdictOf(R, 'CONTINUE', 'wait', 'Teste em andamento, sem gatilho: ' + fmtMoney(spend) + ' gastos, ' + purchases + ' compras' + (cpa !== null ? ', CPA ' + fmtMoney(cpa) : '') + '.', {
      ...base,
      next,
      ruleId: 'continue',
      origin: 'Nenhuma regra de corte nem de sucesso disparou',
      e1: 'TEST',
    });
  }

  /**
   * plan: { beCpaCents, targetCpaCents, maxTestBudgetCents, atcBelowMedian (true|false|null) }
   * rows: [{ date, spendCents, purchases (Shopify, vindas da Meta por UTM), metaPurchases? }]
   * P: parâmetros (buildParams). preset: 'owner' | 'handoff' | 'mixed'. ctx: { today: 'YYYY-MM-DD' (dia da loja), freeze }.
   * Se uma regra de PARADA já tinha disparado num dia anterior ao último lançamento, o veredito diz quando e quanto foi gasto depois.
   */
  function judgeTest(plan, rows, P, preset, ctx) {
    ctx = ctx || {};
    const v = judgeCore(plan, rows, P, preset, ctx);
    const rs = cleanRows(rows);
    if (!rs.length || v.state === 'INVALID_PLAN') return v;
    for (let i = 0; i < rs.length - 1; i++) {
      const early = judgeCore(plan, rs.slice(0, i + 1), P, preset, { today: rs[i].date, freeze: ctx.freeze });
      if (early.severity === 'stop') {
        let extra = 0;
        for (let j = i + 1; j < rs.length; j++) extra += rs[j].spendCents;
        v.lateStop = { date: rs[i].date, state: early.state, extraSpendCents: extra };
        v.flags.push({ id: 'LATE_STOP', text: 'A regra de parada (' + early.state + ') já tinha disparado em ' + fmtDay(rs[i].date) + '. Depois disso foram gastos mais ' + fmtMoney(extra) + '.' });
        break;
      }
    }
    return v;
  }

  /**
   * Conjunto em ESCALA (já graduado): não há teto de teste nem janela. Vale o corte por CPA e o passo de escala:
   * até scale_step_pct_max a cada scale_step_min_hours, só com o CPA dentro do limite, dados novos e rastreamento em ordem.
   * plan: { beCpaCents, targetCpaCents, dailyBudgetCents, lastBudgetChangeAtMs|null }. ctx: { today, freeze, nowMs }.
   */
  function judgeScale(plan, rows, P, preset, ctx) {
    ctx = ctx || {};
    const R = P.test.presets[preset || P.test.activePreset];
    const be = plan && plan.beCpaCents;
    if (!isInt(be) || be <= 0) return verdictOf(R, 'INVALID_PLAN', 'warn', 'O plano não tem CPA de equilíbrio. Sem ele nenhuma regra roda.', { details: ['Sem dados, sem decisão (INV-011).'] });
    if (!cleanRows(rows).length) return verdictOf(R, 'NO_DATA', 'wait', 'Sem leituras ainda.', { details: ['Sem dados, sem escala (INV-011).'] });
    const target = isInt(plan.targetCpaCents) ? plan.targetCpaCents : null;
    const { cum, facts, flags, spend, purchases, days, div, stale } = readRows(be, rows, P, ctx);
    const base = { facts, flags };
    if (killByCpa(R.kill, cum, be)) return killVerdict(R, R.kill, be, facts, base);
    const reasons = [];
    if (!div.known) reasons.push('a divergência entre Shopify e Meta não pôde ser calculada');
    else if (div.over) reasons.push('o rastreamento diverge além do limite');
    if (stale) reasons.push('os dados estão velhos');
    if (ctx.freeze) reasons.push('estamos no congelamento (aumento só dentro da política, e o painel não o propõe)');
    if (facts.gaps > 0) reasons.push('há dia sem lançamento');
    if (reasons.length) {
      return verdictOf(R, 'SCALE_BLOCKED', 'warn', 'Sem passo de escala: ' + reasons.join('; ') + '.', { ...base, ruleId: 'scale_blocked', origin: 'Sem dados confiáveis, sem escala (INV-011; handoff §8.3)', action: 'Resolver o bloqueio e reler.', e1: 'TEST' });
    }
    const S = R.success;
    const limits = [];
    if (S.useTarget && target !== null) limits.push(target);
    if (S.cpaMaxBps !== null) limits.push(Math.floor((be * S.cpaMaxBps) / 10000));
    const okCpa = purchases > 0 && (!S.useTarget || (target !== null && spend <= purchases * target)) && (S.cpaMaxBps === null || cpaWithin(spend, purchases, be, S.cpaMaxBps));
    if (!(okCpa && purchases >= S.minPurchases && days >= S.minDays)) {
      return verdictOf(R, 'HOLD', 'wait', 'Manter como está: ' + (purchases < S.minPurchases ? 'só ' + purchases + ' compras (o passo pede ' + S.minPurchases + ')' : 'o CPA de ' + fmtMoney(facts.cpaCents) + ' não está no limite de ' + fmtMoney(Math.min(...limits)) + ' para aumentar') + '.', { ...base, ruleId: 'scale_hold', origin: 'meta-test-structure: aumento só com CPA ≤ alvo', e1: 'SCALE' });
    }
    const wait = P.test.scaleStepMinHours * 3600000;
    if (isNum(plan.lastBudgetChangeAtMs) && isNum(ctx.nowMs) && ctx.nowMs - plan.lastBudgetChangeAtMs < wait) {
      const left = Math.ceil((wait - (ctx.nowMs - plan.lastBudgetChangeAtMs)) / 3600000);
      return verdictOf(R, 'HOLD', 'wait', 'Pode escalar, mas a última mudança de orçamento foi há menos de ' + P.test.scaleStepMinHours + ' h: faltam ' + left + ' h.', { ...base, ruleId: 'scale_wait', origin: 'Regra do dono · limits.yaml ads.scale_step_min_hours', e1: 'SCALE' });
    }
    const budget = isInt(plan.dailyBudgetCents) ? plan.dailyBudgetCents : null;
    const step = budget !== null ? Math.floor((budget * P.test.scaleStepPctMax) / 100) : null;
    const headline = budget !== null ? 'Pode subir o orçamento diário de ' + fmtMoney(budget) + ' para ' + fmtMoney(budget + step) + ' (+' + P.test.scaleStepPctMax + '%).' : 'Pode subir o orçamento em até ' + P.test.scaleStepPctMax + '%.';
    const details = [];
    if (budget !== null && isInt(P.env.accountDailyCapCents)) details.push('Confira o teto diário da conta: ' + fmtMoney(P.env.accountDailyCapCents) + ' (a soma dos conjuntos não pode passar dele).');
    return verdictOf(R, 'SCALE_STEP', 'go', headline, {
      ...base,
      details,
      ruleId: 'scale_step',
      origin: 'Regra do dono · limits.yaml ads.scale_step_pct_max e scale_step_min_hours',
      action: 'Aplicar uma vez por conjunto por dia e esperar ' + P.test.scaleStepMinHours + ' h antes do próximo passo.',
      e1: 'SCALE',
    });
  }

  /** Os oito campos do cartão de desenho do experimento (ads-experiment-design). Devolve os que faltam. */
  const DESIGN_FIELDS = [
    ['decision', 'a decisão que o teste informa'],
    ['hypothesis', 'a hipótese falsificável'],
    ['treatmentControl', 'tratamento, controle e população'],
    ['metrics', 'métrica primária, fonte e guardrails'],
    ['minEffect', 'o menor efeito que vale agir, em dinheiro'],
    ['duration', 'a duração em ciclos de conversão'],
    ['stopRule', 'a regra de parada e de decisão'],
    ['exclusions', 'as exclusões (congelamento, mudança simultânea, rastreamento)'],
  ];
  function designCardMissing(design) {
    return DESIGN_FIELDS.filter(([k]) => !design || typeof design[k] !== 'string' || design[k].trim().length < 3).map(([k, label]) => ({ key: k, label }));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Quanto este orçamento consegue provar (ads-experiment-design)
  // ---------------------------------------------------------------------------------------------------------------

  /** n por braço = 15,7 × p̄(1−p̄) ÷ d², p̄ = média das duas taxas; p1 e p2 são frações (0,02 = 2%). */
  function sampleSize(p1, p2, cpcCents, budgetCents) {
    if (!isNum(p1) || !isNum(p2) || p1 <= 0 || p2 <= 0 || p1 >= 1 || p2 >= 1) return { ok: false, message: 'Informe duas taxas entre 0 e 100%.' };
    if (p1 === p2) return { ok: false, message: 'As duas taxas são iguais: não há diferença para detectar.' };
    const pbar = (p1 + p2) / 2;
    const d = Math.abs(p1 - p2);
    const n = Math.ceil((15.7 * pbar * (1 - pbar)) / (d * d));
    const out = { ok: true, nPerArm: n, pbar, d, costPerArmCents: null, verdict: 'needs_input' };
    if (isInt(cpcCents) && cpcCents > 0) {
      out.costPerArmCents = n * cpcCents;
      if (isInt(budgetCents) && budgetCents > 0) out.verdict = out.costPerArmCents <= budgetCents ? 'decision_grade' : 'directional';
    }
    return out;
  }

  /** Menor vantagem "clara" (cauda única 5%, binomial exata, moeda justa) para n compras no total, 5 ≤ n ≤ 20. */
  function smallestClearLead(n) {
    if (!isInt(n) || n < 5 || n > 20) return null;
    const C = (a, b) => {
      let r = 1;
      for (let i = 1; i <= b; i++) r = (r * (a - b + i)) / i;
      return Math.round(r);
    };
    for (let k = Math.ceil(n / 2) + 1; k <= n; k++) {
      let tail = 0;
      for (let j = k; j <= n; j++) tail += C(n, j);
      if (tail / 2 ** n < 0.05) return { winner: k, loser: n - k };
    }
    return null;
  }

  /** a e b: compras dos dois braços com gasto parecido. */
  function readSplit(a, b, equalSpend) {
    const total = a + b;
    if (!isInt(a) || !isInt(b) || a < 0 || b < 0) return { state: 'invalid', text: 'Informe duas contagens inteiras.' };
    if (equalSpend === false) return { state: 'directional', text: 'Gasto bem diferente entre os braços: a tabela não se aplica. Leitura direcional.' };
    if (total < 5) return { state: 'inconclusive', text: 'Com menos de 5 compras no total nenhuma divisão é clara.' };
    if (total > 20) return { state: 'directional', text: 'Acima de 20 compras a tabela não se aplica. Leitura direcional.' };
    const lead = smallestClearLead(total);
    const big = Math.max(a, b);
    if (big >= lead.winner) return { state: 'clear', lead, text: big + ' a ' + (total - big) + ' é uma vantagem clara (a menor clara com ' + total + ' compras é ' + lead.winner + ' a ' + lead.loser + ').' };
    return { state: 'inconclusive', lead, text: big + ' a ' + (total - big) + ' é inconclusivo, por melhor que o CPA pareça (a menor clara com ' + total + ' compras é ' + lead.winner + ' a ' + lead.loser + ').' };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Fadiga de criativo (fatigue-diagnosis)
  // ---------------------------------------------------------------------------------------------------------------

  const rel = (now, base) => (isNum(now) && isNum(base) && base > 0 ? (now - base) / base : null);

  /**
   * base e win: { hook, hold, ctr (em %), cpmCents, cpaCents } e, na janela: impressions, freq7d.
   * ctx: { daysLive, daysOfPattern, audience: 'cold'|'warm', inLearning, cpmMultiplierBps, freeze }
   */
  function classifyFatigue(base, win, ctx, P) {
    const F = P.fatigue;
    const out = { state: null, severity: 'wait', route: null, evidence: {}, action: '', notes: [] };
    const set = (state, severity, route, action) => Object.assign(out, { state, severity, route, action });
    if (ctx.inLearning || (isNum(ctx.daysLive) && ctx.daysLive < F.minDaysLive)) {
      set('LEARNING', 'wait', null, 'Aguardar: menos de ' + F.minDaysLive + ' dias no ar ou ainda em aprendizado. Sem edições.');
      return out;
    }
    if (!isNum(win.impressions) || win.impressions < F.minImpressions) {
      set('NOT_ENOUGH_DATA', 'wait', null, 'Menos de ' + fmtInt(F.minImpressions) + ' impressões na janela. Aguardar ou consolidar.');
      return out;
    }
    const mul = isInt(ctx.cpmMultiplierBps) ? ctx.cpmMultiplierBps : 10000;
    const expectedCpm = isNum(base.cpmCents) ? (base.cpmCents * mul) / 10000 : null;
    const d = { hook: rel(win.hook, base.hook), hold: rel(win.hold, base.hold), ctr: rel(win.ctr, base.ctr), cpm: rel(win.cpmCents, expectedCpm), cpa: rel(win.cpaCents, base.cpaCents) };
    out.evidence = { deltas: d, freq7d: win.freq7d, expectedCpmCents: expectedCpm, baseline: base, window: win };
    const missing = ['hook', 'hold', 'ctr', 'cpm'].filter((k) => d[k] === null);
    if (missing.length) {
      set('NOT_ENOUGH_DATA', 'wait', null, 'Faltam números de linha de base ou da janela (' + missing.join(', ') + '). Sem a base própria do anúncio não há diagnóstico.');
      return out;
    }
    const crash = F.crashPct / 100;
    const hasCrash = d.hook <= -crash || d.hold <= -crash || d.ctr <= -crash;
    const needDays = hasCrash ? 2 : F.minDays;
    if (!isNum(ctx.daysOfPattern) || ctx.daysOfPattern < needDays) {
      set('NOT_ENOUGH_DATA', 'wait', null, 'O padrão aparece há ' + (isNum(ctx.daysOfPattern) ? ctx.daysOfPattern : '?') + ' dia(s). Um estado exige ' + F.minDays + ' dias (' + 2 + ' se a queda passar de ' + F.crashPct + '%).');
      return out;
    }
    const drop = (v, pct) => v <= -pct / 100;
    const band = F.healthyBandPct / 100;
    const within = (v) => Math.abs(v) <= band;
    const holdStable = Math.abs(d.hold) <= F.holdStablePct / 100;
    const freq = isNum(win.freq7d) ? win.freq7d : null;
    let routeNote = '';
    if (ctx.freeze) routeNote = ' Congelamento: o pedido de renovação entra na fila de 2 de dezembro, a menos que existam anúncios sazonais prontos; agora valem só pausas e orçamento.';

    if (ctx.audience === 'warm' && freq !== null && freq > F.warmFreqMax && d.ctr < 0) {
      set('WARM_SATURATION', 'stop', 'A7', 'Cortar o orçamento do público quente: frequência de 7 dias acima de ' + fmtDec(F.warmFreqMax, 1) + ' com CTR caindo.' + routeNote);
    } else if (ctx.audience !== 'warm' && drop(d.ctr, F.ctrDropPct) && d.cpm > band && freq !== null && freq > F.coldFreqMax) {
      set('AUDIENCE_FATIGUE', 'stop', 'A6', 'Pedir ao A6 um conceito com outra persona ou cenário e ampliar o público. Trocar só os ganchos não resolve.' + routeNote);
    } else if (drop(d.hold, F.holdDropPct)) {
      set('CONCEPT_FATIGUE', 'stop', 'A6', 'Pedir ao A6 um conceito novo, com ângulo diferente.' + routeNote);
    } else if (drop(d.hook, F.hookDropPct) && (holdStable || d.hold > -F.holdDropPct / 100)) {
      set('HOOK_FATIGUE', 'stop', 'A6', 'Pedir ao A6 3 ganchos novos, de tipos diferentes, com o mesmo corpo.' + routeNote);
      if (!holdStable) out.notes.push('O hold também caiu ' + fmtPct(Math.abs(d.hold) * 100, 0) + ': se passar de ' + F.holdDropPct + '% vira fadiga de conceito.');
    } else if (drop(d.ctr, F.ctrDropPct) && Math.abs(d.cpm) <= band) {
      set('CREATIVE_FATIGUE', 'stop', 'A6', (d.hook < -0.1 ? 'Renovar os ganchos (o hook rate caiu).' : 'Pedir um conceito novo (o hook rate não explica a queda do CTR).') + routeNote);
    } else if (d.cpm > band && within(d.ctr) && within(d.hook)) {
      set('AUCTION_PRESSURE', 'warn', 'A7', 'Sem mudança criativa. Rever o orçamento contra o envelope com o multiplicador de pico.');
    } else if (within(d.hook) && within(d.hold) && within(d.ctr) && within(d.cpm)) {
      set('HEALTHY', 'go', null, 'Nada a fazer.');
      if (isNum(win.cpaCents) && isNum(base.targetCpaCents) && win.cpaCents > base.targetCpaCents) {
        out.severity = 'warn';
        out.route = 'A8';
        out.action = 'Os sinais de criativo estão saudáveis, mas o CPA passou do alvo: rodar o diagnóstico de funil e conferir a medição.';
      }
    } else {
      set('UNCLASSIFIED', 'warn', 'A8', 'Há sinais fora da faixa que não encaixam em um estado conhecido. Rodar o diagnóstico de funil antes de mexer em criativo.');
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Funil (funnel-diagnosis)
  // ---------------------------------------------------------------------------------------------------------------

  const FUNNEL_STAGES = [
    { id: 'ctr', label: 'Clique no anúncio (CTR do link)', num: 'linkClicks', den: 'impressions' },
    { id: 'lpv', label: 'Chegada na página (visualizações ÷ cliques)', num: 'lpv', den: 'linkClicks' },
    { id: 'atc', label: 'Adicionar ao carrinho (por sessão)', num: 'atc', den: 'sessions' },
    { id: 'checkout', label: 'Iniciar checkout (por carrinho)', num: 'checkouts', den: 'atc' },
    { id: 'purchase', label: 'Comprar (por checkout)', num: 'purchases', den: 'checkouts' },
  ];
  const FUNNEL_CAUSES = {
    ctr: { cause: 'Criativo perdendo força ou público errado.', check: 'Rodar o diagnóstico de fadiga e comparar com o CTR do próprio anúncio.', fix: 'Renovar ganchos ou conceito.', owner: 'A6' },
    lpv: { cause: 'Página lenta, link quebrado ou aplicativo pesado.', check: 'Velocidade da página, o link do anúncio e redirecionamentos.', fix: 'Corrigir o link e aliviar a mídia da página.', owner: 'Você (configuração) e A4' },
    atc: { cause: 'A página não cumpre a promessa do anúncio, tem pouca prova em escala ou o preço assustou.', check: 'Comparar o título do anúncio com o da página; ver se há mídia em escala e se o preço aparece no anúncio.', fix: 'Alinhar o título, pôr prova em escala (A4) e testar o preço no anúncio.', owner: 'A3, A4 e A6' },
    checkout: { cause: 'Frete ou prazo revelado tarde; pouca confiança no carrinho.', check: 'Configuração de frete, a linha de entrega na página e o carrinho.', fix: 'Mostrar frete e prazo na página; testar um limite de frete grátis.', owner: 'A4 e você (configuração)' },
    purchase: { cause: 'Atrito no pagamento, taxas ou impostos surpresa, pagamentos que falham ou carteiras ausentes.', check: 'Configurações do checkout e os motivos de checkout abandonado.', fix: 'Ativar carteiras, corrigir taxas e criar o fluxo de checkout abandonado.', owner: 'A9 e você (configuração)' },
  };

  /**
   * now e base: { impressions, linkClicks, lpv, sessions, atc, checkouts, purchases }; contributionCents (opcional, do período).
   * Devolve as taxas de cada etapa, a primeira etapa quebrada contra a própria base e a causa mais provável.
   */
  function diagnoseFunnel(now, base, P, contributionCents) {
    const F = P.funnel;
    const out = { ok: true, stages: [], broken: null, allDown: false, notEnough: false, notes: [], experiment: null };
    const enough = (isNum(now.sessions) && now.sessions >= F.minSessions) || (isNum(now.linkClicks) && now.linkClicks >= F.minClicks);
    if (!enough) {
      out.ok = false;
      out.notEnough = true;
      out.message = 'Amostra pequena: o diagnóstico de etapas pede pelo menos ' + F.minSessions + ' sessões do produto ou ' + F.minClicks + ' cliques no link na janela.';
      return out;
    }
    if (isInt(contributionCents) && contributionCents <= 0) out.notes.push('Comece pelo dinheiro: a contribuição do período é ' + fmtMoney(contributionCents) + '. O funil só explica por quê.');
    const pct = (n, d) => (isNum(n) && isNum(d) && d > 0 ? (100 * n) / d : null);
    for (const st of FUNNEL_STAGES) {
      const rn = pct(now[st.num], now[st.den]);
      const rb = pct(base[st.num], base[st.den]);
      const delta = rn !== null && rb !== null && rb > 0 ? (rn - rb) / rb : null;
      const brokenRel = delta !== null && delta <= -F.stageDropPct / 100;
      const brokenAbs = st.id === 'lpv' && rn !== null && rn < F.lpvRateMinPct;
      out.stages.push({ id: st.id, label: st.label, now: rn, base: rb, delta, broken: brokenRel || brokenAbs, brokenBy: brokenAbs ? 'abs' : brokenRel ? 'rel' : null });
    }
    const broken = out.stages.filter((s) => s.broken);
    if (broken.length >= 4) {
      out.allDown = true;
      out.broken = null;
      out.cause = { cause: 'Todas as etapas caíram juntas: mudança na qualidade do tráfego, rastreamento quebrado ou problema no site.', check: 'Divergência Shopify × Meta e o estado do site.', fix: 'Conferir o rastreamento e reverter a última mudança.', owner: 'A8 e você' };
    } else if (broken.length) {
      out.broken = broken[0];
      out.cause = FUNNEL_CAUSES[broken[0].id];
      out.others = broken.slice(1).map((s) => s.id);
    } else {
      out.cause = null;
      out.notes.push('Nenhuma etapa caiu ' + F.stageDropPct + '% ou mais contra a base. Se o dinheiro ainda está ruim, confira a medição.');
    }
    if (out.broken && out.broken.base !== null) {
      const p1 = out.broken.base / 100;
      const p2 = Math.min(0.99, p1 * 1.15);
      const ss = sampleSize(p1, p2, null, null);
      if (ss.ok) out.experiment = { stage: out.broken.id, change: 'Corrigir a causa acima', metric: out.broken.label, nPerArm: ss.nPerArm, durationDays: 7, decisionRule: 'manter se a taxa subir 15% em termos relativos' };
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Cartões e decisões (estado derivado, concordância com as recomendações)
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * card: { version, expiresAtMs|null, lastReplyMs|null }, decision: { status, version, deferUntilMs, decidedMs } | null.
   * Estados: pending, approved, adjust, rejected, deferred, expired, invalidated. Prazo vencido = nada acontece.
   */
  function cardState(card, decision, nowMs) {
    const version = card.version || 1;
    const expired = isNum(card.expiresAtMs) && nowMs > card.expiresAtMs;
    if (decision && decision.status !== 'pending') {
      const dv = decision.version || 1;
      if (dv < version) return expired ? 'expired' : 'invalidated';
      if (decision.status === 'deferred' && isNum(decision.deferUntilMs) && nowMs >= decision.deferUntilMs) return expired ? 'expired' : 'pending';
      // A bola voltou para o dono: o agente respondeu DEPOIS de um ajuste ou de uma rejeição (uma pergunta, uma explicação nova).
      if ((decision.status === 'adjust' || decision.status === 'rejected') && isNum(card.lastReplyMs) && isNum(decision.decidedMs) && card.lastReplyMs > decision.decidedMs) return expired ? 'expired' : 'pending';
      return decision.status;
    }
    return expired ? 'expired' : 'pending';
  }

  /** Pode adiar? Até `deferMax` vezes e nunca além do prazo do cartão. */
  function canDefer(card, decision, nowMs, P) {
    const used = decision && decision.deferCount ? decision.deferCount : 0;
    if (card.kind === 'project') return { ok: true, used, left: null };
    if (used >= P.cards.deferMax) return { ok: false, used, left: 0, reason: 'Este cartão já foi adiado ' + used + ' vezes. Decida ou deixe vencer; sem resposta nada acontece.' };
    const options = P.cards.deferDays.map((d) => nowMs + d * 86400000).filter((t) => !isNum(card.expiresAtMs) || t < card.expiresAtMs);
    if (!options.length) return { ok: false, used, left: P.cards.deferMax - used, reason: 'O prazo do cartão é antes da menor data de adiamento. Decida ou deixe vencer.' };
    return { ok: true, used, left: P.cards.deferMax - used, optionsMs: options };
  }

  /** Modo sombra (handoff §8.3): decisões do dono contra a recomendação do agente, só em cartões de operação reais. */
  function shadowStats(items, todayDay, P) {
    const done = items.filter((i) => i.status && i.status !== 'pending' && i.rec);
    const agree = done.filter((i) => i.status === i.rec).length;
    const adjusted = done.filter((i) => i.status === 'adjust').length;
    const days = done.length ? Math.max(...done.map((i) => daysBetween(i.day, todayDay))) + 1 : 0;
    const pct = done.length ? Math.round((100 * agree) / done.length) : null;
    return {
      n: done.length,
      agree,
      adjusted,
      pct,
      days,
      meetsDays: days >= P.shadow.days,
      meetsAgreement: pct !== null && pct >= P.shadow.agreementPct,
      smallSample: done.length < P.shadow.minN,
    };
  }

  return {
    // formatos
    toCents, toInt, toNumber, fmtMoney, fmtInt, fmtDec, fmtPct, fmtBpsX, fmtDay, microsToCents, centsToMicros, roundDiv, ceilDiv,
    // dias
    isDay, parseDay, daysBetween, addDays, dayInZone, countdown, seasonAt,
    // economia
    envelope, ceilToEnding, capCheck, peakCheck, buildParams,
    // testes
    judgeTest, judgeScale, divergence, cleanRows, designCardMissing, DESIGN_FIELDS,
    sampleSize, smallestClearLead, readSplit,
    // performance
    classifyFatigue, diagnoseFunnel, FUNNEL_STAGES, FUNNEL_CAUSES,
    // aprovações
    cardState, canDefer, shadowStats,
  };
});
