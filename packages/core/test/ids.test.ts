import { describe, expect, it } from 'vitest';
import { createUuidV7, isUuid, isUuidV7, uuidv7, uuidv7Time } from '../src';

const zeros = (n: number): Uint8Array => new Uint8Array(n);
const ones = (n: number): Uint8Array => new Uint8Array(n).fill(0xff);

describe('UUID v7', () => {
  it('tem o formato, a versão 7 e a variante 10', () => {
    for (let i = 0; i < 200; i += 1) {
      const id = uuidv7();
      expect(isUuidV7(id)).toBe(true);
      expect(isUuid(id)).toBe(true);
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  });

  it('é estritamente crescente: ordenar as strings recupera a ordem de geração', () => {
    const ids = Array.from({ length: 20_000 }, () => uuidv7());
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
  });

  it('é determinístico quando relógio e aleatoriedade são injetados', () => {
    const ms = 1_700_000_000_000;
    const gen = createUuidV7({ now: () => ms, random: zeros });
    const hexMs = ms.toString(16).padStart(12, '0');
    expect(gen()).toBe(`${hexMs.slice(0, 8)}-${hexMs.slice(8)}-7000-8000-000000000000`);
    expect(gen()).toBe(`${hexMs.slice(0, 8)}-${hexMs.slice(8)}-7001-8000-000000000000`); // contador +1
  });

  it('embute o instante, recuperável com uuidv7Time', () => {
    const ms = 1_760_000_000_123;
    const id = createUuidV7({ now: () => ms, random: zeros })();
    expect(uuidv7Time(id).getTime()).toBe(ms);
  });

  it('nunca recua, mesmo se o relógio voltar', () => {
    let clock = 5_000;
    const gen = createUuidV7({ now: () => clock, random: zeros });
    const a = gen();
    clock = 4_000; // relógio recuou
    const b = gen();
    expect(b > a).toBe(true);
    expect(uuidv7Time(b).getTime()).toBe(5_000);
  });

  it('esgotado o contador do milissegundo, empresta o seguinte e segue crescente', () => {
    const gen = createUuidV7({ now: () => 9_000, random: ones }); // semente máxima: 0x7ff
    let previous = '';
    let borrowed = false;
    for (let i = 0; i < 2_500; i += 1) {
      const id = gen();
      expect(id > previous).toBe(true);
      previous = id;
      if (uuidv7Time(id).getTime() > 9_000) borrowed = true;
    }
    expect(borrowed).toBe(true);
  });

  it('reconhece UUIDs de outras versões como UUID, mas não como v7', () => {
    const v4 = '3f2b8c1e-6d4a-4b7e-9a1c-2e5d7f8a9b0c';
    expect(isUuid(v4)).toBe(true);
    expect(isUuidV7(v4)).toBe(false);
    expect(isUuid('não-é-uuid')).toBe(false);
    expect(isUuidV7('')).toBe(false);
  });

  it('uuidv7Time recusa o que não é v7', () => {
    expect(() => uuidv7Time('3f2b8c1e-6d4a-4b7e-9a1c-2e5d7f8a9b0c')).toThrow(TypeError);
  });
});
