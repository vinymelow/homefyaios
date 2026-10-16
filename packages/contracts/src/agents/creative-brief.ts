/**
 * `CreativeBrief`: a saída do A6, Diretor de Criativos e Produtor de UGC (AGENTS-MANUAL §11; ADR-041). As chaves seguem a ficha do
 * agente (`.claude/agents/a6-creative-director.md`, bloco `<output>`): é o que o prompt instrui e o que o modelo devolve.
 *
 * O contrato impõe, em código, o que a ficha só pede em palavras e dá para conferir sem ler o conteúdo: três ganchos de TIPOS
 * diferentes por conceito; os cinco beats na ordem gancho, problema, demonstração, prova e chamada, com tempos que fecham a
 * duração pedida; demonstração e prova ligadas a fatos; e a regra que organiza o sprint inteiro, "um conceito novo muda ao menos
 * duas das cinco dimensões" (sem isso são 15 vídeos do mesmo conceito, que a Meta agrupa como um só). O que depende de fora (os
 * conceitos que já estão no ar, os fatos existirem, o limite de duração do provedor) é do validador de domínio do runtime.
 */
import { z } from 'zod';
import { AI_DISCLOSURE_MODES, PRODUCTION_MODES } from '../creatives';
import { AwarenessLevel } from './copy-doc';

const strict = z.strictObject;

/** As cinco escolhas que fazem um conceito (Manual §11.1). Mudar só gancho, legenda ou música NÃO é conceito novo. */
export const CONCEPT_DIMENSIONS = ['angle', 'format', 'persona', 'setting', 'proof_type'] as const;
export const ConceptDimension = z.enum(CONCEPT_DIMENSIONS);
export type ConceptDimension = z.infer<typeof ConceptDimension>;

/** "Um conceito novo muda ao menos duas das cinco" (ficha do A6, `<definitions>`). */
export const MIN_DIMENSIONS_CHANGED = 2;
/** "Iterações mudam o gancho ou uma dimensão" (ficha do A6, `<sprint_size>`). */
export const MAX_ITERATION_DIMENSIONS_CHANGED = 1;
export const HOOKS_PER_CONCEPT = 3;
export const MAX_CONCEPTS_PER_BRIEF = 5;
/** O menos que uma rodada pede (Manual §11: produto novo 3; produto já em teste 2 novos e 2 iterações: nunca menos de 2). */
export const MIN_ROUND_CONCEPTS = 2;

/** Os tipos de gancho da ficha: pergunta, afirmação ousada, surpresa visual, chamada à pessoa, revelação antes e depois. */
export const HOOK_TYPES = [
  'question',
  'bold_statement',
  'visual_surprise',
  'persona_callout',
  'before_after',
] as const;
export const HookType = z.enum(HOOK_TYPES);

/** A espinha do roteiro curto: gancho, problema, demonstração, prova e chamada, nesta ordem. */
export const BEAT_KINDS = ['hook', 'problem', 'demo', 'proof', 'cta'] as const;
export const BeatKind = z.enum(BEAT_KINDS);
/** Os beats que dizem o que o produto FAZ: precisam de fato por trás (INV-020 vale para o roteiro). */
export const CLAIM_BEATS: readonly (typeof BEAT_KINDS)[number][] = ['demo', 'proof'];

/** `0-3s`, `3-7s`, `7.5-15s`. */
export const BEAT_TIME = /^(\d{1,3}(?:\.\d)?)-(\d{1,3}(?:\.\d)?)s$/;
/** O quanto a soma dos beats pode se afastar de `length_s` (segundos). */
export const BEAT_LENGTH_TOLERANCE_S = 1;

export const CONCEPT_ID = /^c[1-9]\d?$/;
export const HOOK_ID = /^h[1-9]$/;
const ConceptId = z.string().regex(CONCEPT_ID, 'id de conceito no formato c1, c2...');

const Dimension = z.string().min(1).max(200);

export const CreativeHook = strict({
  id: z.string().regex(HOOK_ID, 'id de gancho no formato h1, h2, h3'),
  type: HookType,
  visual: z.string().min(1).max(300),
  /** A fala dos primeiros segundos. Pode ser vazia num gancho só visual. */
  line: z.string().max(240),
  on_screen: z.string().max(120),
});
export type CreativeHook = z.infer<typeof CreativeHook>;

export const CreativeBeat = strict({
  beat: BeatKind,
  time: z.string().regex(BEAT_TIME, 'tempo no formato 0-3s'),
  visual: z.string().min(1).max(300),
  spoken: z.string().max(240),
  on_screen: z.string().max(120),
  product_action: z.string().min(1).max(200),
  fact_ids: z.array(z.uuid()).max(10),
});
export type CreativeBeat = z.infer<typeof CreativeBeat>;

