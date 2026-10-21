/** A chave do objeto de um ativo da página (ADR-046 ponto 5): só este formato chega ao armazenamento, e cada proxy só aceita a SUA chave. */
import { describe, expect, it } from 'vitest';
import {
  assertMediaKey,
  assetKey,
  isAssetKey,
  isMediaKey,
  isVideoKey,
  keyOfAssetUri,
  keyOfVideoUri,
  mediaKey,
  mediaUriOf,
} from '../../src/connectors/storage/key';

const SHA = 'a'.repeat(64);
const PRODUCT = '0190a7b0-0000-7000-8000-000000000001';

describe('assetKey', () => {
  it('leva o produto, o hash do conteúdo e a extensão do tipo conferido', () => {
    expect(assetKey({ productId: PRODUCT, sha256: SHA, mediaType: 'image/png' })).toBe(
      `page-assets/${PRODUCT}/${SHA}.png`,
    );
    expect(assetKey({ productId: PRODUCT, sha256: SHA, mediaType: 'image/jpeg' })).toMatch(
      /\.jpg$/,
    );
    expect(assetKey({ productId: PRODUCT, sha256: SHA, mediaType: 'image/webp' })).toMatch(
      /\.webp$/,
    );
    expect(assetKey({ productId: PRODUCT, sha256: SHA, mediaType: 'image/gif' })).toMatch(/\.gif$/);
  });

  it('o armazenamento aceita a chave de vídeo e a de ativo, e nenhuma outra', () => {
    const asset = assetKey({ productId: PRODUCT, sha256: SHA, mediaType: 'image/png' });
    const video = mediaKey({ productId: PRODUCT, creativeId: 'c1', sha256: SHA });
    expect(isMediaKey(asset)).toBe(true);
    expect(isMediaKey(video)).toBe(true);
    for (const bad of [
      `page-assets/${PRODUCT}/${SHA}.svg`, // SVG nunca (pode levar script, INV-004)
      `page-assets/${PRODUCT}/${SHA}.html`,
      `page-assets/../${SHA}.png`,
      `page-assets/${PRODUCT}/x/${SHA}.png`,
      `page-assets/${PRODUCT}/${'A'.repeat(64)}.png`, // hash em maiúsculas não é o formato
      `page-assets/${PRODUCT}/${SHA}.png?x=1`,
      `page-assets/${PRODUCT}/${SHA}.png\n`,
      `creatives/${PRODUCT}/${SHA}.png`,
    ]) {
      expect(isMediaKey(bad), bad).toBe(false);
      expect(() => assertMediaKey(bad), bad).toThrowError(
        expect.objectContaining({ reason: 'bad_key' }),
      );
    }
  });

  it('cada proxy serve só a SUA chave: o do vídeo nunca serve um ativo, e o do ativo nunca serve um vídeo', () => {
    const asset = assetKey({ productId: PRODUCT, sha256: SHA, mediaType: 'image/png' });
    const video = mediaKey({ productId: PRODUCT, creativeId: 'c1', sha256: SHA });
    expect(isAssetKey(asset)).toBe(true);
    expect(isVideoKey(asset)).toBe(false);
    expect(isVideoKey(video)).toBe(true);
    expect(isAssetKey(video)).toBe(false);
    expect(keyOfAssetUri(mediaUriOf(asset))).toBe(asset);
    expect(keyOfVideoUri(mediaUriOf(asset))).toBeNull();
    expect(keyOfVideoUri(mediaUriOf(video))).toBe(video);
    expect(keyOfAssetUri(mediaUriOf(video))).toBeNull();
    expect(keyOfAssetUri('http://evil.example/x.png')).toBeNull();
    expect(keyOfAssetUri(`r2:page-assets/../../etc/passwd`)).toBeNull();
  });
});
