/**
 * Roteiro do A6 (Diretor de Criativos e Produtor de UGC) no modo falso: planeja a rodada que o pedido manda (`creativeRound`) com
 * conceitos de fato DISTINTOS (cada um muda ao menos três das cinco dimensões dos outros e do que o produto já fez), três ganchos
 * de tipos diferentes por conceito e cinco beats com tempo que fecham a duração que TODOS os provedores do pedido aceitam. Cada
 * frase que afirma algo sai de um fato FACT ou INFERENCE e cita o id dele (INV-020); o resto é estrutura, sem número, sem urgência,
 * sem oferta e sem ninguém dizendo que usou o produto. Quem fala é apresentador de IA ou a voz do vídeo: o conceito leva a
 * divulgação de IA (G-116).
 *
 * Diretivas do modo falso (anotações do envio): `fake:rework:A6` escreve um número errado na demonstração do primeiro conceito (o
 * Auditor do roteiro pede reescrita e a segunda versão sai certa); `fake:block:A6` promete entrega em 2 dias (o Auditor bloqueia).
 */
import {
  BEAT_KINDS,
  HOOK_TYPES,
  HOOKS_PER_CONCEPT,
  dimensionsDiffering,
  type CreativeBrief,
  type CreativeConcept,
} from '@homefy/contracts/agents';
import { FROM_FACT, withUnit, type PageFact } from './a3';
import { call, clip, contentOf, type FakeScript, type Json } from './common';

type HookType = (typeof HOOK_TYPES)[number];
type Mode = 'AI_PRESENTER_DEMO' | 'PRODUCT_DEMO';

interface Template {
  angle: string;
  tests: string;
  format: string;
  persona: string;
  setting: string;
  proof: string;
  mode: Mode;
}

const ANGLES = [
  'space saving',
  'clutter-free look',
  'quick setup',
  'sturdy build',
  'gift idea',
  'everyday routine',
  'small spaces',
  'organized mornings',
  'renter friendly',
  'easy cleaning',
  'holds more',
  'fits anywhere',
] as const;
const PERSONAS = [
  'busy parent',
  'first-apartment renter',
  'home cook',
  'garage tinkerer',
  'gift shopper',
  'remote worker',
  'college student',
  'working parent',
  'apartment dweller',
  'neat freak',
  'weekend hobbyist',
  'new homeowner',
] as const;
const SETTINGS = [
  'small kitchen',
  'entryway',
  'pantry',
  'garage shelf',
  'living room',
  'home office',
  'dorm room',
  'bathroom',
  'bedroom',
  'laundry room',
  'craft corner',
  'closet',
] as const;
const FORMATS = [
  'voiceover demo',
  'talking head',
  'unboxing POV',
  'split screen',
  'quick tips list',
  'over-the-shoulder',
] as const;
const PROOFS = [
  'live demo',
  'before and after',
  'timer test',
  'load test',
  'size comparison',
  'close-up of materials',
] as const;

/**
 * O catálogo do modo falso: doze conceitos com ângulo, persona e cenário todos diferentes entre si (então quaisquer dois diferem
 * em ao menos três dimensões); o formato e a prova se repetem em ciclo. Falar com apresentador é o único formato de IA.
 */
export const FAKE_CONCEPT_TEMPLATES: readonly Template[] = ANGLES.map((angle, i) => {
  const format = FORMATS[i % FORMATS.length] as string;
  const persona = PERSONAS[i] as string;
  return {
    angle,
    tests: `does the ${angle} angle stop the scroll for a ${persona}`,
    format,
    persona,
    setting: SETTINGS[i] as string,
    proof: PROOFS[(i * 5 + 1) % PROOFS.length] as string,
    mode: format === 'talking head' ? 'AI_PRESENTER_DEMO' : 'PRODUCT_DEMO',
  };
});

interface HookParts {
  visual: string;
  line: string;
  on_screen: string;
}

const HOOK_PARTS: Readonly<Record<HookType, (t: Template) => HookParts>> = {
  question: (t) => ({
    visual: `Close-up of a cluttered ${t.setting}, the product just inside the frame`,
    line: `Why does every ${t.setting} end up like this?`,
    on_screen: 'Sound familiar?',
  }),
  bold_statement: (t) => ({
    visual: `The product on a clear surface in a ${t.setting}`,
    line: `Here is a simpler way to handle your ${t.setting}.`,
    on_screen: 'A simpler way',
  }),
  visual_surprise: (t) => ({
    visual: `Quick reveal: the product opens up in the ${t.setting}`,
    line: '',
    on_screen: 'Watch this',
  }),
  persona_callout: (t) => ({
    visual: `A ${t.persona} points at the ${t.setting} with the product beside them`,
    line: `Attention, ${t.persona}s: watch this.`,
    on_screen: `For every ${t.persona}`,
  }),
  before_after: (t) => ({
    visual: `Split frame: the ${t.setting} before and after the product`,
    line: `Before. After. Same ${t.setting}.`,
    on_screen: 'Before and after',
  }),
};

/** O fim de cada beat em fração da duração: gancho, problema, demonstração, prova e chamada. */
const BEAT_ENDS = [0.2, 0.4, 0.7, 0.9, 1] as const;