export const VideoBrief = strict({
  /** O vídeo de anúncio é vertical (Blueprint §8.2). */
  aspect: z.literal('9:16'),
  length_s: z.number().int().min(5).max(120),
  shots: z.array(z.string().min(1).max(300)).min(1).max(12),
  voice: z.string().max(200),
  captions: z.boolean(),
});
export type VideoBrief = z.infer<typeof VideoBrief>;

export const DistinctFrom = strict({
  concept_id: ConceptId,
  dimensions_changed: z.array(ConceptDimension).max(5),
});

export const CreativeConcept = strict({
  concept_id: ConceptId,
  type: z.enum(['new', 'iteration']),
  /** Só a iteração tem pai: o conceito que ela melhora (pode ser de um sprint anterior). */
  parent_concept_id: ConceptId.nullable(),
  /** `angle` leva, depois do nome do ângulo, a linha "o que este conceito testa": `"<ângulo> - tests: <uma linha>"` (ADR-038). */
  angle: Dimension,
  format: Dimension,
  persona: Dimension,
  setting: Dimension,
  proof_type: Dimension,
  awareness: AwarenessLevel,
  distinct_from: z.array(DistinctFrom).max(20),
  hooks: z.array(CreativeHook).length(HOOKS_PER_CONCEPT),
  beats: z.array(CreativeBeat).length(BEAT_KINDS.length),
  cta: z.string().min(1).max(40),
  offer_id: z.string().max(80).nullable(),
  production_mode: z.enum(PRODUCTION_MODES),
  /** `true` para qualquer pessoa, voz ou cena realista gerada por IA (G-116). */
  ai_disclosure: z.boolean(),
  seasonal_version: z.string().max(60).nullable(),
  /** O que falta e não existe, com a etiqueta `[spec:unverified]`, `[policy:unknown]` ou `[rights:unconfirmed]` (ADR-038). */
  assets_needed: z.array(z.string().max(300)).max(20),
  video_brief: VideoBrief,
});
export type CreativeConcept = z.infer<typeof CreativeConcept>;

export const CreativeBrief = strict({
  sprint_id: z.string().min(1).max(60),
  /** O produto como o agente o chama. É só um rótulo: o produto da tarefa é o que o runtime fixou. */
  product: z.string().min(1).max(160),
  concepts: z.array(CreativeConcept).min(1).max(MAX_CONCEPTS_PER_BRIEF),
  /** O padrão de nome (`{produto}_{conceito}_{gancho}_v{n}`). Informativo: quem nomeia cada vídeo é o motor. */
  naming: z.array(z.string().max(120)).max(40),
  /** A estimativa do agente, em dólares. INFORMATIVA: o motor recalcula o custo com o preço do provedor (INV-010). */
  est_cost_usd: z.number().min(0).max(10_000),
}).superRefine((brief, ctx) => {
  for (const problem of briefProblems(brief)) {
    ctx.addIssue({ code: 'custom', path: problem.path, message: problem.message });
  }
});
export type CreativeBrief = z.infer<typeof CreativeBrief>;

// --- Funções puras -------------------------------------------------------------------------------------------------

const TESTS_MARK = /\s+-\s+tests:/i;

/** Texto comparável: sem acento, minúsculo, só letras e números separados por um espaço. */
export const normalizeDimension = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

type Dimensions = Pick<z.infer<typeof CreativeConcept>, ConceptDimension>;

/** O valor comparável de uma dimensão. No ângulo, a linha "o que este conceito testa" não conta como ângulo. */
export function dimensionValue(concept: Dimensions, dimension: ConceptDimension): string {
  const raw = concept[dimension];
  return normalizeDimension(dimension === 'angle' ? (raw.split(TESTS_MARK)[0] ?? raw) : raw);
}

/** As dimensões em que dois conceitos de fato diferem. */
export function dimensionsDiffering(a: Dimensions, b: Dimensions): ConceptDimension[] {
  return CONCEPT_DIMENSIONS.filter((d) => dimensionValue(a, d) !== dimensionValue(b, d));
}

/** `{ start, end }` em segundos de um tempo `0-3s`, ou `null` se não for um intervalo válido. */
export function parseBeatTime(time: string): { start: number; end: number } | null {
  const m = BEAT_TIME.exec(time);
  if (!m) return null;
  const start = Number(m[1]);
  const end = Number(m[2]);
  return end > start ? { start, end } : null;
}

export interface BriefProblem {
  path: (string | number)[];
  message: string;
}

/** O que `briefProblems` precisa do brief: só os conceitos (o resto o schema já confere). */
export interface BriefLike {
  concepts: readonly z.infer<typeof CreativeConcept>[];
}

