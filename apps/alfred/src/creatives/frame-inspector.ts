/**
 * O que o vídeo MOSTRA (M5; ADR-041 ponto 7; RECONCILIATION G-111, G-130). Olhar quadros pede um extrator (ffmpeg) e um modelo de
 * visão (chave da Anthropic): os dois são portões do dono, e nenhum existe neste marco. Por isso o que o vídeo mostra fica atrás de
 * uma PORTA, com duas respostas honestas:
 *
 *   - `fake-manifest`: só com `CONNECTORS_MODE=fake` (INV-013). O provedor falso embute no arquivo o que o vídeo "mostra"
 *     (`connectors/video/fake/manifest.ts`) e este inspetor o lê. Toda tela e relatório declara que é simulação;
 *   - `none`: o que existe de verdade hoje. Nada olhou os quadros, então tudo é `unknown`: a checagem visual não passa sozinha, o
 *     vídeo não é aprovado sem amostra e vai SEMPRE ao dono (`visual_unverified`).
 *
 * Quem inspeciona é o X5 (`alfred-executor`), porque é ele quem tem os bytes na mão ao baixar o vídeo; o resultado vai na coluna
 * `creatives.visual`. Quem JULGA (pass, fail ou unknown) é o motor de criativos, em `checks.ts`, que nunca vê um byte do vídeo.
 */
import { z } from 'zod';
import type { Mp4Info } from './mp4';

/** Quem olhou. `none` é o inspetor que não existe: nada foi visto. */
export const INSPECTOR_IDS = ['fake-manifest', 'none'] as const;
export const InspectorId = z.enum(INSPECTOR_IDS);
export type InspectorId = z.infer<typeof InspectorId>;

/** O que cada inspeção responde. `unknown`: ninguém conseguiu olhar. */
export const VisualFindings = z.strictObject({
  inspector: InspectorId,
  /** O produto que aparece é o do anúncio? */
  product: z.enum(['match', 'mismatch', 'unknown']),
  /** O texto na tela está legível? */
  text: z.enum(['legible', 'garbled', 'unknown']),
  /** Aparece marca ou logotipo de terceiros? */
  brands: z.enum(['none', 'visible', 'unknown']),
});
export type VisualFindings = z.infer<typeof VisualFindings>;

/** Nada foi visto: o que o inspetor `none` devolve, e o que vale quando o inspetor de verdade falha. */
export const unknownFindings = (inspector: InspectorId): VisualFindings => ({
  inspector,
  product: 'unknown',
  text: 'unknown',
  brands: 'unknown',
});

export interface InspectedVideo {
  /** O arquivo inteiro, como o provedor o entregou (DADO não confiável: INV-004). */
  bytes: Uint8Array;
  /** O que a sonda de MP4 já leu dele. */
  probe: Mp4Info;
}

export interface FrameInspector {
  readonly id: InspectorId;
  /** Nunca lança por causa do conteúdo do arquivo: um arquivo estranho é `unknown`, não uma falha do executor. */
  inspect(video: InspectedVideo): Promise<VisualFindings>;
}

/** O inspetor que existe fora do modo falso: ninguém olha os quadros, então tudo é desconhecido e o vídeo vai ao dono. */
export class UnavailableFrameInspector implements FrameInspector {
  readonly id = 'none';

  inspect(): Promise<VisualFindings> {
    return Promise.resolve(unknownFindings('none'));
  }
}

/** Lê o que o banco guardou em `creatives.visual`; `null` quando ninguém inspecionou ou a forma não é a conhecida. */
export function parseVisual(value: unknown): VisualFindings | null {
  const parsed = VisualFindings.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** De onde vem o resultado visual, para a tela dizer a verdade (`CreativeDetail.visualSource`). */
export function visualSourceOf(visual: VisualFindings | null): 'simulated' | 'unavailable' | null {
  if (!visual) return null;
  return visual.inspector === 'fake-manifest' ? 'simulated' : 'unavailable';
}
