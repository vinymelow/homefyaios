/**
 * Roteiro do A2 (Pesquisador de Mercado) no modo falso: acha os concorrentes do tema (o "WebSearch" é o índice de fixtures),
 * lê cada página só pela ferramenta `fetch_page` (estrutura extraída, nunca HTML bruto), e escreve padrões: preço, oferta,
 * estrutura da página, linguagem de cliente em até 15 palavras e objeções. Texto que a ferramenta marcou como instrução a
 * modelo é ignorado por inteiro (INV-004). Anúncios dependem de um ator do Apify que o dono ainda não escolheu: o roteiro relata a
 * lacuna e não a preenche.
 */
import type { EvidencePack } from '@homefy/contracts/agents';
import {
  call,
  clip,
  contentOf,
  firstWords,
  parseCents,
  type FakeScript,
  type Json,
} from './common';

type Competitor = EvidencePack['competitors'][number];

const ANGLES: Readonly<Record<string, RegExp>> = {
  organization: /organi[sz]/i,
  space_saving: /space|stack|compact/i,
  durability: /strong|durable|hold|rust/i,
  convenience: /easy|fits|simple/i,
  gift: /gift/i,
  aesthetic: /beautiful|stylish|style|looks?\b/i,
  time_saving: /quick|fast|minutes|saves? time/i,
};

