/**
 * O tipo do anexo vem da assinatura dos bytes (ADR-067; INV-004): nada de nome nem de tipo declarado. A lista é fechada.
 */
import { describe, expect, it } from 'vitest';
import { sniffMedia } from '../../src/lib/sniff-media';

const pad = (head: Buffer, total = 64): Buffer => Buffer.concat([head, Buffer.alloc(total)]);
const ftyp = (brand: string): Buffer =>
  pad(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftyp'), Buffer.from(brand)]));
const ebml = (docType: string): Buffer =>
  pad(
    Buffer.concat([
      Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82]),
      Buffer.from([0x80 | docType.length]),
      Buffer.from(docType),
    ]),
  );

describe('sniffMedia: o que é aceito, pela assinatura', () => {
  it.each([
    ['PNG', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png', 'image'],
    ['JPEG', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg', 'image'],
    ['GIF89a', Buffer.from('GIF89a'), 'image/gif', 'image'],
    ['GIF87a', Buffer.from('GIF87a'), 'image/gif', 'image'],
    [
      'WebP',
      Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('WEBPVP8 ')]),
      'image/webp',
      'image',
    ],
  ])('%s', (_name, head, mime, kind) => {
    expect(sniffMedia(pad(head))).toEqual({ mime, kind });
  });

  it.each([
    ['isom', 'video/mp4'],
    ['mp42', 'video/mp4'],
    ['M4V ', 'video/mp4'],
    ['qt  ', 'video/quicktime'],
  ])('contêiner ISO com a marca %j é %s', (brand, mime) => {
    expect(sniffMedia(ftyp(brand))).toEqual({ mime, kind: 'video' });
  });

  it('WebM (contêiner EBML com o tipo webm)', () => {
    expect(sniffMedia(ebml('webm'))).toEqual({ mime: 'video/webm', kind: 'video' });
  });
});

describe('sniffMedia: o que NÃO é aceito', () => {
  it.each([
    [
      'SVG (executa código)',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
    ],
    ['HTML', Buffer.from('<!doctype html><script>alert(1)</script>')],
    ['texto', Buffer.from('só um texto qualquer, mesmo que o nome diga .png')],
    ['vazio', Buffer.alloc(0)],
    ['curto demais', Buffer.from([0x89, 0x50])],
    ['HEIC (imagem no contêiner ISO)', ftyp('heic')],
    ['AVIF', ftyp('avif')],
    ['MKV (EBML matroska)', ebml('matroska')],
    [
      'AVI',
      pad(Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 2, 3, 4]), Buffer.from('AVI LIST')])),
    ],
    ['ZIP', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])],
    ['executável', Buffer.from('MZ\x90\x00')],
    ['PDF', Buffer.from('%PDF-1.7')],
  ])('%s', (_name, data) => {
    expect(sniffMedia(data)).toBeNull();
  });

  it('um polyglot que começa como PNG mas diz outra coisa continua PNG: só a assinatura manda, e o servidor nunca interpreta o resto', () => {
    const polyglot = pad(
      Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.from('<script>alert(1)</script>'),
      ]),
    );
    expect(sniffMedia(polyglot)?.mime).toBe('image/png');
  });
});
