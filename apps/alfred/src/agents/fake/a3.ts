/**
 * Roteiro do A3 (Estrategista e Redator) no modo falso: escolhe o ângulo pelo que os concorrentes deixam livre, e escreve a
 * página e os blocos de anúncio SÓ a partir de fatos FACT e INFERENCE, citando o id de cada um (INV-020). Promessa de entrega só
 * com a faixa medida pelo dono; sem ela, a linha de frete não tem número. Garantia só se o dono a definiu (aqui, nunca).
 *
 * Diretivas do modo falso (anotações do envio): `fake:rework` escreve um número errado na primeira versão (o Auditor pede
 * reescrita e a segunda versão sai certa); `fake:block` promete entrega em 2 dias (o Auditor bloqueia); `fake:thin` devolve
 * THIN_FACTS (faltam fatos).
 */
import type { CopyDoc } from '@homefy/contracts/agents';
import { call, clip, contentOf, firstWords, type FakeScript, type Json } from './common';

export interface PageFact {
  id: string;
  key: string;
  value: string;
  unit: string | null;
  class: string;
}

const ANGLE_BY_CATEGORY: Readonly<Record<string, string>> = {
  'home-organization': 'organization',
  kitchen: 'convenience',
  'wellness-devices': 'comfort',
  'beauty-personal-care': 'routine',
  'smart-home-electronics': 'safety',
  'seasonal-holiday': 'gift',
};

export const withUnit = (f: PageFact): string => (f.unit ? `${f.value} ${f.unit}` : f.value);

/** Cada fato vira uma frase de benefício e uma pergunta de FAQ: o número do texto é o do fato. */
export const FROM_FACT: readonly {
  key: string;
  benefit: (f: PageFact) => string;
  question: string;
  answer: (f: PageFact) => string;
}[] = [
  {
    key: 'load_capacity',
    benefit: (f) => `Holds up to ${withUnit(f)}.`,
    question: 'How much can it hold?',
    answer: (f) => `Up to ${withUnit(f)}.`,
  },
  {
    key: 'material',
    benefit: (f) => `${f.value} construction.`,
    question: 'What is it made of?',
    answer: (f) => `${f.value}.`,
  },
  {
    key: 'dimensions.external',
    benefit: (f) => `Compact at ${withUnit(f)}.`,
    question: 'How big is it?',
    answer: (f) => `It measures ${withUnit(f)}.`,
  },
  {
    key: 'package.contents',
    benefit: (f) => `Comes with ${f.value}.`,
    question: 'What is in the box?',
    answer: (f) => `${f.value}.`,
  },
  {
    key: 'weight',
    benefit: (f) => `Light at ${withUnit(f)}.`,
    question: 'How much does it weigh?',
    answer: (f) => `It weighs ${withUnit(f)}.`,
  },
  {
    key: 'color',
    benefit: (f) => `Finished in ${f.value.toLowerCase()}.`,
    question: 'What color is it?',
    answer: (f) => `${f.value}.`,
  },
];

/** O primeiro número do texto, aumentado em 2: um erro de transcrição que só o Auditor pega. */
const corruptFirstNumber = (text: string): string =>
  text.replace(/\d+(?:\.\d+)?/, (n) => String(Number(n) + 2));

/**
 * O roteiro visual no modo falso (M5b): uma imagem de prova visual e, se há medida, um infográfico com o número do fato; ambos partem de
 * uma imagem REAL do produto. Sem nenhuma imagem do produto, o item fica sem referência (`reference: null`): vira pedido ao dono e nada
 * é gerado (HANDOFF §10.4).
 */
function visualBlueprint(
  images: readonly { url: string; alt: string }[],
  dims: PageFact | undefined,
  anchorFact: PageFact | null,
): CopyDoc['visual_blueprint'] {
  if (!anchorFact) return [];
  const ref = images[0] ? { url: images[0].url, role: 'in_scale' as const } : null;
  const items: CopyDoc['visual_blueprint'] = [
    {
      slot: 'v1',
      kind: 'image',
      section: 'visual_proof',
      purpose: 'Mostra o produto em uso, na escala real.',
      width: 1200,
      height: 1200,
      alt: clip(images[0]?.alt || 'The product in use', 125),
      variant: null,
      fact_ids: [anchorFact.id],
      reference: ref,
      text_on_image: null,
    },
  ];
  if (dims && ref) {
    items.push({
      slot: 'v2',
      kind: 'infographic',
      section: 'specs',
      purpose: 'Mostra a medida do produto para o cliente conferir o encaixe.',
      width: 1200,
      height: 800,
      alt: clip(`Dimensions: ${withUnit(dims)}`, 125),
      variant: null,
      fact_ids: [dims.id],
      reference: ref,
      text_on_image: clip(withUnit(dims), 120),
    });
  }
  return items;
}

