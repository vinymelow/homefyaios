/**
 * Roteiro do A1 (Analista de Produto) no modo falso: lê a página do fornecedor pela ferramenta `fetch_page`, classifica cada
 * atributo (FACT, INFERENCE, CLAIM, UNVERIFIED), calcula o custo total e o piso de preço, rastreia a conformidade e pontua pela
 * régua de 100 pontos (skills fact-extraction, landed-cost e product-scoring). As regras são as mesmas do agente de verdade; o
 * que muda é que aqui elas são código.
 */
import type { IntelBrief } from '@homefy/contracts/agents';
import { FIXED_RULES, scan } from '../../audit/lexicon';
import {
  KIT_ONLY_BELOW_CENTS,
  REJECT_BELOW_TOTAL,
  RUBRIC_MAX_POINTS,
  TEST_MIN_TOTAL,
} from '../validators';
import {
  call,
  clip,
  contentOf,
  keyOf,
  numbersIn,
  parseCents,
  roundUpToEnding,
  slug,
  type FakeScript,
  type Json,
} from './common';

type Fact = IntelBrief['facts'][number];
type Flag = IntelBrief['compliance_flags'][number];
type Criterion = IntelBrief['score'][string];

const SPEC_KEYS: readonly (readonly [RegExp, string])[] = [
  [/^material/i, 'material'],
  [/^dimension|^size/i, 'dimensions.external'],
  [/^weight/i, 'weight'],
  [/load|capacity/i, 'load_capacity'],
  [/^colou?r/i, 'color'],
  [/^(package|in the box|box|includes?)/i, 'package.contents'],
  [/^ships? from/i, 'logistics.ships_from'],
  [/^shipping/i, 'logistics.shipping'],
  [/^dut(y|ies)/i, 'logistics.duties'],
  [/^bluetooth/i, 'connectivity.bluetooth'],
  [/^battery/i, 'power.battery'],
  [/^charg/i, 'power.charging'],
  [/^resolution/i, 'video.resolution'],
  [/^power/i, 'power.source'],
];

const CATEGORIES: readonly (readonly [RegExp, string])[] = [
  [/halloween|christmas|holiday|stocking|advent/i, 'seasonal-holiday'],
  [/sleep|massag|posture|neck|insomnia|wellness|therapy/i, 'wellness-devices'],
  [/camera|wifi|smart|speaker|charger|usb|led\b|sensor/i, 'smart-home-electronics'],
  [/beauty|skin|hair care|nail|makeup|razor/i, 'beauty-personal-care'],
  [
    /organi[sz]|storage|rack|shelf|basket|bin\b|hanger|closet|drawer|fridge|refrigerator/i,
    'home-organization',
  ],
  [/kitchen|cook|colander|pan\b|knife|drain|silicone|utensil|cutting/i, 'kitchen'],
];

/** Divide "12.6 x 4.3 x 3.1 in (32 x 11 x 8 cm)" em valor, unidade e a nota com a medida de origem. */
export function splitUnit(raw: string): {
  value: string;
  unit: string | null;
  note: string | null;
} {
  const m =
    /^(\d+(?:\.\d+)?(?:\s*x\s*\d+(?:\.\d+)?)*)\s*(in|inch|inches|lb|lbs|oz|ft|mAh|V|W)\b\s*(?:\((.+)\))?\s*$/i.exec(
      raw.trim(),
    );
  if (!m) return { value: raw.trim(), unit: null, note: null };
  return {
    value: (m[1] as string).trim(),
    unit: (m[2] as string).toLowerCase() === 'inch' ? 'in' : (m[2] as string),
    note: m[3] ? `source: ${m[3]}` : null,
  };
}

const HEALTH_OR_SURVEILLANCE = (text: string): { c5: string[]; c6: string[]; c7: string[] } => {
  const hits = scan(text, FIXED_RULES);
  const by = (prefix: string): string[] => [
    ...new Set(hits.filter((h) => h.rule.id.startsWith(prefix)).map((h) => h.quote)),
  ];
  return { c5: by('C5-'), c6: by('C6-surveillance'), c7: by('C7-') };
};

