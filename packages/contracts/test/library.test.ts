/** A biblioteca de ativos (M5b, T-530; ADR-046): o contrato que o Alfred e o Jarvis validam. Tudo é leitura. */
import { describe, expect, it } from 'vitest';
import { LibraryItem, LibraryListResponse, LibraryPageDetail, LibraryQuery } from '../src';

const id = '0197a5c0-0000-7000-8000-0000000000a1';
const common = {
  id,
  productId: '0197a5c0-0000-7000-8000-0000000000b1',
  productTitle: 'Fridge Rack',
  createdAt: '2026-10-21T10:00:00.000Z',
  simulated: true,
};

describe('LibraryItem', () => {
  it('as três formas passam: página, vídeo e imagem', () => {
    expect(
      LibraryItem.parse({ kind: 'page', ...common, version: 2, status: 'audited', bytes: 1200 })
        .kind,
    ).toBe('page');
    expect(
      LibraryItem.parse({
        kind: 'video',
        ...common,
        name: 'rack_c1_h1_v1',
        status: 'approved',
        hasMedia: true,
        bytes: 3500,
        aiGenerated: true,
      }).kind,
    ).toBe('video');
    expect(
      LibraryItem.parse({
        kind: 'image',
        ...common,
        name: 'hero',
        slot: 'v1',
        assetKind: 'image',
        provenance: 'ai_generated',
        status: 'approved',
        mime: 'image/png',
        bytes: 900,
        width: 1200,
        height: 800,
        alt: 'Rack na prateleira',
        costUsdMicros: 40_000,
      }).kind,
    ).toBe('image');
  });

  it('recusa campo a mais, tipo desconhecido e proveniência inventada', () => {
    expect(
      LibraryItem.safeParse({
        kind: 'page',
        ...common,
        version: 1,
        status: 's',
        bytes: 1,
        extra: 1,
      }).success,
    ).toBe(false);
    expect(LibraryItem.safeParse({ kind: 'audio', ...common }).success).toBe(false);
    expect(
      LibraryItem.safeParse({
        kind: 'image',
        ...common,
        name: 'x',
        slot: 'v1',
        assetKind: 'image',
        provenance: 'stolen',
        status: 's',
        mime: 'image/png',
        bytes: 1,
        width: 256,
        height: 256,
        alt: 'a',
        costUsdMicros: null,
      }).success,
    ).toBe(false);
  });
});

describe('a lista, a consulta e a página', () => {
  it('a consulta tem teto de itens e só os três tipos', () => {
    expect(LibraryQuery.parse({}).limit).toBe(100);
    expect(LibraryQuery.parse({ type: 'video', limit: '5' }).limit).toBe(5);
    expect(LibraryQuery.safeParse({ type: 'audio' }).success).toBe(false);
    expect(LibraryQuery.safeParse({ limit: 201 }).success).toBe(false);
  });

  it('a lista leva as contagens das abas', () => {
    const list = LibraryListResponse.parse({ items: [], counts: { page: 3, image: 0, video: 2 } });
    expect(list.counts.page).toBe(3);
    expect(LibraryListResponse.safeParse({ items: [] }).success).toBe(false);
  });

  it('o detalhe da página traz o HTML, o tamanho e o nome do arquivo', () => {
    const page = LibraryPageDetail.parse({
      ...common,
      version: 1,
      status: 'draft',
      html: '<p>Oi</p>',
      bytes: 9,
      filename: 'fridge-rack_pagina_v1.html',
    });
    expect(page.filename).toBe('fridge-rack_pagina_v1.html');
  });
});