/** Tempos `0-1.6s` que fecham a duração e andam sempre para a frente (com uma casa decimal, como o contrato aceita). */
export function beatTimes(lengthSeconds: number): string[] {
  let previous = 0;
  return BEAT_ENDS.map((fraction, i) => {
    const end =
      i === BEAT_ENDS.length - 1 ? lengthSeconds : Math.round(lengthSeconds * fraction * 10) / 10;
    const time = `${previous}-${end}s`;
    previous = end;
    return time;
  });
}

/** A maior duração que todos os provedores do pedido aceitam, de preferência até 15 s (a ficha planeja 15 a 25 s; os provedores, menos). */
export function commonLength(providers: readonly { allowedSeconds: readonly number[] }[]): number {
  const [first, ...rest] = providers;
  if (!first) throw new Error('o pedido não traz provedor');
  const common = first.allowedSeconds.filter((s) =>
    rest.every((p) => p.allowedSeconds.includes(s)),
  );
  if (common.length === 0) {
    throw new Error('os provedores do pedido não aceitam nenhuma duração em comum');
  }
  const preferred = common.includes(10) ? 10 : common.filter((s) => s <= 15).pop();
  return preferred ?? (common[0] as number);
}

/** O primeiro número do texto, aumentado em 2: um erro de transcrição que só o Auditor pega. */
const corruptFirstNumber = (text: string): string =>
  text.replace(/\d+(?:\.\d+)?/, (n) => String(Number(n) + 2));

const hasDigit = (fact: PageFact): boolean => /\d/.test(fact.value);

const hashOf = (text: string): number =>
  [...text].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 1_000_003, 7);

interface Known {
  angle: string;
  format: string;
  persona: string;
  setting: string;
  proofType: string;
}

const distance = (t: Template, known: Known): number =>
  dimensionsDiffering(
    {
      angle: t.angle,
      format: t.format,
      persona: t.persona,
      setting: t.setting,
      proof_type: t.proof,
    },
    {
      angle: known.angle,
      format: known.format,
      persona: known.persona,
      setting: known.setting,
      proof_type: known.proofType,
    },
  ).length;

/**
 * Escolhe `count` conceitos: começa num ponto que depende do produto (dois produtos não escolhem os mesmos), pula os que repetem o
 * que o produto já fez (regra do validador) e, enquanto der, os que repetem uma ideia viva de outro produto (regra da ficha).
 */
function pickTemplates(
  count: number,
  productId: string,
  own: readonly Known[],
  account: readonly Known[],
): Template[] {
  const start = hashOf(productId) % FAKE_CONCEPT_TEMPLATES.length;
  const order = FAKE_CONCEPT_TEMPLATES.map(
    (_, k) => FAKE_CONCEPT_TEMPLATES[(start + k) % FAKE_CONCEPT_TEMPLATES.length] as Template,
  );
  const picks: Template[] = [];
  for (const against of [[...own, ...account], [...own]] as const) {
    for (const template of order) {
      if (picks.length >= count) break;
      if (picks.includes(template)) continue;
      const known = [...against, ...picks.map(toKnown)];
      if (known.every((k) => distance(template, k) >= 2)) picks.push(template);
    }
  }
  if (picks.length < count) {
    throw new Error(
      'o catálogo do modo falso não tem conceitos distintos suficientes para a rodada',
    );
  }
  return picks;
}

const toKnown = (t: Template): Known => ({
  angle: t.angle,
  format: t.format,
  persona: t.persona,
  setting: t.setting,
  proofType: t.proof,
});

