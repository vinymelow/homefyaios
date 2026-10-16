/**
 * O texto que se manda ao provedor para gerar UM vídeo: função pura sobre o roteiro que o Auditor já leu (`creatives.script`). O que o
 * vídeo diz e mostra é o que está no roteiro; nada é acrescentado, e o que precisa ser evitado (marca, logotipo, rosto de gente
 * real) vai à parte, no pedido negativo. O roteiro vem de um agente que leu conteúdo de fora (INV-004): ele já passou pelo Auditor,
 * e o provedor é um gerador, não um agente com ferramentas, então o pior que um texto injetado faz é um vídeo estranho, que as
 * checagens e a revisão pegam.
 */
import type { CreativeScript } from '@homefy/contracts/agents';

/** O menor limite de texto dos provedores (o do Kling é 2.500 caracteres). */
export const MAX_PROMPT_CHARS = 2_400;

export interface BuiltPrompt {
  prompt: string;
  negativePrompt: string;
}

export const NEGATIVE_PROMPT =
  'logo, watermark, brand name, trademark, copyrighted character, celebrity, recognizable face of a real person, ' +
  'distorted hands, extra fingers, garbled or misspelled on-screen text, subtitles in another language, low quality';

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;

const quote = (text: string): string => `"${text.replaceAll('"', "'")}"`;

function render(script: CreativeScript, seconds: number, visualMax: number): string {
  const lines: string[] = [
    `Vertical 9:16 social ad, exactly ${seconds} seconds, natural handheld phone look, real kitchen light, no brand logos.`,
    'Show the real product exactly as it is, clearly visible from the first two seconds.',
    'Timeline:',
  ];
  for (const beat of script.beats) {
    const parts = [`${beat.time}: ${clip(beat.visual, visualMax)}`];
    if (beat.product_action.trim() !== '') parts.push(`Product: ${clip(beat.product_action, 120)}`);
    if (beat.spoken.trim() !== '') parts.push(`Voiceover: ${quote(beat.spoken)}`);
    if (beat.on_screen.trim() !== '') parts.push(`On-screen text: ${quote(beat.on_screen)}`);
    lines.push(`- ${parts.join('. ')}.`);
  }
  const brief = script.video_brief;
  if (brief.shots.length > 0)
    lines.push(`Shots: ${brief.shots.map((s) => clip(s, 120)).join('; ')}.`);
  if (brief.voice.trim() !== '') lines.push(`Voice: ${clip(brief.voice, 120)}.`);
  lines.push(`Burned-in captions: ${brief.captions ? 'on' : 'off'}.`);
  return lines.join('\n');
}

/** Reduz só o que é descrição visual (nunca a fala nem o texto na tela, que são as frases auditadas) até caber. */
export function buildVideoPrompt(script: CreativeScript, seconds: number): BuiltPrompt {
  for (const visualMax of [300, 200, 140, 100, 70]) {
    const prompt = render(script, seconds, visualMax);
    if (prompt.length <= MAX_PROMPT_CHARS) return { prompt, negativePrompt: NEGATIVE_PROMPT };
  }
  throw new RangeError(
    `o roteiro não cabe no pedido ao provedor (mais de ${MAX_PROMPT_CHARS} caracteres, mesmo com as descrições encurtadas)`,
  );
}
