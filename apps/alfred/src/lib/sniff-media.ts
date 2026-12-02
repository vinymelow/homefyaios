/**
 * Que arquivo é este? (ADR-067; INV-004.) O tipo vem da ASSINATURA dos primeiros bytes, nunca do nome nem do tipo que o navegador declarou:
 * um arquivo que se diz PNG e é outra coisa não entra. A lista é fechada (PNG, JPEG, WebP, GIF, MP4, MOV, WebM). SVG, HEIC, AVI e MKV
 * ficam de fora de propósito. Função pura, sem I/O.
 */
import { ATTACHMENT_MIME_KIND, type AttachmentKind, type AttachmentMime } from '@homefy/contracts';

export interface SniffedMedia {
  mime: AttachmentMime;
  kind: AttachmentKind;
}

const ascii = (buf: Buffer, start: number, end: number): string =>
  buf.subarray(start, end).toString('latin1');

const startsWith = (buf: Buffer, bytes: readonly number[]): boolean =>
  buf.length >= bytes.length && bytes.every((b, i) => buf[i] === b);

/** As marcas (`brands`) do contêiner ISO que são vídeo QuickTime; as demais aceitas são MP4. */
const QUICKTIME_BRANDS = new Set(['qt  ']);
/** MP4 e família (inclui o `M4V` do iPhone). `heic`, `heix`, `avif`, `mif1` e afins são imagem e ficam de fora. */
const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'M4VH',
  'M4VP',
  'dash',
  'mmp4',
]);

/** O `DocType` do contêiner EBML: `webm` aceita; `matroska` (MKV) não. */
function ebmlDocType(buf: Buffer): string | null {
  const text = ascii(buf, 0, Math.min(buf.length, 64));
  const at = text.indexOf('\x42\x82');
  if (at < 0 || at + 2 >= text.length) return null;
  const size = (buf[at + 2] ?? 0) & 0x7f;
  return text.slice(at + 3, at + 3 + size);
}

export function sniffMedia(buf: Buffer): SniffedMedia | null {
  const make = (mime: AttachmentMime): SniffedMedia => ({ mime, kind: ATTACHMENT_MIME_KIND[mime] });
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return make('image/png');
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return make('image/jpeg');
  const head6 = ascii(buf, 0, 6);
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return make('image/gif');
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return make('image/webp');
  if (buf.length >= 12 && ascii(buf, 4, 8) === 'ftyp') {
    const brand = ascii(buf, 8, 12);
    if (QUICKTIME_BRANDS.has(brand)) return make('video/quicktime');
    if (MP4_BRANDS.has(brand)) return make('video/mp4');
    return null;
  }
  if (startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3])) {
    return ebmlDocType(buf) === 'webm' ? make('video/webm') : null;
  }
  return null;
}
