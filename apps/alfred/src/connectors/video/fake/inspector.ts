/**
 * O `FrameInspector` falso (M5; ADR-041 ponto 7): lê o manifesto que o provedor falso embute no arquivo e o devolve como "o que o vídeo
 * mostra". Só existe com `CONNECTORS_MODE=fake` (INV-013): quem monta o executor escolhe o inspetor pelo modo, e todo resultado dele
 * é rotulado como simulação (`fake-manifest`). Um arquivo sem manifesto (um MP4 de verdade, um defeito de arquivo) é `unknown`,
 * nunca um "tudo certo" inventado.
 */
import {
  unknownFindings,
  type FrameInspector,
  type InspectedVideo,
  type VisualFindings,
} from '../../../creatives/frame-inspector';
import { readManifest } from './manifest';

export class FakeFrameInspector implements FrameInspector {
  readonly id = 'fake-manifest';

  inspect(video: InspectedVideo): Promise<VisualFindings> {
    const manifest = readManifest(video.bytes);
    if (!manifest) return Promise.resolve(unknownFindings('fake-manifest'));
    return Promise.resolve({ inspector: 'fake-manifest', ...manifest });
  }
}
