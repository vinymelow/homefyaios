/**
 * Os arquivos que a falsa do provedor entrega (M5; ADR-041, ponto 11): o modelo embutido é byte a byte o arquivo-fixture (a verdade
 * é o `ffprobe`), cada variação reescreve só os cabeçalhos que a sonda lê, e o "manifesto" viaja numa caixa `free` no fim do arquivo,
 * que nenhum leitor de MP4 enxerga. Tudo aqui é determinístico e não depende do ffmpeg.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFECT_KINDS } from '../../src/connectors/video/fake/defects';
import {
  CLEAN_MANIFEST,
  embedManifest,
  MANIFEST_MAGIC,
  readManifest,
} from '../../src/connectors/video/fake/manifest';
import {
  asLandscape,
  manifestFor,
  mediaFor,
  notAnMp4,
  withDuration,
  withoutAudio,
} from '../../src/connectors/video/fake/mp4-variants';
import { TEMPLATE_MP4 } from '../../src/connectors/video/fake/template';
import { locateBoxes, Mp4Error, probeMp4 } from '../../src/creatives/mp4';

const media = (name: string): Uint8Array =>
  new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../fixtures/video/media/${name}`, import.meta.url))),
  );

describe('o modelo embutido', () => {
  it('é, byte a byte, o arquivo `ok-9x16-8s.mp4` (o embutido não deriva do fixture)', () => {
    expect(Buffer.from(TEMPLATE_MP4()).equals(Buffer.from(media('ok-9x16-8s.mp4')))).toBe(true);
  });

  it('cada chamada devolve uma cópia: reescrever uma não estraga a próxima', () => {
    const first = TEMPLATE_MP4();
    first[0] = 0xff;
    expect(TEMPLATE_MP4()[0]).not.toBe(0xff);
  });

  it('é um MP4 vertical de 8 s com vídeo avc1 e áudio mp4a', () => {
    expect(probeMp4(TEMPLATE_MP4())).toMatchObject({
      width: 540,
      height: 960,
      durationMs: 8_000,
      videoCodec: 'avc1',
      audioCodec: 'mp4a',
      hasAudio: true,
      fragmented: false,
    });
  });
});

describe('as variações reescrevem só os cabeçalhos que a sonda lê', () => {
  it('a duração pedida (inteira) vale para o filme e para as faixas', () => {
    for (const seconds of [5, 10, 15, 25]) {
      expect(probeMp4(withDuration(TEMPLATE_MP4(), seconds))).toMatchObject({
        durationMs: seconds * 1000,
        width: 540,
        height: 960,
      });
    }
  });

  it('o vídeo deitado troca largura e altura (960×540)', () => {
    expect(probeMp4(asLandscape(withDuration(TEMPLATE_MP4(), 10)))).toMatchObject({
      width: 960,
      height: 540,
      durationMs: 10_000,
    });
  });

  it('o vídeo sem áudio perde a faixa de áudio e continua um MP4 válido', () => {
    expect(probeMp4(withoutAudio(TEMPLATE_MP4()))).toMatchObject({
      hasAudio: false,
      audioCodec: null,
      width: 540,
      height: 960,
    });
  });

  it('um arquivo sem faixa de áudio continua igual ao tirar o áudio de novo', () => {
    const silent = withoutAudio(TEMPLATE_MP4());
    expect(Buffer.from(withoutAudio(silent)).equals(Buffer.from(silent))).toBe(true);
  });

  it('`notAnMp4` não é MP4', () => {
    expect(() => probeMp4(notAnMp4())).toThrow(Mp4Error);
    expect(() => probeMp4(notAnMp4())).toThrowError(expect.objectContaining({ code: 'not_mp4' }));
  });

  it('as variações não alteram o modelo original', () => {
    const base = TEMPLATE_MP4();
    const copy = Uint8Array.from(base);
    withDuration(base, 20);
    asLandscape(base);
    withoutAudio(base);
    expect(Buffer.from(base).equals(Buffer.from(copy))).toBe(true);
  });
});

describe('o manifesto do que o vídeo "mostra"', () => {
  it('vai numa caixa `free` no fim do arquivo, que a sonda e os leitores ignoram', () => {
    const marked = embedManifest(TEMPLATE_MP4(), { ...CLEAN_MANIFEST, product: 'mismatch' });
    expect(probeMp4(marked)).toMatchObject({
      width: 540,
      height: 960,
      durationMs: 8_000,
      hasAudio: true,
    });
    const boxes = locateBoxes(marked);
    expect(boxes.at(-1)?.path).toBe('free');
    expect(Buffer.from(marked.subarray(boxes.at(-1)!.body)).toString('utf8')).toMatch(
      new RegExp(`^${MANIFEST_MAGIC}`),
    );
    expect(readManifest(marked)).toEqual({ product: 'mismatch', text: 'legible', brands: 'none' });
  });

  it('arquivo sem manifesto, que não é MP4 ou que está truncado: `null` (o inspetor vira `unknown`)', () => {
    expect(readManifest(media('ok-9x16-8s.mp4'))).toBeNull();
    expect(readManifest(media('notmp4.webm'))).toBeNull();
    expect(readManifest(TEMPLATE_MP4().subarray(0, 1_000))).toBeNull();
    expect(readManifest(new Uint8Array())).toBeNull();
  });

  it('manifesto com valores fora do contrato ou JSON quebrado é `null`', () => {
    const forge = (json: string): Uint8Array => {
      const base = TEMPLATE_MP4();
      const payload = new TextEncoder().encode(`${MANIFEST_MAGIC}${json}`);
      const out = new Uint8Array(base.length + 8 + payload.length);
      out.set(base);
      new DataView(out.buffer).setUint32(base.length, 8 + payload.length);
      out.set([0x66, 0x72, 0x65, 0x65], base.length + 4);
      out.set(payload, base.length + 8);
      return out;
    };
    expect(readManifest(forge('{"product":"match","text":"legible","brands":"none"}'))).toEqual(
      CLEAN_MANIFEST,
    );
    expect(readManifest(forge('{"product":"banana","text":"legible","brands":"none"}'))).toBeNull();
    expect(readManifest(forge('{"product":"match"}'))).toBeNull();
    expect(readManifest(forge('{nope'))).toBeNull();
  });
});

describe('mediaFor: o arquivo de cada defeito', () => {
  it('sem defeito: o vídeo pedido, limpo', () => {
    const bytes = mediaFor(12, null);
    expect(probeMp4(bytes)).toMatchObject({
      width: 540,
      height: 960,
      durationMs: 12_000,
      hasAudio: true,
    });
    expect(readManifest(bytes)).toEqual(CLEAN_MANIFEST);
  });

  it.each([
    ['landscape', { width: 960, height: 540, durationMs: 10_000, hasAudio: true }],
    ['too_short', { width: 540, height: 960, durationMs: 1_000, hasAudio: true }],
    ['no_audio', { width: 540, height: 960, durationMs: 10_000, hasAudio: false }],
  ] as const)('%s estraga o ARQUIVO', (defect, expected) => {
    const bytes = mediaFor(10, defect);
    expect(probeMp4(bytes)).toMatchObject(expected);
    expect(readManifest(bytes)).toEqual(CLEAN_MANIFEST);
  });

  it.each([
    ['wrong_product', { product: 'mismatch' }],
    ['garbled_text', { text: 'garbled' }],
    ['brand_visible', { brands: 'visible' }],
  ] as const)(
    '%s estraga só o que o vídeo "mostra": o arquivo continua perfeito',
    (defect, changed) => {
      const bytes = mediaFor(10, defect);
      expect(probeMp4(bytes)).toMatchObject({
        width: 540,
        height: 960,
        durationMs: 10_000,
        hasAudio: true,
      });
      expect(readManifest(bytes)).toEqual({ ...CLEAN_MANIFEST, ...changed });
      expect(manifestFor(defect)).toEqual({ ...CLEAN_MANIFEST, ...changed });
    },
  );

  it('`not_mp4` entrega bytes que não são MP4; `provider_failed` não tem arquivo de defeito (o provedor é quem diz que falhou)', () => {
    expect(() => probeMp4(mediaFor(10, 'not_mp4'))).toThrow(Mp4Error);
    expect(probeMp4(mediaFor(10, 'provider_failed')).durationMs).toBe(10_000);
  });

  it('todo defeito da lista tem arquivo (a lista e o `mediaFor` não divergem)', () => {
    for (const defect of DEFECT_KINDS) expect(() => mediaFor(10, defect)).not.toThrow();
  });
});