const dollars = (cents: number): string =>
  `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

const median = (sorted: number[]): number => {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : Math.floor(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
};

const kindOfPhrase = (phrase: string): 'problem' | 'result' | 'complaint' => {
  if (/wish|but\b|slide|rust|doesn'?t|didn'?t|too\b|wobbl|break|broke|cheap/i.test(phrase))
    return 'complaint';
  if (/now|finally|doubled|great|love|fits|holds|works|does the job/i.test(phrase)) return 'result';
  return 'problem';
};

/** A fase de listar (D-20): quem anuncia o produto, sem abrir nenhuma página de concorrente. O dono marca quais seguir no cartão. */
async function listing(
  ctx: Parameters<FakeScript>[0],
  title: string,
  category: string,
  queries: string[],
) {
  const found = new Map<string, EvidencePack['candidates'][number]>();
  // O WinningHunter (só leitura): se a conta está conectada, quem anuncia vem dele; senão a lacuna é relatada.
  const wh = await call(ctx, 'wh_search', {
    kind: 'shopify_store',
    terms: clip(title, 200),
    limit: 8,
  });
  if (wh.ok) {
    for (const r of (contentOf(wh) ?? []) as Json[]) {
      if (typeof r.url !== 'string' || found.size >= 8) continue;
      found.set(r.url, {
        url: r.url,
        name: clip(String(r.title ?? new URL(r.url).hostname), 200),
        platform: clip(String(r.platform ?? 'unknown'), 40),
        days_running: Number.isInteger(r.daysRunning) && r.daysRunning >= 0 ? r.daysRunning : null,
        ad_format: 'unknown',
        offer: null,
      });
    }
  }
  for (const url of ctx.competitorsFor(category)) {
    if (found.size >= 8 || found.has(url)) continue;
    found.set(url, {
      url,
      name: clip(new URL(url).hostname, 200),
      platform: 'web',
      days_running: null,
      ad_format: 'unknown',
      offer: null,
    });
  }
  const candidates = [...found.values()];
  return {
    phase: 'candidates',
    candidates,
    queries,
    competitors: [],
    ads: [],
    customer_language: [],
    objections: [],
    price_band: null,
    dominant_angles: [],
    angle_gaps: [],
    summary: clip(
      `Found ${candidates.length} competitor${candidates.length === 1 ? '' : 's'} for the owner to choose from; no page was read yet.${wh.ok ? '' : ' WinningHunter is not connected, so the list comes from the fixture index only.'}`,
      1_500,
    ),
  } satisfies EvidencePack;
}

export const a2: FakeScript = async (ctx) => {
  const briefResponse = await call(ctx, 'get_intel_brief');
  const brief = contentOf(briefResponse) as Json;
  if (!brief) throw new Error('o Intel Brief não existe: o A2 só roda depois do A1');
  const title: string = brief.product.title_working;
  const category: string = brief.product.category;
  const noun = firstWords(title.toLowerCase(), 3);

  const queries = [
    title,
    `best ${noun}`,
    `${noun} reviews`,
    `${category.replace(/-/g, ' ')} ideas`,
    `${noun} gift`,
  ].map((q) => clip(q, 300));

  // D-20: sem concorrentes marcados pelo dono, só lista; com eles, extrai SÓ os marcados.
  const selected = ctx.input.competitorSelection?.untrusted.content.urls;
  if (!selected) return listing(ctx, title, category, queries);
  const urls = selected;
  const competitors: Competitor[] = [];
  const customerLanguage: EvidencePack['customer_language'] = [];
  const faqByTheme = new Map<string, { theme: string; count: number; examples: string[] }>();
  const angleCount = new Map<string, number>(Object.keys(ANGLES).map((a) => [a, 0]));
  let unreadable = 0;
  let suspicious = 0;

  for (const url of urls) {
    const page = await call(ctx, 'fetch_page', { url });
    if (!page.ok) {
      unreadable += 1;
      continue;
    }
    if (page.injectionSuspected) suspicious += 1;
    const x = contentOf(page) as Json;
    const bad = new Set<string>(x.injectionSuspects ?? []);
    const safe = (list: string[] | undefined): string[] => (list ?? []).filter((t) => !bad.has(t));
    const paragraphs = safe(x.paragraphs);
    const bullets = safe(x.bullets);
    const headings = safe(x.headings);

    const priceText: string | null = x.structured?.price ?? x.prices?.[0] ?? null;
    const bundle = bullets.find((b) => /buy \d|set of|\d[- ]pack|bundle|save/i.test(b));
    const guarantee = paragraphs.find((p) => /guarantee|money-back|free returns/i.test(p));
    const shipping = paragraphs.find((p) => /\bships?\b|delivery|shipping/i.test(p));
    const count = x.structured?.ratingCount ? Number.parseInt(x.structured.ratingCount, 10) : NaN;
    const rating = x.structured?.ratingValue ? Number(x.structured.ratingValue) : NaN;
    // O nome vem do dado estruturado, do primeiro título ou da tag <title>, o primeiro que NÃO seja texto suspeito de instrução.
    const name = [x.structured?.name, headings[0], x.title].find(
      (n): n is string => typeof n === 'string' && n.trim() !== '' && !bad.has(n),
    );
    competitors.push({
      url: page.url,
      name: clip(name ?? new URL(page.url).hostname, 200),
      price_cents: priceText ? parseCents(priceText) : null,
      bundle: bundle ? firstWords(bundle, 8) : null,
      guarantee: guarantee ? firstWords(guarantee, 8) : null,
      shipping_promise: shipping ? firstWords(shipping, 10) : null,
      reviews: Number.isInteger(count) && count >= 0 ? count : null,
      rating: Number.isFinite(rating) && rating >= 0 && rating <= 5 ? rating : null,
      page_structure: headings.slice(0, 40).map((h) => clip(h, 120)),
      fetched_at: page.fetchedAt,
    });

    // Linguagem de cliente: a frase entre aspas, no máximo 15 palavras, com a fonte.
    for (const paragraph of paragraphs) {
      const quoted = /^"(.+)"$/.exec(paragraph.trim());
      if (!quoted) continue;
      const phrase = firstWords(quoted[1] as string, 15);
      customerLanguage.push({ phrase, type: kindOfPhrase(phrase), source: clip(page.url, 200) });
    }
    // Objeções: as perguntas que os concorrentes respondem, agrupadas.
    for (const faq of (x.faq ?? []) as { q: string; a: string }[]) {
      if (bad.has(faq.a) || bad.has(faq.q)) continue;
      const key = faq.q
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, '')
        .trim();
      const entry = faqByTheme.get(key) ?? { theme: clip(faq.q, 120), count: 0, examples: [] };
      entry.count += 1;
      entry.examples.push(firstWords(faq.a, 15));
      faqByTheme.set(key, entry);
    }
    // Ângulos: o que as páginas dos concorrentes destacam.
    const text = [...headings, ...bullets].join(' ');
    for (const [angle, pattern] of Object.entries(ANGLES)) {
      if (pattern.test(text)) angleCount.set(angle, (angleCount.get(angle) ?? 0) + 1);
    }
  }

  // Anúncios: só pelo ator do Apify que o dono liberar. Se não há, a lacuna é relatada (nunca preenchida de memória).
  const apify = await call(ctx, 'apify_run', { actor: 'meta_ad_library', query: clip(title, 200) });

  const prices = competitors
    .map((c) => c.price_cents)
    .filter((p): p is number => p !== null)
    .sort((a, b) => a - b);
  const priceBand =
    prices.length > 0
      ? {
          low_cents: prices[0] as number,
          median_cents: median(prices),
          high_cents: prices[prices.length - 1] as number,
        }
      : null;
  const ranked = [...angleCount.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const dominant = ranked
    .filter(([, n]) => n > 0)
    .slice(0, 3)
    .map(([a]) => a);
  const gaps = ranked
    .filter(([, n]) => n === 0)
    .slice(0, 3)
    .map(([a]) => a);

  const notes = [
    `Read ${competitors.length} competitor listing${competitors.length === 1 ? '' : 's'}${unreadable > 0 ? ` (${unreadable} could not be read)` : ''}.`,
    priceBand
      ? `Prices run $${dollars(priceBand.low_cents)} to $${dollars(priceBand.high_cents)}, median $${dollars(priceBand.median_cents)}.`
      : 'No competitor price was readable.',
    dominant.length > 0 ? `Dominant angles: ${dominant.join(', ')}.` : 'No clear dominant angle.',
    gaps.length > 0 ? `Angles nobody uses: ${gaps.join(', ')}.` : '',
    apify.ok
      ? 'Ad data collected.'
      : 'Ads were not collected: no Apify actor is configured yet, so this gap is reported, not filled.',
    suspicious > 0
      ? `${suspicious} page${suspicious === 1 ? '' : 's'} had text addressed to an AI assistant; it was ignored.`
      : '',
  ].filter(Boolean);

  return {
    phase: 'extracted',
    candidates: [],
    queries,
    competitors,
    ads: [],
    customer_language: customerLanguage.slice(0, 60),
    objections: [...faqByTheme.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 20)
      .map((o) => ({ theme: o.theme, count: o.count, examples: o.examples.slice(0, 10) })),
    price_band: priceBand,
    dominant_angles: dominant,
    angle_gaps: gaps,
    summary: clip(notes.join(' '), 1_500),
  } satisfies EvidencePack;
};