/** Tudo o que se confere no brief sem olhar de fora dele. Devolve todos os problemas, não só o primeiro. */
export function briefProblems(brief: BriefLike): BriefProblem[] {
  const problems: BriefProblem[] = [];
  const add = (path: (string | number)[], message: string): void => {
    problems.push({ path, message });
  };
  const seen = new Set<string>();
  brief.concepts.forEach((concept, ci) => {
    const at = (...rest: (string | number)[]): (string | number)[] => ['concepts', ci, ...rest];
    if (seen.has(concept.concept_id)) {
      add(at('concept_id'), `o conceito ${concept.concept_id} aparece mais de uma vez`);
    }
    seen.add(concept.concept_id);

    if (concept.type === 'new' && concept.parent_concept_id !== null) {
      add(at('parent_concept_id'), 'um conceito novo não tem conceito pai');
    }
    if (concept.type === 'iteration' && concept.parent_concept_id === null) {
      add(at('parent_concept_id'), 'uma iteração precisa dizer qual conceito melhora');
    }
    if (concept.parent_concept_id === concept.concept_id) {
      add(at('parent_concept_id'), 'um conceito não pode ser pai de si mesmo');
    }

    // Ganchos: ids únicos e tipos DIFERENTES (a ficha: "3 hooks of different types").
    const hookIds = new Set<string>();
    const hookTypes = new Set<string>();
    concept.hooks.forEach((hook, hi) => {
      if (hookIds.has(hook.id))
        add(at('hooks', hi, 'id'), `o gancho ${hook.id} aparece mais de uma vez`);
      hookIds.add(hook.id);
      if (hookTypes.has(hook.type)) {
        add(
          at('hooks', hi, 'type'),
          `os três ganchos precisam ser de tipos diferentes ("${hook.type}" repete)`,
        );
      }
      hookTypes.add(hook.type);
    });

    // Beats: a ordem da ficha, tempos que andam para a frente e que fecham a duração pedida.
    let cursor = 0;
    let lastEnd = 0;
    concept.beats.forEach((beat, bi) => {
      if (beat.beat !== BEAT_KINDS[bi]) {
        add(
          at('beats', bi, 'beat'),
          `o beat ${bi + 1} deve ser "${BEAT_KINDS[bi]}" (recebi "${beat.beat}")`,
        );
      }
      const t = parseBeatTime(beat.time);
      if (!t) {
        add(
          at('beats', bi, 'time'),
          `o tempo "${beat.time}" não é um intervalo válido (ex.: 0-3s)`,
        );
        return;
      }
      if (bi === 0 && t.start !== 0) add(at('beats', bi, 'time'), 'o gancho começa em 0 s');
      if (t.start < cursor) {
        add(at('beats', bi, 'time'), `o beat "${beat.beat}" começa antes de o anterior acabar`);
      }
      cursor = t.end;
      lastEnd = t.end;
      if (CLAIM_BEATS.includes(beat.beat) && beat.fact_ids.length === 0) {
        add(
          at('beats', bi, 'fact_ids'),
          `o beat "${beat.beat}" diz o que o produto faz: precisa de fato por trás (sem fato, sem frase)`,
        );
      }
    });
    if (lastEnd > 0 && Math.abs(lastEnd - concept.video_brief.length_s) > BEAT_LENGTH_TOLERANCE_S) {
      add(
        at('video_brief', 'length_s'),
        `os beats terminam em ${lastEnd} s, mas o vídeo pede ${concept.video_brief.length_s} s (a diferença passa de ${BEAT_LENGTH_TOLERANCE_S} s)`,
      );
    }

    if (AI_DISCLOSURE_MODES.includes(concept.production_mode) && !concept.ai_disclosure) {
      add(at('ai_disclosure'), 'apresentador ou cena de IA exige ai_disclosure verdadeiro');
    }
  });

  // Distância entre conceitos DO MESMO brief (a distância contra o que já está no ar é do validador do runtime).
  const byId = new Map(
    brief.concepts.map((c, i) => [c.concept_id, { concept: c, index: i }] as const),
  );
  brief.concepts.forEach((concept, ci) => {
    concept.distinct_from.forEach((entry, di) => {
      const other = byId.get(entry.concept_id);
      if (!other) return; // um conceito de um sprint anterior: o runtime confere
      const real = dimensionsDiffering(concept, other.concept);
      for (const claimed of entry.dimensions_changed) {
        if (!real.includes(claimed)) {
          add(
            ['concepts', ci, 'distinct_from', di, 'dimensions_changed'],
            `${concept.concept_id} diz diferir de ${entry.concept_id} em "${claimed}", mas o valor é o mesmo`,
          );
        }
      }
    });
    if (concept.type === 'new') {
      brief.concepts.forEach((other, oi) => {
        if (oi >= ci || other.type !== 'new') return;
        const diff = dimensionsDiffering(concept, other);
        if (diff.length < MIN_DIMENSIONS_CHANGED) {
          add(
            ['concepts', ci],
            `${concept.concept_id} muda só ${diff.length} das cinco dimensões em relação a ${other.concept_id} (um conceito novo muda ao menos ${MIN_DIMENSIONS_CHANGED}; trocar só o gancho não é conceito novo)`,
          );
        }
      });
    } else if (concept.parent_concept_id !== null) {
      const parent = byId.get(concept.parent_concept_id);
      if (parent) {
        const diff = dimensionsDiffering(concept, parent.concept);
        if (diff.length > MAX_ITERATION_DIMENSIONS_CHANGED) {
          add(
            ['concepts', ci],
            `a iteração ${concept.concept_id} muda ${diff.length} dimensões do pai ${parent.concept.concept_id} (uma iteração muda o gancho ou uma dimensão)`,
          );
        }
      }
    }
  });

  return problems;
}

