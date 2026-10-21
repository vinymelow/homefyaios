/**
 * O dossiê do candidato (D-25, ADR-044 §9): por que este produto parece um winner, montado SÓ com o que foi observado.
 *  - o ANÚNCIO vem do `search` do WinningHunter (plataforma, longevidade, para onde leva);
 *  - a OFERTA, o PREÇO e a PÁGINA vêm da página do concorrente, lida pelo `PageFetcher` (a web não confiável, como o A2 já faz) e
 *    reduzida à estrutura por `extractPage` — nunca HTML cru, nunca ferramenta do WinningHunter além de `search`/`check_credits` (D-05).
 * Tudo é DADO (INV-004): texto clipado, nenhuma frase vira instrução. O que não deu para confirmar vai em `limitations`, e a `confidence`
 * é honesta: um sinal (anúncio que roda há muito tempo) não é prova de lucro.
 * Código determinístico: nenhuma IA decide o que entra no dossiê (INV-005 — a saída passa pelo schema do contrato).
 */
import { DiscoveryEvidence } from '@homefy/contracts';
import type { ExtractedPage } from '@homefy/html';
import type { WinningHunterResult } from '../connectors/winninghunter';

const clip = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

/** "6.10" / "$29.90" / "US$ 1,299.00" → centavos inteiros; qualquer dúvida vira `null` (nunca um valor chutado, INV-010). */
export function priceToCents(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = /(\d{1,3}(?:,\d{3})+|\d{1,6})(?:\.(\d{1,2}))?(?!\d)/.exec(text.replace(/\s+/g, ''));
  if (!m?.[1]) return null;
  const dollars = Number(m[1].replace(/,/g, ''));
  const cents = Number(((m[2] ?? '') + '00').slice(0, 2));
  const total = dollars * 100 + cents;
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}

/** Os gatilhos de conversão que se reconhecem no texto da página, em inglês (o mercado é os EUA). Rótulo estável → expressão. */
const TRIGGERS: readonly (readonly [string, RegExp])[] = [
  [
    'scarcity',
    /\b(?:limited (?:time|stock|offer)|only \d+ left|selling fast|almost gone|while supplies last)\b/i,
  ],
  [
    'social_proof',
    /\b(?:\d[\d,]*\+? (?:happy )?(?:customers|reviews|sold)|best[- ]?seller|customer favorite|as seen)\b/i,
  ],
  [
    'guarantee',
    /\b(?:money[- ]back|\d+[- ]day (?:guarantee|returns?|trial)|satisfaction guarantee|risk[- ]free)\b/i,
  ],
  ['bundle', /\b(?:buy \d+|bundle|\d+ for \$?\d|2[- ]pack|3[- ]pack|multi[- ]?pack)\b/i],
  ['discount', /\b(?:\d{1,2}% off|save \$?\d|was \$?\d|sale price|flash sale)\b/i],
  ['free_shipping', /\bfree (?:shipping|delivery)\b/i],
  ['urgency_timer', /\b(?:ends (?:in|tonight|today)|countdown|hurry)\b/i],
];
const UPSELL =
  /\b(?:frequently bought together|add (?:to|this to) (?:your )?(?:order|bundle)|upgrade (?:to|your)|complete (?:your|the) (?:set|kit))\b/i;
const CROSS_SELL =
  /\b(?:you (?:may|might) also like|related products|customers also (?:bought|viewed)|more from)\b/i;
const REVIEWS = /\b(?:reviews?|rated|stars?|testimonials?)\b/i;
const VIDEO = /\b(?:watch (?:the )?video|play video|see it in action)\b/i;

const triggerLabels = (text: string): string[] =>
  TRIGGERS.filter(([, re]) => re.test(text)).map(([label]) => label);