export const a6: FakeScript = async (ctx) => {
  const round = ctx.input.creativeRound;
  if (!round) throw new Error('a tarefa do A6 chegou sem a rodada de criativos');

  const intel = contentOf(await call(ctx, 'get_intel_brief')) as Json;
  if (!intel) throw new Error('o Intel Brief não existe: o A6 só roda depois do A1');
  const copy = (contentOf(await call(ctx, 'get_copy')) ?? null) as Json;
  const all = (contentOf(await call(ctx, 'list_facts')) ?? []) as (PageFact & {
    canSupportCopy: boolean;
  })[];
  const media = (await call(ctx, 'list_product_media')) as Json;
  const history = (await call(ctx, 'get_concept_history')) as Json;

  // Fatos que sustentam texto de venda e que têm uma frase pronta (a mesma tabela do redator de página).
  const byKey = new Map(all.filter((f) => f.canSupportCopy).map((f) => [f.key, f]));
  const lines = FROM_FACT.flatMap((spec) => {
    const fact = byKey.get(spec.key);
    return fact ? [{ spec, fact }] : [];
  });
  if (lines.length < 2) {
    throw new Error('faltam fatos FACT ou INFERENCE para a demonstração e a prova do vídeo');
  }
  // A demonstração e a prova preferem fatos com número (é o que o Auditor confere, e o que o espectador entende).
  const ordered = [...lines].sort((a, b) => Number(hasDigit(b.fact)) - Number(hasDigit(a.fact)));

  const own = (history.productConcepts as (Known & { conceptId: string; made: boolean })[]).filter(
    (c) => c.made,
  );
  const freeIds = history.freeConceptIds as string[];
  if (freeIds.length < round.roundConcepts) {
    throw new Error('o produto não tem ids de conceito livres para a rodada');
  }
  const templates = pickTemplates(
    round.roundConcepts,
    ctx.input.product.id,
    own,
    history.accountConcepts as Known[],
  );

  const lengthS = commonLength(round.providers);
  const times = beatTimes(lengthS);
  const reworked = ctx.input.previousAudit !== null;
  const awareness = (copy?.strategy?.awareness ?? 'problem_aware') as CreativeConcept['awareness'];
  const title: string = intel.product?.title_working ?? 'product';

  const concepts: CreativeConcept[] = templates.map((t, i) => {
    const hookTypes = [0, 1, 3].map(
      (offset) => HOOK_TYPES[(i + offset) % HOOK_TYPES.length] as HookType,
    );
    const hooks = hookTypes.map((type, h) => ({
      id: `h${h + 1}`,
      type,
      ...HOOK_PARTS[type](t),
    }));
    if (hooks.length !== HOOKS_PER_CONCEPT) throw new Error('três ganchos por conceito');

    const demo = ordered[i % ordered.length] as (typeof ordered)[number];
    const proof = ordered[(i + 1) % ordered.length] as (typeof ordered)[number];
    let demoLine = clip(demo.spec.benefit(demo.fact), 240);
    if (ctx.directives.has('rework') && !reworked && i === 0)
      demoLine = corruptFirstNumber(demoLine);
    let proofLine = clip(proof.spec.benefit(proof.fact), 240);
    if (ctx.directives.has('block')) proofLine = 'Ships in 2 days with express delivery.';

    const [first] = hooks as [(typeof hooks)[number]];
    const beats: CreativeConcept['beats'] = [
      {
        beat: 'hook',
        time: times[0] as string,
        visual: first.visual,
        spoken: first.line,
        on_screen: first.on_screen,
        product_action: 'The product is on screen in the first two seconds',
        fact_ids: [],
      },
      {
        beat: 'problem',
        time: times[1] as string,
        visual: `The ${t.setting} fills up again while the product waits in the frame`,
        spoken: `A ${t.setting} fills up quickly.`,
        on_screen: '',
        product_action: 'The product stays visible next to the mess',
        fact_ids: [],
      },
      {
        beat: 'demo',
        time: times[2] as string,
        visual: `Hands set the product up in the ${t.setting}, as the fact describes`,
        spoken: demoLine,
        on_screen: clip(withUnit(demo.fact), 120),
        product_action: 'The product is used exactly as the cited fact describes',
        fact_ids: [demo.fact.id],
      },
      {
        beat: 'proof',
        time: times[3] as string,
        visual: `Close view of the detail the fact talks about (${t.proof})`,
        spoken: proofLine,
        on_screen: clip(withUnit(proof.fact), 120),
        product_action: 'The detail from the cited fact is shown on screen',
        fact_ids: [proof.fact.id],
      },
      {
        beat: 'cta',
        time: times[4] as string,
        visual: `The finished ${t.setting} with the product in place`,
        spoken: 'See it in our store.',
        on_screen: 'Shop now',
        product_action: 'The product stays centered in the frame',
        fact_ids: [],
      },
    ];
    if (beats.length !== BEAT_KINDS.length) throw new Error('cinco beats por conceito');

    const earlier = templates.slice(0, i);
    return {
      concept_id: freeIds[i] as string,
      type: 'new',
      parent_concept_id: null,
      angle: clip(`${t.angle} - tests: ${t.tests}`, 200),
      format: t.format,
      persona: t.persona,
      setting: t.setting,
      proof_type: t.proof,
      awareness,
      distinct_from: earlier.map((other, o) => ({
        concept_id: freeIds[o] as string,
        dimensions_changed: dimensionsDiffering(
          {
            angle: t.angle,
            format: t.format,
            persona: t.persona,
            setting: t.setting,
            proof_type: t.proof,
          },
          {
            angle: other.angle,
            format: other.format,
            persona: other.persona,
            setting: other.setting,
            proof_type: other.proof,
          },
        ),
      })),
      hooks,
      beats,
      cta: 'Shop now',
      offer_id: null,
      production_mode: t.mode,
      ai_disclosure: true,
      seasonal_version: null,
      assets_needed: [
        'Placement safe areas and ratios for 9:16 [spec:unverified]',
        ...((media.shopifyMediaCount as number) === 0
          ? ['Real product footage for the demo beat [rights:unconfirmed]']
          : []),
      ],
      video_brief: {
        aspect: '9:16',
        length_s: lengthS,
        shots: beats.map((b) => clip(b.visual, 300)),
        voice: 'Natural US English voice, plain and a little imperfect',
        captions: true,
      },
    };
  });

  return {
    sprint_id: round.sprintId,
    product: clip(title, 160),
    concepts,
    naming: ['{product}_{concept}_{hook}_v{n}'],
    est_cost_usd: 0,
  } satisfies CreativeBrief;
};
