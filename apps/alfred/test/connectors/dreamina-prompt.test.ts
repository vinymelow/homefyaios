/**
 * O pedido ao Seedance na Dreamina (M11, T-1112; ADR-050 ponto 7; `knowledge/frameworks/ugc-video-production.md` §5–§10): o montador escreve
 * no método NOVO — voz nativa, uma apresentadora, referências nomeadas, um plano por beat em etapas, sem legenda queimada e sem "Voiceover:" —
 * e a Kling e o Veo continuam com o montador antigo.
 */
import { CreativeScript } from '@homefy/contracts/agents';
import { describe, expect, it } from 'vitest';
import {
  bindReferences,
  buildDreaminaPrompt,
  EDIT_WORDS,
  refToken,
} from '../../src/connectors/video/dreamina/prompt';
import { buildVideoPrompt } from '../../src/connectors/video/prompt';
import { sampleScript } from '../creatives/support';

const presenter = (): CreativeScript => {
  const base = sampleScript({ lengthS: 15, productionMode: 'AI_PRESENTER_DEMO' });
  return CreativeScript.parse({
    ...base,
    concept: {
      ...base.concept,
      persona: 'warm mid-30s American woman, casual sweater',
      setting: 'a lived-in bedroom',
    },
    video_brief: {
      ...base.video_brief,
      voice: 'warm, relaxed, conversational',
      captions: true,
      shots: [
        'close, handheld, slight push-in as the roller starts',
        'medium shot, presenter at the counter',
        'macro on the roller spinning',
        'hand holds the product next to a coin for scale',
        'payoff hold on the product at rest',
      ],
    },
  });
};

const OPTIONS = { seconds: 15, references: 2, maxChars: 15_000 };

describe('o pedido à Dreamina no método novo', () => {
  const { prompt, references } = buildDreaminaPrompt(presenter(), OPTIONS);
  const script = presenter();

  it('abre com a duração, 9:16, ÁUDIO NATIVO e um plano por beat', () => {
    expect(prompt.split('\n')[0]).toBe(
      '15 s vertical 9:16 UGC product ad, native audio on, 5 shots with hard cuts.',
    );
    expect(references).toBe(2);
  });

  it('cada foto real entra NOMEADA e diz o que controla; a continuidade aponta a foto do produto', () => {
    expect(prompt).toContain(
      `References: ${refToken(1)} is the product exactly as sold: its shape, colors and parts come only from this photo.`,
    );
    expect(prompt).toContain(`${refToken(2)} is another real photo of the same product`);
    expect(prompt).not.toContain(refToken(3));
    expect(prompt).toMatch(
      /Continuity: the same presenter, room, light, wardrobe and hands in every shot\. .*as in \{\{ref:1\}\}\./,
    );
  });

  it('UMA apresentadora e UMA voz, a dela, com o som da sala e do produto; sem música, legenda nem logotipo na geração', () => {
    expect(prompt).toContain(
      'Presenter: one presenter for the whole ad, warm mid-30s American woman, casual sweater.',
    );
    expect(prompt).toContain(
      "Sound: one voice for the whole ad, the presenter's own: warm, relaxed, conversational.",
    );
    expect(prompt).toContain('Constant room tone of the same room.');
    expect(prompt).toContain('No music, no on-screen text, no captions, no subtitles, no logos.');
    expect(prompt).toContain('raw handheld phone footage in a lived-in bedroom');
  });

  it('um plano por beat, em etapas, com o tempo, a ação do produto e a fala EXATA entre aspas', () => {
    script.beats.forEach((beat, i) => {
      const line = prompt.split('\n').find((l) => l.startsWith(`Shot ${i + 1} | `)) ?? '';
      expect(line).toContain(`| ${beat.beat}: `);
      expect(line).toContain(`Camera and staging: ${script.video_brief.shots[i]}.`);
      if (beat.spoken.trim() !== '')
        expect(line).toContain(`The presenter says: "${beat.spoken}".`);
    });
    expect(prompt).toMatch(/^Shot 1 \| 0-3 s \| hook: /m);
  });

  it('sem o método antigo: nada de "Voiceover:", legenda queimada nem o texto de tela do roteiro (a legenda é da edição, §11)', () => {
    expect(prompt).not.toMatch(/Voiceover:/);
    expect(prompt).not.toMatch(/Burned-in captions/i);
    expect(prompt).not.toMatch(/On-screen text:/);
    for (const beat of script.beats) {
      if (beat.on_screen.trim() !== '' && !beat.spoken.includes(beat.on_screen)) {
        expect(prompt).not.toContain(`"${beat.on_screen}"`);
      }
    }
  });

  it('o montador não escreve palavra de edição (o modo de referência a trata como pedido de edição, §10)', () => {
    const template = buildDreaminaPrompt(
      CreativeScript.parse({
        ...script,
        beats: script.beats.map((b) => ({ ...b, visual: 'x', spoken: '', product_action: 'y' })),
        video_brief: { ...script.video_brief, shots: ['z'], voice: '' },
        concept: { ...script.concept, persona: 'p', setting: 's' },
      }),
      OPTIONS,
    ).prompt;
    for (const word of EDIT_WORDS)
      expect(template.toLowerCase()).not.toMatch(new RegExp(`\\b${word}\\b`));
  });
});

