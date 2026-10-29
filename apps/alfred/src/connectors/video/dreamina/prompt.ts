/**
 * O pedido ao Seedance na Dreamina (M11, T-1112; ADR-050 ponto 7; `knowledge/frameworks/ugc-video-production.md` §5, §6, §7, §8 e §10). Função
 * PURA sobre o roteiro que o Auditor já leu (`creatives.script`): o vídeo diz e mostra o que está no roteiro, no MÉTODO NOVO:
 *
 *  - áudio NATIVO: a voz, o lip-sync e o som da sala saem junto com o vídeo, das falas entre aspas; nada de "Voiceover:" nem TTS à parte;
 *  - UMA apresentadora, uma voz, uma sala, uma luz, do começo ao fim (continuidade escrita);
 *  - referências NOMEADAS: cada foto real do produto entra no texto com o seu marcador (`{{ref:1}}`, `{{ref:2}}`...), que o adaptador troca
 *    pelo `{{res:<id>}}` da Dreamina, e diz o que controla (forma, cor, peças);
 *  - um plano por beat, em ETAPAS (`Shot n | a-b s | beat: …`), com a ação do produto e a fala exata;
 *  - SEM legenda, texto na tela, logotipo ou música na geração: legenda e rótulo de IA entram na edição (§11). O `on_screen` do roteiro fica de
 *    fora daqui de propósito.
 *
 * O texto do roteiro vem de um agente que leu conteúdo de fora (INV-004): os marcadores `{{…}}` dele viram parênteses, para ninguém apontar
 * uma referência que o Alfred não mandou. A Kling e o Veo continuam com o montador antigo (`../prompt.ts`) até serem revistos.
 */
import { parseBeatTime, type CreativeScript } from '@homefy/contracts/agents';

/** O marcador neutro de uma foto de referência, numerado a partir de 1. O adaptador o troca pelo id da Dreamina. */
export const refToken = (n: number): string => `{{ref:${n}}}`;
export const REF_TOKEN = /\{\{ref:(\d{1,2})\}\}/g;

/** O que o montador recusa escrever por conta própria: palavras de edição viram pedido de edição no modo de referência (§10). */
export const EDIT_WORDS = ['edit', 'replace', 'remove', 'add', 'extend', 'continue'] as const;

export interface DreaminaPromptOptions {
  /** A duração pedida (segundos inteiros). */
  seconds: number;
  /** Quantas fotos reais do produto vão como referência (0 = só texto). */
  references: number;
  /** O limite de caracteres do modelo (`model list`: 15.000 no Seedance 2.5, 4.000 no 2.0). */
  maxChars: number;
}

export interface DreaminaPrompt {
  prompt: string;
  /** Quantos marcadores de referência o texto tem (o adaptador confere com as fotos enviadas). */
  references: number;
}

const BEAT_LABEL: Record<string, string> = {
  hook: 'hook',
  problem: 'problem',
  demo: 'demo',
  proof: 'proof',
  cta: 'cta',
};