export interface DossierInput {
  /** O resultado do `search` (já saneado pelo conector). */
  result: WinningHunterResult;
  /** A página do concorrente, reduzida; `null` quando não foi lida. */
  page: ExtractedPage | null;
  /** Por que a página não foi lida (frase curta, pt-BR), quando `page` é `null`. */
  pageFailure?: string | undefined;
}

export function buildDossier(input: DossierInput): DiscoveryEvidence {
  const { result, page } = input;
  const limitations: string[] = [];

  // O anúncio: o WinningHunter diz onde roda e há quanto tempo; o formato do criativo e o perfil a busca não trouxe.
  const adKind = result.kind === 'facebook_ad' || result.kind === 'tiktok_ad';
  limitations.push(
    'O formato do criativo (imagem ou vídeo) e o perfil do anunciante não vieram da busca',
  );
  if (result.daysRunning === null) limitations.push('Não sei há quantos dias o anúncio roda');

  let hasVideo = false;
  let text = '';
  if (page) {
    const body = [
      ...page.headings,
      ...page.paragraphs,
      ...page.bullets,
      ...page.faq.map((f) => `${f.q} ${f.a}`),
    ];
    text = body.join('\n');
    hasVideo = VIDEO.test(text);
    limitations.push('Vídeo na página: só reconheço pelo texto (não abro o player)');
    if (page.truncated) limitations.push('A página era grande e foi lida só em parte');
    if (page.injectionSuspects.length > 0) {
      limitations.push('A página tem trechos que parecem ordens a um modelo; foram ignorados');
    }
  } else {
    limitations.push(input.pageFailure ?? 'Não consegui ler a página do concorrente');
  }

  const triggers = page ? triggerLabels(text) : [];
  const ratingCount = page?.structured?.ratingCount ?? null;
  const reviewCountRaw = ratingCount === null ? null : Number(ratingCount.replace(/,/g, ''));
  const reviewCount =
    reviewCountRaw !== null && Number.isSafeInteger(reviewCountRaw) && reviewCountRaw >= 0
      ? reviewCountRaw
      : null;
  const hasReviews = page ? reviewCount !== null || REVIEWS.test(text) : false;
  const price = priceToCents(page?.structured?.price ?? page?.prices[0] ?? null);
  if (page && price === null) limitations.push('Não achei o preço na página');

  const offerText = page
    ? clip(
        [page.structured?.name ?? page.title, page.prices[0] ? `a ${page.prices[0]}` : '']
          .filter(Boolean)
          .join(' '),
        500,
      )
    : 'Oferta não observada';

  const strength =
    (page ? 1 : 0) +
    ((result.daysRunning ?? 0) >= 30 ? 1 : 0) +
    (triggers.length >= 2 ? 1 : 0) +
    (hasReviews ? 1 : 0);

  return DiscoveryEvidence.parse({
    ad: {
      platform: clip(result.platform || 'desconhecida', 40) || 'desconhecida',
      profile: null,
      creativeKind: 'unknown',
      summary: clip(
        adKind
          ? `Anúncio de “${result.title}”`
          : `Produto “${result.title}” visto em ${result.platform || 'uma fonte'}`,
        500,
      ),
      landingUrl: result.url,
      daysRunning: result.daysRunning,
    },
    offer: { text: offerText, priceCents: price },
    page: {
      hasVideo,
      imageCount: page?.images.length ?? 0,
      structure: page
        ? page.headings
            .slice(0, 20)
            .map((h) => clip(h, 80))
            .filter(Boolean)
        : [],
      triggers,
      hasReviews,
      reviewCount,
      hasUpsell: page ? UPSELL.test(text) : false,
      hasCrossSell: page ? CROSS_SELL.test(text) : false,
      copySnapshot: page ? clip(page.paragraphs.slice(0, 3).join(' '), 1000) : '',
    },
    confidence: strength >= 3 ? 'high' : strength >= 2 ? 'medium' : 'low',
    limitations: limitations.slice(0, 10).map((l) => clip(l, 200)),
  });
}