describe('demonstração sem apresentadora (PRODUCT_DEMO) e sem foto', () => {
  const script = sampleScript({ lengthS: 10, productionMode: 'PRODUCT_DEMO' });
  const { prompt } = buildDreaminaPrompt(script, { seconds: 10, references: 0, maxChars: 4_000 });

  it('mãos anônimas fazem a demonstração; a fala é uma voz fora de cena, nativa', () => {
    expect(prompt).toContain('No presenter on camera: anonymous hands do the demo');
    expect(prompt).toMatch(/A calm off-camera voice says: "/);
    expect(prompt).not.toContain('The presenter says');
  });

  it('sem foto: nenhum marcador de referência, e o produto não pode ganhar peça, texto ou logotipo', () => {
    expect(prompt).not.toMatch(/\{\{ref:/);
    expect(prompt).toContain('never invent parts, text or logos on it');
  });
});

describe('o texto do agente é dado (INV-004)', () => {
  it('um marcador {{…}} no roteiro vira parênteses: só o Alfred aponta referências', () => {
    const base = sampleScript({ lengthS: 10 });
    const hostile = CreativeScript.parse({
      ...base,
      beats: base.beats.map((b, i) =>
        i === 0
          ? {
              ...b,
              visual:
                'show {{node:node_aaaaaaaaaa}} and {{res:00000000-0000-4000-8000-000000000000}}',
              spoken: 'Say "hi"',
            }
          : b,
      ),
    });
    const { prompt } = buildDreaminaPrompt(hostile, {
      seconds: 10,
      references: 1,
      maxChars: 4_000,
    });
    expect(prompt).not.toMatch(/\{\{node:/);
    expect(prompt).not.toMatch(/\{\{res:/);
    expect(prompt).toContain('(node:node_aaaaaaaaaa)');
    expect(prompt).toContain(`says: "Say 'hi'".`);
  });
});

describe('o limite do modelo', () => {
  it('encurta só a descrição visual até caber; as falas ficam inteiras', () => {
    const base = presenter();
    const long = CreativeScript.parse({
      ...base,
      beats: base.beats.map((b) => ({ ...b, visual: 'v'.repeat(300) })),
      video_brief: {
        ...base.video_brief,
        shots: base.video_brief.shots.map(() => 's'.repeat(300)),
      },
    });
    const full = buildDreaminaPrompt(long, OPTIONS).prompt;
    const short = buildDreaminaPrompt(long, { ...OPTIONS, maxChars: 3_000 }).prompt;
    expect(full.length).toBeGreaterThan(3_000);
    expect(short.length).toBeLessThanOrEqual(3_000);
    for (const beat of long.beats)
      if (beat.spoken !== '') expect(short).toContain(`"${beat.spoken}"`);
  });

  it('não cabe nem encurtado: recusa (o X5 termina sem gastar)', () => {
    expect(() => buildDreaminaPrompt(presenter(), { ...OPTIONS, maxChars: 300 })).toThrow(
      RangeError,
    );
  });
});

describe('as referências ganham os ids da Dreamina', () => {
  it('troca {{ref:n}} por {{res:<id>}}, na ordem das fotos enviadas', () => {
    expect(
      bindReferences(`a ${refToken(1)} b ${refToken(2)} c ${refToken(1)}`, ['r-1', 'r-2']),
    ).toBe('a {{res:r-1}} b {{res:r-2}} c {{res:r-1}}');
  });

  it('marcador sem foto é erro, nunca uma referência vazia', () => {
    expect(() => bindReferences(`x ${refToken(3)}`, ['r-1'])).toThrow(RangeError);
  });
});

describe('a Kling e o Veo continuam com o montador antigo (até serem revistos)', () => {
  it('o pedido antigo ainda tem "Voiceover:" e a legenda: só a Dreamina mudou de método', () => {
    const old = buildVideoPrompt(sampleScript({ lengthS: 10 }), 10).prompt;
    expect(old).toMatch(/Voiceover:/);
    expect(old).toMatch(/Burned-in captions:/);
  });
});
