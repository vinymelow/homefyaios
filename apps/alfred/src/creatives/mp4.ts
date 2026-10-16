/**
 * Sonda de MP4 em código puro (M5; ADR-041, ponto 7): lê só os cabeçalhos (`ftyp`, `moov`, `mvhd`, `tkhd`, `hdlr`, `stsd`) do arquivo que o
 * provedor entregou e diz o que ele É: duração, dimensões de exibição, codec de vídeo e de áudio. Sem ffmpeg, sem processo filho: o
 * arquivo vem de FORA (INV-004) e esta função só LÊ bytes, com tamanho conferido a cada caixa, então um arquivo truncado ou
 * malicioso vira um erro, nunca um laço, uma leitura fora do vetor ou uma alocação do tamanho que o arquivo declara.
 *
 * O que ela NÃO faz: decodificar quadros, ler o áudio, olhar o conteúdo. Ver o vídeo é o `FrameInspector` (porta, portão do dono).
 * Um MP4 fragmentado (`moof`) não declara a duração no `mvhd`; a sonda o marca como tal e devolve duração 0 (a checagem de duração
 * então falha com a razão "duração desconhecida": os provedores entregam MP4 inteiro).
 */

export type Mp4ErrorCode = 'not_mp4' | 'truncated' | 'no_moov' | 'no_video';

export class Mp4Error extends Error {
  readonly code: Mp4ErrorCode;
  constructor(code: Mp4ErrorCode, message: string) {
    super(message);
    this.name = 'Mp4Error';
    this.code = code;
  }
}

export interface Mp4Info {
  container: 'mp4';
  /** A marca principal (`isom`, `mp42`...). */
  brand: string;
  /** Do `mvhd`, em ms (0 se o arquivo é fragmentado). */
  durationMs: number;
  /** A dimensão de EXIBIÇÃO: o que o espectador vê, já com a rotação da matriz do `tkhd`. */
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  /** O tipo da primeira entrada de amostra do vídeo (`avc1`, `hvc1`, `hev1`, `vp09`, `av01`). */
  videoCodec: string;
  /** O da primeira faixa de áudio (`mp4a`...), ou `null`. */
  audioCodec: string | null;
  hasAudio: boolean;
  fragmented: boolean;
  bytes: number;
}

interface Box {
  type: string;
  /** Onde a caixa começa (o campo de tamanho). */
  start: number;
  /** Onde o conteúdo começa (depois de tamanho e tipo, e do tamanho de 64 bits, se houver). */
  body: number;
  /** Onde a caixa termina (exclusive). */
  end: number;
}

const MAX_BOXES = 10_000;
const MAX_DEPTH = 8;

const ascii = (bytes: Uint8Array, at: number, length: number): string => {
  let out = '';
  for (let i = 0; i < length; i += 1) out += String.fromCharCode(bytes[at + i] as number);
  return out;
};

class Reader {
  readonly view: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  u8(at: number): number {
    this.guard(at, 1);
    return this.view.getUint8(at);
  }
  u16(at: number): number {
    this.guard(at, 2);
    return this.view.getUint16(at);
  }
  u32(at: number): number {
    this.guard(at, 4);
    return this.view.getUint32(at);
  }
  i32(at: number): number {
    this.guard(at, 4);
    return this.view.getInt32(at);
  }
  u64(at: number): number {
    this.guard(at, 8);
    const hi = this.view.getUint32(at);
    const lo = this.view.getUint32(at + 4);
    const value = hi * 2 ** 32 + lo;
    if (!Number.isSafeInteger(value))
      throw new Mp4Error('truncated', 'valor de 64 bits fora do alcance');
    return value;
  }
  guard(at: number, length: number): void {
    if (at < 0 || at + length > this.bytes.byteLength) {
      throw new Mp4Error('truncated', 'o arquivo termina no meio de uma caixa');
    }
  }
}

