/**
 * A sonda de MP4 (M5; ADR-041, ponto 7; INV-004): lê os cabeçalhos do arquivo que o provedor entregou. A verdade de cada arquivo
 * de `fixtures/video/media` é o `ffprobe` (as expectativas abaixo foram conferidas com ele); os arquivos maliciosos e truncados
 * viram erro, nunca laço nem leitura fora do vetor.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { locateBoxes, Mp4Error, probeMp4 } from '../../src/creatives/mp4';

const media = (name: string): Uint8Array =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/video/media/${name}`, import.meta.url))),
  );

describe('arquivos de verdade (a verdade é o ffprobe)', () => {
  const cases = [
    ['ok-9x16-8s.mp4', { width: 540, height: 960, durationMs: 8000, audio: true, rotation: 0 }],
    ['landscape-8s.mp4', { width: 960, height: 540, durationMs: 8000, audio: true, rotation: 0 }],
    [
      'silent-9x16-8s.mp4',
      { width: 540, height: 960, durationMs: 8000, audio: false, rotation: 0 },
    ],
    [
      'moov-last-9x16-8s.mp4',
      { width: 540, height: 960, durationMs: 8000, audio: true, rotation: 0 },
    ],
    ['short-9x16-1s.mp4', { width: 540, height: 960, durationMs: 1000, audio: true, rotation: 0 }],
    // Guardado em 960×540 e exibido girado: o que vale é a exibição (540×960).
    [
      'rotated-9x16-8s.mp4',
      { width: 540, height: 960, durationMs: 8000, audio: true, rotation: 90 },
    ],
  ] as const;

  it.each(cases)('%s', (name, expected) => {
    const info = probeMp4(media(name));
    expect(info).toMatchObject({
      container: 'mp4',
      width: expected.width,
      height: expected.height,
      durationMs: expected.durationMs,
      hasAudio: expected.audio,
      rotation: expected.rotation,
      videoCodec: 'avc1',
      fragmented: false,
    });
    expect(info.audioCodec).toBe(expected.audio ? 'mp4a' : null);
    expect(info.brand).toMatch(/^(isom|mp42|iso2|mp41)$/);
    expect(info.bytes).toBe(media(name).byteLength);
  });

  it('o MP4 fragmentado é marcado como tal e não declara a duração no mvhd', () => {
    const info = probeMp4(media('fragmented-9x16-8s.mp4'));
    expect(info.fragmented).toBe(true);
    expect(info.durationMs).toBe(0);
    expect(info).toMatchObject({ width: 540, height: 960, videoCodec: 'avc1', hasAudio: true });
  });

  it('um WebM não é MP4', () => {
    expect(() => probeMp4(media('notmp4.webm'))).toThrowError(
      expect.objectContaining({ name: 'Mp4Error', code: 'not_mp4' }),
    );
  });

  it('locateBoxes acha as caixas que a falsa reescreve, com a faixa indexada', () => {
    const paths = locateBoxes(media('ok-9x16-8s.mp4')).map((b) => b.path);
    for (const wanted of [
      'ftyp',
      'moov',
      'moov/mvhd',
      'moov/trak[0]/tkhd',
      'moov/trak[0]/mdia/hdlr',
      'moov/trak[0]/mdia/minf/stbl/stsd',
      'moov/trak[1]/tkhd',
      'mdat',
    ]) {
      expect(paths, wanted).toContain(wanted);
    }
  });
});

// --- Arquivos montados à mão: versões do cabeçalho, matriz, 64 bits e malícia --------------------------------------------

const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const i32 = (n: number): number[] => u32(n >>> 0);
const u64 = (n: number): number[] => [...u32(Math.floor(n / 2 ** 32)), ...u32(n >>> 0)];
const text = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const box = (type: string, ...parts: number[][]): number[] => {
  const body = parts.flat();
  return [...u32(8 + body.length), ...text(type), ...body];
};
const ONE = 0x10000;
const IDENTITY = [ONE, 0, 0, 0, ONE, 0, 0, 0, 0x40000000].map(i32).flat();
const ROTATE_90 = [0, -ONE, 0, ONE, 0, 0, 0, 0, 0x40000000].map(i32).flat();
const ROTATE_270 = [0, ONE, 0, -ONE, 0, 0, 0, 0, 0x40000000].map(i32).flat();
const ROTATE_180 = [-ONE, 0, 0, 0, -ONE, 0, 0, 0, 0x40000000].map(i32).flat();

interface Mini {
  v1?: boolean;
  timescale?: number;
  duration?: number;
  width?: number;
  height?: number;
  matrix?: number[];
  handler?: string;
  codec?: string;
  audio?: boolean;
  tkhdSize?: boolean;
}

function mini(o: Mini = {}): Uint8Array {
  const v1 = o.v1 ?? false;
  const width = o.width ?? 720;
  const height = o.height ?? 1280;
  const mvhd = v1
    ? box(
        'mvhd',
        [1, 0, 0, 0],
        u64(0),
        u64(0),
        u32(o.timescale ?? 1000),
        u64(o.duration ?? 15_000),
        new Array(80).fill(0),
      )
    : box(
        'mvhd',
        [0, 0, 0, 0],
        u32(0),
        u32(0),
        u32(o.timescale ?? 1000),
        u32(o.duration ?? 15_000),
        new Array(80).fill(0),
      );
  const tkhd = (w: number, h: number): number[] =>
    v1
      ? box(
          'tkhd',
          [1, 0, 0, 3],
          u64(0),
          u64(0),
          u32(1),
          u32(0),
          u64(0),
          new Array(8).fill(0),
          [0, 0, 0, 0, 0, 0, 0, 0],
          o.matrix ?? IDENTITY,
          u32(w << 16),
          u32(h << 16),
        )
      : box(
          'tkhd',
          [0, 0, 0, 3],
          u32(0),
          u32(0),
          u32(1),
          u32(0),
          u32(0),
          new Array(8).fill(0),
          [0, 0, 0, 0, 0, 0, 0, 0],
          o.matrix ?? IDENTITY,
          u32(w << 16),
          u32(h << 16),
        );
  const stsd = (codec: string, w: number, h: number): number[] =>
    box(
      'stsd',
      [0, 0, 0, 0],
      u32(1),
      box(codec, new Array(6).fill(0), [0, 1], [0, 0, 0, 0], new Array(12).fill(0), [
        (w >> 8) & 255,
        w & 255,
        (h >> 8) & 255,
        h & 255,
      ]),
    );
  const trak = (
    handler: string,
    codec: string,
    w: number,
    h: number,
    sizeInTkhd: boolean,
  ): number[] =>
    box(
      'trak',
      tkhd(sizeInTkhd ? w : 0, sizeInTkhd ? h : 0),
      box(
        'mdia',
        box('hdlr', [0, 0, 0, 0], [0, 0, 0, 0], text(handler), new Array(12).fill(0), [0]),
        box('minf', box('stbl', stsd(codec, w, h))),
      ),
    );
  const tracks = [trak(o.handler ?? 'vide', o.codec ?? 'avc1', width, height, o.tkhdSize ?? true)];
  if (o.audio ?? true) tracks.push(trak('soun', 'mp4a', 0, 0, true));
  return new Uint8Array([
    ...box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41')),
    ...box('moov', mvhd, ...tracks),
    ...box('mdat', new Array(32).fill(7)),
  ]);
}

describe('arquivos montados à mão', () => {
  it('lê a versão 0 e a versão 1 (tempos de 64 bits) do cabeçalho e converte a duração pela escala de tempo', () => {
    expect(probeMp4(mini({ timescale: 1000, duration: 15_000 }))).toMatchObject({
      durationMs: 15_000,
      width: 720,
      height: 1280,
    });
    expect(probeMp4(mini({ v1: true, timescale: 90_000, duration: 1_350_000 }))).toMatchObject({
      durationMs: 15_000,
      width: 720,
      height: 1280,
    });
    expect(probeMp4(mini({ timescale: 600, duration: 9_000 })).durationMs).toBe(15_000);
  });

  it('a rotação da matriz troca largura e altura; 180° e a identidade não trocam', () => {
    expect(probeMp4(mini({ width: 1280, height: 720, matrix: ROTATE_90 }))).toMatchObject({
      width: 720,
      height: 1280,
      rotation: 90,
    });
    expect(probeMp4(mini({ width: 1280, height: 720, matrix: ROTATE_270 }))).toMatchObject({
      width: 720,
      height: 1280,
      rotation: 270,
    });
    expect(probeMp4(mini({ width: 720, height: 1280, matrix: ROTATE_180 }))).toMatchObject({
      width: 720,
      height: 1280,
      rotation: 180,
    });
    expect(probeMp4(mini({ width: 720, height: 1280 }))).toMatchObject({ rotation: 0 });
  });

  it('sem a dimensão no tkhd, vale a da entrada de amostra; o codec e o áudio vêm das faixas', () => {
    expect(probeMp4(mini({ tkhdSize: false, width: 540, height: 960 }))).toMatchObject({
      width: 540,
      height: 960,
    });
    expect(probeMp4(mini({ codec: 'hvc1', audio: false }))).toMatchObject({
      videoCodec: 'hvc1',
      hasAudio: false,
      audioCodec: null,
    });
    expect(probeMp4(mini({ audio: true }))).toMatchObject({ audioCodec: 'mp4a', hasAudio: true });
  });

  it('sem faixa de vídeo é erro; sem moov (download incompleto) é erro', () => {
    expect(() => probeMp4(mini({ handler: 'soun' }))).toThrowError(
      expect.objectContaining({ code: 'no_video' }),
    );
    const noMoov = new Uint8Array([
      ...box('ftyp', text('isom'), u32(0)),
      ...box('mdat', new Array(64).fill(1)),
    ]);
    expect(() => probeMp4(noMoov)).toThrowError(expect.objectContaining({ code: 'no_moov' }));
  });

  it('aceita uma caixa com tamanho de 64 bits e uma que vai até o fim do arquivo (tamanho 0)', () => {
    const big = [...u32(1), ...text('free'), ...u64(16 + 4), 1, 2, 3, 4];
    const withBig = new Uint8Array([
      ...box('ftyp', text('isom'), u32(0)),
      ...big,
      ...box('moov', ...[mini().slice(mini().length - 0, mini().length)].map(() => [] as number[])),
    ]);
    // um moov vazio não tem mvhd: o erro é do moov, não da caixa de 64 bits (que foi lida inteira)
    expect(() => probeMp4(withBig)).toThrowError(expect.objectContaining({ code: 'no_moov' }));
    const file = mini();
    const toEnd = new Uint8Array([
      ...file.slice(0, file.length - 40),
      ...u32(0),
      ...text('mdat'),
      ...new Array(32).fill(9),
    ]);
    // o `mdat` com tamanho 0 vai até o fim: o arquivo continua lendo normalmente
    expect(probeMp4(toEnd).width).toBe(720);
  });

  it('arquivo truncado, caixa que declara mais do que existe, tamanho menor que o cabeçalho e lixo viram erro, nunca laço', () => {
    const ok = media('ok-9x16-8s.mp4');
    for (const cut of [10, 100, 2000, ok.length - 1]) {
      expect(() => probeMp4(ok.slice(0, cut)), `cortado em ${cut}`).toThrow(Mp4Error);
    }
    const lying = mini().slice();
    lying.set(u32(0x7fffffff), 0); // o ftyp declara 2 GB
    expect(() => probeMp4(lying)).toThrowError(expect.objectContaining({ code: 'truncated' }));
    const tiny = new Uint8Array([...u32(4), ...text('ftyp'), ...new Array(20).fill(0)]);
    expect(() => probeMp4(tiny)).toThrowError(expect.objectContaining({ code: 'truncated' }));
    for (const garbage of [
      new Uint8Array(0),
      new Uint8Array(15),
      new Uint8Array(64).fill(0xff),
      new TextEncoder().encode('<html>não sou um vídeo</html>'),
    ]) {
      expect(() => probeMp4(garbage)).toThrow(Mp4Error);
    }
  });

  it('um arquivo com caixas demais (um laço de caixas de 8 bytes) é recusado, sem estourar a pilha nem o tempo', () => {
    const many = new Uint8Array([
      ...box('ftyp', text('isom'), u32(0)),
      ...new Array(12_000).fill(0).flatMap(() => box('free')),
    ]);
    expect(() => probeMp4(many)).toThrowError(expect.objectContaining({ code: 'truncated' }));
  });
});
