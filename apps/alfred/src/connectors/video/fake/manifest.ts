/**
 * O "manifesto" da falsa do provedor: o que o vídeo falso diz que MOSTRA (o produto certo? o texto legível? alguma marca visível?).
 * Ninguém decodifica quadros aqui, então a falsa embute a resposta no próprio arquivo, numa caixa `free` no fim (qualquer leitor de MP4 a
 * ignora). Assim o manifesto viaja com a mídia pelos adaptadores de verdade e pelo armazenamento, sem mudar nenhum deles, e o
 * `FrameInspector` falso (só com `CONNECTORS_MODE=fake`, INV-013) lê do arquivo que lhe pedem para inspecionar. O inspetor de
 * verdade não existe ainda: sem o modelo de visão, as checagens visuais são `unknown` e todo vídeo vai para o dono (G-109).
 */
import { locateBoxes, Mp4Error } from '../../../creatives/mp4';

export const MANIFEST_MAGIC = 'HOMEFY-FAKE-MANIFEST:';

export interface FakeManifest {
  /** O produto que aparece é o do anúncio? */
  product: 'match' | 'mismatch';
  /** O texto na tela está legível? */
  text: 'legible' | 'garbled';
  /** Aparece alguma marca ou logotipo de terceiros? */
  brands: 'none' | 'visible';
}

export const CLEAN_MANIFEST: FakeManifest = { product: 'match', text: 'legible', brands: 'none' };

const FREE = [0x66, 0x72, 0x65, 0x65] as const;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });

/** O mesmo arquivo com o manifesto numa caixa `free` no fim. */
export function embedManifest(mp4: Uint8Array, manifest: FakeManifest): Uint8Array {
  const payload = encoder.encode(`${MANIFEST_MAGIC}${JSON.stringify(manifest)}`);
  const out = new Uint8Array(mp4.byteLength + 8 + payload.byteLength);
  out.set(mp4, 0);
  new DataView(out.buffer).setUint32(mp4.byteLength, 8 + payload.byteLength);
  out.set(FREE, mp4.byteLength + 4);
  out.set(payload, mp4.byteLength + 8);
  return out;
}

const isManifest = (value: unknown): value is FakeManifest => {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.product === 'match' || v.product === 'mismatch') &&
    (v.text === 'legible' || v.text === 'garbled') &&
    (v.brands === 'none' || v.brands === 'visible')
  );
};

/** O manifesto embutido, ou `null` se o arquivo não é um MP4 que a falsa fez (ou se ele está estragado). */
export function readManifest(mp4: Uint8Array): FakeManifest | null {
  let boxes;
  try {
    boxes = locateBoxes(mp4);
  } catch (error) {
    if (error instanceof Mp4Error) return null;
    throw error;
  }
  const magic = encoder.encode(MANIFEST_MAGIC);
  for (const box of boxes) {
    if (box.path !== 'free' || box.end - box.body <= magic.length) continue;
    if (!magic.every((byte, i) => mp4[box.body + i] === byte)) continue;
    try {
      const parsed: unknown = JSON.parse(
        decoder.decode(mp4.subarray(box.body + magic.length, box.end)),
      );
      return isManifest(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}
