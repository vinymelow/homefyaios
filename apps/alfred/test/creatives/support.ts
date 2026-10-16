/**
 * Apoio dos testes de criativos (M5): um roteiro de UM vídeo válido (conceito × gancho), no formato que o A6 devolve e que o X5 e o
 * provedor de vídeo recebem. Falha na hora se o roteiro de exemplo deixar de ser válido pelo contrato.
 */
import { CreativeScript } from '@homefy/contracts/agents';

export const FACT_A = '11111111-1111-4111-8111-111111111111';
export const FACT_B = '22222222-2222-4222-8222-222222222222';

export function sampleScript(
  options: { lengthS?: number; productionMode?: 'PRODUCT_DEMO' | 'AI_PRESENTER_DEMO' } = {},
): CreativeScript {
  const length = options.lengthS ?? 10;
  const mode = options.productionMode ?? 'PRODUCT_DEMO';
  return CreativeScript.parse({
    concept: {
      concept_id: 'c1',
      type: 'new',
      parent_concept_id: null,
      angle: 'speed - tests: whether saving time beats saving money',
      format: 'hands-only demo',
      persona: 'busy parent',
      setting: 'home kitchen counter',
      proof_type: 'live demo',
      awareness: 'problem_aware',
      cta: 'Shop now',
      offer_id: null,
      production_mode: mode,
      ai_disclosure: mode === 'AI_PRESENTER_DEMO',
      seasonal_version: null,
      assets_needed: [],
    },
    hook: {
      id: 'h1',
      type: 'question',
      visual: 'Close-up of a cluttered counter, hand reaching for the product',
      line: 'Still scrubbing by hand?',
      on_screen: 'Still scrubbing?',
    },
    beats: [
      {
        beat: 'hook',
        time: `0-${Math.round(length * 0.2)}s`,
        visual: 'Close-up of a cluttered counter',
        spoken: 'Still scrubbing by hand?',
        on_screen: 'Still scrubbing?',
        product_action: 'Product enters the frame',
        fact_ids: [],
      },
      {
        beat: 'problem',
        time: `${Math.round(length * 0.2)}-${Math.round(length * 0.4)}s`,
        visual: 'Hands struggling with a stuck-on pan',
        spoken: 'It takes forever.',
        on_screen: '',
        product_action: 'Product stays on the counter',
        fact_ids: [],
      },
      {
        beat: 'demo',
        time: `${Math.round(length * 0.4)}-${Math.round(length * 0.7)}s`,
        visual: 'The product cleaning the pan in one pass',
        spoken: 'Press once and it is done.',
        on_screen: 'One pass',
        product_action: 'Pressing the product against the pan',
        fact_ids: [FACT_A],
      },
      {
        beat: 'proof',
        time: `${Math.round(length * 0.7)}-${Math.round(length * 0.9)}s`,
        visual: 'Clean pan next to the product',
        spoken: 'See the difference.',
        on_screen: '',
        product_action: 'Holding the product next to the pan',
        fact_ids: [FACT_B],
      },
      {
        beat: 'cta',
        time: `${Math.round(length * 0.9)}-${length}s`,
        visual: 'Product centered on the counter',
        spoken: 'Get yours today.',
        on_screen: 'Shop now',
        product_action: 'Product centered',
        fact_ids: [],
      },
    ],
    video_brief: {
      aspect: '9:16',
      length_s: length,
      shots: ['Close-up counter', 'Hands with pan', 'Product macro'],
      voice: 'warm, casual female voice',
      captions: true,
    },
  });
}