// --- O roteiro de UM vídeo (um conceito × um gancho) ---------------------------------------------------------------------

/**
 * O que se pede ao provedor, se audita e se guarda em `creatives.script`: o conceito, o gancho escolhido e os beats com o gancho
 * já no lugar do primeiro (é o gancho que muda entre os vídeos de um conceito; o corpo é o mesmo).
 */
export const CreativeScript = strict({
  concept: strict({
    concept_id: ConceptId,
    type: z.enum(['new', 'iteration']),
    parent_concept_id: ConceptId.nullable(),
    angle: Dimension,
    format: Dimension,
    persona: Dimension,
    setting: Dimension,
    proof_type: Dimension,
    awareness: AwarenessLevel,
    cta: z.string().min(1).max(40),
    offer_id: z.string().max(80).nullable(),
    production_mode: z.enum(PRODUCTION_MODES),
    ai_disclosure: z.boolean(),
    seasonal_version: z.string().max(60).nullable(),
    assets_needed: z.array(z.string().max(300)).max(20),
  }),
  hook: CreativeHook,
  beats: z.array(CreativeBeat).length(BEAT_KINDS.length),
  video_brief: VideoBrief,
});
export type CreativeScript = z.infer<typeof CreativeScript>;

/** Os pares (conceito, gancho) do brief, na ordem em que viram vídeos. */
export function creativePairs(
  brief: z.infer<typeof CreativeBrief>,
): { concept: CreativeConcept; hook: CreativeHook }[] {
  return brief.concepts.flatMap((concept) => concept.hooks.map((hook) => ({ concept, hook })));
}

/** O roteiro do vídeo de um par: o primeiro beat é o do gancho escolhido. */
export function scriptOf(concept: CreativeConcept, hook: CreativeHook): CreativeScript {
  const [first, ...rest] = concept.beats as [CreativeBeat, ...CreativeBeat[]];
  return {
    concept: {
      concept_id: concept.concept_id,
      type: concept.type,
      parent_concept_id: concept.parent_concept_id,
      angle: concept.angle,
      format: concept.format,
      persona: concept.persona,
      setting: concept.setting,
      proof_type: concept.proof_type,
      awareness: concept.awareness,
      cta: concept.cta,
      offer_id: concept.offer_id,
      production_mode: concept.production_mode,
      ai_disclosure: concept.ai_disclosure,
      seasonal_version: concept.seasonal_version,
      assets_needed: concept.assets_needed,
    },
    hook,
    beats: [
      { ...first, visual: hook.visual, spoken: hook.line, on_screen: hook.on_screen },
      ...rest,
    ],
    video_brief: concept.video_brief,
  };
}

/** Tudo o que o vídeo FALA ou MOSTRA em texto, na ordem: é o que as checagens de frase proibida leem. */
export function scriptTexts(script: CreativeScript): { where: string; text: string }[] {
  const texts: { where: string; text: string }[] = [];
  script.beats.forEach((beat) => {
    if (beat.spoken.trim() !== '') texts.push({ where: `${beat.time} fala`, text: beat.spoken });
    if (beat.on_screen.trim() !== '')
      texts.push({ where: `${beat.time} tela`, text: beat.on_screen });
  });
  if (script.concept.cta.trim() !== '') texts.push({ where: 'chamada', text: script.concept.cta });
  return texts;
}

/** O conjunto de fatos citados pelo roteiro de um vídeo. */
export const scriptFactIds = (script: CreativeScript): string[] => [
  ...new Set(script.beats.flatMap((b) => b.fact_ids)),
];