/** As caixas filhas entre `from` e `to`. O tamanho de cada uma é conferido contra o que sobra. */
function children(r: Reader, from: number, to: number, counter: { n: number }): Box[] {
  const found: Box[] = [];
  let at = from;
  while (at < to) {
    counter.n += 1;
    if (counter.n > MAX_BOXES) throw new Mp4Error('truncated', 'caixas demais: arquivo suspeito');
    if (to - at < 8) throw new Mp4Error('truncated', 'sobram bytes que não formam uma caixa');
    let size = r.u32(at);
    const type = ascii(r.bytes, at + 4, 4);
    let header = 8;
    if (size === 1) {
      size = r.u64(at + 8);
      header = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < header || at + size > to) {
      throw new Mp4Error('truncated', `a caixa "${type}" declara mais bytes do que o arquivo tem`);
    }
    found.push({ type, start: at, body: at + header, end: at + size });
    at += size;
  }
  return found;
}

const first = (boxes: readonly Box[], type: string): Box | undefined =>
  boxes.find((b) => b.type === type);

interface TrackInfo {
  handler: string;
  codec: string | null;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
}

/**
 * A matriz do `tkhd` (9 inteiros de 32 bits, em ponto fixo 16.16) diz se o vídeo é exibido girado. O ângulo é o mesmo que o `ffprobe`
 * informa (graus, no sentido anti-horário); para a conta de proporção só importa se troca largura e altura (90 e 270).
 */
function rotationOf(a: number, b: number, c: number, d: number): 0 | 90 | 180 | 270 {
  const ONE = 0x10000;
  if (a === ONE && d === ONE) return 0;
  if (b === -ONE && c === ONE) return 90;
  if (a === -ONE && d === -ONE) return 180;
  if (b === ONE && c === -ONE) return 270;
  return 0;
}

function readTrack(r: Reader, trak: Box, counter: { n: number }, depth: number): TrackInfo {
  if (depth > MAX_DEPTH) throw new Mp4Error('truncated', 'caixas aninhadas demais');
  const inside = children(r, trak.body, trak.end, counter);
  const tkhd = first(inside, 'tkhd');
  const mdia = first(inside, 'mdia');
  if (!tkhd || !mdia) return { handler: '', codec: null, width: 0, height: 0, rotation: 0 };

  const version = r.u8(tkhd.body);
  // v0: matriz em +40 e dimensões em +76 e +80; v1 (tempos de 64 bits): +52, +88 e +92.
  const matrixAt = tkhd.body + (version === 1 ? 52 : 40);
  const sizeAt = tkhd.body + (version === 1 ? 88 : 76);
  const rotation = rotationOf(
    r.i32(matrixAt),
    r.i32(matrixAt + 4),
    r.i32(matrixAt + 12),
    r.i32(matrixAt + 16),
  );
  let width = r.u32(sizeAt) >>> 16;
  let height = r.u32(sizeAt + 4) >>> 16;

  const mdiaChildren = children(r, mdia.body, mdia.end, counter);
  const hdlr = first(mdiaChildren, 'hdlr');
  const handler = hdlr ? ascii(r.bytes, hdlr.body + 8, 4) : '';
  let codec: string | null = null;
  const minf = first(mdiaChildren, 'minf');
  if (minf) {
    const stbl = first(children(r, minf.body, minf.end, counter), 'stbl');
    const stsd = stbl ? first(children(r, stbl.body, stbl.end, counter), 'stsd') : undefined;
    if (stsd && r.u32(stsd.body + 4) > 0) {
      // A primeira entrada de amostra: tamanho (4), tipo (4)...
      const entry = stsd.body + 8;
      codec = ascii(r.bytes, entry + 4, 4);
      // Sem dimensão no `tkhd`, vale a da entrada de vídeo (largura e altura em +32 e +34 do início da entrada).
      if ((width === 0 || height === 0) && handler === 'vide') {
        width = r.u16(entry + 32);
        height = r.u16(entry + 34);
      }
    }
  }
  return { handler, codec, width, height, rotation };
}

/**
 * Lê um MP4 inteiro em memória. Lança `Mp4Error` se não for MP4, se estiver truncado, se faltar o `moov` (download incompleto) ou
 * se não houver faixa de vídeo.
 */