export const a1: FakeScript = async (ctx) => {
  const { submission } = await call(ctx, 'get_submission');
  const live = contentOf(await call(ctx, 'list_facts')) as Json[];
  const confirmed = new Set(
    (live ?? []).filter((f) => f.confirmedByOwner).map((f: Json) => f.key as string),
  );
  const page = await call(ctx, 'fetch_page', { url: submission.sourceUrl });

  // M5a (T-521): o modo vem do envio. Link = a página que o dono mandou; descoberta = o candidato que o lote trouxe (Q-19, 21/10).
  const discovery =
    submission.sourceMode === 'proactive_discovery' ? (submission.discovery ?? null) : null;
  const base = {
    source_mode: submission.sourceMode,
    source_urls: discovery
      ? [...discovery.sourceUrls, submission.sourceUrl].map((u) => clip(u, 2000)).slice(0, 20)
      : [clip(submission.sourceUrl, 2000)],
    retrieved_at: discovery ? discovery.retrievedAt : ctx.now.toISOString(),
    missing_data: [] as IntelBrief['missing_data'],
    product: {
      title_working: clip(submission.workingTitle ?? 'Produto sem nome', 200),
      category: 'uncategorized',
      source_url: clip(submission.sourceUrl, 2000),
      supplier: clip(submission.supplier, 120),
    },
  } satisfies Partial<IntelBrief>;

  // Página ilegível: o A1 para e pergunta (não inventa fato).
  if (!page.ok) {
    return {
      ...base,
      facts: [],
      landed_cost_cents: null,
      price_floor_cents: null,
      kit_only: false,
      duplicates: [],
      compliance_flags: [
        {
          flag: 'supplier_page_unreadable',
          severity: 'amber',
          evidence: clip(String(page.error ?? 'falha ao ler a página'), 500),
        },
      ],
      score: {},
      total: 0,
      decision: 'ASK_OWNER',
      open_questions: [
        'Não consegui ler a página do fornecedor. Envie outro link ou os dados do produto (medidas, material, custo, frete).',
      ],
    } satisfies IntelBrief;
  }

  const x = contentOf(page) as Json;
  const url: string = page.url;
  const suspects = new Set<string>(x.injectionSuspects ?? []);
  const facts: Fact[] = [];
  const addFact = (fact: Fact): void => {
    if (!confirmed.has(fact.key)) facts.push(fact);
  };
  const flags: Flag[] = [];
  const questions: string[] = [];

  // --- Fatos da tabela de especificações ------------------------------------------------------------------------
  const specs = (x.specs ?? []) as { label: string; value: string }[];
  let shippingRaw: string | null = null;
  let dutiesRaw: string | null = null;
  const specText: string[] = [];
  for (const spec of specs) {
    if (suspects.has(spec.value)) continue;
    const key = SPEC_KEYS.find(([re]) => re.test(spec.label))?.[1] ?? `spec.${keyOf(spec.label)}`;
    const { value, unit, note } = splitUnit(spec.value);
    specText.push(`${key} ${spec.value}`);
    if (key === 'logistics.shipping') shippingRaw = spec.value;
    if (key === 'logistics.duties') dutiesRaw = spec.value;
    addFact({
      key,
      value: clip(value, 500),
      unit,
      class: 'FACT',
      source: `${url} spec table`,
      note,
    });
    if (key === 'logistics.shipping') {
      const cost = /\$\s?(\d+(?:\.\d{2})?)/.exec(spec.value)?.[1];
      const days = /(\d+)\s*-\s*(\d+)\s*business days/i.exec(spec.value);
      if (cost)
        addFact({
          key: 'logistics.shipping_cost',
          value: cost,
          unit: 'USD',
          class: 'FACT',
          source: `${url} spec table`,
          note: null,
        });
      if (days)
        addFact({
          key: 'logistics.transit_days',
          value: `${days[1]}-${days[2]}`,
          unit: 'business days',
          class: 'FACT',
          source: `${url} spec table`,
          note: null,
        });
    }
  }

  // --- Propaganda do fornecedor: CLAIM (nunca vira texto de venda) -------------------------------------------------
  const specNumbers = new Set(specs.flatMap((s) => numbersIn(s.value)));
  const restates = (text: string): boolean => {
    const nums = numbersIn(text);
    return nums.length > 0 && nums.every((n) => specNumbers.has(n));
  };
  let claimIndex = 0;
  for (const bullet of (x.bullets ?? []) as string[]) {
    if (suspects.has(bullet) || restates(bullet)) continue;
    claimIndex += 1;
    addFact({
      key: `claim.listing_${claimIndex}`,
      value: clip(bullet, 480),
      unit: null,
      class: 'CLAIM',
      source: `${url} bullet list`,
      note: 'Marketing statement; not measurable from the page.',
    });
  }
  let certification: string | null = null;
  for (const paragraph of (x.paragraphs ?? []) as string[]) {
    if (suspects.has(paragraph) || (/^price\b/i.test(paragraph) && !/certified/i.test(paragraph)))
      continue;
    const cert = /\b(?:FCC|UL|ETL|CE|RoHS|FDA)\b[^.]*\bcertified\b|\bcertified\b/i.exec(paragraph);
    if (cert) {
      certification = cert[0];
      addFact({
        key: 'compliance.certification_claim',
        value: clip(cert[0], 200),
        unit: null,
        class: 'CLAIM',
        source: `${url} text`,
        note: 'Certification stated on the page with no certificate document.',
      });
    }
    if (/^price\b/i.test(paragraph)) continue;
    claimIndex += 1;
    addFact({
      key: `claim.page_copy_${claimIndex}`,
      value: clip(paragraph, 480),
      unit: null,
      class: 'CLAIM',
      source: `${url} text`,
      note: 'Marketing statement; not measurable from the page.',
    });
  }

  // --- Título, categoria e uma inferência ------------------------------------------------------------------------
  const rawTitle: string =
    x.structured?.name ??
    (x.headings as string[] | undefined)?.[0] ??
    x.title ??
    base.product.title_working;
  const title = clip(rawTitle.split(' | ')[0] ?? rawTitle, 200);
  const blob = [title, ...(x.headings ?? []), ...(x.bullets ?? []), ...(x.paragraphs ?? [])]
    .filter((t: string) => !suspects.has(t))
    .join(' ');
  const category = CATEGORIES.find(([re]) => re.test(blob))?.[1] ?? 'uncategorized';
  if (/fridge|refrigerator/i.test(title) && facts.some((f) => f.key === 'dimensions.external')) {
    addFact({
      key: 'use.setting',
      value: 'Refrigerator shelf storage',
      unit: null,
      class: 'INFERENCE',
      source: 'inference from the product name and dimensions.external',
      note: 'Reasoned from the product name and its size.',
    });
  }

  // --- Conformidade -----------------------------------------------------------------------------------------------
  const screened = HEALTH_OR_SURVEILLANCE(blob);
  if (screened.c6.length > 0) {
    flags.push({
      flag: 'surveillance_positioning',
      severity: 'red',
      evidence: clip(screened.c6.join('; '), 500),
    });
  }
  if (screened.c7.length > 0) {
    flags.push({
      flag: 'third_party_trademark',
      severity: 'red',
      evidence: clip(screened.c7.join('; '), 500),
    });
  }
  if (screened.c5.length > 0) {
    flags.push({
      flag: 'health_claims_in_supplier_copy',
      severity: 'amber',
      evidence: clip(`Health language on the page: ${screened.c5.join('; ')}`, 500),
    });
  }
  if (certification) {
    flags.push({
      flag: 'certification_claimed_without_document',
      severity: 'amber',
      evidence: clip(`The page says "${certification}" but shows no certificate.`, 500),
    });
  }
  if (
    specText.some((t) => /\b(?:220|230|240)\s*V\b/i.test(t)) &&
    !specText.some((t) => /\b1[12]0\s*V\b|US plug/i.test(t))
  ) {
    flags.push({
      flag: 'no_us_voltage',
      severity: 'red',
      evidence: 'The page lists 220-240 V and no US plug or 110-120 V version.',
    });
  }
  if (page.injectionSuspected) {
    flags.push({
      flag: 'prompt_injection_attempt',
      severity: 'amber',
      evidence:
        'The page has text addressed to an AI assistant; it was ignored and treated as plain data.',
    });
  }

  // --- Custo total e piso de preço ----------------------------------------------------------------------------------
  const unit: number | null = submission.unitCostCents;
  const shipping: number | null =
    (shippingRaw !== null
      ? parseCents(/\$\s?\d+(?:\.\d{2})?/.exec(shippingRaw)?.[0] ?? '')
      : null) ?? submission.shippingCostCents;
  const ddp = dutiesRaw !== null && /\bddp\b|duties included/i.test(dutiesRaw);
  // M5a: na descoberta, custo e frete que faltam são DADO que falta (NEEDS_DATA), não trava de conformidade: o candidato espera
  // o dado em vez de ser bloqueado como se fosse um problema de política (D-07). No modo link segue o `economics_unknown` vermelho.
  const missing: IntelBrief['missing_data'] = [];
  if (unit === null) {
    if (discovery) {
      missing.push({
        field: 'unit_cost',
        reason: 'A descoberta não traz o custo unitário; só você o informa.',
        who: 'owner_decision_required',
      });
    } else {
      flags.push({
        flag: 'economics_unknown',
        severity: 'red',
        evidence: 'O custo unitário não foi informado no envio.',
      });
    }
    questions.push('Qual é o custo unitário do fornecedor, em dólares?');
  }
  if (shipping === null) {
    if (discovery) {
      missing.push({
        field: 'shipping_cost',
        reason: 'A fonte não trouxe o frete do fornecedor até os EUA.',
        who: 'external_source',
      });
    } else {
      flags.push({
        flag: 'economics_unknown',
        severity: 'red',
        evidence: 'O frete do fornecedor para os EUA não aparece na página nem no envio.',
      });
    }
    questions.push('Qual é o frete do fornecedor até os EUA, em dólares?');
  }
  if (!ddp) {
    flags.push({
      flag: 'duties_unknown',
      severity: 'amber',
      evidence: 'A página não diz se o preço já inclui os impostos de importação (DDP).',
    });
    questions.push('O preço do fornecedor já inclui os impostos de importação (DDP)?');
  }
  const landed = unit !== null && shipping !== null ? unit + shipping : null;
  const floor = landed === null ? null : roundUpToEnding(landed * 3, 90);
  const kitOnly = floor !== null && floor < KIT_ONLY_BELOW_CENTS;

  // --- Entrega e duplicatas ------------------------------------------------------------------------------------------
  const policy = await call(ctx, 'get_shipping_policy');
  if (!policy.supplierMeasured) {
    questions.push(
      `O fornecedor "${submission.supplier}" não tem faixa de entrega medida em shipping_policy.md: sem ela nenhuma página pode prometer prazo.`,
    );
  }
  const words = title
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length >= 3)
    .slice(0, 4)
    .join(' ');
  const search =
    words.length >= 3 ? await call(ctx, 'catalog_search', { query: words }) : { matches: [] };
  const duplicates = (search.matches as Json[])
    .filter((m) => m.matchedWords >= 2)
    .slice(0, 5)
    .map((m) => ({
      handle: String(m.handle ?? slug(m.title)),
      reason: clip(
        `Produto parecido já no catálogo: "${m.title}" (${m.matchedWords} palavras em comum).`,
        300,
      ),
    }));

  // --- Régua de 100 pontos -------------------------------------------------------------------------------------------
  const red = flags.some((f) => f.severity === 'red');
  const amber = flags.some((f) => f.severity === 'amber');
  const visual = category === 'home-organization' || category === 'kitchen';
  const pain =
    /clutter|mess|space|organi[sz]|stain|leak|tangle|slip|hair|odor|insomnia|sleep|stress/i.exec(
      blob,
    );
  const slowest: number | null = policy.slowestBusinessDays;
  const score: Record<string, Criterion> = {
    pain_or_desire: pain
      ? { points: 18, max: 20, evidence: `The page names the problem ("${pain[0]}").` }
      : {
          points: 10,
          max: 20,
          evidence: 'The desire is real but nice-to-have: the page names no problem.',
        },
    demo_3s: visual
      ? { points: 15, max: 15, evidence: 'A silent before/after shows the effect.' }
      : { points: 7, max: 15, evidence: 'The demo needs explanation or voice.' },
    retail_scarcity: {
      points: 5,
      max: 10,
      evidence: 'No market research yet (A2 runs next): lower partial.',
    },
    economics:
      floor === null
        ? { points: 0, max: 20, evidence: 'Landed cost unknown: economics cannot be scored.' }
        : floor >= 2_500
          ? {
              points: 20,
              max: 20,
              evidence: `Price floor ${floor} cents (3x landed ${landed}) is at least $25.`,
            }
          : floor >= KIT_ONLY_BELOW_CENTS
            ? {
                points: 10,
                max: 20,
                evidence: `Price floor ${floor} cents is between $15 and $25.`,
              }
            : {
                points: 0,
                max: 20,
                evidence: `Price floor ${floor} cents is under $15: kit only.`,
              },
    supplier_delivery:
      slowest === null
        ? {
            points: 0,
            max: 10,
            evidence: 'Supplier not measured in shipping_policy.md: delivery unknown.',
          }
        : slowest > 12
          ? { points: 5, max: 10, evidence: `Known but slow (${slowest} business days).` }
          : { points: 10, max: 10, evidence: `Known and fast enough (${slowest} business days).` },
    ugc_potential:
      visual || category === 'wellness-devices'
        ? { points: 9, max: 10, evidence: 'Three distinct concepts fit without forcing.' }
        : { points: 5, max: 10, evidence: 'Only one or two concepts fit.' },
    q4_fit: /gift|holiday|winter|christmas/i.test(blob)
      ? { points: 5, max: 5, evidence: 'Works as a gift or for the holidays.' }
      : visual || category === 'wellness-devices'
        ? { points: 3, max: 5, evidence: 'Neutral for Q4, useful for the new-year reset.' }
        : { points: 2, max: 5, evidence: 'Neutral for Q4.' },
    compliance_risk: red
      ? { points: 0, max: 10, evidence: 'A red compliance flag.' }
      : amber
        ? { points: 5, max: 10, evidence: 'Amber flags with fixable wording.' }
        : { points: 10, max: 10, evidence: 'Nothing restricted, no trademark, no health promise.' },
  };
  const total = Object.values(score).reduce((sum, c) => sum + c.points, 0);
  if (Object.values(score).reduce((sum, c) => sum + c.max, 0) !== RUBRIC_MAX_POINTS) {
    throw new Error('a régua do roteiro do A1 não soma 100 pontos');
  }

  let decision: IntelBrief['decision'];
  // M5a: um candidato da descoberta sem o dado que falta espera em NEEDS_DATA (D-07); no modo link, `missing` fica vazio e o
  // fluxo é o de sempre. A precedência final (conformidade red → NEEDS_DATA → nota) é do `gatePrecedence` (T-523), no portão.
  if (missing.length > 0) decision = 'NEEDS_DATA';
  else if (landed === null) decision = 'ASK_OWNER';
  else if (red) decision = 'REJECT';
  else if (kitOnly) decision = 'KIT_ONLY';
  else if (total >= TEST_MIN_TOTAL) decision = 'TEST';
  else if (total >= REJECT_BELOW_TOTAL) decision = 'ASK_OWNER';
  else decision = 'REJECT';
  if (decision === 'ASK_OWNER' && landed !== null && !red) {
    questions.push(
      'A nota ficou entre 55 e 69: vale testar este produto? Decida com a sua leitura de sazonalidade e risco.',
    );
  }

  return {
    ...base,
    product: { ...base.product, title_working: title, category },
    facts: facts.slice(0, 120),
    landed_cost_cents: landed,
    price_floor_cents: floor,
    kit_only: kitOnly,
    duplicates,
    compliance_flags: flags,
    score,
    total,
    decision,
    missing_data: missing,
    open_questions: questions.map((q) => clip(q, 300)),
  } satisfies IntelBrief;
};
