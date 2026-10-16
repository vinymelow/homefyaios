/**
 * As variações do arquivo-modelo que a falsa do provedor entrega para exercitar as checagens: a duração pedida, o vídeo deitado, o vídeo
 * sem áudio. Cada uma reescreve só os CABEÇALHOS (mvhd, tkhd, mdhd, entrada de amostra, o tipo da faixa de áudio): a sonda (`mp4.ts`) lê
 * exatamente o que foi reescrito. Os arquivos continuam sendo MP4 estruturalmente válidos; só a duração dentro das tabelas de amostras
 * não acompanha (a falsa não precisa de um vídeo que toque, e sim de um que a sonda e as checagens leiam).
 */
import { locateBoxes } from '../../../creatives/mp4';
import type { DefectKind } from './defects';
import { CLEAN_MANIFEST, embedManifest, type FakeManifest } from './manifest';
import { TEMPLATE_MP4 } from './template';

const u32At = (view: DataView, at: number): number => view.getUint32(at);

function copy(bytes: Uint8Array): { out: Uint8Array; view: DataView } {
  const out = new Uint8Array(bytes);
  return { out, view: new DataView(out.buffer, out.byteOffset, out.byteLength) };
}

/** O mesmo vídeo com a duração do filme (e das faixas) reescrita para `seconds`. */
export function withDuration(template: Uint8Array, seconds: number): Uint8Array {
  const { out, view } = copy(template);
  const boxes = locateBoxes(out);
  const mvhd = boxes.find((b) => b.path === 'moov/mvhd');
  if (!mvhd) throw new Error('o modelo não tem mvhd');
  const movieScale = u32At(view, mvhd.body + 12);
  view.setUint32(mvhd.body + 16, seconds * movieScale);
  for (const box of boxes) {
    if (/^moov\/trak\[\d+\]\/tkhd$/.test(box.path))
      view.setUint32(box.body + 20, seconds * movieScale);
    if (/^moov\/trak\[\d+\]\/mdia\/mdhd$/.test(box.path)) {
      const mediaScale = u32At(view, box.body + 12);
      view.setUint32(box.body + 16, seconds * mediaScale);
    }
  }
  return out;
}

function trackOf(bytes: Uint8Array, handler: 'vide' | 'soun'): number {
  const boxes = locateBoxes(bytes);
  for (const box of boxes) {
    const m = /^moov\/trak\[(\d+)\]\/mdia\/hdlr$/.exec(box.path);
    if (!m) continue;
    const at = box.body + 8;
    const found = String.fromCharCode(...bytes.slice(at, at + 4));
    if (found === handler) return Number(m[1]);
  }
  return -1;
}

/** O vídeo deitado: troca largura e altura no `tkhd` e na entrada de amostra da faixa de vídeo (540×960 vira 960×540). */
export function asLandscape(template: Uint8Array): Uint8Array {
  const { out, view } = copy(template);
  const index = trackOf(out, 'vide');
  const boxes = locateBoxes(out);
  const tkhd = boxes.find((b) => b.path === `moov/trak[${index}]/tkhd`);
  const stsd = boxes.find((b) => b.path === `moov/trak[${index}]/mdia/minf/stbl/stsd`);
  if (!tkhd || !stsd) throw new Error('o modelo não tem a faixa de vídeo esperada');
  const w = u32At(view, tkhd.body + 76);
  const h = u32At(view, tkhd.body + 80);
  view.setUint32(tkhd.body + 76, h);
  view.setUint32(tkhd.body + 80, w);
  const entry = stsd.body + 8;
  const ew = view.getUint16(entry + 32);
  const eh = view.getUint16(entry + 34);
  view.setUint16(entry + 32, eh);
  view.setUint16(entry + 34, ew);
  return out;
}

/** O vídeo sem áudio: a faixa de áudio vira uma caixa `free` (qualquer leitor a ignora). */
export function withoutAudio(template: Uint8Array): Uint8Array {
  const { out } = copy(template);
  const index = trackOf(out, 'soun');
  if (index < 0) return out;
  const trak = locateBoxes(out).find((b) => b.path === `moov/trak[${index}]`);
  if (!trak) return out;
  [...'free'].forEach((c, i) => {
    out[trak.start + 4 + i] = c.charCodeAt(0);
  });
  return out;
}

/** Bytes que NÃO são um MP4 (a falsa entrega isto no defeito `not_mp4`): o início de um arquivo WebM. */
export function notAnMp4(): Uint8Array {
  return new Uint8Array([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01, 0x42, 0xf2, 0x81,
    0x04, 0x42, 0xf3, 0x81, 0x08,
  ]);
}

/** O que o vídeo falso "mostra", para cada defeito (o resto vem limpo). */
export function manifestFor(defect: DefectKind | null): FakeManifest {
  switch (defect) {
    case 'wrong_product':
      return { ...CLEAN_MANIFEST, product: 'mismatch' };
    case 'garbled_text':
      return { ...CLEAN_MANIFEST, text: 'garbled' };
    case 'brand_visible':
      return { ...CLEAN_MANIFEST, brands: 'visible' };
    default:
      return CLEAN_MANIFEST;
  }
}

/** O arquivo que a falsa entrega para um pedido de `seconds` segundos, com o defeito (ou sem), já com o manifesto. */
export function mediaFor(seconds: number, defect: DefectKind | null): Uint8Array {
  const base = TEMPLATE_MP4();
  switch (defect) {
    case 'not_mp4':
      return notAnMp4();
    case 'landscape':
      return embedManifest(asLandscape(withDuration(base, seconds)), manifestFor(defect));
    case 'too_short':
      return embedManifest(withDuration(base, 1), manifestFor(defect));
    case 'no_audio':
      return embedManifest(withoutAudio(withDuration(base, seconds)), manifestFor(defect));
    default:
      return embedManifest(withDuration(base, seconds), manifestFor(defect));
  }
}