export function probeMp4(bytes: Uint8Array): Mp4Info {
  if (bytes.byteLength < 16)
    throw new Mp4Error('not_mp4', 'arquivo pequeno demais para ser um MP4');
  const r = new Reader(bytes);
  if (ascii(bytes, 4, 4) !== 'ftyp')
    throw new Mp4Error('not_mp4', 'o arquivo não começa por "ftyp": não é um MP4');

  const counter = { n: 0 };
  const top = children(r, 0, bytes.byteLength, counter);
  const ftyp = first(top, 'ftyp') as Box; // conferido acima
  const brand = ascii(bytes, ftyp.body, 4);
  const moov = first(top, 'moov');
  if (!moov)
    throw new Mp4Error(
      'no_moov',
      'o arquivo não tem o índice (moov): o download pode estar incompleto',
    );
  const fragmented = top.some((b) => b.type === 'moof');

  const moovChildren = children(r, moov.body, moov.end, counter);
  const mvhd = first(moovChildren, 'mvhd');
  if (!mvhd) throw new Mp4Error('no_moov', 'o moov não tem o cabeçalho do filme (mvhd)');
  const v1 = r.u8(mvhd.body) === 1;
  const timescale = r.u32(mvhd.body + (v1 ? 20 : 12));
  const duration = v1 ? r.u64(mvhd.body + 24) : r.u32(mvhd.body + 16);
  const durationMs = timescale > 0 ? Math.round((duration / timescale) * 1000) : 0;

  const tracks = moovChildren
    .filter((b) => b.type === 'trak')
    .map((trak) => readTrack(r, trak, counter, 1));
  const video = tracks.find((t) => t.handler === 'vide');
  if (!video) throw new Mp4Error('no_video', 'o arquivo não tem faixa de vídeo');
  const audio = tracks.find((t) => t.handler === 'soun');

  const turned = video.rotation === 90 || video.rotation === 270;
  return {
    container: 'mp4',
    brand,
    durationMs,
    width: turned ? video.height : video.width,
    height: turned ? video.width : video.height,
    rotation: video.rotation,
    videoCodec: video.codec ?? '',
    audioCodec: audio?.codec ?? null,
    hasAudio: audio !== undefined,
    fragmented,
    bytes: bytes.byteLength,
  };
}

// --- Para quem monta ou confere arquivos (a falsa do provedor e os testes) -----------------------------------------------

export interface LocatedBox {
  /** O caminho da caixa (`moov/trak[1]/mdia/hdlr`): a faixa leva o índice entre as irmãs. */
  path: string;
  type: string;
  start: number;
  body: number;
  end: number;
}

const CONTAINERS: ReadonlySet<string> = new Set([
  'moov',
  'trak',
  'mdia',
  'minf',
  'stbl',
  'edts',
  'dinf',
]);

/** Todas as caixas do arquivo, em profundidade, até as de dentro de `stbl`. Só LÊ; quem a usa para reescrever é a falsa. */
export function locateBoxes(bytes: Uint8Array): LocatedBox[] {
  const r = new Reader(bytes);
  const counter = { n: 0 };
  const out: LocatedBox[] = [];
  const walk = (from: number, to: number, prefix: string, depth: number): void => {
    if (depth > MAX_DEPTH) throw new Mp4Error('truncated', 'caixas aninhadas demais');
    const seen = new Map<string, number>();
    for (const box of children(r, from, to, counter)) {
      const index = seen.get(box.type) ?? 0;
      seen.set(box.type, index + 1);
      const name = box.type === 'trak' ? `trak[${index}]` : box.type;
      const path = prefix === '' ? name : `${prefix}/${name}`;
      out.push({ path, type: box.type, start: box.start, body: box.body, end: box.end });
      if (CONTAINERS.has(box.type)) walk(box.body, box.end, path, depth + 1);
    }
  };
  walk(0, bytes.byteLength, '', 0);
  return out;
}
