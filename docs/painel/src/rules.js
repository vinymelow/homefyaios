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

  const PLAIN_INT = /^(?:0|[1-9]\d*)$/;
  const GROUPED_INT = /^[1-9]\d{0,2}(?:[.,]\d{3})+$/;

  /**
   * "29,90", "29.90", "1.234,56", "US$ 29,90" → 2990. Qualquer coisa duvidosa vira null (nunca um valor chutado): zero à esquerda
   * ("00,50", "0,005"), espaço no meio ("1 2,50"), três casas decimais e milhar fora do lugar ("0.125", "1.23.456") são recusados.
   * Um separador sozinho seguido de exatamente três dígitos é lido como MILHAR, com o grupo no lugar certo: "1.234" e "1,234" são
   * US$ 1.234,00 ("6,125" é US$ 6.125,00, não 6 dólares e 12 centavos). Para centavos, digite sempre uma ou duas casas ("6,12").
   * `opts.signed`: aceita um "-" (ou "−") na frente, para valores que podem ser negativos, como a contribuição de um período.
   */
  function toCents(input, opts) {
    if (typeof input !== 'string') return null;
    const signed = !!(opts && opts.signed);
    let s = input.trim();
    let sign = 1;
    const takeSign = () => {
      const m = /^[-−]\s*/.exec(s);
      if (signed && m) {
        sign = -1;
        s = s.slice(m[0].length);
      }
    };
    takeSign();
    s = s.replace(/^(?:US\$|\$)\s*/i, '');
    if (sign === 1) takeSign();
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
      if (!GROUPED_INT.test(intPart)) return null;
      if (new Set(intPart.match(/[.,]/g)).size > 1) return null;
      intPart = intPart.replace(/[.,]/g, '');
    } else if (!PLAIN_INT.test(intPart)) return null;
    const dollars = Number(intPart);
    const cents = dollars * 100 + Number((frac + '00').slice(0, 2));
    if (!Number.isSafeInteger(cents)) return null;
    return cents === 0 ? 0 : sign * cents;
  }

  /** Inteiro não negativo digitado ("12", "1.234"). Zero à esquerda ("007", "0.123") e milhar fora do lugar ("1234.567") são recusados. */
  function toInt(input) {
    if (typeof input !== 'string') return null;
    const s = input.trim();
    const digits = PLAIN_INT.test(s) ? s : /^[1-9]\d{0,2}(?:\.\d{3})+$/.test(s) ? s.replace(/\./g, '') : null;
    if (digits === null || digits.length > 15) return null;
    const n = Number(digits);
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

  const MONTHS_PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  /** 2026-12-02 → "2 de dezembro". */
  function fmtDayLong(s) {
    const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(s) : null;
    return m && MONTHS_PT[+m[2] - 1] ? +m[3] + ' de ' + MONTHS_PT[+m[2] - 1] : '—';
  }

  /** Dia da loja (America/Denver) a partir de um instante; o resto do arquivo trabalha só com "YYYY-MM-DD". */
  function dayInZone(ms, timeZone) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
    return parts; // en-CA entrega YYYY-MM-DD
  }

  /** Contagem regressiva em palavras. `P.cards.urgentHours`: abaixo disso, urgente (o mesmo corte do Jarvis, params.json). */
  function countdown(expiresAtMs, nowMs, P) {
    const ms = expiresAtMs - nowMs;
    if (ms <= 0) return { ms, label: 'prazo vencido', urgent: true, expired: true };
    const min = Math.floor(ms / 60000);
    const h = Math.floor(min / 60);
    const d = Math.floor(h / 24);
    let label;
    if (d >= 2) label = 'em ' + d + ' dias';
    else if (h >= 1) label = 'em ' + h + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '');
    else label = 'em ' + Math.max(1, min) + ' min';
    return { ms, label, urgent: ms < P.cards.urgentHours * 3600000, expired: false };
  }

  /** Fase do calendário Q4 e congelamento para um dia da loja. */
  function seasonAt(day, season) {
    const freeze = !!season && inRange(day, season.freeze);
    let cpmMultiplierBps = 10000;
    for (const m of (season && season.cpmMultiplier) || []) if (inRange(day, m)) cpmMultiplierBps = m.valueBps;
    return { freeze, cpmMultiplierBps, daysToFreeze: season && season.freeze ? daysBetween(day, season.freeze.from) : null };
  }

  /** O maior multiplicador de CPM do calendário (a semana de pico); 10000 quando não há pico. Vem do limits.yaml, nunca de um número solto. */
  function peakMultiplierBps(season) {
    let peak = 10000;
    for (const m of (season && season.cpmMultiplier) || []) if (isInt(m.valueBps) && m.valueBps > peak) peak = m.valueBps;
    return peak;
  }

  /**
   * O contexto de um veredito, sem lacuna silenciosa: o dia da loja, o relógio e o congelamento. O que não se sabe trava (INV-011):
   * sem o dia de hoje não há como dizer que o dado é fresco; o congelamento sai do calendário do limits.yaml, e um `freeze: false` de
   * quem chama não vence o calendário (só `true` soma). Sem dia e sem `freeze`, fica `null` = não sei.
   */
  function resolveCtx(ctx, P) {
    const c = ctx || {};
    const today = isDay(c.today) ? c.today : null;
    const calendarFreeze = today !== null && !!(P.season && P.season.freeze) && inRange(today, P.season.freeze);
    let freeze;
    if (typeof c.freeze === 'boolean') freeze = c.freeze || calendarFreeze;
    else freeze = today !== null ? calendarFreeze : null;
    return { today, nowMs: isNum(c.nowMs) ? c.nowMs : null, freeze, accountOthersCents: isInt(c.accountDailyOthersCents) && c.accountDailyOthersCents >= 0 ? c.accountDailyOthersCents : null };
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
  /** Campos opcionais: ausente (`undefined`) vale zero; informado e inválido (`null`, negativo, quebrado) é dado faltando, nunca zero em silêncio. */
  const ENVELOPE_OPTIONAL = { feeFixedCents: 'taxa fixa por pedido', shipSubsidyCents: 'subsídio de frete', aovCents: 'ticket médio (AOV)' };

  /**
   * inp: priceCents, landedCents, feeBps, feeFixedCents, returnsBps, shipSubsidyCents, aovCents.
   * P.env: targetCpaRatioBps, testBudgetBeMultipleBps, maxTestBudgetCapCents, testWindowDays, minDailyBudgetCents,
   *        priceFloorMultiple, priceEndingCents, kitOnlyBelowCents, minCmPctAmber, hardToBuyBeCpaBelowCents,
   *        targetCpaHardBelowCents, accountDailyCapCents (opcional), cpmMultiplierBps (opcional).
   * Faltou preço, custo ou taxa: "envelope missing", sem chutar (budget-envelope, passo 1). Preço e custo posto zerados também
   * são dado faltando: um produto de graça não existe, e zero é o que sobra de um campo que ninguém preencheu.
   */
  function envelope(inp, P) {
    const E = P.env;
    const missing = Object.keys(ENVELOPE_LABELS).filter((k) => !isInt(inp[k]) || inp[k] < 0 || ((k === 'priceCents' || k === 'landedCents') && inp[k] === 0));
    for (const k of Object.keys(ENVELOPE_OPTIONAL)) if (inp[k] !== undefined && !(isInt(inp[k]) && inp[k] >= (k === 'aovCents' ? 1 : 0))) missing.push(k);
    if (missing.length) {
      const labels = Object.assign({}, ENVELOPE_LABELS, ENVELOPE_OPTIONAL);
      return {
        ok: false,
        missing,
        message: 'Envelope incompleto: falta ' + missing.map((k) => labels[k]).join(', ') + '. Sem isso, nenhum orçamento é calculado.',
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
    // Reserva zerada engorda a margem: não trava (pode ser de propósito), mas diz.
    if (inp.feeBps === 0 && !(isInt(inp.feeFixedCents) && inp.feeFixedCents > 0)) {
      flag('FEE_ZERO', 'warn', 'A taxa de pagamento está em 0% e sem taxa fixa: o Shopify Payments cobra por pedido. Confirme a taxa real antes de confiar na margem.');
    }
    if (inp.returnsBps === 0) {
      flag('RETURNS_ZERO', 'warn', 'A reserva de devoluções está em 0%: toda loja devolve alguma coisa. Use o histórico ou uma estimativa antes de confiar na margem.');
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
    // O mesmo rigor para params.json: um número que falta (ou veio como texto) para a montagem, em vez de virar NaN dentro de uma regra.
    const section = (obj, keys, prefix) => {
      const out = {};
      for (const k of keys) {
        const v = (obj || {})[k];
        if (!isNum(v)) throw new Error('params.json sem ' + prefix + '.' + k);
        out[k] = v;
      }
      return out;
    };
    const bps = (ratio) => Math.round(ratio * 10000);
    const xEnv = section(extra.env, ['testBudgetBeMultipleBps', 'priceEndingCents', 'hardToBuyBeCpaBelowCents', 'targetCpaHardBelowCents'], 'env');
    const xTest = section(extra.test, ['minReadSpendBps', 'minReadDays', 'killMinPurchases', 'killConsecutiveDays', 'successMinDays', 'staleHours', 'divergenceFewOrders'], 'test');
    const xHand = section(extra.handoff, ['killFastSpendBps', 'killCpaBps', 'killAfterSpendBps', 'scaleCpaMaxBps', 'scaleMinPurchases', 'scaleMinDays'], 'handoff');
    const xFat = section(extra.fatigue, ['crashPct', 'crashConfirmDays', 'healthyBandPct', 'holdStablePct', 'hookFellPct', 'minDaysLive'], 'fatigue');
    const xFun = section(extra.funnel, ['minSessions', 'minClicks', 'lpvRateMinPct', 'stageDropPct', 'allDownStages', 'experimentLiftPct', 'experimentMaxRatePct', 'experimentDays'], 'funnel');
    const xCards = section(extra.cards, ['deferMax', 'urgentHours'], 'cards');
    const xShadow = section(extra.shadow, ['days', 'agreementPct', 'minN'], 'shadow');
    if (!Array.isArray((extra.cards || {}).deferDays) || !extra.cards.deferDays.length || !extra.cards.deferDays.every((d) => isNum(d) && d > 0)) throw new Error('params.json sem cards.deferDays');
    const E = Object.assign({}, xEnv, {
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
      minRead: { spendBps: xTest.minReadSpendBps, days: xTest.minReadDays },
      divergenceMaxPct: num(ads.tracking_divergence_max_pct, 'ads.tracking_divergence_max_pct'),
      divergenceFewOrders: xTest.divergenceFewOrders,
      staleHours: xTest.staleHours,
      scaleStepPctMax: num(ads.scale_step_pct_max, 'ads.scale_step_pct_max'),
      scaleStepMinHours: num(ads.scale_step_min_hours, 'ads.scale_step_min_hours'),
    };
    const owner = {
      id: 'owner',
      label: 'Regras do dono (limits.yaml)',
      killFast: { spendBps: bps(num(ads.kill_fast_spend_x_breakeven, 'ads.kill_fast_spend_x_breakeven')), atcRequired: true },
      kill: { cpaBps: bps(num(ads.kill_cpa_x_breakeven, 'ads.kill_cpa_x_breakeven')), minPurchases: xTest.killMinPurchases, consecutiveDays: xTest.killConsecutiveDays, afterSpendBps: null },
      success: { minPurchases: num(ads.success_min_purchases, 'ads.success_min_purchases'), minDays: xTest.successMinDays, cpaMaxBps: null, useTarget: true },
    };
    const h = xHand;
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
    const presets = { owner, handoff, mixed };
    if (!presets[extra.test.activePreset]) throw new Error('params.json sem test.activePreset (owner, handoff ou mixed)');
    return {
      env: E,
      test: Object.assign({ presets, activePreset: extra.test.activePreset }, baseTest),
      fatigue: {
        hookDropPct: num(fat.hook_rate_drop_pct, 'fatigue.hook_rate_drop_pct'),
        holdDropPct: num(fat.hold_rate_drop_pct, 'fatigue.hold_rate_drop_pct'),
        ctrDropPct: num(fat.ctr_drop_pct, 'fatigue.ctr_drop_pct'),
        coldFreqMax: num(fat.cold_frequency_7d_max, 'fatigue.cold_frequency_7d_max'),
        warmFreqMax: num(fat.warm_frequency_7d_max, 'fatigue.warm_frequency_7d_max'),
        minImpressions: num(fat.min_impressions_window, 'fatigue.min_impressions_window'),
        minDays: num(fat.min_days_pattern, 'fatigue.min_days_pattern'),
        crashPct: xFat.crashPct,
        crashConfirmDays: xFat.crashConfirmDays,
        healthyBandPct: xFat.healthyBandPct,
        holdStablePct: xFat.holdStablePct,
        hookFellPct: xFat.hookFellPct,
        minDaysLive: xFat.minDaysLive,
      },
      funnel: xFun,
      cards: Object.assign({}, xCards, { deferDays: extra.cards.deferDays.slice() }),
      shadow: xShadow,
      season: {
        freeze: season.freeze ? { from: String(season.freeze.from), to: String(season.freeze.to) } : null,
        cpmMultiplier: ((season.cpm_multiplier) || []).map((m) => ({ from: String(m.from), to: String(m.to), valueBps: bps(m.value) })),
      },
    };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Veredito de um teste e de um conjunto em escala (a regra decide, o painel só mostra qual regra e com que número)
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * Separa as linhas que valem das que não valem. Vale: dia real, gasto e compras inteiros e não negativos (o último lançamento do
   * mesmo dia substitui o anterior). `dropped` conta o que foi descartado: descartar em silêncio engorda o resultado.
   */
  function auditRows(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const byDay = new Map();
    let dropped = 0;
    for (const r of list) {
      if (!r || !isDay(r.date) || !isInt(r.spendCents) || r.spendCents < 0 || !isInt(r.purchases) || r.purchases < 0) {
        dropped += 1;
        continue;
      }
      byDay.set(r.date, r); // o último lançamento do mesmo dia vale
    }
    return { rows: [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : 1)), dropped };
  }
  const cleanRows = (rows) => auditRows(rows).rows;

  /** 25 → "25"; 25,2 → "25,2". Para mostrar a divergência sem esconder a casa que decide. */
  const fmtPctShort = (n) => (isNum(n) ? fmtDec(n, Number.isInteger(n) ? 0 : 1) : '—');
  /** 1 → "no último dia"; 5 → "nos últimos 5 dias". */
  const fmtLastDays = (n) => (n === 1 ? 'no último dia' : 'nos últimos ' + n + ' dias');
  /** 1 → "1 dia"; 3 → "3 dias". */
  const nDias = (n) => n + (n === 1 ? ' dia' : ' dias');

  /**
   * A divergência da skill ads-measurement-integrity: 100 × |Shopify(da Meta) − Meta| ÷ Shopify(da Meta).
   * Com `P`, devolve também `over` (acima do limite do limits.yaml) e `fewOrders`, pelos números dos parâmetros. O `pct` tem uma
   * casa decimal e serve para mostrar; quem decide é a conta inteira (25,2% passa de 25%, mesmo que o arredondado pareça 25%). O
   * número mostrado nunca contradiz o veredito: passou do limite → sobe para a décima de cima; não passou → desce.
   */
  function divergence(shopify, meta, P) {
    if (!isInt(shopify) || !isInt(meta) || shopify < 0 || meta < 0) return { known: false };
    const limit = P && P.test && isNum(P.test.divergenceMaxPct) ? P.test.divergenceMaxPct : null;
    const few = P && P.test && isNum(P.test.divergenceFewOrders) ? P.test.divergenceFewOrders : null;
    if (shopify === 0) return { known: true, pct: null, shopify, meta, undefinedBase: true, over: meta > 0, fewOrders: true };
    const diff = Math.abs(shopify - meta);
    const over = limit === null ? null : 100 * diff * 10000 > Math.round(limit * 10000) * shopify;
    const tenths = over === true ? ceilDiv(1000 * diff, shopify) : over === false ? Math.floor((1000 * diff) / shopify) : Math.round((1000 * diff) / shopify);
    return {
      known: true,
      pct: tenths / 10,
      shopify,
      meta,
      undefinedBase: false,
      over,
      fewOrders: few === null ? null : Math.max(shopify, meta) < few,
    };
  }

  const cpaWithin = (spend, purchases, be, bps) => purchases > 0 && spend * 10000 <= purchases * be * bps;
  const cpaAbove = (spend, purchases, be, bps) => purchases > 0 && spend * 10000 > purchases * be * bps;

  /**
   * Os números e os avisos de dados que as duas funções de veredito compartilham. `c` é o contexto já resolvido (resolveCtx).
   * `opts.windowDays`: na escala só vale o presente, os últimos N dias de calendário até o último lançamento; o histórico
   * inteiro esconde uma queda recente (20 dias bons seguidos de 5 sem compra ainda parecem um CPA bom).
   */
  function readRows(be, rows, P, c, opts) {
    const audit = auditRows(rows);
    const all = audit.rows;
    const firstAll = all[0].date;
    const last = all[all.length - 1].date;
    let from = firstAll;
    let rs = all;
    const windowDays = opts && isInt(opts.windowDays) && opts.windowDays > 0 ? opts.windowDays : null;
    if (windowDays !== null) {
      from = addDays(last, -(Math.min(windowDays, daysBetween(firstAll, last) + 1) - 1));
      rs = all.filter((r) => r.date >= from);
    }
    let spend = 0;
    let purchases = 0;
    let meta = 0;
    let metaKnown = true;
    const cum = [];
    for (const r of rs) {
      spend += r.spendCents;
      purchases += r.purchases;
      if (isInt(r.metaPurchases) && r.metaPurchases >= 0) meta += r.metaPurchases;
      else metaKnown = false;
      cum.push({ date: r.date, spend, purchases });
    }
    const days = daysBetween(from, last) + 1; // dias de calendário lidos; lacuna = dia sem lançamento
    const gaps = days - rs.length;
    const div = metaKnown ? divergence(purchases, meta, P) : { known: false };
    const ageDays = c.today !== null ? daysBetween(last, c.today) : null;
    const future = ageDays !== null && ageDays < 0;
    const stale = c.today === null || future || ageDays * 24 > P.test.staleHours;
    const staleReason =
      c.today === null
        ? 'não sei que dia é hoje na loja (sem isso não dá para saber se os dados são recentes nem se estamos no congelamento)'
        : future
          ? 'a última leitura é de um dia que ainda não chegou'
          : 'os dados estão velhos';
    const facts = {
      spendCents: spend,
      purchases,
      cpaCents: purchases > 0 ? roundDiv(spend, purchases) : null,
      spendBps: roundDiv(spend * 10000, be),
      days,
      readDays: rs.length,
      gaps,
      firstDate: from,
      lastDate: last,
      windowed: windowDays !== null,
      invalidRows: audit.dropped,
      metaPurchases: metaKnown ? meta : null,
      divergence: div,
      stale,
      ageDays,
    };
    const flags = [];
    if (gaps > 0) flags.push({ id: 'GAP', text: gaps + ' dia(s) sem lançamento entre ' + fmtDay(from) + ' e ' + fmtDay(last) + ': o gasto real pode ser maior que o somado, e a regra de dias seguidos só conta dias lançados em sequência.' });
    if (audit.dropped > 0) flags.push({ id: 'INVALID_ROWS', text: audit.dropped + ' lançamento(s) fora do formato (dia, gasto ou compras) foram ignorados: o gasto real pode ser maior que o somado. Sem graduação nem escala até corrigir; as regras de parada seguem valendo.' });
    if (c.today === null) flags.push({ id: 'STALE', text: 'Sem o dia de hoje da loja não dá para saber se a última leitura (' + fmtDay(last) + ') é recente nem se estamos no congelamento: sem data de referência não há escala.' });
    else if (future) flags.push({ id: 'STALE', text: 'A última leitura é de ' + fmtDay(last) + ', um dia que ainda não chegou: confira as datas. Dado de data impossível não libera escala.' });
    else if (stale) flags.push({ id: 'STALE', text: 'Última leitura de ' + fmtDay(last) + ' (' + ageDays + ' dias): dados velhos não liberam escala.' });
    if (!div.known) flags.push({ id: 'DIVERGENCE_UNKNOWN', text: 'Falta o número de compras da Meta em algum dia: a divergência não pode ser calculada, e sem ela não há graduação.' });
    else if (div.over) flags.push({ id: 'DIVERGENCE_OVER', text: div.undefinedBase ? 'A Meta conta compras e a Shopify não achou nenhuma vinda dela: o rastreamento não é confiável.' : 'Divergência de ' + fmtPctShort(div.pct) + '% entre a Shopify (' + div.shopify + ') e a Meta (' + div.meta + '), acima do limite de ' + fmtPctShort(P.test.divergenceMaxPct) + '%.' });
    if (c.freeze === true) flags.push({ id: 'FREEZE', text: 'Congelamento de fim de ano: só pausar e ajustar orçamento dentro da política; nada de graduar nem de mudar estrutura.' });
    return { rs, cum, facts, flags, spend, purchases, days, gaps, div, stale, staleReason, last, invalid: audit.dropped };
  }

  /** O que segura uma graduação ou um passo de escala mesmo com o CPA bom. Vazio = nada segura. */
  function holdReasons(R0, c) {
    const reasons = [];
    if (!R0.div.known) reasons.push('a divergência entre Shopify e Meta não pôde ser calculada');
    else if (R0.div.over) reasons.push('o rastreamento diverge além do limite');
    if (R0.stale) reasons.push(R0.staleReason);
    if (c.freeze === true) reasons.push('estamos no congelamento');
    if (R0.gaps > 0) reasons.push('há dia sem lançamento');
    if (R0.invalid > 0) reasons.push('há lançamento fora do formato');
    return reasons;
  }

  const verdictOf = (R, state, severity, headline, extra) =>
    Object.assign({ state, severity, headline, details: [], flags: [], facts: {}, next: {}, action: null, ruleId: null, origin: null, e1: null, preset: R.id, lateStop: null }, extra);

  function presetOf(P, name) {
    const key = name || P.test.activePreset;
    const R = Object.prototype.hasOwnProperty.call(P.test.presets, key) ? P.test.presets[key] : null;
    if (!R) throw new Error('conjunto de regras desconhecido: ' + name);
    return R;
  }

  /**
   * Corte por CPA: vale ao fim de cada um dos últimos N DIAS SEGUIDOS de calendário (regra do dono; um dia sem lançamento quebra a
   * sequência) ou depois de um gasto mínimo (handoff).
   */
  function killByCpa(K, cum, be) {
    const killNow = (c) => {
      if (c.purchases === 0) return false;
      if (K.minPurchases !== null && c.purchases < K.minPurchases) return false;
      if (K.afterSpendBps !== null && c.spend * 10000 < be * K.afterSpendBps) return false;
      return cpaAbove(c.spend, c.purchases, be, K.cpaBps);
    };
    if (K.consecutiveDays !== null) {
      const tail = cum.slice(-K.consecutiveDays);
      if (tail.length < K.consecutiveDays) return false;
      for (let i = 1; i < tail.length; i++) if (daysBetween(tail[i - 1].date, tail[i].date) !== 1) return false;
      return tail.every(killNow);
    }
    return killNow(cum[cum.length - 1]);
  }

  /** A frase do corte por CPA, igual no teste e na escala. */
  function killVerdict(R, K, be, f, base) {
    const thr = (bps) => ceilDiv(be * bps, 10000);
    const scope = f.windowed ? ' ' + fmtLastDays(f.days) : '';
    return verdictOf(R, 'KILL', 'stop', 'Pausar: o CPA de ' + fmtMoney(f.cpaCents) + scope + ' está acima de ' + fmtBpsX(K.cpaBps) + ' o equilíbrio (' + fmtMoney(thr(K.cpaBps)) + ')' + (K.consecutiveDays !== null ? ' há ' + K.consecutiveDays + ' dias seguidos' : ' depois de gastar ' + fmtMoney(thr(K.afterSpendBps))) + ', com ' + f.purchases + ' compras.', {
      ...base,
      ruleId: 'kill_cpa',
      origin: R.id === 'handoff' ? 'Handoff §8.3: CPA > ' + fmtBpsX(K.cpaBps) + ' o equilíbrio depois de gasto ≥ ' + fmtBpsX(K.afterSpendBps) + ' o equilíbrio' : 'Regra do dono · limits.yaml ads.kill_cpa_x_breakeven (CPA acumulado ao fim de cada um dos últimos ' + K.consecutiveDays + ' dias seguidos)',
      action: 'Pausar o conjunto no Gerenciador de Anúncios e marcar aqui como pausado.',
      e1: 'KILL',
    });
  }

  /**
   * Corte rápido: gasto ≥ N× o equilíbrio com zero compras. Vale sem leitura mínima; na escala olha só a janela. A regra do dono
   * ainda pede o carrinho abaixo da mediana da conta: "não" segura o corte (e avisa), desconhecido corta e pede a conferência.
   */
  function killFastCheck(R, plan, be, f, flags, base) {
    if (f.purchases !== 0 || f.spendCents * 10000 < be * R.killFast.spendBps) return null;
    const limit = fmtMoney(ceilDiv(be * R.killFast.spendBps, 10000));
    if (R.killFast.atcRequired && plan.atcBelowMedian === false) {
      flags.push({ id: 'KILL_FAST_HELD', text: 'O gasto passou de ' + limit + ' sem compra, mas o carrinho está acima da mediana da conta: o corte rápido fica segurado. Releia amanhã.' });
      return null;
    }
    const details = [];
    if (R.killFast.atcRequired && plan.atcBelowMedian !== true) details.push('Confirme que a taxa de adicionar ao carrinho está abaixo da mediana da conta; a regra do dono pede isso.');
    return verdictOf(R, 'KILL_FAST', 'stop', 'Pausar agora: gastou ' + fmtMoney(f.spendCents) + (f.windowed ? ' ' + fmtLastDays(f.days) : '') + ' sem nenhuma compra (limite: ' + limit + ', ' + fmtBpsX(R.killFast.spendBps) + ' o CPA de equilíbrio).', {
      ...base,
      details,
      ruleId: 'kill_fast',
      origin: R.id === 'handoff' ? 'Handoff §8.3: gasto ≥ ' + fmtBpsX(R.killFast.spendBps) + ' o equilíbrio e zero compras' : 'Regra do dono · limits.yaml ads.kill_fast_spend_x_breakeven',
      action: 'Pausar o conjunto no Gerenciador de Anúncios e marcar aqui como pausado. Pausar reduz risco; nada de apagar.',
      e1: 'KILL',
    });
  }

  /** O limite de CPA do sucesso: o alvo (0,7× o equilíbrio), uma fração do equilíbrio (handoff, 0,8×) ou os dois (o menor vale). */
  function successLimits(S, target, be) {
    const limits = [];
    if (S.useTarget && target !== null) limits.push(target);
    if (S.cpaMaxBps !== null) limits.push(Math.floor((be * S.cpaMaxBps) / 10000));
    return limits;
  }
  const cpaOk = (S, target, be, spend, purchases) => purchases > 0 && (!S.useTarget || (target !== null && spend <= purchases * target)) && (S.cpaMaxBps === null || cpaWithin(spend, purchases, be, S.cpaMaxBps));

  /**
   * O CPA alvo que a regra aceita: 0,7× o equilíbrio (limits.yaml). O plano só pode apertá-lo; um alvo acima do equilíbrio não existe
   * (desligaria o portão do dinheiro) e, sem alvo no plano, vale o da regra. `null` quando o plano não tem CPA de equilíbrio.
   */
  function effectiveTarget(plan, P) {
    const be = plan && plan.beCpaCents;
    if (!isInt(be) || be <= 0) return null;
    const rule = roundDiv(be * P.env.targetCpaRatioBps, 10000);
    const own = isInt(plan.targetCpaCents) && plan.targetCpaCents > 0 ? plan.targetCpaCents : null;
    return own !== null ? Math.min(own, rule) : rule;
  }

  /**
   * O teto do teste que a regra aplica: o menor entre o do limits.yaml e 3× o equilíbrio (budget-envelope, passo 4). O plano só pode
   * apertá-lo, nunca afrouxá-lo nem deixá-lo de fora. `null` quando o plano não tem CPA de equilíbrio.
   */
  function testBudgetCap(plan, P) {
    const be = plan && plan.beCpaCents;
    if (!isInt(be) || be <= 0) return null;
    const ruleCap = isInt(P.env.maxTestBudgetCapCents) && isInt(P.env.testBudgetBeMultipleBps) ? Math.min(P.env.maxTestBudgetCapCents, roundDiv(be * P.env.testBudgetBeMultipleBps, 10000)) : null;
    const planCap = isInt(plan.maxTestBudgetCents) ? plan.maxTestBudgetCents : null;
    return planCap !== null && ruleCap !== null ? Math.min(planCap, ruleCap) : planCap !== null ? planCap : ruleCap;
  }

  function judgeCore(plan, rows, P, preset, c) {
    const R = presetOf(P, preset);
    const be = plan && plan.beCpaCents;
    if (!isInt(be) || be <= 0) {
      return verdictOf(R, 'INVALID_PLAN', 'warn', 'O plano não tem CPA de equilíbrio. Sem ele nenhuma regra roda.', {
        details: ['Sem dados, sem decisão (INV-011). Calcule o envelope do produto antes de lançar o teste.'],
      });
    }
    const target = effectiveTarget(plan, P);
    const cap = testBudgetCap(plan, P);
    const audit = auditRows(rows);
    if (!audit.rows.length) {
      return verdictOf(R, 'NO_DATA', 'wait', 'Sem leituras ainda.', {
        details: ['Lance o gasto e as compras de cada dia (compras da Shopify vindas da Meta por UTM, e as da Meta). Sem dados nenhuma regra roda.'].concat(audit.dropped ? [audit.dropped + ' lançamento(s) estão fora do formato e foram ignorados.'] : []),
        next: { toKillFastCents: ceilDiv(be * R.killFast.spendBps, 10000) },
      });
    }
    const read = readRows(be, rows, P, c);
    const { cum, facts, flags, spend, purchases, days } = read;
    facts.capCents = cap;
    const cpa = facts.cpaCents;
    const base = { facts, flags };
    const thresholdCents = (bps) => ceilDiv(be * bps, 10000);

    // 1. corte rápido (vale sem leitura mínima)
    const fast = killFastCheck(R, plan, be, facts, flags, base);
    if (fast) return fast;

    // 2. corte por CPA
    if (killByCpa(R.kill, cum, be)) return killVerdict(R, R.kill, be, facts, base);

    // 3. leitura mínima: gasto ≥ 1× o equilíbrio E o mínimo de dias
    const minReadSpend = thresholdCents(P.test.minRead.spendBps);
    const minReadMet = spend >= minReadSpend && days >= P.test.minRead.days;

    // 4. sucesso e graduação
    const S = R.success;
    const limits = successLimits(S, target, be);
    const cpaLimit = limits.length ? Math.min(...limits) : null;
    const okCpa = cpaOk(S, target, be, spend, purchases);
    const limitLabel = cpaLimit !== null ? 'CPA ≤ ' + fmtMoney(cpaLimit) : 'CPA ≤ alvo';
    if (minReadMet && purchases >= S.minPurchases && days >= S.minDays && okCpa) {
      const reasons = holdReasons(read, c);
      const origin = R.id === 'owner' ? 'Regra do dono · limits.yaml ads.success_min_purchases e target_cpa_ratio' : R.id === 'handoff' ? 'Handoff §8.3: candidato a escala' : 'Misto: o mais exigente de cada regra';
      if (!reasons.length) {
        return verdictOf(R, 'GRADUATE', 'go', 'Candidato a escala: ' + purchases + ' compras confirmadas na Shopify a CPA de ' + fmtMoney(cpa) + ' (' + limitLabel + ') em ' + days + ' dias.', {
          ...base,
          details: R.id === 'owner' ? [] : ['O handoff §8.3 pede também margem e inventário favoráveis: o painel não vê o estoque do fornecedor, então confira antes de escalar.'],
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
        origin: 'Envelope: o menor entre o teto por conceito de limits.yaml e 3× o CPA de equilíbrio (o plano só pode apertar)',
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
   * plan: { beCpaCents, targetCpaCents, maxTestBudgetCents (opcional: só aperta o teto da regra), atcBelowMedian (true|false|null) }
   * rows: [{ date, spendCents, purchases (Shopify, vindas da Meta por UTM), metaPurchases? }]
   * P: parâmetros (buildParams). preset: 'owner' | 'handoff' | 'mixed'. ctx: { today: 'YYYY-MM-DD' (dia da loja), freeze }.
   * Sem `today` o dado não é fresco e a graduação trava; sem `freeze` ele sai do calendário (INV-011: o que não se sabe, trava).
   * Parar é parar: se uma regra de PARADA já tinha disparado num dia anterior ao último lançamento (ou a janela do teste já tinha
   * acabado sem sucesso), um dia bom depois NÃO desfaz isso ("só as regras de parada do dono encerram um teste", ads-experiment-design).
   * O veredito diz quando e quanto foi gasto depois, e um veredito mais brando (graduar, seguir testando) cede lugar à parada.
   */
  function judgeTest(plan, rows, P, preset, ctx) {
    const c = resolveCtx(ctx, P);
    let v = judgeCore(plan, rows, P, preset, c);
    const rs = cleanRows(rows);
    if (!rs.length || v.state === 'INVALID_PLAN') return v;
    for (let i = 0; i < rs.length - 1; i++) {
      const early = judgeCore(plan, rs.slice(0, i + 1), P, preset, resolveCtx({ today: rs[i].date }, P));
      if (early.severity === 'stop' || early.state === 'END_WINDOW') {
        let extra = 0;
        for (let j = i + 1; j < rs.length; j++) extra += rs[j].spendCents;
        const when = fmtDay(rs[i].date);
        if (v.severity !== 'stop') {
          // Os números são os de hoje; o estado, a frase e a ação são os da parada que já tinha disparado.
          v = Object.assign({}, early, { facts: v.facts, flags: v.flags, next: v.next, headline: early.headline + ' (isso já valia em ' + when + ')' });
        }
        v.lateStop = { date: rs[i].date, state: early.state, extraSpendCents: extra };
        v.flags.push({ id: 'LATE_STOP', text: 'A regra de parada (' + early.state + ') já tinha disparado em ' + when + '. Depois disso foram gastos mais ' + fmtMoney(extra) + '.' });
        break;
      }
    }
    return v;
  }

  /**
   * Conjunto em ESCALA (já graduado): não há teto de teste nem janela de teste. Vale o presente, não a vida inteira: os números são
   * os dos últimos `test_window_days` dias de calendário. Parar vale sempre (corte rápido e corte por CPA, na janela); o passo de
   * escala é até scale_step_pct_max a cada scale_step_min_hours, só com o CPA dentro do limite, dados novos e completos,
   * rastreamento em ordem e a soma dos orçamentos dentro do teto diário da conta.
   * plan: { beCpaCents, targetCpaCents, dailyBudgetCents, lastBudgetChangeAtMs|null, atcBelowMedian }.
   * ctx: { today, freeze, nowMs, accountDailyOthersCents (soma dos orçamentos diários dos outros conjuntos no ar, opcional) }.
   */
  function judgeScale(plan, rows, P, preset, ctx) {
    const c = resolveCtx(ctx, P);
    const R = presetOf(P, preset);
    const be = plan && plan.beCpaCents;
    if (!isInt(be) || be <= 0) return verdictOf(R, 'INVALID_PLAN', 'warn', 'O plano não tem CPA de equilíbrio. Sem ele nenhuma regra roda.', { details: ['Sem dados, sem decisão (INV-011).'] });
    const audit = auditRows(rows);
    if (!audit.rows.length) {
      return verdictOf(R, 'NO_DATA', 'wait', 'Sem leituras ainda.', { details: ['Sem dados, sem escala (INV-011).'].concat(audit.dropped ? [audit.dropped + ' lançamento(s) estão fora do formato e foram ignorados.'] : []) });
    }
    const target = effectiveTarget(plan, P);
    const read = readRows(be, rows, P, c, { windowDays: P.test.windowDays });
    const { cum, facts, flags, spend, purchases, days } = read;
    const base = { facts, flags };

    // Parar vale sempre, e olha o presente.
    const fast = killFastCheck(R, plan, be, facts, flags, base);
    if (fast) return fast;
    if (killByCpa(R.kill, cum, be)) return killVerdict(R, R.kill, be, facts, base);

    const reasons = holdReasons(read, c);
    if (reasons.length) {
      const note = c.freeze === true ? ' (aumento só dentro da política, e o painel não o propõe)' : '';
      return verdictOf(R, 'SCALE_BLOCKED', 'warn', 'Sem passo de escala: ' + reasons.join('; ') + note + '.', { ...base, ruleId: 'scale_blocked', origin: 'Sem dados confiáveis, sem escala (INV-011; handoff §8.3)', action: 'Resolver o bloqueio e reler.', e1: 'TEST' });
    }
    const S = R.success;
    const limits = successLimits(S, target, be);
    const okCpa = cpaOk(S, target, be, spend, purchases);
    // Leitura mínima (meta-test-structure): nenhuma decisão antes de gasto ≥ 1× o equilíbrio E o mínimo de dias; vale também para subir.
    const minReadSpend = ceilDiv(be * P.test.minRead.spendBps, 10000);
    const readMet = spend >= minReadSpend && days >= P.test.minRead.days;
    if (!(okCpa && purchases >= S.minPurchases && days >= S.minDays && readMet)) {
      const why =
        purchases < S.minPurchases
          ? 'só ' + purchases + ' compra(s) ' + fmtLastDays(days) + ' (o passo pede ' + S.minPurchases + ')'
          : !okCpa
            ? 'o CPA de ' + fmtMoney(facts.cpaCents) + ' ' + fmtLastDays(days) + ' não está no limite' + (limits.length ? ' de ' + fmtMoney(Math.min(...limits)) : '') + ' para aumentar'
            : days < S.minDays
              ? 'só ' + nDias(days) + ' de leitura (o passo pede ' + S.minDays + ')'
              : 'o gasto de ' + fmtMoney(spend) + ' ' + fmtLastDays(days) + ' ainda não chegou à leitura mínima de ' + fmtMoney(minReadSpend) + ' (' + fmtBpsX(P.test.minRead.spendBps) + ' o equilíbrio e ' + nDias(P.test.minRead.days) + ')';
      return verdictOf(R, 'HOLD', 'wait', 'Manter como está: ' + why + '.', { ...base, ruleId: 'scale_hold', origin: 'meta-test-structure: aumento só com CPA ≤ alvo, depois da leitura mínima', e1: 'SCALE' });
    }
    const wait = P.test.scaleStepMinHours * 3600000;
    if (isNum(plan.lastBudgetChangeAtMs)) {
      if (c.nowMs === null) {
        return verdictOf(R, 'HOLD', 'wait', 'Pode escalar pelos números, mas sem o relógio não dá para conferir se a última mudança de orçamento foi há mais de ' + P.test.scaleStepMinHours + ' h.', { ...base, ruleId: 'scale_wait', origin: 'Regra do dono · limits.yaml ads.scale_step_min_hours', e1: 'SCALE' });
      }
      if (c.nowMs - plan.lastBudgetChangeAtMs < wait) {
        const left = Math.ceil((wait - (c.nowMs - plan.lastBudgetChangeAtMs)) / 3600000);
        return verdictOf(R, 'HOLD', 'wait', 'Pode escalar, mas a última mudança de orçamento foi há menos de ' + P.test.scaleStepMinHours + ' h: faltam ' + left + ' h.', { ...base, ruleId: 'scale_wait', origin: 'Regra do dono · limits.yaml ads.scale_step_min_hours', e1: 'SCALE' });
      }
    }
    const budget = isInt(plan.dailyBudgetCents) && plan.dailyBudgetCents > 0 ? plan.dailyBudgetCents : null;
    const accountCap = isInt(P.env.accountDailyCapCents) ? P.env.accountDailyCapCents : null;
    if (budget === null && accountCap !== null) {
      // Sem o orçamento atual do conjunto não há como conferir o passo contra o teto da conta: ausência de dado nunca vira sinal para escalar.
      return verdictOf(R, 'HOLD', 'wait', 'Pelos números pode escalar, mas falta o orçamento diário deste conjunto: sem ele não dá para conferir o passo contra o teto diário da conta (' + fmtMoney(accountCap) + ').', { ...base, ruleId: 'scale_budget_unknown', origin: 'Sem dado, sem escala (handoff §8.2, INV-011) e limits.yaml ads.daily_account_cap_cents', action: 'Registrar o orçamento diário atual deste conjunto no teste e reler.', e1: 'SCALE' });
    }
    const step = budget !== null ? Math.floor((budget * P.test.scaleStepPctMax) / 100) : null;
    const details = [];
    if (budget !== null && accountCap !== null) {
      const total = budget + step + (c.accountOthersCents === null ? 0 : c.accountOthersCents);
      if (total > accountCap) {
        return verdictOf(
          R,
          'HOLD',
          'wait',
          'Pelos números pode escalar, mas o orçamento diário passaria de ' + fmtMoney(budget) + ' para ' + fmtMoney(budget + step) + (c.accountOthersCents === null ? '' : ' e a soma dos conjuntos no ar chegaria a ' + fmtMoney(total)) + ', acima do teto diário da conta (' + fmtMoney(accountCap) + ').',
          { ...base, ruleId: 'scale_account_cap', origin: 'Regra do dono · limits.yaml ads.daily_account_cap_cents', action: 'Reduzir outro conjunto, ou mudar o teto no limits.yaml (decisão sua). Nada de subir por cima do teto.', e1: 'SCALE' },
        );
      }
      details.push(c.accountOthersCents === null ? 'Confira o teto diário da conta: ' + fmtMoney(accountCap) + ' (a soma de todos os conjuntos no ar não pode passar dele; o painel só conhece os registrados aqui).' : 'Soma dos conjuntos registrados aqui depois do passo: ' + fmtMoney(total) + ' de ' + fmtMoney(accountCap) + ' (teto diário da conta). Campanhas fora do painel não entram na conta.');
    }
    if (!isNum(plan.lastBudgetChangeAtMs)) details.push('Confirme no Gerenciador de Anúncios que o orçamento deste conjunto não mudou nas últimas ' + P.test.scaleStepMinHours + ' h (o painel não vê a conta da Meta).');
    const headline = budget !== null ? 'Pode subir o orçamento diário de ' + fmtMoney(budget) + ' para ' + fmtMoney(budget + step) + ' (+' + P.test.scaleStepPctMax + '%).' : 'Pode subir o orçamento em até ' + P.test.scaleStepPctMax + '%.';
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

  // As comparações com os limites caem numa grade de 1e-9: o ruído do ponto flutuante não empurra para o lado errado um número que está
  // EXATAMENTE no limite (uma queda de −20,000000000000004% é uma queda de 20%). `rel` e `frac` usam a mesma grade, então "queda de
  // 20% ou mais" compara números idênticos quando o dado está no limite.
  const GRID = 1e9;
  const rel = (now, base) => (isNum(now) && isNum(base) && base > 0 ? Math.round(((now - base) / base) * GRID) / GRID : null);
  const frac = (pct) => Math.round(pct * (GRID / 100)) / GRID;

  /**
   * base e win: { hook, hold, ctr (em %), cpmCents, cpaCents } e, na janela: impressions, freq7d; na base, targetCpaCents (opcional).
   * ctx: { daysLive, daysOfPattern, audience: 'cold'|'warm', inLearning, cpmMultiplierBps, freeze }
   * A tabela é a da skill fatigue-diagnosis; o que ela não cobre vira UNCLASSIFIED (nunca um estado chutado) e o que falta vira
   * NOT_ENOUGH_DATA (idade do anúncio, CPA, frequência quando ela decide).
   */
  function classifyFatigue(base, win, ctx, P) {
    const F = P.fatigue;
    const out = { state: null, severity: 'wait', route: null, evidence: {}, action: '', notes: [] };
    const set = (state, severity, route, action) => Object.assign(out, { state, severity, route, action });
    if (ctx.inLearning || (isNum(ctx.daysLive) && ctx.daysLive < F.minDaysLive)) {
      set('LEARNING', 'wait', null, 'Aguardar: menos de ' + F.minDaysLive + ' dias no ar ou ainda em aprendizado. Sem edições.');
      return out;
    }
    if (!isNum(ctx.daysLive)) {
      set('NOT_ENOUGH_DATA', 'wait', null, 'Informe há quantos dias o anúncio está no ar: sem isso não dá para separar aprendizado (menos de ' + F.minDaysLive + ' dias) de fadiga.');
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
    // "Queda de mais de 40%" é estritamente mais de 40%; "queda de 20% ou mais" inclui os 20%.
    const crash = frac(F.crashPct);
    const hasCrash = d.hook < -crash || d.hold < -crash || d.ctr < -crash;
    const needDays = hasCrash ? F.crashConfirmDays : F.minDays;
    if (!isNum(ctx.daysOfPattern) || ctx.daysOfPattern < needDays) {
      set('NOT_ENOUGH_DATA', 'wait', null, 'O padrão aparece há ' + (isNum(ctx.daysOfPattern) ? ctx.daysOfPattern : '?') + ' dia(s). Um estado exige ' + F.minDays + ' dias (' + F.crashConfirmDays + ' se a queda passar de ' + F.crashPct + '%).');
      return out;
    }
    const drop = (v, pct) => v <= -frac(pct);
    const band = frac(F.healthyBandPct);
    const within = (v) => Math.abs(v) <= band;
    const holdStable = Math.abs(d.hold) <= frac(F.holdStablePct);
    const freq = isNum(win.freq7d) ? win.freq7d : null;
    const queueDay = P.season && P.season.freeze ? fmtDayLong(addDays(P.season.freeze.to, 1)) : 'depois do congelamento';
    let routeNote = '';
    if (ctx.freeze) routeNote = ' Congelamento: o pedido de renovação entra na fila de ' + queueDay + ', a menos que existam anúncios sazonais prontos; agora valem só pausas e orçamento.';

    if (ctx.audience === 'warm' && freq !== null && freq > F.warmFreqMax && d.ctr < 0) {
      set('WARM_SATURATION', 'stop', 'A7', 'Cortar o orçamento do público quente: frequência de 7 dias acima de ' + fmtDec(F.warmFreqMax, 1) + ' com CTR caindo.' + routeNote);
    } else if (ctx.audience !== 'warm' && drop(d.ctr, F.ctrDropPct) && d.cpm > band && freq !== null && freq > F.coldFreqMax) {
      set('AUDIENCE_FATIGUE', 'stop', 'A6', 'Pedir ao A6 um conceito com outra persona ou cenário e ampliar o público. Trocar só os ganchos não resolve.' + routeNote);
    } else if (drop(d.hold, F.holdDropPct)) {
      set('CONCEPT_FATIGUE', 'stop', 'A6', 'Pedir ao A6 um conceito novo, com ângulo diferente.' + routeNote);
    } else if (drop(d.hook, F.hookDropPct)) {
      // O hold já não caiu 20% ou mais (o ramo acima). Se ele saiu da faixa estável, a nota diz para onde.
      set('HOOK_FATIGUE', 'stop', 'A6', 'Pedir ao A6 3 ganchos novos, de tipos diferentes, com o mesmo corpo.' + routeNote);
      if (!holdStable) out.notes.push('O hold também variou ' + (d.hold > 0 ? '+' : '−') + fmtPct(Math.abs(d.hold) * 100, 0) + ' (fora de ±' + F.holdStablePct + '%): se cair ' + F.holdDropPct + '% ou mais, vira fadiga de conceito.');
    } else if (drop(d.ctr, F.ctrDropPct) && Math.abs(d.cpm) <= band) {
      const hookFell = d.hook < -frac(F.hookFellPct);
      set('CREATIVE_FATIGUE', 'stop', 'A6', (hookFell ? 'Renovar os ganchos (o hook rate caiu).' : 'Pedir um conceito novo (o hook rate não explica a queda do CTR).') + routeNote);
    } else if (d.cpm > band && within(d.ctr) && within(d.hook)) {
      // Pressão do leilão pede frequência normal (skill): com a frequência alta o CPM subindo é também saturação, e sem ela não dá para separar.
      const maxFreq = ctx.audience === 'warm' ? F.warmFreqMax : F.coldFreqMax;
      if (freq === null) {
        set('NOT_ENOUGH_DATA', 'wait', null, 'O CPM subiu com o gancho e o CTR firmes, mas falta a frequência de 7 dias: sem ela não dá para separar pressão do leilão de saturação do público.');
      } else if (freq > maxFreq) {
        set('UNCLASSIFIED', 'warn', 'A8', 'O CPM subiu com o gancho e o CTR firmes, mas a frequência de 7 dias (' + fmtDec(freq, 1) + ') passou de ' + fmtDec(maxFreq, 1) + ': não é só o leilão. Acompanhar o CTR nos próximos dias e, se ele cair, pedir ao A6 um conceito para outro público.');
      } else {
        set('AUCTION_PRESSURE', 'warn', 'A7', 'Sem mudança criativa. Rever o orçamento contra o envelope com o multiplicador de pico.');
      }
    } else if (within(d.hook) && within(d.hold) && within(d.ctr) && within(d.cpm)) {
      // Saudável pede também CPA ≤ alvo (skill). Sem alvo, vale a faixa da própria base; sem nenhum dos dois, não há como dizer.
      // CPA zero ou negativo não existe (é dado que faltou), e o teto da faixa da base arredonda PARA BAIXO: meio centavo não é folga.
      const hasTarget = isNum(base.targetCpaCents) && base.targetCpaCents > 0;
      const ceiling = hasTarget ? base.targetCpaCents : isNum(base.cpaCents) && base.cpaCents > 0 ? Math.floor((base.cpaCents * Math.round((100 + F.healthyBandPct) * 100)) / 10000) : null;
      if (!isNum(win.cpaCents) || win.cpaCents <= 0 || ceiling === null) {
        set('NOT_ENOUGH_DATA', 'wait', null, 'Os sinais de criativo estão na faixa, mas falta o CPA da janela ou um alvo (ou o CPA da base) para comparar: sem CPA não dá para chamar de saudável.');
      } else if (win.cpaCents > ceiling) {
        set('UNCLASSIFIED', 'warn', 'A8', 'Os sinais de criativo estão na faixa, mas o CPA de ' + fmtMoney(win.cpaCents) + ' passou do ' + (hasTarget ? 'alvo' : 'limite da base (CPA da base + ' + F.healthyBandPct + '%)') + ' de ' + fmtMoney(ceiling) + ': não é fadiga de criativo. Rodar o diagnóstico de funil e conferir a medição.');
      } else {
        set('HEALTHY', 'go', null, 'Nada a fazer.');
        if (!hasTarget) out.notes.push('Sem CPA alvo informado: o CPA foi comparado com a faixa da própria base (CPA da base + ' + F.healthyBandPct + '%).');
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
    const enough = (x) => (isNum(x.sessions) && x.sessions >= F.minSessions) || (isNum(x.linkClicks) && x.linkClicks >= F.minClicks);
    if (!enough(now)) {
      out.ok = false;
      out.notEnough = true;
      out.message = 'Amostra pequena: o diagnóstico de etapas pede pelo menos ' + F.minSessions + ' sessões do produto ou ' + F.minClicks + ' cliques no link na janela.';
      return out;
    }
    // A base também precisa de amostra: taxa de 3 cliques não serve de régua para 400.
    if (!enough(base)) {
      out.ok = false;
      out.notEnough = true;
      out.baseNotEnough = true;
      out.message = 'A base tem amostra pequena: para servir de régua ela também precisa de pelo menos ' + F.minSessions + ' sessões do produto ou ' + F.minClicks + ' cliques no link. Use um período comparável maior.';
      return out;
    }
    if (isInt(contributionCents) && contributionCents <= 0) out.notes.push('Comece pelo dinheiro: a contribuição do período é ' + fmtMoney(contributionCents) + '. O funil só explica por quê.');
    const pct = (n, d) => (isNum(n) && isNum(d) && d > 0 ? (100 * n) / d : null);
    for (const st of FUNNEL_STAGES) {
      const rn = pct(now[st.num], now[st.den]);
      const rb = pct(base[st.num], base[st.den]);
      const delta = rn !== null && rb !== null && rb > 0 ? Math.round(((rn - rb) / rb) * GRID) / GRID : null;
      const brokenRel = delta !== null && delta <= -frac(F.stageDropPct);
      const brokenAbs = st.id === 'lpv' && rn !== null && rn < F.lpvRateMinPct;
      out.stages.push({ id: st.id, label: st.label, now: rn, base: rb, delta, broken: brokenRel || brokenAbs, brokenBy: brokenAbs ? 'abs' : brokenRel ? 'rel' : null });
    }
    const broken = out.stages.filter((s) => s.broken);
    if (broken.length >= F.allDownStages) {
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
      const p2 = Math.min(F.experimentMaxRatePct / 100, p1 * (1 + F.experimentLiftPct / 100));
      const ss = sampleSize(p1, p2, null, null);
      if (ss.ok) out.experiment = { stage: out.broken.id, change: 'Corrigir a causa acima', metric: out.broken.label, nPerArm: ss.nPerArm, durationDays: F.experimentDays, liftPct: F.experimentLiftPct, decisionRule: 'manter se a taxa subir ' + F.experimentLiftPct + '% em termos relativos' };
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
    const hasExpiry = isNum(card.expiresAtMs);
    // Com prazo no cartão e sem relógio, o padrão seguro é "vencido" (INV-011).
    const expired = hasExpiry && (!isNum(nowMs) || nowMs > card.expiresAtMs);
    if (decision && decision.status !== 'pending') {
      // Decisão gravada DEPOIS do prazo não vale: sem resposta no prazo a ação não acontece (INV-011, INV-002). Sem a hora da
      // decisão, vale como dada no prazo (o painel grava `decidedAt` em toda decisão; a hora que falta é de registro antigo). Atenção:
      // `decidedAt` vem do relógio do navegador de quem decidiu; o `updatedAt` do documento (hora do servidor) tira a dúvida.
      if (hasExpiry && isNum(decision.decidedMs) && decision.decidedMs > card.expiresAtMs) return 'expired';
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
    if (!isNum(nowMs)) return { ok: false, used, left: null, reason: 'Sem o relógio não dá para calcular a data do adiamento. Decida ou deixe vencer.' };
    if (used >= P.cards.deferMax) return { ok: false, used, left: 0, reason: 'Este cartão já foi adiado ' + used + ' vezes. Decida ou deixe vencer; sem resposta nada acontece.' };
    const options = P.cards.deferDays.map((d) => nowMs + d * 86400000).filter((t) => !isNum(card.expiresAtMs) || t < card.expiresAtMs);
    if (!options.length) return { ok: false, used, left: P.cards.deferMax - used, reason: 'O prazo do cartão é antes da menor data de adiamento. Decida ou deixe vencer.' };
    return { ok: true, used, left: P.cards.deferMax - used, optionsMs: options };
  }

  /** Modo sombra (handoff §8.3): decisões do dono contra a recomendação do agente, só em cartões de operação reais. */
  function shadowStats(items, todayDay, P) {
    // Só conta a resposta do dono: aprovar, ajustar ou rejeitar. Adiar e "pendente" não respondem (INV-011), então não medem concordância.
    const done = items.filter((i) => ['approved', 'adjust', 'rejected'].includes(i.status) && i.rec);
    const agree = done.filter((i) => i.status === i.rec).length;
    const adjusted = done.filter((i) => i.status === 'adjust').length;
    const days = done.length ? Math.max(...done.map((i) => daysBetween(i.day, todayDay))) + 1 : 0;
    // A concordância é comparada em inteiros e mostrada para baixo: 79,9% não vira "80%" e não passa da meta de 80%.
    const pct = done.length ? Math.floor((100 * agree) / done.length) : null;
    return {
      n: done.length,
      agree,
      adjusted,
      pct,
      days,
      meetsDays: days >= P.shadow.days,
      meetsAgreement: done.length > 0 && agree * 10000 >= Math.round(P.shadow.agreementPct * 100) * done.length,
      smallSample: done.length < P.shadow.minN,
    };
  }


  /**
   * Os números que o dono define na tela "Regras e métricas" (T-527). Um valor por definição `def` ({ kind, min, max, choices }):
   * `cents` (US$ → centavos inteiros, INV-010), `micros` (US$ → micro-dólares, o custo de IA), `int` (contagem, dias, horas), `pct` (inteiro de 0 a 100), `ratio` (razão em
   * pontos-base: 0,7 → 7000, 2,5 → 25000) e `multi` (uma lista de opções). Devolve `{ value }` ou `{ error }`; nunca lança. Nada
   * é gravado daqui: a tela confirma e grava, e o Alfred aplica com passkey.
   */
  function ruleValue(def, raw) {
    if (def.kind === 'multi') {
      const list = Array.isArray(raw) ? raw : [];
      const allowed = (def.choices || []).map((c) => c[0]);
      if (!list.every((v) => allowed.includes(v))) return { error: 'Escolha só entre as opções da lista.' };
      return { value: allowed.filter((v) => list.includes(v)) };
    }
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text === '') return { error: 'Digite um valor.' };
    let value = null;
    let hint = 'Digite um número inteiro.';
    if (def.kind === 'cents' || def.kind === 'micros') {
      const cents = toCents(text);
      value = cents === null ? null : def.kind === 'micros' ? centsToMicros(cents) : cents;
      hint = 'Digite o valor em dólares, por exemplo 6,00.';
    } else if (def.kind === 'ratio') {
      const n = toNumber(text);
      value = n === null ? null : Math.round(n * 10000);
      hint = 'Digite a razão com vírgula, por exemplo 0,7 ou 1,5.';
    } else value = toInt(text);
    if (value === null) return { error: hint };
    if (def.kind === 'pct' && value > 100) return { error: 'Porcentagem de 0 a 100.' };
    if (value < def.min || value > def.max) return { error: 'Fora da faixa aceita: de ' + ruleDisplay(def, def.min) + ' a ' + ruleDisplay(def, def.max) + '.' };
    return { value };
  }
  /** O valor de uma regra como o dono lê: dinheiro em dólares, razão com "×", porcentagem com "%", lista com os rótulos. */
  function ruleDisplay(def, value) {
    if (def.kind === 'multi') {
      if (!Array.isArray(value)) return '—';
      const label = new Map(def.choices || []);
      return value.length ? value.map((v) => label.get(v) || v).join(', ') : '—';
    }
    if (!isInt(value)) return '—';
    if (def.kind === 'cents') return fmtMoney(value);
    if (def.kind === 'micros') return fmtMoney(microsToCents(value));
    if (def.kind === 'ratio') return fmtBpsX(value);
    if (def.kind === 'pct') return value + '%';
    return fmtInt(value) + (def.unit === 'dias' ? (value === 1 ? ' dia' : ' dias') : def.unit === 'horas' ? ' h' : '');
  }

  return {
    // formatos
    toCents, toInt, toNumber, ruleValue, ruleDisplay, fmtMoney, fmtInt, fmtDec, fmtPct, fmtPctShort, fmtLastDays, fmtBpsX, fmtDay, fmtDayLong, microsToCents, centsToMicros, roundDiv, ceilDiv,
    // dias
    isDay, parseDay, daysBetween, addDays, dayInZone, countdown, seasonAt, peakMultiplierBps,
    // economia
    envelope, ceilToEnding, capCheck, peakCheck, testBudgetCap, effectiveTarget, buildParams,
    // testes
    judgeTest, judgeScale, divergence, cleanRows, auditRows, designCardMissing, DESIGN_FIELDS,
    sampleSize, smallestClearLead, readSplit,
    // performance
    classifyFatigue, diagnoseFunnel, FUNNEL_STAGES, FUNNEL_CAUSES,
    // aprovações
    cardState, canDefer, shadowStats,
  };
});