/** Texto do agente: uma linha, sem marcador de referência (INV-004) e sem aspas duplas (elas delimitam a fala). */
function clean(text: string): string {
  return text
    .replace(/\{\{/g, '(')
    .replace(/\}\}/g, ')')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;

const sentence = (text: string): string => (/[.!?…]$/.test(text) ? text : `${text}.`);

const quote = (text: string): string => `"${clean(text).replaceAll('"', "'")}"`;

function timeOf(time: string): string {
  const parsed = parseBeatTime(time);
  return parsed === null ? clean(time) : `${parsed.start}-${parsed.end} s`;
}

function render(script: CreativeScript, options: DreaminaPromptOptions, visualMax: number): string {
  const { concept, beats, video_brief: brief } = script;
  const presenter = concept.production_mode === 'AI_PRESENTER_DEMO';
  const lines: string[] = [
    `${options.seconds} s vertical 9:16 UGC product ad, native audio on, ${beats.length} shots with hard cuts.`,
  ];

  if (options.references > 0) {
    const refs = [
      `References: ${refToken(1)} is the product exactly as sold: its shape, colors and parts come only from this photo.`,
    ];
    for (let n = 2; n <= options.references; n += 1) {
      refs.push(`${refToken(n)} is another real photo of the same product (a view or a detail).`);
    }
    lines.push(refs.join(' '));
  } else {
    lines.push(
      'Show the real product exactly as the shots describe it; never invent parts, text or logos on it.',
    );
  }

  lines.push(
    presenter
      ? `Presenter: one presenter for the whole ad, ${sentence(clip(clean(concept.persona), 160))} Talking to camera, both hands free for the product.`
      : `No presenter on camera: anonymous hands do the demo for ${sentence(clip(clean(concept.persona), 160))}`,
  );
  lines.push(
    `Look: raw handheld phone footage in ${clip(clean(concept.setting), 160)}, one mixed light (window daylight and a warm lamp) with real shadows; ` +
      'visible skin texture, no smoothing; small natural movements; correct product scale against the hand; five fingers on every hand.',
  );
  const voice = clean(brief.voice);
  lines.push(
    `Sound: one voice for the whole ad${presenter ? ", the presenter's own" : ''}${voice === '' ? '' : `: ${clip(voice, 160)}`}. ` +
      'Constant room tone of the same room. The product makes only its real sound while it works. ' +
      'No music, no on-screen text, no captions, no subtitles, no logos.',
  );
  lines.push('');

  const speaker = presenter ? 'The presenter says' : 'A calm off-camera voice says';
  beats.forEach((beat, i) => {
    const parts = [
      `Shot ${i + 1} | ${timeOf(beat.time)} | ${BEAT_LABEL[beat.beat] ?? beat.beat}: ${sentence(clip(clean(beat.visual), visualMax))}`,
    ];
    const staging = brief.shots[i];
    if (staging !== undefined && clean(staging) !== '') {
      parts.push(`Camera and staging: ${sentence(clip(clean(staging), visualMax))}`);
    }
    if (clean(beat.product_action) !== '') {
      parts.push(
        `Product: ${sentence(clip(clean(beat.product_action), Math.min(visualMax, 200)))}`,
      );
    }
    if (clean(beat.spoken) !== '') parts.push(`${speaker}: ${quote(beat.spoken)}.`);
    lines.push(parts.join(' '));
  });
  const extra = brief.shots
    .slice(beats.length)
    .map(clean)
    .filter((s) => s !== '');
  if (extra.length > 0) {
    lines.push(`More staging notes: ${extra.map((s) => sentence(clip(s, visualMax))).join(' ')}`);
  }
  lines.push('');
  lines.push(
    `Continuity: the same ${presenter ? 'presenter, ' : ''}room, light, wardrobe and hands in every shot. ` +
      `The product keeps its real shape, colors and parts in every frame${options.references > 0 ? `, as in ${refToken(1)}` : ''}.`,
  );
  lines.push(
    'Avoid: logos, watermarks, brand names, celebrities or recognizable real people, distorted hands, extra fingers, any text on screen.',
  );
  return lines.join('\n');
}

/**
 * Monta o pedido. Encurta só as descrições visuais (nunca as falas, que são as frases auditadas) até caber no limite do modelo; se nem assim
 * couber, recusa (o X5 termina sem gastar).
 */
export function buildDreaminaPrompt(
  script: CreativeScript,
  options: DreaminaPromptOptions,
): DreaminaPrompt {
  if (!Number.isInteger(options.references) || options.references < 0 || options.references > 9) {
    throw new RangeError('número de referências fora do intervalo (0 a 9)');
  }
  for (const visualMax of [300, 200, 140, 100, 70]) {
    const prompt = render(script, options, visualMax);
    if (prompt.length <= options.maxChars) return { prompt, references: options.references };
  }
  throw new RangeError(
    `o roteiro não cabe no pedido à Dreamina (mais de ${options.maxChars} caracteres, mesmo com as descrições encurtadas)`,
  );
}

/** Troca os marcadores `{{ref:n}}` pelos ids que a Dreamina conhece (`{{res:<id>}}`). Marcador sem foto é erro. */
export function bindReferences(prompt: string, resourceIds: readonly string[]): string {
  return prompt.replace(REF_TOKEN, (_, n: string) => {
    const id = resourceIds[Number(n) - 1];
    if (id === undefined)
      throw new RangeError(`o pedido cita a referência ${n}, que não foi enviada`);
    return `{{res:${id}}}`;
  });
}