export const a3: FakeScript = async (ctx) => {
  const brief = contentOf(await call(ctx, 'get_intel_brief')) as Json;
  if (!brief) throw new Error('o Intel Brief não existe: o A3 só roda depois do A1');
  const pack = (contentOf(await call(ctx, 'get_evidence_pack')) ?? null) as Json;
  const all = (contentOf(await call(ctx, 'list_facts')) ?? []) as (PageFact & {
    canSupportCopy: boolean;
  })[];
  const policy = await call(ctx, 'get_shipping_policy');
  const offers = await call(ctx, 'get_active_offers');
  const calendar = await call(ctx, 'get_calendar');

  const media = await call(ctx, 'list_product_media');
  const images = ((contentOf(media)?.images ?? []) as { url: string; alt: string }[]).filter(
    (i) => typeof i.url === 'string' && /^https?:\/\//.test(i.url),
  );
  const usable = all.filter((f) => f.canSupportCopy);
  const byKey = new Map(usable.map((f) => [f.key, f]));
  const picked = FROM_FACT.flatMap((spec) => {
    const fact = byKey.get(spec.key);
    return fact ? [{ spec, fact }] : [];
  });

  const category: string = brief.product.category;
  const angle = ANGLE_BY_CATEGORY[category] ?? 'problem_solution';
  const dominant: string[] = pack?.dominant_angles ?? [];
  const phases: string[] = (calendar.currentPhases as { id: string }[]).map((p) => p.id);
  const competitors: Json[] = pack?.competitors ?? [];
  const reworked = ctx.input.previousAudit !== null;

  const strategy: CopyDoc['strategy'] = {
    awareness: 'problem_aware',
    angle,
    backup_angle: dominant.find((a) => a !== angle) ?? 'space_saving',
    offer: { offer_id: offers.offers[0]?.id ?? null, bundle: null, guarantee: null },
    season_frame:
      category === 'seasonal-holiday' && phases.includes('halloween') ? 'halloween' : null,
    rationale: clip(
      `The product speaks to a ${category.replace(/-/g, ' ')} need. ${competitors.length} competitor pages were read; ${
        dominant.length > 0
          ? `they lead with ${dominant.join(', ')}`
          : 'none leads with a clear angle'
      }. Every statement below cites a verified fact.${reworked ? ' This version fixes the issues from the audit.' : ''}`,
      1_000,
    ),
    evidence_refs: competitors.slice(0, 30).map((c) => clip(String(c.url), 200)),
  };

  const enough = picked.length >= 3 && !ctx.directives.has('thin');
  if (!enough) {
    return {
      status: 'THIN_FACTS',
      strategy,
      page: {
        headline: '',
        subheadline: '',
        benefits: [],
        how_it_works: [],
        use_cases: [],
        objections: [],
        faq: [],
        shipping_line: '',
        guarantee_line: null,
        cta: '',
      },
      ad_blocks: {
        headlines_by_awareness: { problem_aware: [], solution_aware: [], product_aware: [] },
        primary_texts: { short: '', medium: '', long: '' },
      },
      visual_blueprint: [],
      seo: { title_tag: '', meta_description: '' },
      dropped_claims: [],
      facts_needed:
        picked.length >= 3
          ? ['Owner-confirmed dimensions and load rating before writing the page']
          : FROM_FACT.filter((s) => !byKey.has(s.key)).map(
              (s) => `A verified "${s.key}" fact (class FACT or INFERENCE)`,
            ),
    } satisfies CopyDoc;
  }

  const benefits = picked.slice(0, 6).map(({ spec, fact }) => ({
    text: clip(spec.benefit(fact), 240),
    fact_ids: [fact.id],
  }));
  if (ctx.directives.has('rework') && !reworked && benefits[0]) {
    benefits[0] = { ...benefits[0], text: corruptFirstNumber(benefits[0].text) };
  }
  const faq = picked.slice(0, 8).map(({ spec, fact }) => ({
    q: clip(spec.question, 120),
    a: clip(spec.answer(fact), 240),
    fact_ids: [fact.id],
  }));
  const dims = byKey.get('dimensions.external');
  const setting = byKey.get('use.setting');
  const shippingLine = ctx.directives.has('block')
    ? 'Ships in 2 days with express delivery.'
    : policy.supplierMeasured
      ? String(policy.deliveryLine)
      : 'Shipping details are shown at checkout.';

  const title: string = brief.product.title_working;
  const lines = benefits.map((b) => b.text);
  return {
    status: 'OK',
    strategy,
    page: {
      headline: clip(title, 80),
      subheadline: clip(lines[0] ?? title, 160),
      benefits,
      how_it_works: [],
      use_cases: setting
        ? [
            {
              text: clip(`Keeps a ${setting.value.toLowerCase()} setup tidy.`, 240),
              fact_ids: [setting.id],
            },
          ]
        : [],
      objections: dims
        ? [
            {
              objection: 'Will it fit my shelf?',
              answer: clip(`It measures ${withUnit(dims)}.`, 240),
              fact_ids: [dims.id],
            },
          ]
        : [],
      faq,
      shipping_line: clip(shippingLine, 240),
      guarantee_line: null,
      cta: 'Add to cart',
    },
    ad_blocks: {
      headlines_by_awareness: {
        problem_aware: [clip(`A tidier ${firstWords(title.toLowerCase(), 2)} starts here`, 80)],
        solution_aware: lines.slice(0, 2).map((l) => clip(l, 80)),
        product_aware: [clip(title, 80), ...(lines[0] ? [clip(`${title}: ${lines[0]}`, 80)] : [])],
      },
      primary_texts: {
        short: clip(lines[0] ?? title, 200),
        medium: clip(lines.slice(0, 2).join(' '), 500),
        long: clip(`${title}. ${lines.join(' ')}`, 1_200),
      },
    },
    visual_blueprint: visualBlueprint(images, dims, picked[0]?.fact ?? usable[0] ?? null),
    seo: {
      title_tag: clip(`${title} | Homefy`, 70),
      meta_description: clip(lines.slice(0, 2).join(' '), 170),
    },
    dropped_claims: all
      .filter((f) => f.class === 'CLAIM' && f.key.startsWith('claim.'))
      .slice(0, 8)
      .map((f) => ({
        claim: clip(f.value, 300),
        reason: 'Marketing claim from the supplier; no measurable fact behind it.',
      })),
    facts_needed: [],
  } satisfies CopyDoc;
};
